// Toplayıcının çekirdeği: durumu bellekte tutar, kaynakları tek tek tarar, sonucu akışa katar, şifreli dosyaları yazar.
// loop.mjs (sürekli çalışan iş) ve collect.mjs (tek seferlik tur) bunu kullanır.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FETCHERS, isGenericTitle, enrichPage, COOKIE_RE } from './fetchers.mjs';
import { errMsg } from './http.mjs';
import { hash, makeMatcher, istanbulDay } from './util.mjs';
import { sendNotifications, sendShiftDigest, shiftSlot } from './notify.mjs';
import { syncStatuses } from './status.mjs';
import { fetchOwn, fetchMarkets } from './extras.mjs';
import { openVault } from './vault.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readPlain = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } };
const USER_TYPES = new Set(['linkwatch', 'rss', 'youtube', 'telegram']);
const BOOSTABLE = new Set(['gnews', 'rss', 'linkwatch', 'kap', 'resmigazete', 'youtube', 'telegram', 'tuik', 'xsyndication']);
const LIVE_MS = 60 * 60e3; // live.enc: son bir saatte ilk kez görülenler

export async function createCore({ dry = false, noNotify = dry } = {}) {
  const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
  const PUB = path.join(DATA, 'public');
  const conf = (f, fb) => readPlain(path.join(ROOT, 'config', f), fb);
  const cfg = conf('sources.json'), settings = conf('settings.json'), accounts = conf('accounts.json', { groups: [] });

  // Panelden eklenen kaynaklar: web/RSS/YouTube/Telegram kaynak listesine, X hesapları hesap takibine eklenir.
  for (const u of conf('user-sources.json', { sources: [] }).sources || []) {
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
  const SRC = Object.fromEntries(cfg.sources.map((s) => [s.id, s]));
  const keepMs = (settings.keepHoursInLatest ?? 72) * 3600e3;

  const vault = await openVault(DATA, conf('users.json', null));
  // Şifreli dosya varsa onu, yoksa (ilk geçiş) eski düz dosyayı oku
  const load = (rel, fb) => vault.read(path.join(DATA, rel + '.enc'), null) ?? readPlain(path.join(DATA, rel + '.json'), fb);
  const save = (rel, o) => { vault.write(path.join(DATA, rel + '.enc'), o); fs.rmSync(path.join(DATA, rel + '.json'), { force: true }); };

  const state = load('state', { v: 1, runs: 0, sources: {} });
  const latest = load('public/latest', { items: [], trends: {}, health: {} });
  // Önceki iş tam kaydı yazamadan bittiyse aradaki kayıtlar live dosyasındadır
  const lastLive = load('public/live', { items: [] });
  const health = { ...(latest.health || {}), ...(lastLive.health || {}) };
  const trends = { ...(latest.trends || {}), ...(lastLive.trends || {}) };
  let markets = lastLive.markets || latest.markets || {};
  let own = load('public/own', null);
  const firstRun = !state.runs;

  const urgentMatch = makeMatcher(settings.priority?.urgent), importantMatch = makeMatcher(settings.priority?.important);
  const urgentSkip = settings.priority?.urgentExclude ? new RegExp(settings.priority.urgentExclude, 'i') : null;
  // Ajanslar günde yüzlerce kayıt üretiyor; resmî kayıtları listeden itmesin diye daha kısa süre tutulur.
  const keepFor = (i) => (settings.keepHoursByGroup?.[SRC[i.s]?.group] ?? settings.keepHoursInLatest ?? 72) * 3600e3;
  const pubOk = (i) => { const s = SRC[i.s]; return !s?.sourceInclude || !i.sum || new RegExp(s.sourceInclude, 'i').test(i.sum); };

  let items = [];
  const known = new Set();
  for (const i of [...(lastLive.items || []), ...latest.items]) if (!known.has(i.id)) { known.add(i.id); items.push(i); }
  const prune = () => {
    const now = Date.now();
    items = items.filter((i) => now - new Date(i.ts) < keepFor(i) && pubOk(i)).sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, settings.maxItemsInLatest ?? 4000);
  };
  prune();
  // Eski kayıtların bakımı: gereksiz "acil", çerez uyarısı karışmış başlık, başlığa yapışık saat
  for (const i of items) if (i.p === 2 && (i.c === 'trend' || urgentSkip?.test(i.title) || (SRC[i.s] && (SRC[i.s].pri || 0) < 2 && !urgentMatch(i.title)))) i.p = 1;
  for (const i of items) { const b = SRC[i.s]?.breaking; if (b && i.p === 1 && !new RegExp(b, 'iu').test(i.title)) i.p = 0; }
  for (const i of items) i.title = i.title.replace(/^([01]?\d|2[0-3]):[0-5]\d(?=[\p{L}"'“‘])/u, '');
  for (const i of items) if (/ — /.test(i.title) && /[çc]erez|cookie/i.test(i.title)) i.title = i.title.split(' — ')[0];

  const sources = cfg.sources.filter((s) => s.enabled !== false && FETCHERS[s.type]);
  let unsaved = [...(lastLive.items || [])].filter((i) => i.f > (latest.generated || '')); // arşive henüz yazılmamış kayıtlar
  let toNotify = [];
  const scan = { start: null, end: null };

  // ---- tek kaynağı tara ve akışa kat; yeni kayıtları döndürür
  async function run(src) {
    const sstate = (state.sources[src.id] ??= { seen: [], baselined: false });
    const h = (health[src.id] ??= {});
    const now = new Date(), t0 = Date.now();
    let r;
    try { r = await FETCHERS[src.type](src, { settings, sstate, now, accounts }); }
    catch (e) {
      Object.assign(h, { at: now.toISOString(), ms: Date.now() - t0, name: src.name, ok: false, err: errMsg(e), fails: (h.fails || 0) + 1 });
      console.log(`  ✗ ${src.id.padEnd(16)} ${h.err}`);
      return { added: [], status: e.status };
    }
    const ms = Date.now() - t0;
    const got = r.items || [];
    if (r.trends) trends[src.id] = r.trends;
    const seen = new Set(sstate.seen);
    let news = got.filter((i) => i.key && !seen.has(i.key)), note = '';
    if (src.type !== 'linkwatch' && !sstate.baselined && got.length) {
      // İlk başarılı taramada tarihsiz öğeler "şimdi" gibi görünmesin diye sessizce kayda alınır
      const undated = news.filter((i) => !i.t).length;
      news = news.filter((i) => i.t); sstate.baselined = true;
      if (undated) note = `İlk tarama: ${undated} tarihsiz öğe kayda alındı`;
    }
    if (src.type === 'linkwatch') {
      if (!sstate.baselined) {
        note = `İlk tarama: ${got.length} bağlantı kayda alındı, bundan sonraki yeniler akışa düşecek`;
        news = []; if (got.length) sstate.baselined = true;
      } else if (news.length > (settings.linkwatch?.burstLimit ?? 25)) {
        note = `Sayfa düzeni değişmiş olabilir: ${news.length} yeni bağlantı sessizce kayda alındı`; news = [];
      }
    }
    news = news.filter((i) => !i.t || now - i.t < keepMs); // çok eski tarihli öğeleri akışa sokma
    // "BASIN AÇIKLAMASI" gibi genel başlıkları sayfanın kendisinden tamamla (turda en çok 5)
    if (src.type === 'linkwatch' && src.enrich !== false) await Promise.all(news.filter((x) => isGenericTitle(x.title)).slice(0, 5).map(async (i) => {
      try { const e = await enrichPage(i.url, i.title); if (e) { i.title = e.title; if (e.summary && !i.summary) i.summary = e.summary; } } catch { /* başlık olduğu gibi kalır */ }
    }));
    sstate.seen = [...new Set([...got.map((i) => i.key), ...sstate.seen])].slice(0, Math.max(settings.linkwatch?.maxSeenPerSource ?? 800, got.length + 200));
    if (!got.length && src.type === 'linkwatch') note = note || 'Sayfada uygun bağlantı bulunamadı (seçici ayarı gerekebilir)';
    const f = new Date().toISOString();
    Object.assign(h, { at: f, ms, name: src.name, ok: true, err: null, fails: 0, lastOk: f, n: got.length, new: news.length, note: note || null });
    if (news.length) h.lastNew = f;

    const added = [];
    for (const i of news) {
      let p = i.pri ?? src.pri ?? 0;
      // Ajans akışları gibi yoğun kaynaklarda (boost: false) anahtar kelime yükseltmesi yapılmaz; yalnızca
      // başlıkta "son dakika / flaş / breaking" gibi işaret varsa "önemli" olur. Böylece acil sekmesi ve bildirimler dolmaz.
      if (src.breaking && new RegExp(src.breaking, 'iu').test(i.title)) p = Math.max(p, 1);
      else if (BOOSTABLE.has(src.type) && src.boost !== false && !i.low) {
        if (urgentMatch(i.title)) p = urgentSkip?.test(i.title) ? Math.max(p, 1) : 2;
        else if (importantMatch(`${i.title} ${i.summary || ''}`)) p = Math.max(p, 1);
      }
      if (src.cat === 'trend') p = Math.min(p, 1); // yükselen arama tek başına "acil" değildir
      const dated = i.t && !isNaN(i.t), tValid = dated && i.t <= new Date(now.getTime() + 5 * 60e3) && now - i.t < keepMs;
      const it = {
        id: `${src.id}:${hash(i.key)}`, s: src.id, c: catIds.has(i.cat) ? i.cat : src.cat, p: Math.min(2, Math.max(0, p)),
        title: i.title, url: i.url || src.url, sum: COOKIE_RE.test((i.summary || '').slice(0, 200)) ? undefined : i.summary || undefined,
        t: dated ? i.t.toISOString() : undefined, f, ts: tValid ? i.t.toISOString() : f,
        tags: i.tags?.length ? i.tags : undefined, low: i.low || undefined, m: i.meta || undefined,
      };
      if (known.has(it.id) || !pubOk(it)) continue;
      known.add(it.id); added.push(it);
    }
    if (added.length || note) console.log(`  ✓ ${src.id.padEnd(16)} ${String(got.length).padStart(3)} öğe, ${added.length} yeni ${note ? '· ' + note : ''} (${ms} ms)`);
    items.push(...added); unsaved.push(...added); toNotify.push(...added);
    return { added };
  }

  const head = (now) => ({ generated: now.toISOString(), scan: { ...scan } });
  // ---- küçük dosya: her yeni kayıtta yazılır, paneller bunu okur
  function writeLive() {
    const now = new Date(), since = new Date(now - LIVE_MS).toISOString();
    prune();
    vault.write(path.join(PUB, 'live.enc'), { ...head(now), since, items: items.filter((i) => i.f >= since), trends, health, markets });
    vault.write(path.join(PUB, 'meta.enc'), { ...head(now), count: items.length });
  }
  // ---- tam kayıt: 10 dakikada bir ve iş biterken
  let stateAt = 0;
  function writeFull(closing = false) {
    const now = new Date();
    prune();
    // Arşiv: gün bazında (İstanbul saatiyle)
    const index = load('public/archive/index', { days: {} }), byDay = {};
    for (const i of unsaved) (byDay[istanbulDay(new Date(i.ts))] ??= []).push(i);
    for (const [day, list] of Object.entries(byDay)) {
      const cur = load(`public/archive/${day}`, { day, items: [] }), ids = new Set(cur.items.map((x) => x.id));
      cur.items = [...list.filter((x) => !ids.has(x.id)), ...cur.items].sort((a, b) => b.ts.localeCompare(a.ts));
      save(`public/archive/${day}`, cur); index.days[day] = cur.items.length;
    }
    unsaved = [];
    const cutoff = istanbulDay(new Date(now - (settings.archiveDays ?? 60) * 86400e3));
    for (const day of Object.keys(index.days)) if (day < cutoff) { delete index.days[day]; for (const x of ['enc', 'json']) fs.rmSync(path.join(PUB, `archive/${day}.${x}`), { force: true }); }
    save('public/archive/index', index);
    if (own) save('public/own', own);
    save('public/latest', { ...head(now), items, trends, health, markets });
    save('public/config', {
      siteTitle: settings.siteTitle, categories: cfg.categories,
      sources: cfg.sources.map(({ id, name, type, url, cat, pri, enabled, note, user, group, turbo, fast }) => ({ id, name, type, url, cat, pri, enabled: enabled !== false, note, user: user || undefined, group: group || undefined, lane: turbo ? 'turbo' : fast ? 'fast' : undefined })),
      team: settings.team || [], accounts: accounts.groups || [], workflow: 'collect.yml', keepHours: settings.keepHoursInLatest ?? 72,
      ownSites: (settings.ownSites || []).map(({ id, name, short, lang, home }) => ({ id, name, short, lang, home })),
      repo: process.env.GITHUB_REPOSITORY || null, masa: process.env.RA_MASA_KODU || vault.masa, nameKey: vault.nameKey,
    });
    // Haber ajandası: hazır takvim + panelden eklenenler (son 3 günden eskiler gönderilmez)
    const cal = conf('calendar.json', { events: [], weekly: [] }), calU = conf('calendar-user.json', { events: [] }), from = istanbulDay(new Date(now - 3 * 86400e3));
    save('public/calendar', { events: [...cal.events, ...(calU.events || []).map((e) => ({ ...e, user: true }))].filter((e) => e.d >= from), weekly: cal.weekly || [] });
    // Eski düzenden kalan düz dosyalar yayında kalmasın
    for (const f of ['public/latest.json', 'public/live.json', 'public/meta.json', 'public/config.json', 'public/own.json', 'public/calendar.json', 'state.json']) fs.rmSync(path.join(DATA, f), { force: true });
    for (const f of fs.existsSync(path.join(PUB, 'archive')) ? fs.readdirSync(path.join(PUB, 'archive')) : []) if (f.endsWith('.json')) { const rel = `public/archive/${f.slice(0, -5)}`; const o = readPlain(path.join(DATA, rel + '.json'), null); if (o && !fs.existsSync(path.join(DATA, rel + '.enc'))) save(rel, o); else fs.rmSync(path.join(DATA, rel + '.json'), { force: true }); }
    state.lastRun = now.toISOString();
    if (closing || now - stateAt > 28 * 60e3) { save('state', state); stateAt = +now; } // büyük dosya; arada bir yazılması yeter
    writeLive();
  }

  async function notify() {
    const list = toNotify; toNotify = [];
    if (noNotify || firstRun || !list.length) return;
    try { await sendNotifications(list, { settings, sources: cfg.sources }); } catch (e) { console.log('  ! bildirim hatası:', errMsg(e)); }
  }
  // Vardiya devir özeti ve ekip durumları (tam kayıttan önce)
  async function chores() {
    const slot = shiftSlot(new Date()).id;
    if (state.lastDigest && state.lastDigest !== slot && !noNotify) {
      try { if (await sendShiftDigest(items, { settings, sources: cfg.sources })) console.log('  ✉ vardiya özeti gönderildi'); } catch (e) { console.log('  ! vardiya özeti:', errMsg(e)); }
    }
    state.lastDigest = slot;
    if (!dry) try { const r = await syncStatuses(PUB, process.env.RA_MASA_KODU || vault.masa); console.log(`  ⚑ ekip durumları: ${r.total} kayıt (${r.merged} güncellendi)`); } catch (e) { console.log('  ! ekip durumları alınamadı:', errMsg(e)); }
  }
  async function extras(withOwn = true) {
    const [m, o] = await Promise.all([fetchMarkets(markets), withOwn && settings.ownSites?.length ? fetchOwn(settings.ownSites, own || {}, new Date()) : null]);
    markets = m; if (o) own = o;
  }
  const writeOwn = () => { if (own) save('public/own', own); };

  return { DATA, settings, sources, health, state, scan, masa: process.env.RA_MASA_KODU || vault.masa, run, extras, chores, notify, writeLive, writeFull, writeOwn, count: () => items.length, pendingHot: () => toNotify.some((i) => i.p >= 1) };
}
