// Panel verisinin şifrelenmesi ve kullanıcı erişimi (sunucusuz giriş).
//
// · Depo ve site herkese açık olduğu için veri dosyaları AES-256-GCM ile şifreli yazılır (*.enc).
// · Veri anahtarı burada üretilir ve yalnızca depoya yazma izni olanların görebildiği bir TASLAK sürümde
//   (draft release, etiket: panel-anahtari) saklanır. O taslağı silmeyin ve yayınlamayın.
// · config/users.json içindeki her kullanıcının bir RSA anahtar çifti vardır. Açık anahtar düz durur; özel anahtar
//   kullanıcının şifresiyle (PBKDF2) kilitlidir. Veri anahtarı her kullanıcının açık anahtarıyla sarılıp
//   public/keys.json dosyasına yazılır: şifreyi bilmeyen veri anahtarını açamaz.
// · Bir kullanıcı silinir ya da şifresini değiştirirse veri anahtarı yenilenir ve bütün dosyalar yeniden şifrelenir.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MAGIC = Buffer.from('HA1');
const TAG = 'panel-anahtari';
const b64 = (b) => Buffer.from(b).toString('base64');
const fromB64 = (s) => Buffer.from(s, 'base64');
const fp = (pub) => crypto.createHash('sha256').update(pub).digest('hex').slice(0, 24);
const code = () => crypto.randomBytes(20).toString('base64url');
const newKey = () => { const k = crypto.randomBytes(32); return { k: b64(k), id: crypto.createHash('sha256').update('id').update(k).digest('hex').slice(0, 8) }; };

export function seal(obj, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', fromB64(key.k), iv);
  const body = zlib.gzipSync(Buffer.from(JSON.stringify(obj)), { level: 7 });
  return Buffer.concat([MAGIC, Buffer.from(key.id, 'hex'), iv, c.update(body), c.final(), c.getAuthTag()]);
}
export function unseal(buf, key) {
  if (!buf.subarray(0, 3).equals(MAGIC)) throw new Error('şifreli dosya değil');
  if (buf.subarray(3, 7).toString('hex') !== key.id) throw new Error('dosya başka bir anahtarla şifrelenmiş');
  const d = crypto.createDecipheriv('aes-256-gcm', fromB64(key.k), buf.subarray(7, 19));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(19, buf.length - 16)), d.final()])).toString('utf8'));
}

// ---- anahtarın saklandığı yer: GitHub taslak sürümü (yerelde VAULT_FILE dosyası)
function store() {
  const file = process.env.VAULT_FILE;
  if (file) return {
    async load() { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    async save(v) { fs.writeFileSync(file, JSON.stringify(v), { mode: 0o600 }); },
  };
  const repo = process.env.GH_REPO, token = process.env.GH_TOKEN;
  if (!repo || !token) throw new Error('Şifreleme anahtarı için GH_REPO ve GH_TOKEN ya da VAULT_FILE gerekli');
  const api = async (method, p, body) => {
    let last;
    for (let i = 0; i < 5; i++) {
      if (i) await new Promise((r) => setTimeout(r, 2000 * i));
      try {
        const r = await fetch(`https://api.github.com/repos/${repo}/${p}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) });
        if (r.ok) return await r.json();
        last = new Error(`GitHub ${method} ${p.split('?')[0]}: HTTP ${r.status}`);
        if (r.status < 500 && r.status !== 429 && r.status !== 403) break;
      } catch (e) { last = e; }
    }
    throw last;
  };
  let id = null;
  return {
    async load() {
      const rel = (await api('GET', 'releases?per_page=100')).filter((r) => r.draft && r.tag_name === TAG).sort((a, b) => a.id - b.id)[0];
      if (!rel) return null;
      id = rel.id;
      const m = (rel.body || '').match(/```json\s*([\s\S]+?)```/);
      if (!m) throw new Error('Taslak sürümdeki anahtar okunamadı');
      return JSON.parse(m[1]);
    },
    async save(v) {
      const body = `Haber Atlası veri anahtarı. Bu taslağı **silmeyin ve yayınlamayın**; panel verisi bununla şifrelenir.\n\n\`\`\`json\n${JSON.stringify(v)}\n\`\`\`\n`;
      const rec = { tag_name: TAG, name: 'Haber Atlası panel anahtarı (silmeyin, yayınlamayın)', body, draft: true };
      if (id) await api('PATCH', `releases/${id}`, rec); else id = (await api('POST', 'releases', rec)).id;
    },
  };
}

const wrap = (key, pub) => b64(crypto.publicEncrypt({ key: crypto.createPublicKey({ key: fromB64(pub), format: 'der', type: 'spki' }), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, fromB64(key.k)));

function encFiles(dir) {
  const out = [];
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...encFiles(p)); else if (e.name.endsWith('.enc')) out.push(p);
  }
  return out;
}

export async function openVault(DATA, usersCfg) {
  const users = (usersCfg?.users || []).filter((u) => u?.u && u.pub && u.priv && u.salt);
  if (!users.length) throw new Error('config/users.json içinde kullanıcı yok; veri şifrelenemez');
  const st = store();
  let v = await st.load(), changed = false;
  if (!v?.key) {
    v = { v: 1, key: newKey(), masa: code(), nameKey: b64(crypto.randomBytes(32)), known: {} }; changed = true;
    const old = encFiles(DATA);
    if (old.length) { console.log(`! Şifre anahtarı bulunamadı; ${old.length} eski dosya açılamıyor, baştan başlanıyor`); old.forEach((f) => fs.rmSync(f)); }
    console.log('🔑 Yeni veri anahtarı üretildi');
  }
  const cur = Object.fromEntries(users.map((u) => [u.u, fp(u.pub)]));
  // Silinen ya da şifresi değişen kullanıcı varsa eski anahtar geçersiz kılınır
  if (Object.entries(v.known || {}).some(([u, f]) => cur[u] !== f)) {
    v = { ...v, prev: v.key, key: newKey(), masa: code() }; changed = true;
    console.log('🔑 Kullanıcı listesi değişti: veri anahtarı yenilendi');
  }
  if (JSON.stringify(v.known) !== JSON.stringify(cur)) { v.known = cur; changed = true; }
  // Yeni anahtar kaydedilmeden hiçbir şey yazılmaz; aksi halde veri açılamaz hâle gelirdi
  if (changed) await st.save(v);
  // Önceki anahtarla kalmış dosyaları yeni anahtarla yeniden şifrele (yarıda kalan geçişi de tamamlar)
  let n = 0;
  if (v.prev) for (const f of encFiles(DATA)) {
    const buf = fs.readFileSync(f);
    if (buf.subarray(3, 7).toString('hex') !== v.prev.id) continue;
    try { fs.writeFileSync(f, seal(unseal(buf, v.prev), v.key)); n++; } catch (e) { console.log(`! ${path.basename(f)} yeniden şifrelenemedi: ${e.message}`); }
  }
  if (n) console.log(`🔑 ${n} dosya yeniden şifrelendi`);
  const pub = path.join(DATA, 'public');
  fs.mkdirSync(pub, { recursive: true });
  const rows = users.map((u) => ({ u: u.u, salt: u.salt, iv: u.iv, priv: u.priv, pub: u.pub, sn: u.sn, n: u.n, k: wrap(v.key, u.pub) }));
  fs.writeFileSync(path.join(pub, 'keys.json'), JSON.stringify({ v: 1, id: v.key.id, iter: usersCfg.iter || 600000, users: rows }));
  console.log(`🔐 ${users.length} kullanıcı, anahtar ${v.key.id}`);
  return {
    masa: v.masa, nameKey: v.nameKey, id: v.key.id,
    read(p, fb) { try { return unseal(fs.readFileSync(p), v.key); } catch { return fb; } },
    write(p, o) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, seal(o, v.key)); },
  };
}
