/* Haber Atlası — canlı katman ve gazeteci sayfaları (Şu an, Bizde yok, Harita, Haber dosyası, Başlık atölyesi, Ajanda, Duvar ekranı).
   Çekirdek (veri, akış, durumlar) app.js içindedir. Buradaki her şey tarayıcıda, eldeki veriden hesaplanır; sunucu ve ücretli API yoktur. */
{
  const HA = window.HA, MAP = window.HA_MAP;
  const { S, $, $$, LS, esc, norm, stems, evRank, dlg, fmtTime, ago, mins, median, fmtK, visibleBase, src, cat, go, toast, copy, openDialog, markRead, statusBadge, itemHTML, onFeedClick, slug } = HA;
  const H = 3600e3, AG = new Set(['ajans-aa', 'ajans-dha', 'ajans-iha', 'ajans-reuters', 'ajans-afp']), EN = new Set(['ajans-reuters', 'ajans-afp']);
  const isKap = (i) => i.s === 'kap', isTrend = (i) => i.c === 'trend' || ['gtrends', 'xtrends', 'wiki'].includes(src(i.s).type);
  const nm = (i) => src(i.s).name || i.s;
  const ist = (d = new Date()) => new Date(new Date(d).getTime() + 3 * H); // İstanbul duvar saati, UTC alanlarında
  const istDay = (d = new Date()) => ist(d).toISOString().slice(0, 10);
  const num = (v, d = 2) => v.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const tmD = (d) => (istDay(d) === istDay() ? fmtTime(d) : istDay(d) === istDay(Date.now() - 864e5) ? `dün ${fmtTime(d)}` : new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }));
  const typing = (sel) => { const a = document.activeElement; return a && a.matches('input,textarea,select') && $(sel)?.contains(a); };

  // ============================================================ hesaplar
  // ---- "Bizde var mı?": başlık + anahtar kelime benzerliği, nadir kelimeler daha ağır basar
  function buildCov() {
    S.cov = new Map();
    const own = S.own.items || []; if (!own.length) return;
    const lim = Date.now() - 50 * H;
    for (const lang of ['tr', 'en']) {
      const sites = new Set(S.own.sites.filter((x) => (x.lang || 'tr') === lang).map((x) => x.id));
      const o = own.filter((i) => sites.has(i.s));
      const W = o.map((i) => (i._w ||= stems(`${i.t} ${i.k || ''} ${i.u.split('/').pop().replace(/-/g, ' ')}`)));
      const T = o.map((i) => (i._t ||= stems(i.t)));
      const pool = S.items.filter((i) => !isKap(i) && !isTrend(i) && EN.has(i.s) === (lang === 'en') && new Date(i.ts) > lim);
      const df = new Map(), add = (w, n) => df.set(w, (df.get(w) || 0) + n);
      W.forEach((s) => s.forEach((w) => add(w, 1)));
      const P = pool.map((i) => (i._w ||= stems(i.title)));
      P.forEach((s) => s.forEach((w) => add(w, 0.5)));
      const N = o.length + pool.length / 2, idf = (w) => Math.log(1 + N / (df.get(w) || 1));
      const TI = T.map((s) => { let t = 0; s.forEach((w) => (t += idf(w))); return t || 1; });
      const idx = new Map(); W.forEach((s, k) => s.forEach((w) => (idx.get(w) || idx.set(w, []).get(w)).push(k)));
      pool.forEach((it, n) => {
        const w = P[n]; if (w.size < 2) return;
        const sc = new Map(); let tot = 0;
        w.forEach((x) => { const v = idf(x); tot += v; (idx.get(x) || []).forEach((k) => { const c = sc.get(k) || [0, 0]; c[0] += v; c[1]++; sc.set(k, c); }); });
        const best = {};
        sc.forEach(([v, c], k) => {
          const dt = (new Date(o[k].d) - new Date(it.ts)) / H; if (dt < -6 || dt > 30) return; // çok önce girilmiş haber (beklenti, tanıtım) bu gelişmeyi karşılamaz
          const r2 = v / tot, r = v / Math.min(tot, TI[k]);
          if (c < 2 || (c === 2 && r2 < 0.7) || (c === 3 && r2 < 0.55) || r < 0.5 || r2 < 0.36) return;
          const score = r2 + r / 2; if (!best[o[k].s] || score > best[o[k].s].score) best[o[k].s] = { score, u: o[k].u, t: o[k].t, d: o[k].d };
        });
        if (Object.keys(best).length) S.cov.set(it.id, best);
      });
    }
  }
  const covOf = (list) => Object.assign({}, ...list.map((i) => S.cov.get(i.id) || {}));

  // ---- gelişmeler: olay kümeleri + tek başına önemli kayıtlar
  function trendStems() {
    const names = [...(S.trends.xtrends?.list || []).slice(0, 25).map((t) => t.name), ...(S.trends.gtrends || []).slice(0, 15).map((t) => t.name)];
    return names.map((n) => ({ n, w: [...stems(n.replace(/^#/, '').replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ])/g, '$1 $2'))] })).filter((t) => t.w.length && t.w.join('').length >= 5);
  }
  const caps = (t) => { const l = t.replace(/[^\p{L}]/gu, ''); return l.length > 12 && [...l].filter((c) => c === c.toLocaleUpperCase('tr-TR')).length / l.length > 0.7; };
  const best = (m, lead) => (!caps(lead.title) && lead.title.length <= 150 ? lead : [...m].filter((i) => !caps(i.title)).sort((a, b) => (a.title.length > 150) - (b.title.length > 150) || evRank(b) - evRank(a))[0] || lead);
  let TS = [];
  const trendHit = (it) => { const w = (it._w ||= stems(it.title)); return TS.find((t) => t.w.every((x) => w.has(x)))?.n || ''; };
  function stories(hours) {
    const A = new Date(Date.now() - hours * H).toISOString(), out = [], seen = new Set();
    for (const i of S.items) {
      if (i.ts < A) break;
      if (isKap(i) || isTrend(i) || !visibleBase(i)) continue;
      const e = S.ev.get(i.id);
      if (e) { if (seen.has(e)) continue; seen.add(e); out.push({ lead: best(e.members, e.lead), members: e.members, ts: e.ts, p: e.p }); }
      else out.push({ lead: i, members: [i], ts: i.ts, p: i.p });
    }
    return out.map((s) => {
      const srcs = [...new Set(s.members.map((m) => m.s))], rec = s.members.filter((m) => Date.now() - new Date(m.ts) < 3 * H).length;
      const tr = trendHit(s.lead), age = (Date.now() - new Date(s.ts)) / H;
      return { ...s, srcs, tr, first: s.members[0].ts, score: srcs.length * 2.2 + Math.min(rec, 6) * 0.9 + (s.p === 2 ? 4 : s.p === 1 ? 1.6 : 0) + (tr ? 2.2 : 0) - age * 0.75 };
    });
  }
  // ---- yükselen kelimeler: son 3 saat / önceki saatler
  const SENT = new Set(['ajans-aa', 'ajans-iha', 'ajans-dha', 'ajans-reuters', 'ajans-afp']);
  const RSTOP = new Set('turkiy turkey cumhur bakan bakani bakanl baskan genel milli buyuks beledi istanb ankara today years people world first report source reuter could would about their which state states' .split(' '));
  function rising() {
    const now = Date.now(), m = new Map();
    for (const i of S.items) {
      const h = (now - new Date(i.ts)) / H; if (h > 48) break;
      if (isKap(i) || isTrend(i) || !visibleBase(i)) continue;
      const words = i.title.replace(/[’'`´]\p{L}+/gu, '').split(/[^\p{L}\p{N}-]+/u), used = new Set();
      words.forEach((w, k) => {
        if (w.length < 4 || /^\d+$/.test(w)) return;
        const key = norm(w).slice(0, 6); if (used.has(key) || RSTOP.has(key) || !stems(w).size) return; used.add(key);
        const r = m.get(key) || m.set(key, { key, c3: 0, prev: 0, cap: 0, low: 0, srcs: new Set(), forms: {}, bars: Array(12).fill(0) }).get(key);
        if (SENT.has(i.s) && k > 0 && w !== w.toLocaleUpperCase('tr-TR')) /^\p{Lu}/u.test(w) ? r.cap++ : r.low++;
        if (h <= 3) { r.c3++; r.srcs.add(i.s); } else r.prev++;
        if (h < 12) r.bars[11 - Math.floor(h)]++;
        r.forms[w] = (r.forms[w] || 0) + 1;
      });
    }
    const L = [...m.values()].filter((r) => r.c3 >= 3 && r.srcs.size >= 2 && ([...r.srcs].some((x) => !EN.has(x)) || r.c3 >= 8) && r.cap >= 2 && r.cap > r.low * 2).map((r) => {
      const lift = (r.c3 / 3 + 0.12) / (r.prev / 45 + 0.12);
      return { ...r, lift, word: Object.entries(r.forms).sort((a, b) => b[1] - a[1])[0][0], score: r.c3 * Math.log2(lift) };
    }).filter((r) => r.lift >= 1.7).sort((a, b) => b.score - a.score).slice(0, 14);
    // Yan yana geçen kelimeleri tek konu yap ("Hürmüz" + "Boğazı")
    const rec = S.items.filter((i) => now - new Date(i.ts) < 3 * H && !isKap(i) && !isTrend(i)).map((i) => i.title);
    for (const a of L) for (const b of L) {
      if (a === b || a.gone || b.gone) continue;
      const both = rec.filter((t) => t.includes(`${a.word} ${b.word}`)).length;
      if (both >= 2 && both >= 0.6 * Math.min(a.c3, b.c3)) { a.word = `${a.word} ${b.word}`; a.c3 = Math.min(a.c3, b.c3); b.gone = true; }
    }
    return L.filter((r) => !r.gone).slice(0, 10);
  }

  let C = { st: [], rise: [], gap: 0 };
  HA.onData = () => {
    buildCov(); TS = trendStems();
    C.st = stories(24); C.rise = rising(); C.gap = gapList(6, 'any').length;
    if (S.page === 'atolye') atMetrics();
  };
  HA.gapCount = () => C.gap;

  // ============================================================ canlı katman: piyasa, saat, deprem
  const live = { usd: null, eur: null, gram: null, btc: null };
  const MK = [['usd', 'Dolar', 4], ['eur', 'Euro', 4], ['gram', 'Gram altın', 0], ['bist', 'BIST 100', 0], ['brent', 'Brent', 2], ['btc', 'Bitcoin', 0]];
  function quote(id) {
    const q = S.markets?.q || {};
    const base = id === 'gram' ? (q.ons && q.usd ? { v: q.ons.v * q.usd.v / 31.1035, pc: q.ons.pc && q.usd.pc ? q.ons.pc * q.usd.pc / 31.1035 : null, sp: (q.ons.sp || []).map((x) => x * q.usd.v / 31.1035), at: q.ons.at } : null) : q[id];
    const l = live[id];
    if (l && (!base || Math.abs(l.v / base.v - 1) < 0.05)) return { v: l.v, ch: l.ch ?? (base?.pc ? (l.v / base.pc - 1) * 100 : null), sp: base?.sp || [], live: true, src: l.src, at: l.at };
    return base ? { v: base.v, ch: base.pc ? (base.v / base.pc - 1) * 100 : null, sp: base.sp || [], at: base.at, src: 'Yahoo Finance, gecikmeli' } : null;
  }
  const spark = (a, w = 46, h = 16) => {
    if (!a || a.length < 3) return '';
    const lo = Math.min(...a), hi = Math.max(...a), r = hi - lo || 1;
    return `<svg class="spk" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${a.map((v, i) => `${i ? 'L' : 'M'}${((i / (a.length - 1)) * w).toFixed(1)} ${(h - 1.5 - ((v - lo) / r) * (h - 3)).toFixed(1)}`).join('')}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  };
  const chHTML = (c) => c == null ? '' : `<em class="${c > 0.004 ? 'up' : c < -0.004 ? 'dn' : ''}">${c > 0 ? '+' : ''}${num(c)}%</em>`;
  function renderMarkets() {
    const box = $('#mkList'); if (!box) return;
    for (const [id, label, dec] of MK) {
      const q = quote(id); let el = $(`[data-mk="${id}"]`, box);
      if (!q) continue;
      if (!el) { box.insertAdjacentHTML('beforeend', `<div class="mk" data-mk="${id}"><span>${label}</span><b></b><i></i></div>`); el = $(`[data-mk="${id}"]`, box); }
      const b = $('b', el), txt = (id === 'btc' || id === 'brent' ? '$' : '') + num(q.v, dec);
      if (b.textContent !== txt) {
        const old = +el.dataset.v || 0;
        if (old && q.v !== old) { el.classList.remove('fu', 'fd'); void el.offsetWidth; el.classList.add(q.v > old ? 'fu' : 'fd'); }
        b.textContent = txt; el.dataset.v = q.v;
      }
      $('i', el).innerHTML = chHTML(q.ch) + spark(q.sp);
      el.title = `${label}: ${q.src}${q.at ? `, ${fmtTime(q.at)}` : ''}`;
    }
  }
  async function pollFx() {
    if (document.hidden) return;
    try {
      const d = await (await fetch('https://finans.truncgil.com/v4/today.json', { cache: 'no-store' })).json();
      const at = d.Update_Date ? new Date(d.Update_Date.replace(' ', 'T') + '+03:00') : new Date();
      if (Date.now() - at > 30 * 60e3) return;
      const set = (id, k) => { const x = d[k]; if (x?.Selling > 0) live[id] = { v: x.Selling, ch: typeof x.Change === 'number' ? x.Change : null, src: 'serbest piyasa satış (Truncgil)', at: at.toISOString() }; };
      set('usd', 'USD'); set('eur', 'EUR'); set('gram', 'GRA'); renderMarkets();
    } catch { /* Yahoo değerleri görünmeye devam eder */ }
  }
  let bws, bT = 0;
  function connectBtc() {
    if (!('WebSocket' in window) || bws) return;
    try {
      bws = new WebSocket('wss://data-stream.binance.vision/ws/btcusdt@miniTicker');
      bws.onmessage = (e) => {
        if (Date.now() - bT < 2000) return; bT = Date.now();
        const d = JSON.parse(e.data); live.btc = { v: +d.c, ch: (d.c / d.o - 1) * 100, src: 'Binance, anlık', at: new Date(d.E).toISOString() };
        if (!document.hidden) renderMarkets();
      };
      bws.onclose = () => { bws = null; setTimeout(connectBtc, 60e3); };
      bws.onerror = () => bws?.close();
    } catch { bws = null; }
  }
  function clock() {
    const t = ist().toISOString().slice(11, 19);
    $$('[data-clock]').forEach((el) => { el.innerHTML = el.dataset.clock === 'hm' ? t.slice(0, 5) : `${t.slice(0, 5)}<small>${t.slice(5)}</small>`; });
    const n = nextHot(); const nx = $('#nextEv');
    if (nx) { nx.hidden = !n; if (n) nx.innerHTML = `<span>${esc(n.title.replace(/ \(.*\)$/, ''))}</span><b>${until(n)}</b>`; }
  }

  // ---- depremler: EMSC canlı kanalı (WebSocket) + yedek sorgu
  const Q = { list: new Map(), ok: false, at: 0, seenAlert: new Set(LS.get('qAlert', [])) };
  const BOX = { a: 34, b: 43.2, c: 24.5, d: 46 };
  const REG = [['DODECANESE', 'Oniki Adalar'], ['CRETE', 'Girit'], ['AEGEAN', 'Ege Denizi'], ['GREECE', 'Yunanistan'], ['CYPRUS', 'Kıbrıs çevresi'], ['MEDITERRANEAN', 'Doğu Akdeniz'], ['BULGARIA', 'Bulgaristan'], ['GEORGIA', 'Gürcistan'], ['ARMENIA', 'Ermenistan'], ['AZERBAIJAN', 'Azerbaycan'], ['IRAQ', 'Irak'], ['IRAN', 'İran'], ['SYRIA', 'Suriye'], ['LEBANON', 'Lübnan'], ['BLACK SEA', 'Karadeniz'], ['CAUCASUS', 'Kafkasya']];
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const [W0, S0, E0, N0] = MAP.b, KX = MAP.w / (E0 - W0), KY = MAP.h / (merc(N0) - merc(S0));
  const proj = (lon, lat) => [(lon - W0) * KX, (merc(N0) - merc(lat)) * KY];
  const paths = MAP.prov.map((p) => new Path2D(p[2])), ctx = document.createElement('canvas').getContext('2d');
  function place(lon, lat, reg = '') {
    const [x, y] = proj(lon, lat);
    const k = paths.findIndex((p) => ctx.isPointInPath(p, x, y));
    if (k >= 0) return MAP.prov[k][1];
    const near = MAP.prov.map((p) => [Math.hypot(p[3] - x, p[4] - y), p[1]]).sort((a, b) => a[0] - b[0])[0];
    const r = REG.find(([e]) => reg.toUpperCase().includes(e));
    if (/TURKEY|TURKIYE/i.test(reg) || (near[0] < 45 && (!r || /Ege|Akdeniz|Karadeniz/.test(r[1])))) return `${near[1]} açıkları`;
    return r ? r[1] : reg || `${near[1]} yakınları`;
  }
  function addQuake(p, alert) {
    const q = { id: p.unid || p.source_id, m: +p.mag, t: new Date(p.time).toISOString(), lat: +p.lat, lon: +p.lon, dep: Math.round(Math.abs(+p.depth || 0)), url: `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(p.unid || '')}` };
    if (!q.id || isNaN(q.m) || q.lat < BOX.a || q.lat > BOX.b || q.lon < BOX.c || q.lon > BOX.d) return;
    q.place = place(q.lon, q.lat, p.flynn_region || '');
    Q.list.set(q.id, q);
    if (alert && q.m >= 4 && Date.now() - new Date(q.t) < 30 * 60e3 && !Q.seenAlert.has(q.id)) {
      Q.seenAlert.add(q.id); LS.set('qAlert', [...Q.seenAlert].slice(-50));
      const msg = `${num(q.m, 1)} büyüklüğünde deprem: ${q.place}`;
      toast(msg);
      if (S.notif.enabled) { HA.beep(true); if ('Notification' in window && Notification.permission === 'granted') HA.showNote(`🔴 ${msg}`, { body: `${fmtTime(q.t)}, derinlik ${q.dep} km. İlk ölçüm EMSC; haberde AFAD ya da Kandilli verisini esas alın.`, tag: 'q' + q.id }, 'https://deprem.afad.gov.tr/last-earthquakes.html'); }
    }
  }
  async function pollQuakes(alert = true) {
    if (Q.ws?.readyState === 1 && Date.now() - Q.at < 10 * 60e3) return;
    try {
      const st = new Date(Date.now() - 24 * H).toISOString().slice(0, 19);
      const j = await (await fetch(`https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minlat=${BOX.a}&maxlat=${BOX.b}&minlon=${BOX.c}&maxlon=${BOX.d}&starttime=${st}&minmag=2&orderby=time&limit=300`, { cache: 'no-store' })).json();
      (j.features || []).forEach((f) => addQuake(f.properties, alert)); Q.ok = true; Q.at = Date.now(); quakesChanged();
    } catch { if (!Q.list.size) Q.ok = false; }
  }
  function connectQuakes() {
    try {
      Q.ws = new WebSocket('wss://www.seismicportal.eu/standing_order/websocket');
      Q.ws.onmessage = (e) => { try { const p = JSON.parse(e.data).data?.properties; if (p) { addQuake(p, true); quakesChanged(); } } catch { /* bozuk mesaj */ } };
      Q.ws.onclose = () => setTimeout(connectQuakes, 90e3); Q.ws.onerror = () => {};
    } catch { /* yalnızca sorgu */ }
  }
  const quakes = (min = 0) => [...Q.list.values()].filter((q) => Date.now() - new Date(q.t) < 24 * H && q.m >= min).sort((a, b) => b.t.localeCompare(a.t));
  HA.quakeCount = () => quakes(4).length;
  let qT; const quakesChanged = () => { clearTimeout(qT); qT = setTimeout(() => { if (S.page === 'harita' && !typing('#haritaView')) HA.pages.harita.render(); if (S.page === 'simdi') paintMini(); HA.renderNav(); if (wallOn) wallPaint(); }, 300); };

  // ============================================================ harita
  const AMB = new Set(['Ordu', 'Van', 'Ağrı', 'Batman', 'Aydın', 'Uşak', 'Muş', 'Kars', 'Bolu', 'Siirt', 'Hatay', 'Tokat', 'Sakarya'].filter((x) => !['Siirt', 'Hatay', 'Sakarya'].includes(x)));
  const PRE = MAP.prov.map(([id, n]) => {
    const up = n.toLocaleUpperCase('tr-TR'), b = '(?<![\\p{L}\\p{N}])';
    return [id, n, AMB.has(n)
      ? new RegExp(`${b}(${n}|${up})([’'‘](d[ae]|t[ae]|n[ıiuü]n|[ıiuü]n|y[ae]|[ae](?!\\p{L})|l[ıiuü])|\\s+(İl|Valili|Büyükşehir|Belediye|Cumhuriyet Başsavcı|İl Emniyet|VALİLİ|BÜYÜKŞEHİR|BELEDİYE))`, 'u')
      : new RegExp(`${b}(${n}|${up})(?!\\p{Ll})`, 'u')];
  });
  function provsOf(i) {
    if (i._pv) return i._pv;
    const t = `${i.title} ${nm(i)}`;
    return (i._pv = PRE.filter(([, , re]) => re.test(t)).map((p) => p[0]));
  }
  function provCounts(hours) {
    const A = new Date(Date.now() - hours * H).toISOString(), m = new Map(), done = new Set();
    for (const i of S.items) {
      if (i.ts < A) break; if (isKap(i) || isTrend(i) || i.s === 'mgm' || !visibleBase(i)) continue;
      const e = S.ev.get(i.id); if (e) { if (done.has(e)) continue; done.add(e); }
      const set = new Set(e ? e.members.flatMap(provsOf) : provsOf(i)); if (set.size > 6) continue;
      set.forEach((p) => (m.get(p) || m.set(p, []).get(p)).push(e ? e.lead : i));
    }
    return m;
  }
  const LV = { yellow: ['Sarı', 1], orange: ['Turuncu', 2], red: ['Kırmızı', 3] };
  function warnings() { const n = Date.now(); return (S.trends.mgm || []).filter((w) => new Date(w.to) > n && new Date(w.from) - n < 12 * H); }
  let mapN = 0;
  function mapSVG({ hours = 24, layers = { news: 1, mgm: 1, quake: 1 }, sel = 0, labels = false } = {}) {
    const uid = 'hx' + (++mapN);
    const pc = provCounts(hours), max = Math.max(6, ...[...pc.values()].map((l) => l.length));
    const step = (n) => (!n ? 0 : Math.min(5, 1 + Math.floor((Math.log(n) / Math.log(max)) * 4.2)));
    const warn = new Map(); if (layers.mgm) warnings().forEach((w) => w.plates.forEach((p) => { if (!warn.has(p) || LV[warn.get(p)][1] < LV[w.lvl][1]) warn.set(p, w.lvl); }));
    const qs = layers.quake ? quakes(2).reverse() : [];
    return `<svg class="tr" viewBox="0 0 ${MAP.w} ${MAP.h}" role="img" aria-label="Türkiye haritası">
      <defs>${['yellow', 'orange', 'red'].map((l) => `<pattern id="${uid}-${l}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.6" height="7" class="hx-${l}"/></pattern>`).join('')}</defs>
      <path class="land" d="${MAP.land}"/><path class="bord" d="${MAP.borders}"/>
      <g class="provs">${MAP.prov.map(([id, n, d]) => `<path d="${d}" data-pv="${id}" class="pv h${layers.news ? step(pc.get(id)?.length) : 0} ${sel === id ? 'sel' : ''}"><title>${esc(n)}${pc.get(id) ? `: ${pc.get(id).length} gelişme` : ''}${warn.has(id) ? `, ${LV[warn.get(id)][0].toLowerCase()} uyarı` : ''}</title></path>`).join('')}</g>
      <g class="warns">${[...warn].map(([id, l]) => `<path d="${MAP.prov.find((p) => p[0] === id)[2]}" fill="url(#${uid}-${l})"/>`).join('')}</g>
      <path class="lake" d="${MAP.lakes}"/>
      ${sel ? `<path class="selo" d="${MAP.prov.find((p) => p[0] === sel)[2]}"/>` : ''}
      ${labels ? `<g class="plab">${MAP.prov.filter((p) => pc.get(p[0])?.length >= 3 || [6, 34, 35].includes(p[0])).map((p) => `<text x="${p[3]}" y="${p[4] + 3}">${esc(p[1])}</text>`).join('')}</g>` : ''}
      <g class="qks">${qs.map((q) => { const [x, y] = proj(q.lon, q.lat), age = (Date.now() - new Date(q.t)) / H; return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" class="qk ${age < 1 ? 'now' : age < 6 ? 'rec' : ''}">${age < 1 ? `<circle class="ring" r="${(q.m * q.m * 0.9).toFixed(1)}"/>` : ''}<circle r="${Math.max(2.2, (q.m - 1) ** 1.7 * 1.5).toFixed(1)}"/><title>${num(q.m, 1)} ${esc(q.place)}, ${fmtTime(q.t)}, ${q.dep} km</title></g>`; }).join('')}</g>
    </svg>`;
  }
  const qRow = (q) => `<li><b class="mag ${q.m >= 5 ? 'm5' : q.m >= 4 ? 'm4' : ''}">${num(q.m, 1)}</b><a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.place)}</a><span>${q.dep} km</span><time>${fmtTime(q.t)}</time></li>`;

  const HR = { h: LS.get('mapH', 24), layers: LS.get('mapL', { news: 1, mgm: 1, quake: 1 }), sel: 0 };
  HA.pages.harita = {
    render() {
      const pc = provCounts(HR.h), w = warnings(), q = quakes(2), sel = HR.sel && MAP.prov.find((p) => p[0] === HR.sel);
      const top = [...pc].sort((a, b) => b[1].length - a[1].length).slice(0, 10);
      const list = sel ? (pc.get(HR.sel) || []) : [];
      $('#haritaView').innerHTML = `<div class="view-head"><div class="vh-title"><h1>Harita</h1><p>Son ${HR.h} saatte başlığında il adı geçen gelişmeler, meteoroloji uyarıları ve canlı depremler</p></div></div>
        <div class="filters"><div class="seg" data-mh>${[6, 24, 48].map((h) => `<button data-h="${h}" class="${HR.h === h ? 'on' : ''}">${h} saat</button>`).join('')}</div>
          ${[['news', 'Haber yoğunluğu'], ['mgm', 'Hava uyarıları'], ['quake', 'Depremler']].map(([k, t]) => `<label class="tog"><input type="checkbox" data-ml="${k}" ${HR.layers[k] ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
        <div class="mapwrap"><div class="mapbox">${mapSVG({ hours: HR.h, layers: HR.layers, sel: HR.sel, labels: true })}
          <div class="legend"><span>Az</span>${[1, 2, 3, 4, 5].map((n) => `<i class="h${n}"></i>`).join('')}<span>Çok gelişme</span></div></div></div>
        ${sel ? `<section class="panel"><header><h2>${esc(sel[1])}</h2><div class="row"><button class="btn ghost sm" data-pvq="${esc(sel[1])}">Akışta ara</button><button class="btn ghost sm" data-pvx>Kapat</button></div></header>${w.filter((x) => x.plates.includes(HR.sel)).map((x) => `<p class="wline ${x.lvl}">${LV[x.lvl][0]} uyarı: ${esc(x.kinds)}, ${fmtTime(x.from)}–${fmtTime(x.to)}</p>`).join('')}<ol class="feed">${list.map(itemHTML).join('') || '<li class="empty">Bu il için kayıt yok</li>'}</ol></section>` : ''}
        <div class="cols3">
          <section class="panel"><header><h2>En hareketli iller</h2></header><ol class="obars">${top.map(([id, l]) => `<li data-pvs="${id}"><span>${esc(MAP.prov.find((p) => p[0] === id)[1])}</span><i style="--w:${Math.round((l.length / top[0][1].length) * 100)}%"></i><b>${l.length}</b></li>`).join('') || '<li class="hint">Kayıt yok</li>'}</ol></section>
          <section class="panel"><header><h2>Depremler</h2><small>${q.length} kayıt, 24 saat</small></header><ol class="qlist">${q.sort((a, b) => b.t.localeCompare(a.t)).slice(0, 14).map(qRow).join('') || `<li class="hint">${Q.ok ? '2 ve üzeri deprem yok' : 'Deprem verisine ulaşılamıyor'}</li>`}</ol><p class="hint">Anlık veri EMSC’den gelir ve ilk ölçümdür. Haberde <a href="https://deprem.afad.gov.tr/last-earthquakes.html" target="_blank" rel="noopener">AFAD</a> ya da <a href="http://www.koeri.boun.edu.tr/scripts/lst0.asp" target="_blank" rel="noopener">Kandilli</a> değerini kullanın.</p></section>
          <section class="panel"><header><h2>Hava uyarıları</h2><small>MGM</small></header>${w.length ? w.sort((a, b) => LV[b.lvl][1] - LV[a.lvl][1]).map((x) => `<p class="wline ${x.lvl}"><b>${esc(x.kinds)}</b> ${x.plates.map((p) => MAP.prov.find((z) => z[0] === p)?.[1]).filter(Boolean).join(', ')} <time>${fmtTime(x.from)}–${fmtTime(x.to)}</time></p>`).join('') : '<p class="hint">Geçerli uyarı yok</p>'}</section>
        </div>`;
    },
  };
  $('#haritaView').addEventListener('click', (e) => {
    const p = e.target.closest('[data-pv],[data-pvs]'), h = e.target.closest('[data-h]');
    if (e.target.closest('[data-pvx]')) { HR.sel = 0; return HA.pages.harita.render(); }
    const qv = e.target.closest('[data-pvq]'); if (qv) return search(qv.dataset.pvq);
    if (h) { HR.h = +h.dataset.h; LS.set('mapH', HR.h); return HA.pages.harita.render(); }
    if (p) { const id = +(p.dataset.pv || p.dataset.pvs); HR.sel = HR.sel === id ? 0 : id; HA.pages.harita.render(); return $('#haritaView .panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    onFeedClick(e);
  });
  $('#haritaView').addEventListener('change', (e) => { const k = e.target.dataset.ml; if (k) { HR.layers[k] = e.target.checked ? 1 : 0; LS.set('mapL', HR.layers); HA.pages.harita.render(); } });
  function search(q) { S.q = q; $('#q').value = q; S.limit = 150; go('feed', 'all'); }

  // ============================================================ ajanda
  const CATS = { ekonomi: 'Ekonomi', egitim: 'Eğitim', gun: 'Özel gün', siyaset: 'Siyaset', spor: 'Spor', diger: 'Diğer' };
  function events(days = 400) {
    const t0 = istDay(), out = [...(S.calendar.events || []), ...LS.get('ajanda', []).map((e) => ({ ...e, mine: true }))].filter((e) => e.d >= t0);
    for (const w of S.calendar.weekly || []) for (let k = 0; k < 35; k++) { const d = new Date(ist().getTime() + k * 864e5); if (d.getUTCDay() === w.wd) out.push({ ...w, d: d.toISOString().slice(0, 10), weekly: true }); }
    const lim = new Date(ist().getTime() + days * 864e5).toISOString().slice(0, 10);
    return out.filter((e) => e.d <= lim).sort((a, b) => (a.d + (a.t || '99')).localeCompare(b.d + (b.t || '99')));
  }
  const evDate = (e) => new Date(`${e.d}T${e.t || '00:00'}:00+03:00`);
  function until(e) {
    const ms = evDate(e) - Date.now(), days = Math.round((new Date(e.d) - new Date(istDay())) / 864e5);
    if (days <= 0) { if (!e.t) return 'bugün'; if (ms < -10 * 60e3) return 'açıklandı'; if (ms < 0) return 'şimdi'; return ms < H ? `${Math.ceil(ms / 60e3)} dk` : `${Math.floor(ms / H)} sa ${Math.floor((ms % H) / 60e3)} dk`; }
    return days === 1 ? 'yarın' : `${days} gün`;
  }
  function nextHot() { return events(30).find((e) => e.hot && e.cat !== 'gun' && evDate(e) > Date.now() - 5 * 60e3) || null; }
  HA.todayCount = () => events(0).length;
  const dLong = (d) => new Date(d + 'T12:00:00+03:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
  const evRow = (e, short) => `<li class="${e.hot ? 'hot' : ''}"><time>${e.t || (short ? '' : 'Gün boyu')}</time><div><b>${esc(e.title)}</b>${e.est ? '<span class="flag p1">Tarihi teyit edin</span>' : ''}${short ? '' : `<small>${esc([...new Set([CATS[e.cat], e.note, e.src])].filter(Boolean).join('. '))}</small>`}</div><span class="un">${until(e)}</span>${short ? '' : `<span class="row"><button class="mini" data-ics="${esc(JSON.stringify({ d: e.d, t: e.t, title: e.title, note: e.note }))}">Takvime ekle</button>${e.mine || e.user ? `<button class="mini" data-evdel="${esc(e.id || '')}">Sil</button>` : ''}</span>`}</li>`;
  const AJ = { cat: '' };
  HA.pages.ajanda = {
    render() {
      const list = events().filter((e) => !AJ.cat || e.cat === AJ.cat), by = {}; list.forEach((e) => (by[e.d] ||= []).push(e));
      const t0 = istDay(), t1 = istDay(Date.now() + 864e5);
      $('#ajandaView').innerHTML = `<div class="view-head"><div class="vh-title"><h1>Ajanda</h1><p>Açıklanacak veriler, kararlar, sınavlar ve özel günler. Saatler İstanbul saatidir.</p></div><div class="vh-tools"><button class="btn red" data-evadd>Ajandaya ekle</button></div></div>
        <div class="filters"><div class="seg" data-ac><button data-c="" class="${AJ.cat ? '' : 'on'}">Tümü</button>${Object.entries(CATS).filter(([k]) => events().some((e) => e.cat === k)).map(([k, v]) => `<button data-c="${k}" class="${AJ.cat === k ? 'on' : ''}">${v}</button>`).join('')}</div></div>
        <div class="agenda">${Object.entries(by).slice(0, 60).map(([d, l]) => `<section class="${d === t0 ? 'today' : ''}"><h2>${d === t0 ? 'Bugün' : d === t1 ? 'Yarın' : dLong(d)}${d <= t1 ? `<small>${dLong(d)}</small>` : ''}</h2><ol class="evs">${l.map((e) => evRow(e)).join('')}</ol></section>`).join('') || '<p class="empty">Bu türde kayıt yok</p>'}</div>`;
    },
  };
  function eventDialog() {
    openDialog(`<h3>Ajandaya ekle</h3>
      <label class="field">Ne olacak?<input type="text" id="evT" placeholder="Örn. Kabine toplantısı sonrası açıklama" autocomplete="off"></label>
      <div class="row"><label class="field" style="flex:1 1 150px">Gün<input type="date" id="evD" value="${istDay()}"></label><label class="field" style="flex:1 1 110px">Saat<input type="time" id="evH"></label><label class="field" style="flex:1 1 130px">Tür<select id="evC">${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label></div>
      <label class="field">Not<input type="text" id="evN" autocomplete="off"></label>
      <label class="tog"><input type="checkbox" id="evTeam" ${LS.get('ghToken', '') ? 'checked' : ''}><span>Tüm ekip görsün</span></label><div id="evMsg"></div>
      <div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="evSave">Ekle</button></div>`);
    $('#evSave').onclick = async () => {
      const e = { id: 'e' + Date.now().toString(36), title: $('#evT').value.trim(), d: $('#evD').value, t: $('#evH').value, cat: $('#evC').value, note: $('#evN').value.trim(), hot: 1, src: S.me || 'Ekip' };
      if (!e.title || !e.d) return toast('Başlık ve gün gerekli');
      if ($('#evTeam').checked) {
        $('#evSave').disabled = true;
        const r = await HA.saveRepoJSON('config/calendar-user.json', 'events', (l) => [...l.filter((x) => x.d >= istDay(Date.now() - 7 * 864e5)), e], `Ajanda: ${e.title}`);
        $('#evSave').disabled = false;
        if (!r.ok) { $('#evMsg').innerHTML = r.html; return; }
        S.calendar.events = [...(S.calendar.events || []), { ...e, user: true }];
      } else LS.set('ajanda', [...LS.get('ajanda', []), e]);
      dlg.close(); toast('Ajandaya eklendi'); HA.renderNav(); HA.renderMain();
    };
  }
  function ics(e) {
    const z = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, ''), a = evDate(e), day = e.d.replace(/-/g, '');
    const nx = new Date(new Date(e.d + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10).replace(/-/g, '');
    const t = (s) => String(s || '').replace(/([,;\\])/g, '\\$1');
    const txt = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Haber Atlasi//TR', 'BEGIN:VEVENT', `UID:${day}-${slug(e.title)}@haber-atlasi`, `DTSTAMP:${z(new Date())}`, ...(e.t ? [`DTSTART:${z(a)}`, `DTEND:${z(new Date(a.getTime() + 30 * 60e3))}`] : [`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${nx}`]), `SUMMARY:${t(e.title)}`, `DESCRIPTION:${t(e.note)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Hatırlatma', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([txt], { type: 'text/calendar' })); l.download = `${slug(e.title)}.ics`; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 5000);
  }
  $('#ajandaView').addEventListener('click', async (e) => {
    const c = e.target.closest('[data-c]'), i = e.target.closest('[data-ics]'), x = e.target.closest('[data-evdel]');
    if (c) { AJ.cat = c.dataset.c; return HA.pages.ajanda.render(); }
    if (e.target.closest('[data-evadd]')) return eventDialog();
    if (i) return ics(JSON.parse(i.dataset.ics));
    if (x) {
      const id = x.dataset.evdel, mine = LS.get('ajanda', []);
      if (mine.some((m) => m.id === id)) LS.set('ajanda', mine.filter((m) => m.id !== id));
      else { const r = await HA.saveRepoJSON('config/calendar-user.json', 'events', (l) => l.filter((m) => m.id !== id), 'Ajanda kaydı silindi'); if (!r.ok) return openDialog(`<h3>Silinemedi</h3>${r.html}<div class="row end"><button class="btn" value="close">Kapat</button></div>`); S.calendar.events = S.calendar.events.filter((m) => m.id !== id); }
      toast('Ajandadan silindi'); HA.renderNav(); HA.pages.ajanda.render();
    }
  });

  // ============================================================ bizde yok
  const GP = { h: LS.get('gpH', 6), site: LS.get('gpS', 'any'), kind: LS.get('gpK', 'all') };
  function gapScope(hours) { const A = Date.now() - hours * H; return C.st.filter((s) => new Date(s.first) > A || (s.srcs.length > 1 && new Date(s.ts) > A)); }
  const siteLang = (id) => S.own.sites.find((x) => x.id === id)?.lang || 'tr';
  const storyLang = (s) => (s.members.every((m) => EN.has(m.s)) ? 'en' : 'tr');
  function gapList(hours, site) {
    if (!(S.own.items || []).length) return [];
    return gapScope(hours).filter((s) => {
      if (!(s.srcs.length > 1 || s.p >= 1 || s.tr)) return false; // tek kaynaklı sıradan kayıt eksik sayılmaz
      const c = covOf(s.members), lang = storyLang(s);
      return site === 'any' ? !S.own.sites.some((x) => x.lang === lang && c[x.id]) : siteLang(site) === lang && !c[site];
    }).sort((a, b) => b.score - a.score);
  }
  const srcLine = (s) => { const n = s.srcs.map((x) => src(x).name || x); return n.length > 4 ? `${n.slice(0, 3).join(', ')} ve ${n.length - 3} kaynak daha` : n.join(', '); };
  const covChips = (s) => { const c = covOf(s.members), lang = storyLang(s); return `<span class="cchips">${S.own.sites.filter((x) => x.lang === lang || c[x.id]).map((x) => c[x.id] ? `<a class="yes" href="${esc(c[x.id].u)}" target="_blank" rel="noopener" title="${esc(c[x.id].t)}">${esc(x.short)} ${tmD(c[x.id].d)}</a>` : `<span class="no" title="${esc(x.name)}: eşleşen haber bulunamadı">${esc(x.short)}</span>`).join('')}</span>`; };
  function storyHTML(s, big) {
    const i = s.lead, bars = Array(12).fill(0); s.members.forEach((m) => { const h = Math.floor((Date.now() - new Date(m.ts)) / H); if (h < 12) bars[11 - h]++; });
    return `<li class="story ${big ? 'big' : ''} p${s.p}${s.members.some((m) => S.arrived.has(m.id)) ? ' arrive' : ''}" data-id="${esc(i.id)}"><div class="sh"><a class="ttl" href="${esc(i.url)}" target="_blank" rel="noopener" data-act="open">${esc(i.title)}</a>
      <div class="smeta">${s.p === 2 ? '<span class="flag p2">ACİL</span>' : ''}${s.srcs.length > 1 ? `<b>${s.srcs.length} kaynak</b>` : ''}<span>${esc(srcLine(s))}</span><span>${s.members.length > 1 ? `ilk ${fmtTime(s.first)}, son ${ago(s.ts)}` : ago(s.ts)}</span>${s.tr ? `<span class="trd" title="Trendlerde">Trend: ${esc(s.tr)}</span>` : ''}${statusBadge(i.id)}</div>
      ${s.members.length > 1 && big ? `<div class="also">${s.members.filter((m) => m.id !== i.id).slice(-4).map((m) => `<a href="${esc(m.url)}" target="_blank" rel="noopener" title="${esc(m.title)}">${esc(nm(m))} <time>${fmtTime(m.ts)}</time></a>`).join('')}</div>` : ''}</div>
      <div class="sr">${covChips(s)}<span class="sbtns"><button type="button" class="mini" data-act="st" data-st="alindi">Al</button><button type="button" class="mini" data-act="dosya">Dosya</button><button type="button" class="mini" data-act="atolye">Başlık</button><button type="button" class="mini" data-act="dogrula">Doğrula</button></span></div></li>`;
  }
  HA.pages.bizde = {
    render() {
      const own = S.own.items || [], v = $('#bizdeView');
      const kindOk = (s) => GP.kind === 'all' || (GP.kind === 'ajans' ? s.members.some((m) => AG.has(m.s) && !EN.has(m.s)) : GP.kind === 'dunya' ? storyLang(s) === 'en' : s.members.some((m) => !AG.has(m.s)));
      const list = gapList(GP.h, GP.site).filter(kindOk), scope = gapScope(GP.h).filter((s) => (s.srcs.length > 1 || s.p >= 1 || s.tr) && kindOk(s));
      const per = S.own.sites.map((x) => {
        const sc = scope.filter((s) => storyLang(s) === x.lang), hit = sc.map((s) => ({ s, c: covOf(s.members)[x.id] })).filter((z) => z.c);
        const lag = hit.map((z) => new Date(z.c.d) - new Date(z.s.first)).filter((d) => d > 0 && d < 12 * H);
        return { x, n: sc.length, hit: hit.length, lag: median(lag), hr: own.filter((o) => o.s === x.id && Date.now() - new Date(o.d) < H).length };
      });
      v.innerHTML = `<div class="view-head"><div class="vh-title"><h1>Bizde yok</h1><p>Birden çok kaynağa düşen, önemli ya da trend olan gelişmelerden kendi sitelerimizde eşleşen haber bulunamayanlar</p></div></div>
        <div class="filters"><div class="seg" data-gh>${[3, 6, 12, 24].map((h) => `<button data-gph="${h}" class="${GP.h === h ? 'on' : ''}">${h} saat</button>`).join('')}</div>
          <div class="seg"><button data-gps="any" class="${GP.site === 'any' ? 'on' : ''}">Hiçbirinde yok</button>${S.own.sites.map((x) => `<button data-gps="${x.id}" class="${GP.site === x.id ? 'on' : ''}">${esc(x.short)}’de yok</button>`).join('')}</div>
          <div class="seg">${[['all', 'Hepsi'], ['ajans', 'Yerli ajans'], ['resmi', 'Resmî'], ['dunya', 'Dünya']].map(([k, t]) => `<button data-gpk="${k}" class="${GP.kind === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        ${own.length ? `<div class="sitebar">${per.map((p) => `<div><b>${esc(p.x.name)}</b><span class="bar" style="--w:${p.n ? Math.round((p.hit / p.n) * 100) : 0}%"></span><small>${p.n ? `${p.n} gelişmeden ${p.hit} tanesi var` : 'bu dönemde karşılaştırılacak gelişme yok'}${p.lag ? `, ortanca ${mins(p.lag)} sonra girilmiş` : ''}. Son 1 saatte ${p.hr} yayın.</small></div>`).join('')}</div>` : ''}
        <ol class="stories">${own.length ? list.slice(0, 80).map((s) => storyHTML(s, true)).join('') || '<li class="empty"><b>Eksik görünmüyor</b>Bu aralıktaki gelişmelerin hepsi için eşleşen bir haberiniz var.</li>' : '<li class="empty"><b>Yayın listesi bekleniyor</b>Sitelerinizin yayın listesi ilk taramada gelir.</li>'}</ol>
        <p class="hint foot">Eşleştirme başlık ve anahtar kelime benzerliğine göre yapılır; farklı kurulmuş başlıklar gözden kaçabilir. Türkiye Today yalnızca İngilizce kaynaklarla karşılaştırılır.</p>`;
    },
  };
  $('#bizdeView').addEventListener('click', (e) => {
    const b = e.target.closest('button'); const d = b?.dataset || {};
    if (d.gph) { GP.h = +d.gph; LS.set('gpH', GP.h); return HA.pages.bizde.render(); }
    if (d.gps) { GP.site = d.gps; LS.set('gpS', GP.site); return HA.pages.bizde.render(); }
    if (d.gpk) { GP.kind = d.gpk; LS.set('gpK', GP.kind); return HA.pages.bizde.render(); }
    onFeedClick(e);
  });

  // ============================================================ şu an
  function paintMini() { const m = $('#miniMap'); if (m) m.innerHTML = mapSVG({ hours: 24 }); const l = $('#miniQ'); if (l) l.innerHTML = miniQ(); }
  function miniQ() {
    const q = quakes(3)[0] || quakes(2)[0], w = warnings(), n = new Set(w.flatMap((x) => x.plates)).size;
    return `${q ? `<span><b class="mag ${q.m >= 4 ? 'm4' : ''}">${num(q.m, 1)}</b> ${esc(q.place)}, ${ago(q.t)}</span>` : ''}${n ? `<span><i class="wdot"></i> ${n} ilde hava uyarısı</span>` : ''}` || '<span>Deprem ve hava uyarısı yok</span>';
  }
  HA.pages.simdi = {
    render() {
      const now = ist(), hr = S.items.filter((i) => Date.now() - new Date(i.f || i.ts) < H && visibleBase(i)).length;
      const grow = C.st.filter((s) => (s.srcs.length > 1 || s.p === 2 || s.tr) && Date.now() - new Date(s.ts) < 12 * H).sort((a, b) => b.score - a.score);
      const top = grow.slice(0, 7), used = new Set(top.map((s) => s.lead.id));
      const gap = gapList(6, 'any').filter((s) => !used.has(s.lead.id)).slice(0, 5);
      const off = S.items.filter((i) => !AG.has(i.s) && !isKap(i) && !isTrend(i) && i.s !== 'x-hesaplar' && visibleBase(i)).slice(0, 9);
      const kap = S.items.filter((i) => isKap(i) && i.p >= 1 && Date.now() - new Date(i.ts) < 12 * H).slice(0, 5);
      const ev = events(7).filter((e) => !(e.d === istDay() && e.t && evDate(e) < Date.now() - H)), today = ev.filter((e) => e.d === istDay()), later = ev.filter((e) => e.d > istDay() && (e.hot || ev.length < 6)).slice(0, Math.max(3, 6 - today.length));
      const row = (i) => `<li data-id="${esc(i.id)}"><time>${fmtTime(i.ts)}</time><div><a class="ttl" href="${esc(i.url)}" target="_blank" rel="noopener" data-act="open">${esc(i.title)}</a><small>${esc(nm(i))}${i.p === 2 ? ' <span class="flag p2">ACİL</span>' : ''}</small></div></li>`;
      $('#simdiView').innerHTML = `<div class="view-head"><div class="vh-title"><h1>Şu an</h1><p>${now.toLocaleDateString('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', weekday: 'long' })}. Son bir saatte <b>${hr}</b> yeni kayıt geldi.</p></div><div class="vh-tools"><button class="btn ghost sm" data-wall>Duvar ekranı</button></div></div>
        <div class="now">
          <section class="n-main"><header><h2>Büyüyen gelişmeler</h2><button class="link" data-gof="hot">Tüm önemliler</button></header><ol class="stories">${top.map((s, k) => storyHTML(s, k === 0)).join('') || '<li class="empty">Şu an birden çok kaynağa düşen gelişme yok</li>'}</ol></section>
          <aside class="n-side">
            <section class="mapcard"><button type="button" class="mini-map" id="miniMap" data-gop="harita" aria-label="Haritayı aç">${mapSVG({ hours: 24 })}</button><div class="mq" id="miniQ">${miniQ()}</div></section>
            <section><header><h2>Ajanda</h2><button class="link" data-gop="ajanda">Tümü</button></header><ol class="evs sm">${today.map((e) => evRow(e, true)).join('')}${later.map((e) => `<li class="${e.hot ? 'hot' : ''}"><time>${new Date(e.d + 'T12:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })}</time><div><b>${esc(e.title)}</b></div><span class="un">${e.t || until(e)}</span></li>`).join('') || (today.length ? '' : '<li class="hint">Bu hafta kayıt yok</li>')}</ol></section>
            <section><header><h2>Yükselen konular</h2><small>son 3 saat</small></header><ol class="rise">${C.rise.map((r) => { const m = Math.max(...r.bars, 1); return `<li><button type="button" data-find="${esc(r.word)}"><b>${esc(r.word)}</b><span class="hb" aria-hidden="true">${r.bars.map((b) => `<i style="height:${Math.max(6, (b / m) * 100)}%"></i>`).join('')}</span><em>${r.c3} kayıt</em></button></li>`; }).join('') || '<li class="hint">Belirgin sıçrama yok</li>'}</ol></section>
          </aside>
          <section class="n-gap"><header><h2>Bizde yok</h2><button class="link" data-gop="bizde">${C.gap} gelişme</button></header>${gap.length ? `<ol class="stories">${gap.map((s) => storyHTML(s)).join('')}</ol>` : `<p class="hint">${(S.own.items || []).length ? 'Yukarıdakiler dışında eksik görünmüyor.' : 'Sitelerinizin yayın listesi bekleniyor.'}</p>`}</section>
          <section class="n-off"><header><h2>Resmî kaynaklardan</h2><button class="link" data-gof="cat-devlet">Devlet masası</button></header><ol class="wire">${off.map(row).join('')}</ol></section>
          ${kap.length ? `<section class="n-kap"><header><h2>Önemli KAP bildirimleri</h2><button class="link" data-gof="cat-borsa">KAP masası</button></header><ol class="wire">${kap.map(row).join('')}</ol></section>` : ''}
        </div>`;
    },
  };
  $('#simdiView').addEventListener('click', (e) => {
    const b = e.target.closest('button'), d = b?.dataset || {};
    if ('wall' in d) return wall();
    if (d.gop) return go(d.gop);
    if (d.gof) return go('feed', d.gof);
    if (d.find) return search(d.find);
    onFeedClick(e);
  });

  // ============================================================ haber dosyaları
  const DS = { sel: LS.get('dosyaSel', '') };
  const saveDos = () => LS.set('dosyalar', S.dosya);
  const snap = (i) => ({ id: i.id, ts: i.ts, s: i.s, n: nm(i), title: i.title, url: i.url, sum: i.sum });
  const kwOf = (d) => (d.kw || []).map(norm).filter(Boolean);
  function related(d) {
    const kw = kwOf(d); if (!kw.length) return [];
    const have = new Set([...d.items.map((x) => x.id), ...(d.skip || [])]);
    const seen = new Set(d.items.map((x) => S.ev.get(x.id)).filter(Boolean));
    return S.items.filter((i) => {
      if (have.has(i.id) || isTrend(i) || !kw.some((k) => norm(i.title).includes(k))) return false;
      const e = S.ev.get(i.id); if (!e) return true; if (seen.has(e)) return false; seen.add(e); return true;
    });
  }
  function guessKw(it) { return [...new Set(it.title.replace(/[’'`´]\p{L}+/gu, '').split(/[^\p{L}\p{N}-]+/u).filter((w, k) => k > 0 && w.length >= 4 && /^\p{Lu}\p{Ll}/u.test(w)))].slice(0, 2); }
  HA.addToDosya = (it) => {
    const e = S.shownEv.get(it.id) || S.ev.get(it.id), items = (e ? e.members : [it]).map(snap);
    const put = (d) => { const have = new Set(d.items.map((x) => x.id)); d.items.push(...items.filter((x) => !have.has(x.id))); d.at = new Date().toISOString(); saveDos(); dlg.close(); toast(`“${d.name}” dosyasına eklendi`); HA.renderNav(); HA.renderMain(); };
    const open = S.dosya.filter((d) => !d.closed);
    openDialog(`<h3>Haber dosyasına ekle</h3><p>${esc(it.title)}${items.length > 1 ? ` <b>(${items.length} kaynak birlikte eklenir)</b>` : ''}</p>
      ${open.length ? `<div class="picks">${open.map((d) => `<button type="button" class="pick" data-d="${d.id}"><b>${esc(d.name)}</b><small>${d.items.length} kayıt</small></button>`).join('')}</div>` : ''}
      <label class="field">Yeni dosya<input type="text" id="dsN" value="${esc(guessKw(it).join(' '))}" placeholder="Örn. Küba saldırısı" autocomplete="off"></label>
      <label class="field">Takip kelimeleri <small>virgülle; bu kelimeler geçen yeni kayıtlar dosyada önerilir</small><input type="text" id="dsK" value="${esc(guessKw(it).join(', '))}" autocomplete="off"></label>
      <div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="dsNew">Yeni dosya aç</button></div>`);
    $('#dlgBody').onclick = (ev) => {
      const p = ev.target.closest('[data-d]'); if (p) return put(S.dosya.find((d) => d.id === p.dataset.d));
      if (ev.target.id === 'dsNew') { const name = $('#dsN').value.trim(); if (!name) return toast('Dosyaya bir ad verin'); const d = { id: 'd' + Date.now().toString(36), name, kw: $('#dsK').value.split(',').map((x) => x.trim()).filter(Boolean), items: [], notes: [], at: new Date().toISOString() }; S.dosya.unshift(d); DS.sel = d.id; LS.set('dosyaSel', d.id); put(d); }
    };
  };
  const dT = (iso) => new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const line = (d) => [...d.items.map((x) => ({ t: x.ts, x })), ...d.notes.map((n) => ({ t: n.t, n }))].sort((a, b) => a.t.localeCompare(b.t));
  const dosText = (d) => [`${d.name.toLocaleUpperCase('tr-TR')} | zaman çizelgesi`, '', ...line(d).map((r) => r.x ? `${dT(r.t)}  ${r.x.n}: ${r.x.title}\n${r.x.url}` : `${dT(r.t)}  NOT: ${r.n.text}`), '', `Hazırlayan: ${S.me || 'Haber masası'}, ${dT(new Date().toISOString())}`].join('\n');
  HA.pages.dosya = {
    render() {
      if (typing('#dosyaView')) return;
      const all = S.dosya; let d = all.find((x) => x.id === DS.sel) || all.find((x) => !x.closed) || all[0]; if (d) DS.sel = d.id;
      const rel = d ? related(d) : [];
      $('#dosyaView').innerHTML = `<div class="view-head"><div class="vh-title"><h1>Haber dosyaları</h1><p>Bir konunun bütün kayıtlarını, notlarınızı ve kaynaklarını tek zaman çizelgesinde toplayın. Dosyalar bu tarayıcıda saklanır; kodla paylaşabilirsiniz.</p></div><div class="vh-tools"><button class="btn ghost sm" data-ds="import">Kodla ekle</button><button class="btn red" data-ds="new">Yeni dosya</button></div></div>
        ${all.length ? `<div class="dos"><nav class="dlist">${all.map((x) => `<button type="button" data-dsel="${x.id}" class="${d.id === x.id ? 'on' : ''} ${x.closed ? 'cl' : ''}"><b>${esc(x.name)}</b><small>${x.items.length} kayıt${x.closed ? ', kapalı' : related(x).length ? `, ${related(x).length} öneri` : ''}</small></button>`).join('')}</nav>
        <article class="dbody"><header><h2>${esc(d.name)}</h2><div class="row"><button class="btn sm" data-ds="copy">Çizelgeyi kopyala</button><button class="btn ghost sm" data-ds="share">Paylaşım kodu</button><button class="btn ghost sm" data-ds="edit">Düzenle</button><button class="btn ghost sm" data-ds="close">${d.closed ? 'Yeniden aç' : 'Dosyayı kapat'}</button></div></header>
          ${d.kw?.length ? `<p class="kws">Takip edilen: ${d.kw.map((k) => `<span class="tag">${esc(k)}</span>`).join(' ')}</p>` : ''}
          ${rel.length ? `<section class="rel"><h3>Bu konuda yeni kayıtlar${rel.length > 6 ? ` (${rel.length})` : ''}</h3><ol>${rel.slice(0, 6).map((i) => `<li><time>${fmtTime(i.ts)}</time><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a><small>${esc(nm(i))}</small><span class="row"><button class="mini" data-radd="${esc(i.id)}">Ekle</button><button class="mini" data-rskip="${esc(i.id)}">Geç</button></span></li>`).join('')}</ol></section>` : ''}
          <form class="noteadd" data-noteform><input type="text" id="dsNote" placeholder="Not ekle: görüşme, teyit, eksik bilgi…" autocomplete="off"><button class="btn sm">Ekle</button></form>
          <ol class="tline">${line(d).reverse().map((r) => r.x ? `<li><time>${dT(r.t)}</time><div><a href="${esc(r.x.url)}" target="_blank" rel="noopener">${esc(r.x.title)}</a><small>${esc(r.x.n)}</small></div><button class="mini" data-rmi="${esc(r.x.id)}">Çıkar</button></li>` : `<li class="nt"><time>${dT(r.t)}</time><div><p>${esc(r.n.text)}</p><small>${esc(r.n.by || 'Not')}</small></div><button class="mini" data-rmn="${esc(r.n.t)}">Sil</button></li>`).join('') || '<li class="hint">Akıştaki bir kayıtta “Dosyaya ekle”ye basın; burada tarih sırasıyla görünür.</li>'}</ol></article></div>`
        : '<div class="empty"><b>Henüz dosya yok</b>Akıştaki bir kaydın üstüne gelip “Dosyaya ekle”ye basın ya da yeni bir dosya açın.</div>'}`;
    },
  };
  function dosDialog(d) {
    openDialog(`<h3>${d ? 'Dosyayı düzenle' : 'Yeni dosya'}</h3><label class="field">Dosya adı<input type="text" id="deN" value="${esc(d?.name || '')}" placeholder="Örn. Asgari ücret 2027" autocomplete="off"></label><label class="field">Takip kelimeleri <small>virgülle ayırın</small><input type="text" id="deK" value="${esc((d?.kw || []).join(', '))}" placeholder="asgari ücret, komisyon" autocomplete="off"></label><div class="row end">${d ? '<button type="button" class="btn ghost" id="deX">Dosyayı sil</button>' : ''}<button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="deS">Kaydet</button></div>`);
    $('#deS').onclick = () => { const name = $('#deN').value.trim(); if (!name) return toast('Dosyaya bir ad verin'); const kw = $('#deK').value.split(',').map((x) => x.trim()).filter(Boolean); if (d) Object.assign(d, { name, kw }); else { d = { id: 'd' + Date.now().toString(36), name, kw, items: [], notes: [], at: new Date().toISOString() }; S.dosya.unshift(d); DS.sel = d.id; } saveDos(); dlg.close(); HA.renderNav(); HA.pages.dosya.render(); };
    const x = $('#deX'); if (x) x.onclick = () => { if (!x.dataset.ok) { x.dataset.ok = 1; x.textContent = 'Silmek için tekrar basın'; return; } S.dosya = S.dosya.filter((z) => z !== d); saveDos(); dlg.close(); HA.renderNav(); HA.pages.dosya.render(); };
  }
  $('#dosyaView').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const x = b.dataset, d = S.dosya.find((z) => z.id === DS.sel);
    const redo = () => { document.activeElement?.blur?.(); saveDos(); HA.renderNav(); HA.pages.dosya.render(); };
    if (x.dsel) { DS.sel = x.dsel; LS.set('dosyaSel', x.dsel); return redo(); }
    if (x.ds === 'new') return dosDialog();
    if (x.ds === 'edit') return dosDialog(d);
    if (x.ds === 'copy') return copy(dosText(d), 'Zaman çizelgesi kopyalandı');
    if (x.ds === 'share') return copy(btoa(unescape(encodeURIComponent(JSON.stringify(d)))), 'Paylaşım kodu kopyalandı');
    if (x.ds === 'close') { d.closed = !d.closed; return redo(); }
    if (x.ds === 'import') { openDialog('<h3>Kodla dosya ekle</h3><label class="field">Paylaşım kodu<textarea id="dsC"></textarea></label><div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="dsI">Ekle</button></div>'); $('#dsI').onclick = () => { try { const n = JSON.parse(decodeURIComponent(escape(atob($('#dsC').value.trim())))); if (!n.name || !Array.isArray(n.items)) throw 0; const safe = (u) => /^https?:\/\//.test(u) ? u : '#'; const nd = { id: 'd' + Date.now().toString(36), name: String(n.name), kw: (n.kw || []).map(String), notes: (n.notes || []).map((z) => ({ t: String(z.t), text: String(z.text), by: String(z.by || '') })), items: n.items.map((z) => ({ id: String(z.id), ts: String(z.ts), s: String(z.s), n: String(z.n), title: String(z.title), url: safe(String(z.url)), sum: z.sum ? String(z.sum) : undefined })), at: new Date().toISOString() }; S.dosya.unshift(nd); DS.sel = nd.id; dlg.close(); redo(); toast('Dosya eklendi'); } catch { toast('Kod okunamadı'); } }; return; }
    if (x.radd) { const it = S.byId.get(x.radd); if (it) d.items.push(snap(it)); return redo(); }
    if (x.rskip) { (d.skip ||= []).push(x.rskip); return redo(); }
    if (x.rmi) { d.items = d.items.filter((z) => z.id !== x.rmi); return redo(); }
    if (x.rmn) { d.notes = d.notes.filter((z) => z.t !== x.rmn); return redo(); }
  });
  $('#dosyaView').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#dsNote').value.trim(), d = S.dosya.find((z) => z.id === DS.sel); if (!v || !d) return; d.notes.push({ t: new Date().toISOString(), text: v, by: S.me || '' }); $('#dsNote').value = ''; $('#dsNote').blur(); saveDos(); HA.pages.dosya.render(); $('#dsNote')?.focus(); });

  // ============================================================ başlık atölyesi
  const AT = LS.get('atolye', { t: '', d: '', src: null });
  const cv = document.createElement('canvas').getContext('2d');
  const px = (s, f) => { cv.font = f; return cv.measureText(s).width; };
  const cutPx = (s, f, w) => { if (px(s, f) <= w) return s; let r = s; while (r && px(r + ' ...', f) > w) r = r.replace(/\s*\S+$/, '') || r.slice(0, -1); return r + ' ...'; };
  const mkSlug = (s) => { const w = norm(s.replace(/[’'`´]/g, '')).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-'); let r = ''; for (const x of w) { if ((r + '-' + x).length > 75) break; r += (r ? '-' : '') + x; } return r; };
  HA.openAtolye = (it) => { AT.t = it.title.slice(0, 300); AT.d = it.sum || ''; AT.src = { id: it.id, title: it.title, n: nm(it), url: it.url }; LS.set('atolye', AT); go('atolye'); };
  function simOwn(t) {
    const w = stems(t); if (w.size < 2) return [];
    return (S.own.items || []).map((o) => { const ow = (o._w ||= stems(`${o.t} ${o.k || ''}`)); let c = 0; w.forEach((x) => ow.has(x) && c++); return { o, c, r: c / w.size }; }).filter((x) => x.c >= 2 && x.r >= 0.34).sort((a, b) => b.r - a.r || b.o.d.localeCompare(a.o.d)).slice(0, 7);
  }
  function atMetrics() {
    const box = $('#atOut'); if (!box) return;
    const t = AT.t.trim(), d = AT.d.trim(), G = '20px Arial', w = Math.round(px(t, G)), sl = mkSlug(t);
    const bar = (label, v, max, unit, ok) => `<li class="${ok ? 'ok' : v > max ? 'bad' : 'low'}"><span>${label}</span><i style="--w:${Math.min(100, (v / max) * 100).toFixed(0)}%"></i><b>${v} / ${max}${unit}</b></li>`;
    const words = t.split(/\s+/).filter(Boolean), capsW = words.filter((x) => x.length > 3 && x === x.toLocaleUpperCase('tr-TR') && /\p{L}/u.test(x)).length;
    const src0 = AT.src?.title ? stems(AT.src.title) : null, mine = stems(t); let same = 0; src0?.forEach((x) => mine.has(x) && same++);
    const notes = [];
    if (t) {
      if (w > 600) notes.push(['bad', `Google sonuçlarında kesilir; yaklaşık ${Math.ceil((w - 600) / (w / t.length))} karakter kısaltın.`]);
      if (w < 280) notes.push(['low', 'Başlık kısa; kim, ne, nerede bilgisinden biri eksik olabilir.']);
      if (AT.src && norm(t) === norm(AT.src.title)) notes.push(['low', `Başlık ${AT.src.n} metniyle birebir aynı; kendi cümlenizi kurun.`]);
      if (capsW >= 2) notes.push(['low', 'Birden çok kelime tamamen büyük harfle yazılmış.']);
      if ((t.match(/[!?]/g) || []).length > 1) notes.push(['low', 'Birden fazla ünlem ya da soru işareti var.']);
      if (/(işte|şok|bomba|flaş|inanılmaz|görenler|bakın|gündem oldu|olay yarattı)/i.test(t)) notes.push(['low', 'Merak ya da abartı kalıbı var; Google Discover bu tür başlıkların erişimini azaltabilir.']);
      if (/(iddia|öne sürüldü|ileri sürüldü)/i.test(t)) notes.push(['low', 'Başlıkta iddia var; kaynağını spotta açıkça belirtin.']);
      if (/\d/.test(t)) notes.push(['ok', 'Somut sayı içeriyor.']);
      if (!notes.some((n) => n[0] !== 'ok')) notes.push(['ok', 'Uzunluk ve yazım kontrolünden geçti.']);
    }
    const sim = simOwn(t), site = S.own.sites[0];
    box.innerHTML = t ? `<ul class="meters">${bar('Google başlığı', w, 600, ' px', w >= 280 && w <= 600)}${bar('Bildirim başlığı', t.length, 50, '', t.length <= 50)}${bar('X gönderisi', [...t].length + 24, 280, '', [...t].length + 24 <= 280)}${bar('Google açıklaması', d.length, 155, '', d.length >= 70 && d.length <= 155)}</ul>
      <ul class="chk">${notes.map(([c, x]) => `<li class="${c}">${esc(x)}</li>`).join('')}</ul>
      <div class="prev"><div class="g"><small>Google araması</small><span class="gu">${esc(site?.home?.replace(/^https?:\/\/(www\.)?/, '') || 'site.com')} › ${esc(sl.slice(0, 30))}</span><b>${esc(cutPx(t, G, 600))}</b><p>${esc(d.length > 155 ? d.slice(0, 152).replace(/\s+\S*$/, '') + ' ...' : d || 'Spot yazın; burada açıklama olarak görünür.')}</p></div>
      <div class="p"><small>Telefon bildirimi</small><div><img src="icon-192.png" width="34" height="34" alt=""><span><b>${esc(t.length > 50 ? t.slice(0, 48) + '…' : t)}</b><em>${esc((d || t).slice(0, 95))}${(d || t).length > 95 ? '…' : ''}</em></span></div></div></div>
      <div class="slug"><small>Adres (slug)</small><code>${esc(sl)}</code><button type="button" class="btn ghost sm" data-at="slug">Kopyala</button></div>
      <section class="simo"><h2>Sitelerimizde benzer haberler</h2><p class="hint">Aynı haberi ikinci kez girmemek ve iç bağlantı vermek için.</p><ol>${sim.map((x) => `<li><time>${dT(x.o.d)}</time><a href="${esc(x.o.u)}" target="_blank" rel="noopener">${esc(x.o.t)}</a><small>${esc(S.own.sites.find((z) => z.id === x.o.s)?.short || '')}</small><button type="button" class="mini" data-lnk="${esc(x.o.u)}">Bağlantıyı kopyala</button></li>`).join('') || '<li class="hint">Son iki günde benzer haber bulunamadı</li>'}</ol></section>` : '<p class="empty">Başlık yazın ya da akıştaki bir kayıtta “Başlık”a basın.</p>';
  }
  HA.pages.atolye = {
    render() {
      if ($('#atT') && typing('#atolyeView')) return atMetrics();
      $('#atolyeView').innerHTML = `<div class="view-head"><div class="vh-title"><h1>Başlık atölyesi</h1><p>Başlığın Google’da, bildirimde ve X’te nasıl görüneceğini yazarken görün</p></div><div class="vh-tools"><button class="btn ghost sm" data-at="clear">Temizle</button><button class="btn sm" data-at="copy">Başlık ve spotu kopyala</button></div></div>
        <div class="atl"><div class="atin">${AT.src ? `<p class="from">Kaynak: <a href="${esc(AT.src.url)}" target="_blank" rel="noopener">${esc(AT.src.n)}</a>, “${esc(AT.src.title.slice(0, 140))}”</p>` : ''}
        <label class="field">Başlık<textarea id="atT" rows="2" placeholder="Başlığı yazın">${esc(AT.t)}</textarea></label><label class="field">Spot<textarea id="atD" rows="3" placeholder="Haberin özü, bir iki cümle">${esc(AT.d)}</textarea></label></div><div id="atOut"></div></div>`;
      atMetrics();
    },
  };
  let aT; $('#atolyeView').addEventListener('input', (e) => { if (e.target.id === 'atT') AT.t = e.target.value.replace(/\n/g, ' '); if (e.target.id === 'atD') AT.d = e.target.value.replace(/\n/g, ' '); LS.set('atolye', AT); clearTimeout(aT); aT = setTimeout(atMetrics, 120); });
  $('#atolyeView').addEventListener('click', (e) => {
    const a = e.target.closest('[data-at]')?.dataset.at, l = e.target.closest('[data-lnk]');
    if (a === 'clear') { Object.assign(AT, { t: '', d: '', src: null }); LS.set('atolye', AT); document.activeElement?.blur?.(); HA.pages.atolye.render(); $('#atT').focus(); }
    if (a === 'copy') copy(`${AT.t.trim()}\n\n${AT.d.trim()}`.trim(), 'Başlık ve spot kopyalandı');
    if (a === 'slug') copy(mkSlug(AT.t), 'Adres kopyalandı');
    if (l) copy(l.dataset.lnk, 'Bağlantı kopyalandı');
  });

  // ============================================================ teyit çantası
  const CHECKS = [['k1', 'Haberi ilk elden kaynağından okudum'], ['k2', 'İkinci bağımsız kaynak doğruladı'], ['k3', 'Tarih, yer ve kişi adlarını kontrol ettim'], ['k4', 'Görselin eski ya da başka olaya ait olmadığına baktım'], ['k5', 'İlgili tarafa soruldu ya da resmî açıklama arandı']];
  HA.verifyDialog = (it) => {
    const key = [...(it._w ||= stems(it.title))], words = it.title.replace(/["“”‘]/g, ' ').replace(/[’'`´]\p{L}+/gu, '').split(/[^\p{L}\p{N}.-]+/u).filter((w) => w.length > 2 && key.some((k) => norm(w).startsWith(k.slice(0, 6)))).slice(0, 6).join(' ') || it.title.slice(0, 60);
    const U = (base, q) => base + encodeURIComponent(q), st = S.checks[it.id] || {};
    const e = S.ev.get(it.id), srcs = e ? [...new Set(e.members.map((m) => nm(m)))] : [nm(it)];
    openDialog(`<h3>Doğrula</h3><p>${esc(it.title)}</p>
      <p class="srcs"><b>${srcs.length} kaynak:</b> ${esc(srcs.join(', '))}</p>
      <label class="field">Arama kelimeleri<input type="text" id="vfQ" value="${esc(words)}" autocomplete="off"></label>
      <div class="links" id="vfL"></div>
      <label class="field">Görsel adresi <small>şüpheli fotoğrafın bağlantısı; ilk nerede yayımlandığını arar</small><input type="url" id="vfI" placeholder="https://…/fotograf.jpg" autocomplete="off"></label>
      <div class="links" id="vfV"></div>
      <div class="field">Kontrol listesi<div class="cks">${CHECKS.map(([k, t]) => `<label><input type="checkbox" data-ck="${k}" ${st[k] ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div></div>
      <div class="row end"><button type="button" class="btn ghost" id="vfN">Teyit notunu kopyala</button><button class="btn" value="close">Kapat</button></div>`);
    const L = (t, u) => `<a class="btn ghost sm" href="${esc(u)}" target="_blank" rel="noopener">${t}</a>`;
    const paint = () => {
      const q = $('#vfQ').value.trim(), img = $('#vfI').value.trim(), ok = /^https?:\/\//.test(img);
      $('#vfL').innerHTML = L('Google Haberler', U('https://news.google.com/search?hl=tr&gl=TR&ceid=TR:tr&q=', q + ' when:2d')) + L('X’te son paylaşımlar', U('https://x.com/search?f=live&q=', q)) + L('Google, son 24 saat', U('https://www.google.com/search?tbs=qdr:d&q=', q)) + L('YouTube, yeniler', U('https://www.youtube.com/results?sp=CAI%253D&search_query=', q)) + L('Sayfayı arşivle', 'https://web.archive.org/save/' + it.url) + L('Eski sürümleri', 'https://web.archive.org/web/*/' + it.url);
      $('#vfV').innerHTML = ok ? L('Google Lens', U('https://lens.google.com/uploadbyurl?url=', img)) + L('Yandex Görsel', U('https://yandex.com/images/search?rpt=imageview&url=', img)) + L('TinEye', U('https://tineye.com/search?url=', img)) + L('Bing Görsel', U('https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:', img)) : '';
    };
    paint(); $('#vfQ').oninput = paint; $('#vfI').oninput = paint;
    $('#dlgBody').onclick = (ev) => {
      const c = ev.target.closest('[data-ck]');
      if (c) { const o = (S.checks[it.id] ||= {}); if (c.checked) o[c.dataset.ck] = new Date().toISOString(); else delete o[c.dataset.ck]; const ks = Object.keys(S.checks); ks.slice(0, Math.max(0, ks.length - 200)).forEach((k) => delete S.checks[k]); LS.set('teyitler', S.checks); }
      if (ev.target.id === 'vfN') { const o = S.checks[it.id] || {}; copy([`TEYİT NOTU: ${it.title}`, `Kaynaklar: ${srcs.join(', ')}`, it.url, '', ...CHECKS.map(([k, t]) => `[${o[k] ? 'x' : ' '}] ${t}${o[k] ? ` (${fmtTime(o[k])})` : ''}`), '', `${S.me || 'Haber masası'}, ${dT(new Date().toISOString())}`].join('\n'), 'Teyit notu kopyalandı'); }
    };
  };

  // ============================================================ duvar ekranı
  let wallOn = false, wT, wi = 0, lock;
  function wallPaint() {
    const w = $('#wall'); if (!w || !wallOn) return;
    const lead = C.st.filter((s) => (s.srcs.length > 1 || s.p >= 1) && Date.now() - new Date(s.ts) < 10 * H).sort((a, b) => b.score - a.score).slice(0, 8);
    const s = lead[wi % Math.max(1, lead.length)], fresh = S.items.filter((i) => !isKap(i) && !isTrend(i) && visibleBase(i) && !EN.has(i.s)).slice(0, 7);
    const x = (S.trends.xtrends?.list || []).slice(0, 8), q = quakes(3).slice(0, 3), ev = events(3).filter((e) => evDate(e) > Date.now() - H || !e.t).slice(0, 3);
    $('#wLead').innerHTML = s ? `<div class="wl ${s.p === 2 ? 'ac' : ''}"><p>${s.p === 2 ? '<span class="flag p2">ACİL</span>' : ''}<b>${s.srcs.length > 1 ? `${s.srcs.length} kaynak` : esc(nm(s.lead))}</b> ${ago(s.ts)}</p><h2>${esc(s.lead.title.slice(0, 170))}</h2>${covChips(s)}</div><div class="wdots">${lead.map((_, k) => `<i class="${k === wi % lead.length ? 'on' : ''}"></i>`).join('')}</div>` : '<div class="wl"><h2>Yeni gelişme bekleniyor</h2></div>';
    $('#wNew').innerHTML = fresh.map((i) => `<li class="p${i.p}"><time>${fmtTime(i.ts)}</time><div><b>${esc(i.title.slice(0, 130))}</b><small>${esc(nm(i))}</small></div></li>`).join('');
    $('#wMap').innerHTML = mapSVG({ hours: 24 });
    $('#wQ').innerHTML = q.map((z) => `<li><b class="mag ${z.m >= 4 ? 'm4' : ''}">${num(z.m, 1)}</b> ${esc(z.place)} <time>${fmtTime(z.t)}</time></li>`).join('') || '<li>Son 24 saatte 3 ve üzeri deprem yok</li>';
    $('#wX').innerHTML = x.map((t, k) => `<li><i>${k + 1}</i>${esc(t.name)}</li>`).join('');
    $('#wEv').innerHTML = ev.map((e) => `<li><b>${esc(e.title.slice(0, 60))}</b><span>${until(e)}</span></li>`).join('');
    $('#wMk').innerHTML = MK.map(([id, l, dec]) => { const z = quote(id); return z ? `<div><span>${l}</span><b>${num(z.v, dec === 4 ? 2 : dec)}</b>${chHTML(z.ch)}</div>` : ''; }).join('');
  }
  function wall() {
    if (wallOn) return; wallOn = true; HA.closeDrawers();
    const w = $('#wall'); w.hidden = false; document.body.classList.add('walled');
    w.innerHTML = `<header><div class="wb"><img src="icon.svg" width="44" height="44" alt=""><b>Haber Atlası</b></div><div class="wmk" id="wMk"></div><time data-clock></time><button type="button" class="icon-btn" id="wX0" aria-label="Duvar ekranından çık"><svg viewBox="0 0 24 24" width="26" height="26"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></header>
      <section class="w1" id="wLead"></section><section class="w2"><h3>Son gelenler</h3><ol id="wNew"></ol></section>
      <section class="w3"><div id="wMap"></div><ol id="wQ"></ol></section><section class="w4"><h3>X gündemi</h3><ol id="wX"></ol></section><section class="w5"><h3>Sırada</h3><ol id="wEv"></ol></section>`;
    clock(); wallPaint(); wT = setInterval(() => { wi++; wallPaint(); }, 12000);
    $('#wX0').onclick = HA.closeWall;
    w.requestFullscreen?.().catch(() => {}); navigator.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => {});
    history.replaceState(null, '', '#duvar');
  }
  HA.wall = wall;
  HA.closeWall = () => { if (!wallOn) return; wallOn = false; clearInterval(wT); $('#wall').hidden = true; $('#wall').innerHTML = ''; document.body.classList.remove('walled'); lock?.release?.(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); go(S.page, S.page === 'feed' ? S.view : undefined); };
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && wallOn && HA._fs) HA.closeWall(); HA._fs = !!document.fullscreenElement; });
  $('#btnWall')?.addEventListener('click', wall);

  HA.renderLive = () => { renderMarkets(); clock(); if (wallOn) wallPaint(); };

  // ============================================================ başlat
  setInterval(clock, 1000); clock();
  pollFx(); setInterval(pollFx, 60e3);
  connectBtc(); pollQuakes(false); setInterval(pollQuakes, 60e3); connectQuakes();
  setInterval(() => { if (S.page === 'simdi' && !document.hidden && $('#simdiView').scrollTop < 40) { C.st = stories(24); HA.pages.simdi.render(); } }, 60e3);
}
