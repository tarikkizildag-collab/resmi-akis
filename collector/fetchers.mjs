// Kaynak türlerine göre veri çekiciler. Her biri { items: [...], trends? } döndürür.
// Öğe: { key, title, url, t?: Date, summary?, pri?, cat?, tags?, low?, meta? }
import * as cheerio from 'cheerio';
import { fetchText, fetchJSON, fetchRaw } from './http.mjs';
import { clean, parseDate, stripDates, truncate, norm, makeMatcher, istanbulDay, PLATES } from './util.mjs';

const DEFAULT_EXCLUDE = /(\/|^)(iletisim|hakkimizda|hakkinda|kvkk|kisisel-veri|cerez|gizlilik|sitemap|site-haritasi|login|giris|uye-ol|arama|search|rss|erisilebilirlik|kullanim-kosul|tarihce|misyon|vizyon|organizasyon|teskilat|yonetim|kurumsal|bilgi-edinme|e-devlet|sss|ihale|ihaleler|insan-kaynaklari|kariyer)(\/|$|\?|\.)|\.(jpe?g|png|gif|svg|css|js|zip|rar|docx?|xlsx?)$/i;

function textOf($, el) {
  const $el = $(el);
  $el.find('br, p, div, span, time, h1, h2, h3, h4, h5, li').after(' '); // bitişik kutulardaki metinler birbirine yapışmasın
  return clean($el.text()) || clean($el.attr('title')) || clean($el.find('img').attr('alt'));
}

// Bağlantı metinlerindeki "Detay için tıklayınız", "Devamını oku" gibi ekleri atar; yalnızca "… dosyasını indir" olan bağlantıları eler.
const TAIL_RE = /[\s.:,-]*(detay(lar)?(ı)? [iİ]ç[iİ]n tıklay[ıi]n(ız)?|detaylar [iİ]ç[iİ]n|devamını oku(mak [iİ]ç[iİ]n tıklay[ıi]n(ız)?)?|devamı [iİ]ç[iİ]n tıklay[ıi]n(ız)?|haberin devamı|devamı|tıklay[ıi]n(ız)?|ayrıntılar [iİ]ç[iİ]n tıklay[ıi]n(ız)?)[\s.!…]*$/i;
const JUNK_RE = /^((\S+\s+){0,4}(dosyas[ıi]n[ıi]|belgesini|formunu)\s+)?(indir|indirin|indirmek [iİ]ç[iİ]n tıklay[ıi]n(ız)?)[\s.!]*$/i;
function tidyTitle(t = '') {
  const low = t.toLocaleLowerCase('tr-TR'); // BÜYÜK HARFLİ "TIKLAYINIZ" da yakalansın
  const m = low.length === t.length ? low.match(TAIL_RE) : null;
  const x = (m ? t.slice(0, m.index) : t).trim();
  return JUNK_RE.test(x.toLocaleLowerCase('tr-TR')) ? '' : x;
}

function htmlToText(s = '') {
  if (!s) return '';
  if (!/[<&]/.test(s)) return clean(s);
  return clean(cheerio.load(`<div>${s}</div>`)('div').text());
}

// ---------------------------------------------------------------- linkwatch
export async function linkwatch(src, ctx) {
  const { text, url: finalUrl } = await fetchText(src.url, { charset: src.charset });
  const $ = cheerio.load(text);
  const base = new URL(finalUrl);
  const baseHost = base.hostname.replace(/^www\./, '');
  const inc = src.include ? new RegExp(src.include, 'i') : null;
  const exc = src.exclude ? new RegExp(src.exclude, 'i') : DEFAULT_EXCLUDE;
  const minLen = src.minLen ?? ctx.settings.linkwatch?.minTextLength ?? 20;
  const found = new Map();
  $('a[href]').each((_, a) => {
    const href = ($(a).attr('href') || '').trim();
    if (!href || /^(javascript:|mailto:|tel:|#)/i.test(href)) return;
    let u;
    try { u = new URL(href, base); } catch { return; }
    u.hash = '';
    const host = u.hostname.replace(/^www\./, '');
    if (host !== baseHost && !(src.allowHosts || []).includes(host)) return;
    const path = u.pathname + u.search;
    if (path === '/' || path === base.pathname) return;
    if (inc && !inc.test(decodeURIComponent(path))) return;
    if (!inc && exc.test(decodeURIComponent(path))) return;
    if (!inc && $(a).closest('nav, header, footer, .menu, .navbar, .dropdown-menu, .breadcrumb, [role=navigation]').length) return;
    let t = textOf($, a);
    if (t.length < minLen) return;
    // Tarih: bağlantı metninde ya da yakın kapsayıcıda
    let d = parseDate(t.match(/\d{1,2}[./]\d{1,2}[./]\d{4}|\d{1,2}\s+(?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+\d{4}/i)?.[0]);
    if (!d) {
      const near = clean($(a).parent().text()).slice(0, 300);
      d = parseDate(near.match(/\d{1,2}[./]\d{1,2}[./]\d{4}|\d{1,2}\s+(?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+\d{4}/i)?.[0]);
    }
    const hm = t.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?=\p{Lu}|["“'‘\d])/u);
    if (hm) {
      t = t.slice(hm[0].length).trim();
      if (!d) {
        const now = new Date(); const ist = new Date(now.getTime() + 3 * 3600e3);
        d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), +hm[1] - 3, +hm[2]));
        if (d - now > 10 * 60e3) d = new Date(d.getTime() - 86400e3);
      }
    }
    const title = tidyTitle(stripDates(t));
    if (!title || title.length < Math.min(minLen, 12)) return;
    const key = u.href;
    const prev = found.get(key);
    if (!prev || title.length > prev.title.length) found.set(key, { key, title: truncate(title, 300), url: u.href, t: d });
  });
  return { items: [...found.values()] };
}

// ---------------------------------------------------------------- rss / atom
export async function rss(src) {
  if (src.urls?.length) {
    // Aynı kaynağın birden çok akışı: biri eski kopya verse de diğerinde yenisi görünebilir
    const rs = await Promise.allSettled([src.url, ...src.urls].map((url) => rss({ ...src, url, urls: null })));
    const ok = rs.filter((r) => r.status === 'fulfilled');
    if (!ok.length) throw rs[0].reason;
    const seen = new Set();
    return { items: ok.flatMap((r) => r.value.items).filter((i) => !seen.has(i.key) && seen.add(i.key)) };
  }
  const { text, url: finalUrl } = await fetchText(src.url, { charset: src.charset });
  const $ = cheerio.load(text, { xmlMode: true });
  const items = [];
  $('item, entry').each((_, el) => {
    const $e = $(el);
    const title = htmlToText($e.children('title').first().text());
    let link = $e.children('link[rel=alternate]').attr('href') || $e.children('link').attr('href') || clean($e.children('link').first().text());
    const guid = clean($e.children('guid, id').first().text());
    if (!link && /^https?:/.test(guid)) link = guid;
    try { link = new URL(link, finalUrl).href; } catch { /* boş bırak */ }
    const dateStr = $e.children('pubDate, published, updated, dc\\:date, date').first().text();
    const desc = htmlToText($e.children('description, summary, content, content\\:encoded, media\\:group').first().text());
    if (!title && !desc) return;
    items.push({ key: guid || link || title, title: truncate(title || desc, 300), url: link, t: parseDate(dateStr), summary: desc && desc !== title ? truncate(desc, 280) : '' });
  });
  return { items };
}

// ---------------------------------------------------------------- Google Haberler araması (ücretsiz RSS)
// Kendi RSS'i olmayan ajanslar (Reuters, İHA, AFP) için. Başlıktaki " - Yayıncı" eki atılır,
// aynı başlığın farklı sitelerdeki kopyaları tekilleştirilir; sourceInclude ile yayıncı süzülebilir.
export async function gnews(src) {
  const { text } = await fetchText(src.url, { tries: 1 }); // Google sık istekte 503 verir; tekrar denemek durumu kötüleştirir
  const $ = cheerio.load(text, { xmlMode: true });
  const srcInc = src.sourceInclude ? new RegExp(src.sourceInclude, 'i') : null;
  const titleInc = src.include ? new RegExp(src.include, 'i') : null;
  const titleExc = src.exclude ? new RegExp(src.exclude, 'i') : null;
  const seen = new Set();
  const items = [];
  $('item').each((_, el) => {
    const $e = $(el);
    const publisher = clean($e.children('source').first().text());
    if (srcInc && !srcInc.test(publisher)) return;
    let title = htmlToText($e.children('title').first().text());
    const pubRe = publisher ? new RegExp(`\\s*[-–—|·]?\\s*${publisher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') : null;
    if (pubRe && pubRe.test(title)) title = title.replace(pubRe, '').trim();
    else if (!publisher && src.stripSuffix !== false) title = title.replace(/\s+-\s+[^-]{2,40}$/, '').trim();
    if (!title || !/\s/.test(title) || (titleInc && !titleInc.test(title)) || (titleExc && titleExc.test(title))) return;
    const k = norm(title).slice(0, 90);
    if (seen.has(k)) return;
    seen.add(k);
    const link = clean($e.children('link').first().text());
    items.push({ key: src.keyByTitle ? 't:' + k : clean($e.children('guid').first().text()) || link, title: truncate(title, 300), url: link, t: parseDate($e.children('pubDate').first().text()), summary: publisher && src.showPublisher ? publisher : '' });
  });
  return { items: items.slice(0, src.max ?? 60) };
}

// ---------------------------------------------------------------- youtube (ücretsiz RSS)
export async function youtube(src, ctx) {
  let id = (src.url.match(/channel\/(UC[\w-]{22})/) || [])[1] || ctx.sstate.channelId;
  if (!id) {
    const { text } = await fetchText(src.url);
    id = (text.match(/"externalId":"(UC[\w-]{22})"/) || text.match(/channel_id=(UC[\w-]{22})/) || [])[1];
    if (!id) throw new Error('Kanal kimliği bulunamadı');
    ctx.sstate.channelId = id;
  }
  return rss({ ...src, url: `https://www.youtube.com/feeds/videos.xml?channel_id=${id}` });
}

// ---------------------------------------------------------------- telegram (herkese açık kanal önizlemesi)
export async function telegram(src) {
  const url = src.url.replace('t.me/', 't.me/s/').replace('/s/s/', '/s/');
  const { text } = await fetchText(url);
  const $ = cheerio.load(text);
  const items = [];
  $('.tgme_widget_message').each((_, el) => {
    const post = $(el).attr('data-post');
    const body = clean($(el).find('.tgme_widget_message_text').first().text());
    if (!post || !body) return;
    items.push({ key: post, title: truncate(body, 200), url: `https://t.me/${post}`, t: parseDate($(el).find('time[datetime]').attr('datetime')), summary: body.length > 200 ? truncate(body, 400) : '' });
  });
  return { items };
}

// ---------------------------------------------------------------- KAP
export async function kap(src, ctx) {
  const cfg = ctx.settings.kap || {};
  const now = new Date();
  const days = [istanbulDay(now)];
  if (new Date(now.getTime() + 3 * 3600e3).getUTCHours() < 1) days.unshift(istanbulDay(new Date(now - 86400e3)));
  const body = {
    fromDate: days[0], toDate: days[days.length - 1], memberType: '', mkkMemberOidList: [], inactiveMkkMemberOidList: [],
    disclosureClass: '', subjectList: [], isLate: '', mainSector: '', sector: '', subSector: '', marketOid: '', index: '',
    bdkReview: '', bdkMemberOidList: [], year: '', term: '', ruleType: '', period: '', fromSrc: false, srcCategory: '', disclosureIndexList: [],
  };
  const r = await fetchRaw('https://www.kap.org.tr/tr/api/disclosure/members/byCriteria', {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: 'https://www.kap.org.tr', referer: 'https://www.kap.org.tr/tr/' },
  });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  const rows = await r.json();
  const excl = cfg.excludeSubject ? new RegExp(cfg.excludeSubject, 'i') : null;
  const low = cfg.lowSubject ? new RegExp(cfg.lowSubject, 'i') : null;
  const imp = cfg.importantSubject ? new RegExp(cfg.importantSubject, 'i') : null;
  const sports = new Set(cfg.sportsTickers || []);
  const watch = new Set(cfg.watchTickers || []);
  const items = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const subject = clean(row.subject);
    if (excl && excl.test(subject)) continue;
    const tickers = clean(row.stockCodes || row.relatedStocks || '').split(/\s*,\s*/).filter(Boolean);
    const isSport = tickers.some((t) => sports.has(t));
    const isWatch = tickers.some((t) => watch.has(t));
    let pri = 0;
    if (imp && imp.test(subject + ' ' + (row.summary || ''))) pri = 1;
    if (isSport) pri = 1;
    if (isWatch && row.disclosureClass === 'ODA') pri = Math.max(pri, 1);
    const isLow = !!(low && low.test(subject)) && !isSport;
    if (isLow) pri = 0;
    const prefix = tickers.length ? `[${tickers.slice(0, 3).join(', ')}${tickers.length > 3 ? '…' : ''}] ` : '';
    items.push({
      key: String(row.disclosureIndex),
      title: truncate(`${prefix}${clean(row.kapTitle)} — ${subject}`, 300),
      url: `https://www.kap.org.tr/tr/Bildirim/${row.disclosureIndex}`,
      t: parseDate(row.publishDate),
      summary: truncate(row.summary || '', 280),
      pri, low: isLow, cat: isSport ? 'spor' : undefined,
      tags: tickers.slice(0, 6),
    });
  }
  return { items };
}

// ---------------------------------------------------------------- Resmî Gazete
export async function resmigazete(src) {
  const { text } = await fetchText(src.url);
  const $ = cheerio.load(text);
  const skip = new Set((src.skipSections || []).map(norm));
  const important = (src.importantSections || []).map(norm);
  const header = clean($('#spanGazeteTarih').first().text()) || 'Resmî Gazete';
  // Normal sayı gece yarısı yayımlanır; ilk iki saatte görülen maddelere sayı tarihini ver.
  const issue = parseDate(header);
  const issueT = issue && Date.now() - issue < 2 * 3600e3 ? issue : null;
  let title = '', sub = '';
  const items = [];
  $('#html-content').find('.html-title, .html-subtitle, .fihrist-item').each((_, el) => {
    const $el = $(el);
    if ($el.hasClass('html-title')) { title = clean($el.text()); sub = ''; return; }
    if ($el.hasClass('html-subtitle')) { sub = clean($el.text()); return; }
    if (skip.has(norm(title)) || skip.has(norm(sub))) return;
    const a = $el.find('a').first();
    const href = a.attr('href');
    if (!href) return;
    const section = sub || title;
    const t = clean(a.text()).replace(/^[–—-]+\s*/, '');
    const isImp = important.some((s) => norm(section).includes(s) || norm(title).includes(s));
    const sectionLabel = section.toLocaleLowerCase('tr-TR').replace(/(^|\s)\S/g, (c) => c.toLocaleUpperCase('tr-TR'));
    items.push({ key: href, title: truncate(`${sectionLabel}: ${t}`, 300), url: new URL(href, src.url).href, summary: header, t: issueT, pri: isImp ? 1 : 0 });
  });
  return { items };
}

// ---------------------------------------------------------------- AFAD deprem
export async function afad(src) {
  const fmt = (d) => d.toISOString().slice(0, 19);
  const end = new Date(Date.now() + 60e3);
  const start = new Date(Date.now() - 12 * 3600e3);
  const url = `https://deprem.afad.gov.tr/apiv2/event/filter?start=${fmt(start)}&end=${fmt(end)}&minmag=${src.minMag ?? 3.5}&orderby=timedesc`;
  const rows = await fetchJSON(url);
  return {
    items: rows.map((r) => {
      const mag = parseFloat(r.magnitude);
      const pri = mag >= (src.urgentMag ?? 5.5) ? 2 : mag >= (src.importantMag ?? 4.5) ? 1 : 0;
      return {
        key: String(r.eventID),
        title: `${mag.toFixed(1)} büyüklüğünde deprem · ${clean(r.location)}`,
        url: `https://deprem.afad.gov.tr/event-detail/${r.eventID}`,
        t: new Date(r.date + 'Z'),
        summary: `Derinlik ${parseFloat(r.depth).toFixed(1)} km · ${r.type} ${mag.toFixed(1)}${r.province ? ' · ' + r.province : ''}`,
        pri, tags: ['deprem'], meta: { mag, lat: +r.latitude, lon: +r.longitude },
      };
    }),
  };
}

// ---------------------------------------------------------------- USGS dünya depremleri
export async function usgs(src) {
  const { items } = await rss(src);
  return {
    items: items
      .map((i) => ({ ...i, mag: parseFloat((i.title.match(/M\s*([\d.]+)/) || [])[1]) }))
      .filter((i) => i.mag >= (src.minMag ?? 6))
      .map((i) => ({ ...i, title: `Dünya: ${i.title.replace(/^M\s*([\d.]+)\s*-\s*/, '$1 büyüklüğünde deprem · ')}`, summary: '', pri: i.mag >= (src.urgentMag ?? 7) ? 2 : 1, tags: ['deprem'] })),
  };
}

// ---------------------------------------------------------------- MGM meteorolojik uyarı
const WX = { snow: 'Kar', rain: 'Kuvvetli yağış', thunderstorm: 'Gök gürültülü sağanak', wind: 'Kuvvetli rüzgâr', fog: 'Sis', ice: 'Buzlanma ve don', hot: 'Aşırı sıcak', cold: 'Aşırı soğuk', avalanche: 'Çığ', dust: 'Toz taşınımı', agricultural: 'Zirai don', sleet: 'Karla karışık yağmur', storm: 'Fırtına' };
const LEVEL = { red: ['Kırmızı', 2], orange: ['Turuncu', 1], yellow: ['Sarı', 0] };
export async function mgm() {
  const headers = { origin: 'https://www.mgm.gov.tr', referer: 'https://www.mgm.gov.tr/' };
  const items = [], warns = [];
  for (const day of ['today', 'tomorrow']) {
    const rows = await fetchJSON(`https://servis.mgm.gov.tr/web/meteoalarm/${day}`, { headers });
    for (const a of rows) {
      for (const lvl of ['red', 'orange', 'yellow']) {
        const towns = a.towns?.[lvl] || [];
        if (!towns.length) continue;
        const provs = [...new Set(towns.map((c) => PLATES[Math.floor(c / 100) % 100]).filter(Boolean))];
        const kinds = (a.weather?.[lvl] || []).map((w) => WX[w] || w).join(', ') || 'Hava olayı';
        const [lname, pri] = LEVEL[lvl];
        warns.push({ lvl, plates: [...new Set(towns.map((c) => Math.floor(c / 100) % 100))].filter((x) => PLATES[x]), kinds, from: a.begin, to: a.end });
        const when = `${new Date(a.begin).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} – ${new Date(a.end).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' })}`;
        items.push({
          key: `${a._id}:${lvl}`,
          title: `MGM ${lname} uyarı · ${kinds}: ${provs.slice(0, 8).join(', ')}${provs.length > 8 ? ` ve ${provs.length - 8} il daha` : ''}`,
          url: 'https://www.mgm.gov.tr/meteouyari/turkiye.aspx',
          t: parseDate(a.insertDate) || null,
          summary: truncate(`${when} · ${a.text?.[lvl] || ''}`, 300),
          pri, tags: ['hava', lname.toLowerCase()], meta: { provinces: provs },
        });
      }
    }
  }
  return { items, trends: warns };
}

// ---------------------------------------------------------------- Google Trendler
function parseTraffic(s = '') {
  const m = String(s).replace(/[.,]/g, '').match(/(\d+)\s*([KkBbMm])?/);
  if (!m) return 0;
  const n = +m[1];
  const u = (m[2] || '').toUpperCase();
  return u === 'K' || u === 'B' ? n * 1000 : u === 'M' ? n * 1e6 : n;
}
export async function gtrends(src) {
  const { text } = await fetchText(src.url);
  const $ = cheerio.load(text, { xmlMode: true });
  const list = [];
  $('item').each((_, el) => {
    const $e = $(el);
    const name = clean($e.children('title').text());
    const trafficText = clean($e.children('ht\\:approx_traffic').text());
    const news = $e.find('ht\\:news_item').map((_, n) => ({
      title: clean($(n).find('ht\\:news_item_title').text()),
      url: clean($(n).find('ht\\:news_item_url').text()),
      source: clean($(n).find('ht\\:news_item_source').text()),
    })).get().slice(0, 3);
    list.push({ name, traffic: parseTraffic(trafficText), trafficText, t: parseDate($e.children('pubDate').text()), news });
  });
  const minT = src.minTraffic ?? 2000;
  const items = list.filter((x) => x.traffic >= minT).map((x) => ({
    key: `${norm(x.name)}|${istanbulDay(x.t || new Date())}`,
    title: `Google'da yükselen arama: ${x.name} (${x.trafficText} arama)`,
    url: `https://trends.google.com/trends/explore?geo=TR&date=now%201-d&q=${encodeURIComponent(x.name)}`,
    t: x.t,
    summary: x.news.length ? `İlgili: ${x.news.map((n) => n.title).join(' · ')}` : '',
    pri: x.traffic >= (src.urgentTraffic ?? 100000) ? 2 : x.traffic >= (src.importantTraffic ?? 20000) ? 1 : 0,
    tags: ['google'],
  }));
  return { items, trends: list.slice(0, 30).map((x) => ({ ...x, t: x.t?.toISOString() })) };
}

// ---------------------------------------------------------------- X gündemi (trends24 üzerinden, X'e bağlanmadan)
// getdaytrends.com yedeği: trends24 GitHub sunucularını engellediğinde kullanılır.
async function xtrendsGetDayTrends(src, ctx) {
  const { text } = await fetchText(src.fallbackUrl || 'https://getdaytrends.com/turkey/');
  const $ = cheerio.load(text);
  const stop = new Set((ctx.settings.xtrends?.stoplist || []).map(norm));
  const list = [];
  $('table.ranking.trends tr').each((_, tr) => {
    const rank = parseInt($(tr).find('th.pos').text(), 10);
    const name = clean($(tr).find('td.main a').first().text());
    if (!rank || !name) return;
    const cm = clean($(tr).find('td.main .desc').text()).match(/([\d.,]+)\s*([KM])?\s*tweet/i);
    const count = cm ? Math.round(parseFloat(cm[1].replace(',', '.')) * (cm[2] === 'M' ? 1e6 : cm[2] === 'K' ? 1e3 : 1)) : 0;
    // Son 8 saatin sıralama grafiği: ilk nokta x>=100 ise konu son ~2 saatte listeye girmiş demektir.
    const xs = $(tr).find('td.graph polyline:not(.grid-h)').map((_, p) => ($(p).attr('points') || '').trim().split(/\s+/).filter(Boolean).map((pt) => parseFloat(pt))).get();
    const isNew = xs.length > 0 && Math.min(...xs) >= 100;
    list.push({ rank, name, count, delta: null, isNew, url: `https://x.com/search?q=${encodeURIComponent(name)}&src=trend_click&f=live` });
  });
  if (!list.length) throw new Error('Gündem listesi okunamadı (getdaytrends)');
  list.sort((a, b) => a.rank - b.rank);
  const now = new Date();
  const items = list
    .filter((x) => x.rank <= (src.enterTop ?? 10) && x.isNew && !stop.has(norm(x.name)))
    .map((x) => ({
      key: `${norm(x.name)}|${istanbulDay()}`,
      title: `X gündemine hızlı giriş: ${x.name} (${x.rank}. sıra)`,
      url: x.url, t: now,
      summary: x.count ? `Yaklaşık ${x.count.toLocaleString('tr-TR')} gönderi` : 'Son saatlerde gündemde yoktu',
      pri: x.rank <= 3 || x.count >= 50000 ? 1 : 0, tags: ['x'],
    }));
  return { items, trends: { at: now.toISOString(), list: list.slice(0, 40), via: 'getdaytrends' } };
}

export async function xtrends(src, ctx) {
  let text;
  try { ({ text } = await fetchText(src.url)); } catch (e) { return xtrendsGetDayTrends(src, ctx); }
  const $ = cheerio.load(text);
  if (!$('.list-container').length) return xtrendsGetDayTrends(src, ctx);
  const stop = new Set((ctx.settings.xtrends?.stoplist || []).map(norm));
  const snaps = $('.list-container').map((_, c) => ({
    ts: parseFloat($(c).find('.title[data-timestamp]').attr('data-timestamp')) * 1000,
    list: $(c).find('ol.trend-card__list li').map((i, li) => ({
      rank: i + 1,
      name: clean($(li).find('a.trend-link').text()),
      count: parseInt($(li).find('.tweet-count').attr('data-count') || '0', 10) || 0,
    })).get(),
  })).get().filter((s) => s.list.length);
  if (!snaps.length) throw new Error('Gündem listesi okunamadı');
  const [cur, prev] = snaps;
  const olderNames = new Set(snaps.slice(3).flatMap((s) => s.list.map((x) => norm(x.name))));
  const prevRank = new Map((prev?.list || []).map((x) => [norm(x.name), x.rank]));
  const topN = src.enterTop ?? 10;
  const trends = cur.list.slice(0, 40).map((x) => {
    const n = norm(x.name);
    const pr = prevRank.get(n);
    return { ...x, delta: pr ? pr - x.rank : null, isNew: !olderNames.has(n) && !pr, url: `https://x.com/search?q=${encodeURIComponent(x.name)}&src=trend_click&f=live` };
  });
  const items = trends
    .filter((x) => x.rank <= topN && !olderNames.has(norm(x.name)) && !stop.has(norm(x.name)))
    .map((x) => ({
      key: `${norm(x.name)}|${istanbulDay()}`,
      title: `X gündemine hızlı giriş: ${x.name} (${x.rank}. sıra)`,
      url: x.url,
      t: new Date(cur.ts),
      summary: x.count ? `Yaklaşık ${x.count.toLocaleString('tr-TR')} gönderi` : 'Son saatlerde gündemde yoktu',
      pri: x.rank <= 3 || x.count >= 50000 ? 1 : 0,
      tags: ['x'],
    }));
  return { items, trends: { at: new Date(cur.ts).toISOString(), list: trends } };
}

// ---------------------------------------------------------------- Vikipedi düzenleme sıçraması
export async function wiki(src) {
  const win = src.windowMin ?? 30;
  const ua = `ResmiAkis/1.0 (https://github.com/${process.env.GITHUB_REPOSITORY || 'resmi-akis'}; newsroom monitor)`;
  const url = `https://tr.wikipedia.org/w/api.php?action=query&list=recentchanges&rcprop=title|user|timestamp&rctype=edit|new&rcnamespace=0&rcshow=!bot&rclimit=500&rcend=${new Date(Date.now() - win * 60e3).toISOString()}&format=json&formatversion=2`;
  const j = await fetchJSON(url, { headers: { 'user-agent': ua, 'api-user-agent': ua } });
  const by = new Map();
  for (const rc of j.query?.recentchanges || []) {
    const e = by.get(rc.title) || { title: rc.title, edits: 0, users: new Set(), last: rc.timestamp };
    e.edits++; e.users.add(rc.user);
    by.set(rc.title, e);
  }
  const spikes = [...by.values()].filter((e) => e.edits >= (src.minEdits ?? 6) && e.users.size >= (src.minEditors ?? 3));
  const items = spikes.map((e) => ({
    key: `${e.title}|${istanbulDay()}`,
    title: `Vikipedi'de yoğun düzenleme: ${e.title}`,
    url: `https://tr.wikipedia.org/wiki/${encodeURIComponent(e.title.replace(/ /g, '_'))}?action=history`,
    t: new Date(e.last),
    summary: `Son ${win} dakikada ${e.edits} düzenleme, ${e.users.size} farklı kullanıcı`,
    pri: e.users.size >= 6 ? 1 : 0,
    tags: ['vikipedi'],
  }));
  return { items, trends: spikes.sort((a, b) => b.edits - a.edits).slice(0, 15).map((e) => ({ title: e.title, edits: e.edits, users: e.users.size })) };
}

// ---------------------------------------------------------------- TÜİK haber bültenleri (ana sayfa vitrini)
export async function tuik(src) {
  const { text } = await fetchText(src.url);
  const $ = cheerio.load(text);
  const found = new Map();
  $('.carousel-item').each((_, el) => {
    const html = $.html(el);
    const m = html.match(/https:\/\/veriportali\.tuik\.gov\.tr\/tr\/press\/\d+/);
    if (!m) return;
    const head = clean($(el).find('.hbranabaslik').first().text());
    const period = clean($(el).find('.hbraltbaslik').first().text());
    const sum = clean($(el).find('.hbrozet').first().text()).replace(/^.*tıklayınız\.?$/i, '');
    if (!head) return;
    found.set(m[0], { key: m[0], title: `TÜİK: ${head}${period ? ', ' + period : ''}`, url: m[0], summary: truncate(sum, 280) });
  });
  return { items: [...found.values()] };
}

// ---------------------------------------------------------------- X hesapları (deneysel: gömülü zaman akışı ucu)
export async function xsyndication(src, ctx) {
  const st = ctx.sstate;
  if (st.blockedUntil && Date.now() < st.blockedUntil) {
    const m = Math.ceil((st.blockedUntil - Date.now()) / 60000);
    throw new Error(`X sınırlıyor; ${m} dk sonra yeniden denenecek (deneysel kaynak)`);
  }
  const accounts = (ctx.accounts?.groups || []).flatMap((g) => g.accounts.filter((a) => a.x).map((a) => ({ ...a, cat: a.cat || g.cat, pri: a.pri ?? g.pri ?? 0 })));
  if (!accounts.length) return { items: [] };
  // Öncelikli hesaplar (fast: true) her taramada sırayla, diğerleri daha seyrek okunur.
  const pick = (list, key, n) => {
    if (!list.length || n <= 0) return [];
    const start = (st[key] || 0) % list.length;
    st[key] = (start + Math.min(n, list.length)) % list.length;
    return Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(start + i) % list.length]);
  };
  const fast = accounts.filter((a) => a.fast), slow = accounts.filter((a) => !a.fast);
  const batch = [...pick(fast, 'cursorFast', src.fastPerRun ?? 3), ...pick(slow, 'cursorSlow', src.slowPerRun ?? 3)];
  const items = [];
  let ok = 0, limited = 0;
  for (const [n, a] of batch.entries()) {
    if (n) await new Promise((r) => setTimeout(r, 1500));
    try {
      const { text } = await fetchText(`https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(a.x)}?showReplies=false`, { headers: { referer: 'https://platform.twitter.com/' }, timeout: 15000 });
      const m = text.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (!m) continue;
      ok++;
      const entries = JSON.parse(m[1])?.props?.pageProps?.timeline?.entries || [];
      for (const e of entries) {
        const tw = e.content?.tweet;
        if (!tw?.id_str) continue;
        const body = clean(tw.full_text || tw.text || '').replace(/https:\/\/t\.co\/\S+$/, '').trim();
        if (src.skipRetweets !== false && (tw.retweeted_status || /^RT @/.test(body))) continue;
        items.push({
          key: tw.id_str,
          title: truncate(`${a.name}${a.role ? ' (' + a.role + ')' : ''}: ${body}`, 300),
          url: `https://x.com/${tw.user?.screen_name || a.x}/status/${tw.id_str}`,
          t: new Date(tw.created_at), pri: a.pri, cat: a.cat, tags: ['x', '@' + a.x],
        });
      }
    } catch (e) {
      if (e.status === 429) { limited++; break; }
    }
  }
  if (limited && !ok) {
    st.blockedUntil = Date.now() + 60 * 60e3;
    throw new Error('X sınırladı (HTTP 429); 1 saat beklenecek (deneysel kaynak)');
  }
  return { items };
}

// ---------------------------------------------------------------- genel başlık zenginleştirme
// "BASIN AÇIKLAMASI", "DUYURU" ya da yalnızca büyük harfli kısa başlıklar bir şey anlatmıyor:
// sayfanın kendisini açıp gerçek başlığı (og:title / h1) ya da ilk anlamlı cümleyi getirir.
const GENERIC_RE = /^(basın açıklaması|basın duyurusu|basın bülteni|kamuoyu (açıklaması|duyurusu)|duyuru|önemli duyuru|açıklama|haber|bilgi notu|ilan|genelge|yazılı açıklama)(?![a-zçğıöşü0-9]).{0,24}$/i;
export function isGenericTitle(t = '') {
  const x = t.trim();
  if (GENERIC_RE.test(x.toLocaleLowerCase('tr-TR'))) return true;
  return x.length <= 32 && x === x.toLocaleUpperCase('tr-TR') && /[A-ZÇĞİÖŞÜ]{3}/.test(x) && x.split(/\s+/).length <= 4;
}
export const COOKIE_RE = /[çc]erez|cookie|kvkk|ki[şs]isel veri|copyright|t[üu]m haklar[ıi]/i;
export async function enrichPage(url, orig) {
  const { text } = await fetchText(url, { timeout: 12000 });
  const $ = cheerio.load(text);
  $('script,style,nav,header,footer,[class*=cookie i],[id*=cookie i],[class*=cerez i],[id*=cerez i],[id*=kvkk i],[class*=modal i]').remove();
  const site = clean($('meta[property="og:site_name"]').attr('content'));
  const strip = (t) => clean(t).replace(/\s*[|–—-]\s*[^|–—-]{2,60}$/, (m) => (site && m.includes(site)) || /bakanl|başkanl|valili|belediye|kurum|müdürlü|tff|federasyon/i.test(m) ? '' : m).trim();
  const same = (t) => !t || (norm(t).includes(norm(orig)) && norm(t).length - norm(orig).length < 40) || isGenericTitle(t) || (site && norm(t) === norm(site));
  const cands = [$('meta[property="og:title"]').attr('content'), $('h1').first().text(), $('h2').first().text(), $('title').first().text()].map((t) => strip(t || ''));
  let picked = cands.find((t) => !same(t) && t.length >= 12 && !COOKIE_RE.test(t));
  const desc = clean($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '');
  const para = $('.icerik, article p, .content p, .news-detail p, .haber-detay p, main p, p').map((_, p) => clean($(p).text())).get().find((t) => t.length >= 60 && !COOKIE_RE.test(t.slice(0, 400))) || '';
  const goodDesc = desc.length >= 40 && !same(desc) && !COOKIE_RE.test(desc) ? desc : '';
  if (!picked) picked = truncate((goodDesc || para).replace(/\s+/g, ' '), 160);
  if (!picked) return null;
  const head = (t) => t.slice(0, 40);
  const summary = goodDesc && !picked.startsWith(head(goodDesc)) ? goodDesc : para && !picked.startsWith(head(para)) ? para : '';
  return { title: truncate(`${orig.trim()} — ${picked}`, 300), summary: truncate(summary, 280) };
}

export const FETCHERS = { gnews, xsyndication, tuik, linkwatch, rss, youtube, telegram, kap, resmigazete, afad, usgs, mgm, gtrends, xtrends, wiki };
export { makeMatcher };
