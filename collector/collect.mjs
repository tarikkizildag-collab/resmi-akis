#!/usr/bin/env node
// Haber Atlası toplayıcısı: kaynakları tarar, yeni öğeleri bulur, JSON üretir, bildirim yollar.
// Kullanım: node collector/collect.mjs [--fast] [--dry] [--no-notify] [--only=id1,id2]
//   --fast: yalnızca hızlı değişen kaynaklar (sources.json içinde "fast": true); tam tur aralarında ~2-3 dakikada bir çalışır.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FETCHERS, isGenericTitle, enrichPage, COOKIE_RE } from './fetchers.mjs';
import { errMsg } from './http.mjs';
import { hash, makeMatcher, istanbulDay, pool } from './util.mjs';
import { sendNotifications, sendShiftDigest, shiftSlot } from './notify.mjs';
import { syncStatuses } from './status.mjs';
import { fetchOwn, fetchMarkets } from './extras.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PUB = path.join(DATA, 'public');
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry');
const FAST = args.has('--fast');
const NO_NOTIFY = DRY || args.has('--no-notify');
const ONLY = [...args].find((a) => a.startsWith('--only='))?.slice(7).split(',');

const readJSON = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } };
const writeJSON = (p, o, pretty = false) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, pretty ? 1 : 0)); };

const cfg = readJSON(path.join(ROOT, 'config/sources.json'));
const settings = readJSON(path.join(ROOT, 'config/settings.json'));
const accounts = readJSON(path.join(ROOT, 'config/accounts.json'), { groups: [] });
// Panelden eklenen kaynaklar: web/RSS/YouTube/Telegram kaynak listesine, X hesapları hesap takibine eklenir.
const userCfg = readJSON(path.join(ROOT, 'config/user-sources.json'), { sources: [] });
const USER_TYPES = new Set(['linkwatch', 'rss', 'youtube', 'telegram']);
for (const u of userCfg.sources || []) {
  if (!u || !u.id || u.enabled === false) continue;
  if (u.type === 'xaccount' && u.x) {
    let g = accounts.groups.find((x) => x.id === 'eklenen');
    if (!g) accounts.groups.push((g = { id: 'eklenen', name: 'Eklediğim hesaplar', cat: u.cat || 'devlet', pri: 0, accounts: [] }));
    if (!g.accounts.some((a) => a.x?.toLowerCase() === u.x.toLowerCase())) g.accounts.push({ name: u.name || '@' + u.x, x: u.x, cat: u.cat, pri: u.pri ?? 0, fast: !!u.fast, user: true, uid: u.id });
  } else if (USER_TYPES.has(u.type) && /^https?:\/\//.test(u.url || '') && !cfg.sources.some((s) => s.id === u.id)) {
    cfg.sources.push({ id: u.id, name: u.name || new URL(u.url).hostname, type: u.type, url: u.url, cat: u.cat || 'devlet', pri: u.pri ?? 0, include: u.include || undefined, user: true });
  }
}
const catIds = new Set(cfg.categories.map((c) => c.id));
const now = new Date();
const keepMs = (settings.keepHoursInLatest ?? 72) * 3600e3;

const state = readJSON(path.join(DATA, 'state.json'), { v: 1, runs: 0, sources: {} });
const latest = readJSON(path.join(PUB, 'latest.json'), { items: [], trends: {}, health: {} });
const health = latest.health || {};

const urgentMatch = makeMatcher(settings.priority?.urgent);
const importantMatch = makeMatcher(settings.priority?.important);
const BOOSTABLE = new Set(['gnews', 'rss', 'linkwatch', 'kap', 'resmigazete', 'youtube', 'telegram', 'tuik', 'xsyndication']);

const sources = cfg.sources.filter((s) => s.enabled !== false && FETCHERS[s.type] && (!ONLY || ONLY.includes(s.id)) && (!FAST || s.fast));
console.log(`▶ ${sources.length} kaynak taranıyor (${FAST ? 'hızlı tur' : 'tam tur'}${DRY ? ', deneme' : ''})…`);
const urgentSkip = settings.priority?.urgentExclude ? new RegExp(settings.priority.urgentExclude, 'i') : null;

async function runOne(src) {
  const sstate = (state.sources[src.id] ??= { seen: [], baselined: false });
  const t0 = Date.now();
  try {
    const r = await FETCHERS[src.type](src, { settings, sstate, now, accounts });
    return { src, sstate, r, ms: Date.now() - t0 };
  } catch (e) {
    return { src, sstate, err: errMsg(e), ms: Date.now() - t0, status: e.status };
  }
}
// Google Haberler aramaları: aynı IP'den art arda çok sorgu 503 ile sınırlanıyor. Bu yüzden sırayla, aralıklı
// ve dönüşümlü sorulur: ajanslar her turda, diğerleri (belediye, MSB, DMM) üç turda bir; 503 gelirse 20 dk ara verilir.
const isGN = (s) => s.type === 'gnews';
const turn = (state.runs || 0) + 1;
const gnDue = sources.filter(isGN).filter((s, k) => { const every = s.every ?? (s.group === 'ajans' ? 1 : 3); return (turn + k) % every === 0; });
const results = await pool(sources.filter((s) => !isGN(s)), 10, runOne);
state.gnBlockedUntil ||= 0;
if (Date.now() < state.gnBlockedUntil) console.log(`  … Google Haberler ${Math.ceil((state.gnBlockedUntil - Date.now()) / 60000)} dk dinlendiriliyor`);
else for (const [k, src] of gnDue.entries()) {
  if (k) await new Promise((r) => setTimeout(r, 2500));
  const res = await runOne(src);
  results.push(res);
  if (res.status === 503 || res.status === 429) { state.gnBlockedUntil = Date.now() + 20 * 60e3; console.log('  ! Google Haberler sınırladı; 20 dk ara'); break; }
}

let enrichBudget = 25;
const fresh = [];
const trends = { ...(latest.trends || {}) };
for (const { src, sstate, r, err, ms } of results) {
  const h = (health[src.id] ??= {});
  Object.assign(h, { at: now.toISOString(), ms, name: src.name });
  if (err) {
    Object.assign(h, { ok: false, err, fails: (h.fails || 0) + 1 });
    console.log(`  ✗ ${src.id.padEnd(16)} ${err}`);
    continue;
  }
  const items = r.items || [];
  if (r.trends) trends[src.id] = r.trends;
  const seen = new Set(sstate.seen);
  let newOnes = items.filter((i) => i.key && !seen.has(i.key));
  let note = '';
  if (src.type !== 'linkwatch' && !sstate.baselined && items.length) {
    // İlk başarılı taramada tarihsiz öğeler "şimdi" gibi görünmesin diye sessizce kayda alınır
    const undated = newOnes.filter((i) => !i.t).length;
    newOnes = newOnes.filter((i) => i.t);
    sstate.baselined = true;
    if (undated) note = `İlk tarama: ${undated} tarihsiz öğe kayda alındı`;
  }
  if (src.type === 'linkwatch') {
    if (!sstate.baselined) {
      note = `İlk tarama: ${items.length} bağlantı kayda alındı, bundan sonraki yeniler akışa düşecek`;
      newOnes = [];
      if (items.length) sstate.baselined = true;
    } else if (newOnes.length > (settings.linkwatch?.burstLimit ?? 25)) {
      note = `Sayfa düzeni değişmiş olabilir: ${newOnes.length} yeni bağlantı sessizce kayda alındı`;
      newOnes = [];
    }
  }
  // Çok eski tarihli öğeleri akışa sokma
  newOnes = newOnes.filter((i) => !i.t || now - i.t < keepMs);
  // "BASIN AÇIKLAMASI" gibi genel başlıkları sayfanın kendisinden zenginleştir (kaynak başına en çok 5, toplamda 25)
  if (src.type === 'linkwatch' && src.enrich !== false) {
    for (const i of newOnes.filter((x) => isGenericTitle(x.title)).slice(0, 5)) {
      if (enrichBudget-- <= 0) break;
      try { const e = await enrichPage(i.url, i.title); if (e) { i.title = e.title; if (e.summary && !i.summary) i.summary = e.summary; } } catch { /* başlık olduğu gibi kalır */ }
    }
  }
  sstate.seen = [...new Set([...items.map((i) => i.key), ...sstate.seen])].slice(0, Math.max(settings.linkwatch?.maxSeenPerSource ?? 800, items.length + 200));
  if (!items.length && src.type === 'linkwatch') note = note || 'Sayfada uygun bağlantı bulunamadı (seçici ayarı gerekebilir)';
  Object.assign(h, { ok: true, err: null, fails: 0, lastOk: now.toISOString(), n: items.length, new: newOnes.length, note: note || null });
  if (newOnes.length) h.lastNew = now.toISOString();
  console.log(`  ✓ ${src.id.padEnd(16)} ${String(items.length).padStart(3)} öğe, ${newOnes.length} yeni ${note ? '· ' + note : ''} (${ms} ms)`);

  for (const i of newOnes) {
    let p = i.pri ?? src.pri ?? 0;
    const text = `${i.title} ${i.summary || ''}`;
    // Ajans akışları gibi yoğun kaynaklarda (boost: false) anahtar kelime yükseltmesi yapılmaz; yalnızca
    // başlıkta "son dakika / flaş / breaking" gibi işaret varsa "önemli" olur. Böylece acil sekmesi ve bildirimler dolmaz.
    if (src.breaking && new RegExp(src.breaking, 'iu').test(i.title)) p = Math.max(p, 1);
    else if (BOOSTABLE.has(src.type) && src.boost !== false && !i.low) {
      if (urgentMatch(i.title)) p = urgentSkip?.test(i.title) ? Math.max(p, 1) : 2;
      else if (importantMatch(text)) p = Math.max(p, 1);
    }
    if (src.cat === 'trend') p = Math.min(p, 1); // yükselen arama tek başına "acil" değildir
    const f = now.toISOString();
    const tValid = i.t && !isNaN(i.t) && i.t <= new Date(now.getTime() + 5 * 60e3) && now - i.t < keepMs;
    fresh.push({
      id: `${src.id}:${hash(i.key)}`,
      s: src.id,
      c: catIds.has(i.cat) ? i.cat : src.cat,
      p: Math.min(2, Math.max(0, p)),
      title: i.title,
      url: i.url || src.url,
      sum: i.summary || undefined,
      t: i.t && !isNaN(i.t) ? i.t.toISOString() : undefined,
      f,
      ts: tValid ? i.t.toISOString() : f,
      tags: i.tags?.length ? i.tags : undefined,
      low: i.low || undefined,
      m: i.meta || undefined,
    });
  }
}

// Birleştir
const known = new Set(latest.items.map((i) => i.id));
const added = fresh.filter((i) => !known.has(i.id));
// Ajanslar günde yüzlerce kayıt üretiyor; resmî kayıtları listeden itmesin diye daha kısa süre tutulur.
const SRCMAP = Object.fromEntries(cfg.sources.map((s) => [s.id, s]));
const keepFor = (i) => (settings.keepHoursByGroup?.[SRCMAP[i.s]?.group] ?? settings.keepHoursInLatest ?? 72) * 3600e3;
const pubOk = (i) => { const s = SRCMAP[i.s]; return !s?.sourceInclude || !i.sum || new RegExp(s.sourceInclude, 'i').test(i.sum); };
const merged = [...added, ...latest.items]
  .filter((i) => now - new Date(i.ts) < keepFor(i) && pubOk(i))
  .sort((a, b) => b.ts.localeCompare(a.ts))
  .slice(0, settings.maxItemsInLatest ?? 4000);
for (const i of merged) if (i.p === 2 && (i.c === 'trend' || urgentSkip?.test(i.title) || (SRCMAP[i.s] && (SRCMAP[i.s].pri || 0) < 2 && !urgentMatch(i.title)))) i.p = 1; // eski kayıtlarda gereksiz "acil"
// Başlığına çerez uyarısı karışmış eski kayıtları sayfasından yeniden oku
for (const i of merged.filter((x) => / — /.test(x.title) && /[çc]erez|cookie/i.test(x.title)).slice(0, 8)) {
  const base = i.title.split(' — ')[0];
  try { const e = await enrichPage(i.url, base); i.title = e?.title || base; i.sum = e?.summary || ''; } catch { i.title = base; }
  if (COOKIE_RE.test(i.sum || '')) i.sum = '';
}
for (const i of merged) { const b = SRCMAP[i.s]?.breaking; if (b && i.p === 1 && !new RegExp(b, 'iu').test(i.title)) i.p = 0; }
// Eski kayıtlarda başlığa yapışık kalan saat ("09:41Yılbaşı…") temizlenir
for (const i of merged) i.title = i.title.replace(/^([01]?\d|2[0-3]):[0-5]\d(?=[\p{L}"'“‘])/u, '');

console.log(`■ ${added.length} yeni öğe · akışta toplam ${merged.length}`);

if (!DRY) {
  // Arşiv: gün bazında (İstanbul saatiyle)
  const byDay = {};
  for (const i of added) (byDay[istanbulDay(new Date(i.ts))] ??= []).push(i);
  const idxPath = path.join(PUB, 'archive/index.json');
  const index = readJSON(idxPath, { days: {} });
  for (const [day, list] of Object.entries(byDay)) {
    const p = path.join(PUB, `archive/${day}.json`);
    const cur = readJSON(p, { day, items: [] });
    const ids = new Set(cur.items.map((x) => x.id));
    cur.items = [...list.filter((x) => !ids.has(x.id)), ...cur.items].sort((a, b) => b.ts.localeCompare(a.ts));
    writeJSON(p, cur);
    index.days[day] = cur.items.length;
  }
  const cutoff = istanbulDay(new Date(now - (settings.archiveDays ?? 60) * 86400e3));
  for (const day of Object.keys(index.days)) {
    if (day < cutoff) { delete index.days[day]; fs.rmSync(path.join(PUB, `archive/${day}.json`), { force: true }); }
  }
  writeJSON(idxPath, index);

  const markets = await fetchMarkets(readJSON(path.join(PUB, 'live.json'), {}).markets);
  const ownPath = path.join(PUB, 'own.json');
  const own = settings.ownSites?.length ? await fetchOwn(settings.ownSites, readJSON(ownPath, {}), now) : null;
  if (own) writeJSON(ownPath, own);
  writeJSON(path.join(PUB, 'latest.json'), { generated: now.toISOString(), items: merged, trends, health, markets });
  // Panelin sık okuduğu küçük dosya: son saatlerde ilk kez görülenler. Panel büyük listeyi yalnızca açılışta indirir.
  const liveSince = new Date(now - 4 * 3600e3).toISOString();
  writeJSON(path.join(PUB, 'live.json'), { generated: now.toISOString(), since: liveSince, items: merged.filter((i) => i.f >= liveSince).slice(0, 600), trends, health, markets });
  writeJSON(path.join(PUB, 'meta.json'), { generated: now.toISOString(), count: merged.length, added: added.length, top: merged[0]?.id || null, lane: FAST ? 'fast' : 'full' });
  writeJSON(path.join(PUB, 'config.json'), {
    siteTitle: settings.siteTitle,
    categories: cfg.categories,
    sources: cfg.sources.map(({ id, name, type, url, cat, pri, enabled, note, user, group }) => ({ id, name, type, url, cat, pri, enabled: enabled !== false, note, user: user || undefined, group: group || undefined })),
    team: settings.team || [],
    accounts: accounts.groups || [],
    workflow: 'collect.yml',
    keepHours: settings.keepHoursInLatest ?? 72,
    ownSites: (settings.ownSites || []).map(({ id, name, short, lang, home }) => ({ id, name, short, lang, home })),
    repo: process.env.GITHUB_REPOSITORY || null,
  }, true);

  // Haber ajandası: hazır takvim + panelden eklenenler (son 3 günden eskiler gönderilmez)
  const cal = readJSON(path.join(ROOT, 'config/calendar.json'), { events: [], weekly: [] });
  const calU = readJSON(path.join(ROOT, 'config/calendar-user.json'), { events: [] });
  const calFrom = istanbulDay(new Date(now - 3 * 86400e3));
  writeJSON(path.join(PUB, 'calendar.json'), { events: [...cal.events, ...(calU.events || []).map((e) => ({ ...e, user: true }))].filter((e) => e.d >= calFrom), weekly: cal.weekly || [] });

  const firstRun = !state.runs;
  if (!FAST) state.runs = (state.runs || 0) + 1;
  state.lastRun = now.toISOString();
  if (!NO_NOTIFY && !firstRun && added.length) {
    try { await sendNotifications(added, { settings, sources: cfg.sources }); } catch (e) { console.log('  ! bildirim hatası:', errMsg(e)); }
  } else if (firstRun) console.log('  (ilk çalışma: bildirim gönderilmedi)');
  // Vardiya devir özeti (Telegram kuruluysa): vardiya değiştiğinde bir kez
  const slot = shiftSlot(now).id;
  if (state.lastDigest && state.lastDigest !== slot && !NO_NOTIFY) {
    try { if (await sendShiftDigest(merged, { settings, sources: cfg.sources })) console.log('  ✉ vardiya özeti gönderildi'); } catch (e) { console.log('  ! vardiya özeti:', errMsg(e)); }
  }
  state.lastDigest = slot;
  if (process.env.RA_MASA_KODU) {
    try { const r = await syncStatuses(PUB, process.env.RA_MASA_KODU); console.log(`  ⚑ ekip durumları: ${r.total} kayıt (${r.merged} güncellendi)`); }
    catch (e) { console.log('  ! ekip durumları alınamadı:', errMsg(e)); }
  }
  writeJSON(path.join(DATA, 'state.json'), state);
}
