// Ekip durumları (Alındı / Teyit bekleniyor / Yayında / Pas).
// Canlı kanal: ntfy.sh konusu (12 saat saklar). Toplayıcı her turda bu kanalı okuyup durumları
// AES-256-GCM ile şifreleyerek data/public/status.enc.json dosyasına kalıcı yazar.
// Anahtar ve konu adı "masa kodu"ndan türetilir; kod GitHub secret olarak RA_MASA_KODU adıyla girilir.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest();
export const topicFor = (code) => 'ra' + sha('topic:' + code).toString('hex').slice(0, 40);
const keyFor = (code) => sha('key:' + code);

function encrypt(obj, code) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFor(code), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]);
  return { v: 1, iv: iv.toString('base64'), data: body.toString('base64') };
}
function decrypt(enc, code) {
  const iv = Buffer.from(enc.iv, 'base64');
  const buf = Buffer.from(enc.data, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', keyFor(code), iv);
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8'));
}

export async function syncStatuses(PUB, code, keepDays = 7) {
  const file = path.join(PUB, 'status.enc.json');
  let map = {};
  try { map = decrypt(JSON.parse(fs.readFileSync(file, 'utf8')), code).map || {}; } catch { /* ilk kez ya da kod değişti */ }
  const r = await fetch(`https://ntfy.sh/${topicFor(code)}/json?poll=1&since=12h`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`ntfy ${r.status}`);
  let n = 0;
  for (const line of (await r.text()).split('\n')) {
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.event !== 'message') continue;
    let p; try { p = JSON.parse(m.message); } catch { continue; }
    if (!p?.i || typeof p.i !== 'string') continue;
    const cur = map[p.i];
    if (!cur || String(p.t) > String(cur.t)) { map[p.i] = { s: String(p.s || '').slice(0, 12), n: String(p.n || '').slice(0, 40), t: String(p.t || '') }; n++; }
  }
  const cutoff = new Date(Date.now() - keepDays * 86400e3).toISOString();
  for (const [k, v] of Object.entries(map)) if (!v.t || v.t < cutoff) delete map[k];
  fs.mkdirSync(PUB, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(encrypt({ map, at: new Date().toISOString() }, code)));
  return { total: Object.keys(map).length, merged: n };
}
