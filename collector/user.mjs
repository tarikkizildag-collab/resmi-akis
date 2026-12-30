#!/usr/bin/env node
// Kullanıcı ekle / şifresini yenile: node collector/user.mjs <kullanıcı adı> "<görünen ad>"   (şifre: PANEL_SIFRE ortam değişkeni)
// Panelde Ayarlar → Kullanıcılar aynı işi tarayıcıda yapar; bu komut ilk kullanıcı ve acil durum içindir.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const [login, name = login] = process.argv.slice(2), pass = process.env.PANEL_SIFRE;
if (!login || !pass) { console.error('Kullanım: PANEL_SIFRE=… node collector/user.mjs <kullanıcı adı> "<ad>"'); process.exit(1); }
const FILE = fileURLToPath(new URL('../config/users.json', import.meta.url));
const cfg = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { v: 1, iter: 600000, users: [] };
const u = crypto.createHash('sha256').update('haber-atlasi|' + login.trim().toLocaleLowerCase('tr-TR')).digest('hex').slice(0, 24);
const salt = crypto.randomBytes(16), key = crypto.pbkdf2Sync(pass.normalize('NFKC'), salt, cfg.iter, 32, 'sha256');
const box = (buf) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); return [iv, Buffer.concat([c.update(buf), c.final(), c.getAuthTag()])].map((b) => b.toString('base64')); };
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
const [iv, priv] = box(privateKey.export({ type: 'pkcs8', format: 'der' }));
const [snIv, sn] = box(Buffer.from(JSON.stringify({ name, login })));
const rec = { u, salt: salt.toString('base64'), iv, priv, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), sn: `${snIv}.${sn}` };
const i = cfg.users.findIndex((x) => x.u === u);
if (i >= 0) cfg.users[i] = rec; else cfg.users.push(rec);
fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2) + '\n');
console.log(`${i >= 0 ? 'Güncellendi' : 'Eklendi'}: ${name} (${cfg.users.length} kullanıcı)`);
