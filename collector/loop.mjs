#!/usr/bin/env node
// Sürekli tarama döngüsü. GitHub Actions işi içinde yaklaşık 50 dakika çalışır:
//   · her 10 dakikada bir tam tur (tüm kaynaklar), aralarda ~2,5 dakikada bir hızlı tur (KAP, ajans, bakanlıklar…)
//   · yeni veri her turda "data" dalına kaydedilir; panel birkaç dakika içinde görür
//   · panelden "Şimdi tara" ya da yeni bir kod/kaynak değişikliği sıraya girdiyse döngü hemen biter, sıradaki tur başlar
import { spawnSync, execFileSync } from 'node:child_process';

const MINUTES = +(process.env.LOOP_MINUTES || 50);
const FAST_EVERY = +(process.env.FAST_EVERY || 150) * 1000;
const FULL_EVERY = 10 * 60e3;
const end = Date.now() + MINUTES * 60e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waiting() {
  try {
    const out = execFileSync('gh', ['run', 'list', '--workflow', 'collect.yml', '--limit', '10', '--json', 'databaseId,status'], { encoding: 'utf8', timeout: 20000 });
    return JSON.parse(out).some((r) => String(r.databaseId) !== process.env.GITHUB_RUN_ID && ['queued', 'pending', 'waiting', 'requested'].includes(r.status));
  } catch { return false; }
}
function collect(fast) {
  const r = spawnSync('node', ['collector/collect.mjs', ...(fast ? ['--fast'] : [])], { stdio: 'inherit', timeout: 6 * 60e3 });
  if (r.status !== 0) { console.log(`! tur başarısız (${r.status ?? r.signal}); döngü sürüyor`); return; }
  const p = spawnSync('bash', ['collector/save.sh'], { stdio: 'inherit', timeout: 3 * 60e3 });
  if (p.status !== 0) console.log('! veri kaydedilemedi; bir sonraki turda yeniden denenecek');
}

let lastFull = Date.now(), next = Date.now() + FAST_EVERY;
while (Date.now() < end) {
  if (waiting()) { console.log('■ Sırada yeni bir tur var; döngü ona yer açıyor.'); break; }
  if (Date.now() >= next) {
    const full = Date.now() - lastFull >= FULL_EVERY;
    const t0 = Date.now();
    collect(!full);
    if (full) lastFull = t0;
    next = Math.max(t0 + FAST_EVERY, Date.now() + 30e3);
  }
  await sleep(20e3);
}
