// Akış dışı yardımcı veriler: kendi sitelerimizin yayın listesi ve piyasa şeridi.
import * as cheerio from 'cheerio';
import { fetchText, fetchJSON, errMsg } from './http.mjs';
import { clean, parseDate } from './util.mjs';

// Kendi sitelerimizin son yayınları ("Bizde var mı?" eşleştirmesi için). Haber siteleri taranmaz; yalnızca
// ekibin yönettiği üç sitenin Google News haritası / RSS'i okunur.
export async function fetchOwn(sites = [], prev = {}, now = new Date()) {
  const out = { generated: now.toISOString(), sites: [], items: [] };
  const old = Object.groupBy ? Object.groupBy(prev.items || [], (i) => i.s) : {};
  for (const site of sites) {
    let rows = [], err = null;
    try {
      const { text } = await fetchText(site.url, { timeout: 25000, tries: 2 });
      const $ = cheerio.load(text, { xmlMode: true });
      $('url, item').each((_, el) => {
        const $e = $(el);
        const url = clean($e.children('loc').first().text() || $e.children('link').first().text());
        const title = clean($e.find('news\\:title').first().text() || $e.children('title').first().text());
        const t = parseDate(clean($e.find('news\\:publication_date').first().text() || $e.children('pubDate').first().text()));
        if (url && title && t && now - t < 50 * 3600e3) {
          const kw = clean($e.find('news\\:keywords').first().text()).slice(0, 140);
          rows.push({ s: site.id, t: title.slice(0, 180), u: url, d: t.toISOString(), k: kw || undefined });
        }
      });
    } catch (e) { err = errMsg(e); }
    if (!rows.length && old[site.id]) rows = old[site.id].filter((i) => now - new Date(i.d) < 50 * 3600e3);
    rows.sort((a, b) => b.d.localeCompare(a.d));
    out.items.push(...rows);
    out.sites.push({ id: site.id, name: site.name, short: site.short, lang: site.lang, home: site.home, n: rows.length, err });
    console.log(`  ${err ? '✗' : '◎'} ${site.name.padEnd(18)} ${rows.length} yayın${err ? ' · ' + err : ''}`);
  }
  return out;
}

// Piyasa şeridi (Yahoo Finance herkese açık grafik verisi; borsa verisi gecikmelidir). Panel bunun üstüne
// tarayıcıdan canlı değerleri yazar; canlı kaynak yoksa bu değerler görünür.
const MK = [
  ['USDTRY=X', 'usd'], ['EURTRY=X', 'eur'], ['XU100.IS', 'bist'], ['GC=F', 'ons'], ['BZ=F', 'brent'], ['BTC-USD', 'btc'],
];
export async function fetchMarkets(prev = {}) {
  try {
    const j = await fetchJSON(`https://query1.finance.yahoo.com/v8/finance/spark?symbols=${MK.map((m) => encodeURIComponent(m[0])).join(',')}&range=1d&interval=15m`, { timeout: 15000 });
    const out = { at: new Date().toISOString(), q: { ...(prev.q || {}) } };
    for (const [sym, id] of MK) {
      const d = j[sym]; if (!d) continue;
      const pts = (d.close || []).filter((x) => x != null);
      const last = pts.at(-1) ?? null;
      const prevClose = d.chartPreviousClose ?? null;
      if (last == null && prevClose == null) continue;
      const at = d.timestamp?.length ? new Date(d.timestamp.at(-1) * 1000).toISOString() : null;
      out.q[id] = { v: last ?? prevClose, pc: last == null ? null : prevClose, at, sp: pts.slice(-32).map((x) => +x.toPrecision(7)) };
    }
    return out;
  } catch (e) { console.log('  ! piyasa verisi:', errMsg(e)); return prev; }
}
