#!/usr/bin/env node
// Tek seferlik tur (elle deneme için). Sürekli tarama: loop.mjs
// Kullanım: node collector/collect.mjs [--dry] [--no-notify] [--only=id1,id2]
import { createCore } from './core.mjs';
import { pool } from './util.mjs';

const args = process.argv.slice(2), DRY = args.includes('--dry');
const ONLY = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const core = await createCore({ dry: DRY, noNotify: DRY || args.includes('--no-notify') });
const list = core.sources.filter((s) => !ONLY || ONLY.includes(s.id));
console.log(`▶ ${list.length} kaynak taranıyor…`);
core.scan.start = new Date().toISOString();
let n = 0;
await pool(list.filter((s) => s.type !== 'gnews'), 10, async (s) => { n += (await core.run(s)).added.length; });
for (const s of list.filter((x) => x.type === 'gnews')) {
  const r = await core.run(s); n += r.added.length;
  if (r.status === 503 || r.status === 429) { console.log('  ! Google Haberler sınırladı'); break; }
  await new Promise((r2) => setTimeout(r2, 2500));
}
core.scan.end = new Date().toISOString(); core.state.runs = (core.state.runs || 0) + 1;
console.log(`■ ${n} yeni kayıt, akışta toplam ${core.count()}`);
if (!DRY) { await core.extras(true); await core.chores(); core.writeFull(true); await core.notify(); }
process.exit(0);
