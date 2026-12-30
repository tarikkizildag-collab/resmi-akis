/* Haber Atlası — giriş ve veri şifresi
   Sunucu yok: veri dosyaları şifreli (*.enc). keys.json içinde her kullanıcının şifresiyle kilitli özel anahtarı ve
   o anahtarla sarılmış veri anahtarı durur. Doğru şifre özel anahtarı, o da veri anahtarını açar; şifre hiçbir yere gönderilmez. */
{
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = (u) => { let s = ''; for (const x of new Uint8Array(u)) s += String.fromCharCode(x); return btoa(s); };
  const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const hex = (u) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const sub = crypto.subtle, rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const OAEP = { name: 'RSA-OAEP', hash: 'SHA-256' };
  const clean = (login) => login.trim().toLocaleLowerCase('tr-TR');
  const uid = async (login) => hex(await sub.digest('SHA-256', te.encode('haber-atlasi|' + clean(login)))).slice(0, 24);
  const gz = async (buf, Mode) => new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new Mode('gzip'))).arrayBuffer());

  // ---- oturum: açılamayan (dışa aktarılamaz) anahtarlar tarayıcının IndexedDB deposunda durur
  const idb = (mode, fn) => new Promise((res, rej) => {
    const o = indexedDB.open('haber-atlasi', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => { const t = o.result.transaction('kv', mode), r = fn(t.objectStore('kv')); t.oncomplete = () => { res(r.result); o.result.close(); }; t.onerror = () => { rej(t.error); o.result.close(); }; };
  });
  const store = { get: () => idb('readonly', (s) => s.get('oturum')).catch(() => null), set: (v) => idb('readwrite', (s) => s.put(v, 'oturum')).catch(() => {}), del: () => idb('readwrite', (s) => s.delete('oturum')).catch(() => {}) };
  const tabMark = { on: () => { try { return sessionStorage.getItem('ha.tab') === '1'; } catch { return false; } }, set: () => { try { sessionStorage.setItem('ha.tab', '1'); } catch { /* yok */ } }, clear: () => { try { sessionStorage.removeItem('ha.tab'); } catch { /* yok */ } } };

  let me = null;            // { u, name, login, priv, key, id, keep }
  let fetchKeys = null;     // app.js verir: keys.json'u taze getirir

  async function passKey(pass, salt, iter) {
    const base = await sub.importKey('raw', te.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return sub.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const unwrap = async (row, priv) => sub.importKey('raw', await sub.decrypt(OAEP, priv, un64(row.k)), 'AES-GCM', false, ['decrypt']);
  const err = (code, msg) => Object.assign(new Error(msg), { auth: code });

  async function login(name, pass, keep) {
    const keys = await fetchKeys();
    const u = await uid(name), row = keys.users.find((x) => x.u === u);
    const k = await passKey(pass, row ? un64(row.salt) : rnd(16), keys.iter);
    if (!row) throw err('wrong', 'Kullanıcı adı ya da şifre yanlış');
    let pk; try { pk = await sub.decrypt({ name: 'AES-GCM', iv: un64(row.iv) }, k, un64(row.priv)); } catch { throw err('wrong', 'Kullanıcı adı ya da şifre yanlış'); }
    const priv = await sub.importKey('pkcs8', pk, OAEP, false, ['decrypt']);
    let who = { name, login: name };
    try { const [iv, d] = row.sn.split('.'); who = JSON.parse(td.decode(await sub.decrypt({ name: 'AES-GCM', iv: un64(iv) }, k, un64(d)))); } catch { /* ad okunamadı */ }
    me = { u, ...who, priv, key: await unwrap(row, priv), id: keys.id, keep: !!keep };
    tabMark.set(); await store.set(me);
    return me;
  }
  async function resume() {
    const v = await store.get();
    if (!v?.key) return null;
    if (!v.keep && !tabMark.on()) { await store.del(); return null; }
    return (me = v);
  }
  async function logout() { me = null; tabMark.clear(); await store.del(); }

  // Veri anahtarı değiştiyse (kullanıcı silindi, şifre değişti) yenisini kendi anahtarıyla al
  let renewing = null;
  const renew = () => (renewing ||= (async () => {
    const keys = await fetchKeys(true), row = keys.users.find((x) => x.u === me.u);
    if (!row) throw err('gone', 'Bu kullanıcının erişimi kaldırılmış');
    try { me.key = await unwrap(row, me.priv); } catch { throw err('gone', 'Şifreniz değişmiş; yeniden giriş yapın'); }
    me.id = keys.id; await store.set(me);
  })().finally(() => { renewing = null; }));

  async function open(buf) {
    const b = new Uint8Array(buf);
    if (!me) throw err('locked', 'Giriş yapılmadı');
    if (b.length < 40 || td.decode(b.subarray(0, 3)) !== 'HA1') throw new Error('Beklenmeyen dosya biçimi');
    const id = hex(b.subarray(3, 7));
    if (id !== me.id) { await renew(); if (id !== me.id) throw new Error('Veri anahtarı yenileniyor'); }
    const plain = await sub.decrypt({ name: 'AES-GCM', iv: b.subarray(7, 19) }, me.key, b.subarray(19));
    return JSON.parse(td.decode(await gz(plain, DecompressionStream)));
  }

  // ---- yeni kullanıcı kaydı / şifre değişikliği: config/users.json satırı üretir
  async function makeUser({ login: l, name, pass, iter = 600000, nameKey }) {
    const salt = rnd(16), k = await passKey(pass, salt, iter);
    const pair = await sub.generateKey({ ...OAEP, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    const box = async (key, data) => { const iv = rnd(12); return [b64(iv), b64(await sub.encrypt({ name: 'AES-GCM', iv }, key, data))]; };
    const label = te.encode(JSON.stringify({ name, login: clean(l) }));
    const [iv, priv] = await box(k, await sub.exportKey('pkcs8', pair.privateKey));
    const row = { u: await uid(l), salt: b64(salt), iv, priv, pub: b64(await sub.exportKey('spki', pair.publicKey)), sn: (await box(k, label)).join('.') };
    if (nameKey) row.n = await nameTag({ name, login: clean(l) }, nameKey);
    return row;
  }
  // Kullanıcı listesinde görünen ad (yalnızca giriş yapanlar okuyabilsin diye şifreli)
  async function nameTag(who, nameKey) {
    const iv = rnd(12), k = await sub.importKey('raw', un64(nameKey), 'AES-GCM', false, ['encrypt']);
    return `${b64(iv)}.${b64(await sub.encrypt({ name: 'AES-GCM', iv }, k, te.encode(JSON.stringify(who))))}`;
  }
  async function readName(row, nameKey) {
    if (row.u === me?.u) return { name: me.name, login: me.login };
    try { const [iv, d] = row.n.split('.'); return JSON.parse(td.decode(await sub.decrypt({ name: 'AES-GCM', iv: un64(iv) }, await sub.importKey('raw', un64(nameKey), 'AES-GCM', false, ['decrypt']), un64(d)))); } catch { return { name: 'Adı okunamayan kullanıcı', login: '' }; }
  }
  const genPass = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; while (s.length < 16) { const [x] = rnd(1); if (x < 248) s += a[x % 31]; } return s.match(/.{4}/g).join('-'); };

  // ---- giriş ekranı
  function gate(note = '') {
    return new Promise((done) => {
      const g = document.getElementById('gate'), $ = (s) => g.querySelector(s), msg = $('#gMsg'), btn = $('#gBtn');
      document.documentElement.classList.add('locked'); g.hidden = false;
      const map = $('#gMap');
      if (map && !map.childElementCount && window.HA_MAP) drawMap(map);
      const say = (t, bad = true) => { msg.textContent = t; msg.className = bad ? 'bad' : ''; };
      say(note, !!note);
      $('#gShow').onclick = () => { const p = $('#gPass'), on = p.type === 'password'; p.type = on ? 'text' : 'password'; $('#gShow').textContent = on ? 'Gizle' : 'Göster'; $('#gShow').setAttribute('aria-pressed', on); p.focus(); };
      $('#gForm').onsubmit = async (e) => {
        e.preventDefault();
        const n = $('#gUser').value.trim(), p = $('#gPass').value;
        if (!n || !p) { say('Kullanıcı adınızı ve şifrenizi yazın'); (n ? $('#gPass') : $('#gUser')).focus(); return; }
        btn.disabled = true; btn.textContent = 'Kontrol ediliyor'; say('', false);
        try {
          const r = await login(n, p, $('#gKeep').checked);
          $('#gPass').value = ''; g.hidden = true; document.documentElement.classList.remove('locked'); done(r);
        } catch (x) {
          say(x.auth ? x.message : x.status === 404 ? 'Panel verisi hazırlanıyor. Bir iki dakika sonra yeniden deneyin.' : 'Bağlantı kurulamadı. İnternetinizi kontrol edip yeniden deneyin.');
          if (x.auth) { $('#gPass').select(); $('#gPass').focus(); }
        } finally { btn.disabled = false; btn.textContent = 'Giriş yap'; }
      };
      setTimeout(() => ($('#gUser').value ? $('#gPass') : $('#gUser')).focus(), 60);
    });
  }
  function drawMap(svg) {
    const M = window.HA_MAP;
    svg.setAttribute('viewBox', `0 0 ${M.w} ${M.h}`);
    svg.innerHTML = M.prov.map(([plate, , d]) => `<path class="t${(plate * 7 + (plate % 5)) % 5}" d="${d}"/>`).join('');
  }

  window.HA_AUTH = {
    get user() { return me; }, resume, gate, logout, open, makeUser, readName, nameTag, genPass, uid,
    use(fn) { fetchKeys = fn; },
    async setPassPair(row, pass, iter) { // şifre değişince bu tarayıcıdaki oturum yeni anahtarla sürsün
      const k = await passKey(pass, un64(row.salt), iter);
      me.priv = await sub.importKey('pkcs8', await sub.decrypt({ name: 'AES-GCM', iv: un64(row.iv) }, k, un64(row.priv)), OAEP, false, ['decrypt']);
      await store.set(me);
    },
    async check(row, pass, iter) { try { await sub.decrypt({ name: 'AES-GCM', iv: un64(row.iv) }, await passKey(pass, un64(row.salt), iter), un64(row.priv)); return true; } catch { return false; } },
  };
}
