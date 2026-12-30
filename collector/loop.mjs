#!/usr/bin/env node
// Sürekli tarama. GitHub Actions işi içinde ~50 dakika çalışır; her kaynağın kendi takvimi vardır, kimse kimseyi beklemez:
//   · "turbo" (KAP, AA, DHA, Cumhurbaşkanlığı, İletişim)   45 saniyede bir
//   · "fast"  (diğer bakanlıklar, X ve Google trendleri)   2,5 dakikada bir
//   · geri kalanlar 10 dakikada bir; Google Haberler aramaları tek sırada, aralıklı (ajanslar 5, diğerleri 30 dakikada bir)
// Yeni kayıt gelir gelmez küçük live.enc dosyası "data" dalına gönderilir; tam kayıt 10 dakikada birdir.
// "Şimdi tara" ya da kod değişikliği sıraya girince döngü biter, sıradaki iş her şeyi baştan tarar.
import { spawn } from 'node:child_process';
import { createCore } from './core.mjs';
import { topicFor } from './status.mjs';

const MINUTES = +(process.env.LOOP_MINUTES || 50), PUSH = process.env.NO_PUSH !== '1';
const EVERY = { turbo: 45e3, fast: 150e3, normal: 10 * 60e3, gnAjans: 5 * 60e3, gn: 30 * 60e3 };
const LIMIT = { turbo: 20e3, fast: 40e3, normal: 120e3, gn: 40e3 };
const HEARTBEAT = 90e3, FULL = 10 * 60e3, GN_GAP = 12e3, GN_REST = 20 * 60e3, PARALLEL = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), end = t0 + MINUTES * 60e3;
process.on('unhandledRejection', (e) => console.log('! beklenmeyen hata:', e?.message || e));

const core = await createCore();
console.log(`▶ ${core.sources.length} kaynak, akışta ${core.count()} kayıt`);
core.scan.start = new Date().toISOString();

const laneOf = (s) => (s.type === 'gnews' ? 'gn' : s.turbo ? 'turbo' : s.fast ? 'fast' : 'normal');
const jobs = core.sources.map((src) => {
  const lane = laneOf(src), last = Date.parse(core.health[src.id]?.at || 0) || 0;
  const every = lane === 'gn' ? (src.group === 'ajans' ? EVERY.gnAjans : EVERY.gn) : EVERY[lane];
  return { src, lane, every, due: lane === 'gn' && src.group !== 'ajans' ? last + every : 0, busy: false, first: lane !== 'gn' };
});
const order = { turbo: 0, fast: 1, normal: 2 };
jobs.sort((a, b) => (order[a.lane] ?? 3) - (order[b.lane] ?? 3));

let dirty = 0, stop = false;
async function launch(j) {
  const s = Date.now(); j.busy = true; j.due = s + j.every;
  const work = core.run(j.src).then((r) => { if (r.added.length && !dirty) dirty = Date.now(); return r; }, (e) => { console.log(`  ! ${j.src.id}:`, e?.message || e); return { added: [] }; })
    .finally(() => { j.busy = false; j.first = false; });
  // Süre sınırı aşılırsa sıra bekletilmez; kaynak kendi işi bitince yeniden sıraya girer
  return Promise.race([work, sleep(LIMIT[j.lane]).then(() => ({ added: [], late: true }))]);
}

// ---- tarama sıraları
async function lanes() {
  let slow = 0;
  while (!stop) {
    const now = Date.now();
    for (const j of jobs) {
      if (j.lane === 'gn' || j.busy || now < j.due) continue;
      if (j.lane !== 'turbo') { if (slow >= PARALLEL) continue; slow++; launch(j).finally(() => slow--); } else launch(j);
    }
    if (!core.scan.end && (!jobs.some((j) => j.first) || now - t0 > 90e3)) {
      core.scan.end = new Date().toISOString(); core.state.runs = (core.state.runs || 0) + 1; wantFull = true;
      console.log(`■ tam tur ${Math.round((now - t0) / 1000)} sn, akışta ${core.count()} kayıt`);
    }
    await sleep(500);
  }
}
async function googleNews() {
  // Aynı IP'den art arda çok sorgu 503 ile sınırlanıyor: tek tek, aralıklı sorulur; sınır gelirse 20 dk ara verilir
  while (!stop) {
    const now = Date.now(), j = now < (core.state.gnBlockedUntil || 0) ? null : jobs.filter((x) => x.lane === 'gn' && !x.busy && now >= x.due).sort((a, b) => a.every - b.every || a.due - b.due)[0];
    if (!j) { await sleep(2000); continue; }
    const r = await launch(j);
    if (r.status === 503 || r.status === 429) { core.state.gnBlockedUntil = Date.now() + GN_REST; console.log('  ! Google Haberler sınırladı; 20 dk ara'); }
    await sleep(GN_GAP);
  }
}
async function side() {
  for (let k = 0; !stop; k++) {
    try { await core.extras(k % 2 === 0); if (k % 2 === 0) ownDirty = true; } catch (e) { console.log('  ! yan veri:', e.message); }
    for (let i = 0; i < 150 && !stop; i++) await sleep(1000);
  }
}

// ---- kayıt ve yayın
let wantFull = false, ownDirty = false, lastPush = 0, lastFull = Date.now(), pushes = 0, signals = 0, lastSignal = 0;
const sh = (cmd, args, timeout) => new Promise((res) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] }); let out = '';
  const t = setTimeout(() => p.kill(), timeout);
  p.stdout.on('data', (d) => { out += d; }); p.on('error', () => res({ code: 1, out })); p.on('close', (code) => { clearTimeout(t); res({ code, out: out.trim() }); });
});
// Önemli ve acil kayıtlarda açık panellere "yeni veri var" işareti (ntfy.sh, yalnızca commit kimliği; içerik gitmez)
async function signal(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha) || signals >= 40 || Date.now() - lastSignal < 45e3) return;
  lastSignal = Date.now(); signals++;
  try { await fetch(`https://ntfy.sh/${topicFor(core.masa)}`, { method: 'POST', headers: { Cache: 'no' }, body: JSON.stringify({ sha }), signal: AbortSignal.timeout(8000) }); } catch { /* panel zaten kendisi de soruyor */ }
}
async function publish(full, why) {
  const hot = core.pendingHot(), n = Date.now();
  dirty = 0; lastPush = n;
  if (full) { lastFull = n; wantFull = false; await core.chores(); core.writeFull(why.startsWith('kapanış')); } else core.writeLive();
  if (ownDirty) { ownDirty = false; core.writeOwn(); }
  if (PUSH) {
    const r = await sh('bash', ['collector/save.sh'], 90e3);
    if (r.code !== 0) { console.log('! veri gönderilemedi; yeniden denenecek'); dirty = Date.now(); return; }
    pushes++;
    if (hot) await signal(r.out.split('\n').at(-1));
  }
  if (why !== 'nabız') console.log(`↑ ${why} (${((Date.now() - n) / 1000).toFixed(1)} sn)`);
  await core.notify();
}
async function publisher() {
  while (!stop) {
    const now = Date.now();
    if (wantFull || now - lastFull > FULL) await publish(true, 'tam kayıt');
    else if (dirty && now - dirty > 1200) await publish(false, 'yeni kayıt');
    else if (now - lastPush > HEARTBEAT) await publish(false, 'nabız');
    await sleep(300);
  }
}
async function waiting() {
  const r = await sh('gh', ['run', 'list', '--workflow', 'collect.yml', '--limit', '10', '--json', 'databaseId,status'], 20e3);
  try { return JSON.parse(r.out).some((x) => String(x.databaseId) !== process.env.GITHUB_RUN_ID && ['queued', 'pending', 'waiting', 'requested'].includes(x.status)); } catch { return false; }
}

const guard = (p) => p.catch((e) => { console.log('! döngü hatası:', e?.stack || e); stop = true; process.exitCode = 1; });
guard(lanes()); guard(googleNews()); guard(side());
const pub = guard(publisher());
while (!stop && Date.now() < end) {
  await sleep(Math.min(20e3, Math.max(1000, end - Date.now())));
  if (PUSH && Date.now() - t0 > 30e3 && await waiting()) { console.log('■ Sırada yeni bir iş var; döngü ona yer açıyor.'); break; }
}
stop = true;
await Promise.race([pub, sleep(120e3)]);
for (let i = 0; i < 16 && jobs.some((j) => j.busy && j.lane !== 'normal'); i++) await sleep(500);
await publish(true, 'kapanış kaydı');
console.log(`■ bitti: ${pushes} gönderim, ${signals} anlık işaret`);
process.exit(process.exitCode || 0);
