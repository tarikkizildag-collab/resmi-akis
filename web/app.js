/* Haber Atlası — istemci (v2). Veri: data/config.json, data/latest.json, data/meta.json, data/archive/*.json */
{
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('ra.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('ra.' + k, JSON.stringify(v)); } catch { /* depolama yok */ } },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TRM = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
  const norm = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/[çğıöşüâîû]/g, (c) => TRM[c]).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const PRI = ['Normal', 'Önemli', 'Acil'];
  // Veri, toplayıcının her turda güncellediği "data" dalından (GitHub ham dosya sunucusu) okunur.
  // Pages yalnızca kod değişince yayınlanır; böylece Pages gecikse de akış güncel kalır.
  // github.io dışında (önizleme, yerel) sayfanın yanındaki data/ klasörü kullanılır.
  const GH = location.hostname.endsWith('.github.io') ? `${location.hostname.split('.')[0]}/${location.pathname.split('/').filter(Boolean)[0] || ''}` : '';
  const RAW = GH && !GH.endsWith('/') ? `https://raw.githubusercontent.com/${GH}/data/public/` : '';
  const DATA = 'data/';
  const POLL_MS = 60000;
  const SCAN_EVERY_MIN = 10;

  const S = {
    cfg: { categories: [], sources: [], team: [], accounts: [], keepHours: 72 },
    items: [], byId: new Map(), arch: [], trends: {}, health: {}, generated: null,
    view: LS.get('view', 'all'), page: 'feed', range: LS.get('range', '72'), from: null, to: null,
    minPri: LS.get('minPri', 0), unreadOnly: false, showLow: LS.get('showLow', false), groupKap: LS.get('groupKap', true), mergeEv: LS.get('mergeEv', true), ev: new Map(), openGrp: new Set(), q: '',
    read: new Set(LS.get('read', [])), done: new Set(LS.get('done', [])),
    custom: LS.get('views', []), muted: new Set(LS.get('muted', [])),
    colmode: LS.get('colmode', false), colViews: LS.get('colViews', null),
    notif: LS.get('notif', { enabled: false, sound: true, minPri: 1, views: ['all'] }),
    team: LS.get('team', []), theme: LS.get('theme', ''),
    pendingSources: LS.get('pendingSources', []),
    masa: LS.get('masaKodu', ''), me: LS.get('editorName', ''), stFilter: '', statuses: new Map(), live: 'off',
    fresh: new Set(), arrived: new Set(), pending: [], limit: 150, srcFilter: 'all', srcQ: '',
  };
  let CAT = {}, SRC = {};
  const indexCfg = () => {
    CAT = Object.fromEntries(S.cfg.categories.map((c) => [c.id, c]));
    SRC = Object.fromEntries(S.cfg.sources.map((s) => [s.id, s]));
  };
  const initials = (name = '') => {
    const w = String(name).replace(/[—–(),.:'’"]/g, ' ').split(/\s+/).filter((x) => x && !/^(ve|ile|de|da|bak\.?|t\.c\.?)$/i.test(x));
    return ((w[0]?.[0] || '?') + (w[1]?.[0] || '')).toLocaleUpperCase('tr-TR');
  };

  // ------------------------------------------------------------ ekip durumları (ntfy.sh canlı kanal + şifreli kalıcı kayıt)
  const STATUSES = [
    { id: 'alindi', label: 'Alındı', short: 'Al' },
    { id: 'teyit', label: 'Teyit bekleniyor', short: 'Teyit' },
    { id: 'yayinda', label: 'Yayında', short: 'Yayında' },
    { id: 'pas', label: 'Pas', short: 'Pas' },
  ];
  const ST = Object.fromEntries(STATUSES.map((x) => [x.id, x]));
  const enc8 = (s) => new TextEncoder().encode(s);
  const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc8(s)));
  const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function topicFor(code) { return 'ra' + hex(await sha('topic:' + code)).slice(0, 40); }
  async function loadPersistedStatuses() {
    if (!S.masa || !crypto.subtle) return;
    try {
      const enc = await getJSON('status.enc.json');
      const key = await crypto.subtle.importKey('raw', await sha('key:' + S.masa), 'AES-GCM', false, ['decrypt']);
      const iv = Uint8Array.from(atob(enc.iv), (c) => c.charCodeAt(0));
      const data = Uint8Array.from(atob(enc.data), (c) => c.charCodeAt(0));
      const obj = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data)));
      for (const [id, v] of Object.entries(obj.map || {})) mergeStatus(id, v, false);
    } catch { /* dosya yok ya da kod farklı */ }
  }
  function mergeStatus(id, v, paint = true) {
    const cur = S.statuses.get(id);
    if (cur && String(cur.t) >= String(v.t)) return false;
    S.statuses.set(id, { s: v.s || '', n: v.n || '', t: v.t || '' });
    if (paint) repaintItem(id);
    return true;
  }
  let es;
  async function connectLive() {
    if (es) { es.close(); es = null; }
    if (!S.masa || !('EventSource' in window)) { S.live = 'off'; return; }
    const topic = await topicFor(S.masa);
    S.live = 'connecting';
    es = new EventSource(`https://ntfy.sh/${topic}/sse?since=12h`);
    es.onopen = () => { S.live = 'on'; };
    es.onerror = () => { S.live = 'connecting'; };
    es.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.event !== 'message') return;
        const p = JSON.parse(m.message);
        if (p?.i && mergeStatus(p.i, p) && p.n && p.n !== S.me && p.s && Date.now() - new Date(p.t) < 60e3) {
          const it = S.byId.get(p.i);
          if (it) toast(`${p.n}: ${ST[p.s]?.label || p.s} · ${it.title.slice(0, 60)}`);
        }
      } catch { /* bozuk mesaj */ }
    };
  }
  async function setStatus(id, s) {
    if (!S.masa || !S.me) return teamDialog(() => setStatus(id, s));
    const cur = S.statuses.get(id);
    const next = cur && cur.s === s ? '' : s; // aynı duruma tekrar basmak kaldırır
    const rec = { i: id, s: next, n: S.me, t: new Date().toISOString() };
    const prev = cur ? { ...cur } : null;
    S.statuses.set(id, { s: next, n: S.me, t: rec.t });
    repaintItem(id); markRead(id);
    try {
      const r = await fetch(`https://ntfy.sh/${await topicFor(S.masa)}`, { method: 'POST', body: JSON.stringify(rec) });
      if (!r.ok) throw new Error(r.status === 429 ? 'Günlük durum sınırına ulaşıldı (ntfy.sh)' : 'HTTP ' + r.status);
    } catch (e) {
      if (prev) S.statuses.set(id, prev); else S.statuses.delete(id);
      repaintItem(id); toast('Durum gönderilemedi: ' + e.message);
    }
  }
  function repaintItem(id) {
    const it = S.byId.get(id) || S.arch.find((x) => x.id === id);
    if (!it) return;
    $$(`[data-id="${CSS.escape(id)}"]`).forEach((li) => { const open = li.classList.contains('open'); li.outerHTML = itemHTML(it); if (open) $(`[data-id="${CSS.escape(id)}"]`)?.classList.add('open'); });
  }
  function statusBadge(id) {
    const st = S.statuses.get(id);
    if (!st?.s || !ST[st.s]) return '';
    const who = st.s === 'alindi' || st.n ? ` <small>${esc(st.n)}${st.t ? ' · ' + fmtTime(st.t) : ''}</small>` : '';
    return `<span class="stb" style="--sc:var(--st-${st.s})">${esc(ST[st.s].label)}${who}</span>`;
  }
  function matchStatus(it) {
    if (!S.stFilter) return true;
    if (S.stFilter === 'unread') return !S.read.has(it.id);
    const st = S.statuses.get(it.id)?.s || '';
    if (S.stFilter === 'none') return !st;
    if (S.stFilter === 'mine') return !!st && S.statuses.get(it.id).n === S.me;
    return st === S.stFilter;
  }
  function genCode() {
    const a = 'abcdefghjkmnpqrstuvwxyz23456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => a[b % a.length]).join('').replace(/(.{6})(?!$)/g, '$1-');
  }
  function teamDialog(after) {
    const link = S.masa ? `${location.origin}${location.pathname}#masa=${S.masa}` : '';
    openDialog(`<h3>Ekip durumu</h3>
      <p>Kartlardaki “Alındı”, “Teyit bekleniyor”, “Yayında” ve “Pas” durumları ekipteki herkese anında görünür. Bunun için masadaki herkes aynı <b>masa kodunu</b> kullanır.</p>
      <label class="field">Adınız <small>Durumlarda bu ad görünür</small><input type="text" id="tmName" value="${esc(S.me)}" placeholder="Örn. Ayşe" autocomplete="name"></label>
      <label class="field">Masa kodu <small>Ekip yöneticisi bir kez oluşturur, diğerleri davet bağlantısıyla gelir</small><div class="row"><input type="text" id="tmCode" value="${esc(S.masa)}" placeholder="kod-yapistirin" autocomplete="off" style="flex:1 1 220px"><button type="button" class="btn ghost" id="tmGen">Yeni kod oluştur</button></div></label>
      <div id="tmInfo">${link ? `<div class="field">Davet bağlantısı <small>Editörlere gönderin; açtıklarında kod kendiliğinden girilir</small><div class="codebox">${esc(link)}</div><div class="row"><button type="button" class="btn ghost sm" id="tmCopy">Bağlantıyı kopyala</button></div></div>` : ''}</div>
      <div class="note">Kalıcı kayıt için kodu bir kez GitHub’a girin: depo → Settings → Secrets and variables → Actions → <b>New repository secret</b>, ad: <code>RA_MASA_KODU</code>, değer: masa kodu. Girmezseniz durumlar 12 saat görünür kalır.</div>
      <div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="tmSave">Kaydet</button></div>`);
    $('#tmGen').onclick = () => { $('#tmCode').value = genCode(); };
    $('#tmCopy')?.addEventListener('click', () => copy(link));
    $('#tmSave').onclick = async () => {
      const name = $('#tmName').value.trim(), code = $('#tmCode').value.trim();
      if (!name) return toast('Adınızı yazın');
      if (code.length < 16) return toast('Masa kodu en az 16 karakter olmalı; “Yeni kod oluştur”a basabilirsiniz');
      const changed = code !== S.masa;
      S.me = name; S.masa = code; LS.set('editorName', name); LS.set('masaKodu', code);
      if (changed) { S.statuses.clear(); await loadPersistedStatuses(); await connectLive(); renderMain(); }
      dlg.close(); toast('Ekip durumu açık');
      if (typeof after === 'function') after();
    };
  }

  // ------------------------------------------------------------ ekranlar
  function builtinViews() {
    return [
      { id: 'all', name: 'Tüm akış', builtin: true, icon: 'all' },
      { id: 'hot', name: 'Acil ve önemli', minPri: 1, builtin: true, icon: 'hot', color: 'var(--red)' },
      ...S.cfg.categories.map((c) => ({ id: 'cat-' + c.id, name: c.label, cats: [c.id], color: c.color, builtin: true, desk: true })),
      ...(S.cfg.accounts || []).map((g) => ({ id: 'acc-' + g.id, name: g.name, srcs: ['x-hesaplar'], kw: g.accounts.filter((a) => a.x).map((a) => '@' + a.x), builtin: true, follow: true, color: CAT[g.cat]?.color })),
    ];
  }
  const allViews = () => [...builtinViews(), ...S.custom];
  const viewById = (id) => allViews().find((v) => v.id === id) || allViews()[0];
  const textOf = (it) => it._n || (it._n = norm(`${it.title} ${it.sum || ''} ${(it.tags || []).join(' ')} ${SRC[it.s]?.name || ''}`));

  function matchView(v, it) {
    const cats = v.cats || [], srcs = v.srcs || [];
    if ((cats.length || srcs.length) && !(cats.includes(it.c) || srcs.includes(it.s))) return false;
    if (v.minPri && it.p < v.minPri) return false;
    if (v.kw?.length && !v.kw.some((k) => textOf(it).includes(norm(k)))) return false;
    if (v.ex?.some((k) => textOf(it).includes(norm(k)))) return false;
    return true;
  }
  function parseQuery(q) {
    const inc = [], exc = [];
    for (const m of q.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
      const neg = m[1] || m[3];
      const w = norm(m[2] || m[4]);
      if (!w || w === '-') continue;
      (neg ? exc : inc).push(w);
    }
    return { inc, exc };
  }
  function rangeBounds() {
    if (S.range === 'custom' && S.from) return [S.from, S.to || new Date(Date.now() + 3600e3)];
    return [new Date(Date.now() - (+S.range || 72) * 3600e3), new Date(Date.now() + 3600e3)];
  }
  const visibleBase = (it) => !S.muted.has(it.s) && (!it.low || S.showLow);
  function filtered(view) {
    const [a, b] = rangeBounds();
    const A = a.toISOString(), B = b.toISOString();
    const { inc, exc } = parseQuery(S.q);
    const pool = S.range === 'custom' && S.arch.length ? mergeArch() : S.items;
    return pool.filter((it) => {
      if (it.ts < A || it.ts > B || !visibleBase(it)) return false;
      if (it.p < S.minPri) return false;
      if (S.unreadOnly && S.read.has(it.id)) return false;
      if (!matchStatus(it)) return false;
      if (!matchView(view, it)) return false;
      if (inc.length && !inc.every((w) => textOf(it).includes(w))) return false;
      if (exc.length && exc.some((w) => textOf(it).includes(w))) return false;
      return true;
    });
  }
  function mergeArch() {
    const m = new Map(S.arch.map((i) => [i.id, i]));
    for (const i of S.items) m.set(i.id, i);
    return [...m.values()].sort((x, y) => y.ts.localeCompare(x.ts));
  }

  // ------------------------------------------------------------ biçim
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  function dayLabel(iso) {
    const d = new Date(iso), n = new Date(), y = new Date(n); y.setDate(n.getDate() - 1);
    if (d.toDateString() === n.toDateString()) return 'Bugün';
    if (d.toDateString() === y.toDateString()) return 'Dün';
    return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
  }
  function ago(iso) {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return 'az önce';
    if (m < 60) return `${m} dk önce`;
    const h = Math.floor(m / 60);
    return h < 24 ? `${h} sa önce` : `${Math.floor(h / 24)} gün önce`;
  }
  const fmtK = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' Mn' : n >= 1000 ? Math.round(n / 1000) + ' B' : String(n);

  function evOf(it) { const e = S.ev.get(it.id); return e && e.lead.id === it.id ? e : null; }
  function evBadge(it) { const e = evOf(it); if (!e) return ''; const n = new Set(e.members.map((m) => m.s)).size; return `<span class="flag multi" title="Aynı gelişme ${n} kaynakta">${n} kaynakta</span>`; }
  function evAlso(it) {
    const e = evOf(it); if (!e) return '';
    const others = e.members.filter((m) => m.id !== it.id);
    return `<div class="also">Ayrıca: ${others.slice(0, 6).map((m) => `<a href="${esc(m.url)}" target="_blank" rel="noopener" title="${esc(m.title)}">${esc(SRC[m.s]?.name || m.s)} <time>${fmtTime(m.ts)}</time></a>`).join('')}${others.length > 6 ? `<span>+${others.length - 6}</span>` : ''}</div>`;
  }
  function itemHTML(it) {
    const c = CAT[it.c] || {}, s = SRC[it.s] || { name: it.s };
    const label = it.s === 'x-hesaplar' ? (it.title.split(':')[0] || s.name) : s.name;
    const st = S.statuses.get(it.id)?.s || '';
    const cls = ['it', 'p' + it.p, S.read.has(it.id) ? 'read' : '', st ? 'st-' + st : '', S.arrived.has(it.id) ? 'arrive' : ''].join(' ');
    const tags = (it.tags || []).filter((t) => !['deprem', 'google', 'x', 'vikipedi', 'hava'].includes(t)).slice(0, 4).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
    const isNew = S.fresh.has(it.id) && !S.read.has(it.id);
    return `<li class="${cls}" data-id="${esc(it.id)}" style="--cc:${esc(c.color || '#888')}">
      <div class="time">${fmtTime(it.ts)}</div>
      <div class="av" aria-hidden="true">${esc(it.s === 'x-hesaplar' ? '𝕏' : initials(s.name))}</div>
      <div>
        <div class="meta"><span class="src">${esc(it.s === 'x-hesaplar' ? 'X · ' + label : label)}</span><i class="dot"></i><span class="cat">${esc(c.label || '')}</span>${it.p ? `<span class="flag p${it.p}">${it.p === 2 ? 'ACİL' : 'ÖNEMLİ'}</span>` : ''}${isNew ? '<span class="flag new">YENİ</span>' : ''}${evBadge(it)}${statusBadge(it.id)}${tags}</div>
        <a class="ttl" href="${esc(it.url)}" target="_blank" rel="noopener" data-act="open">${esc(it.s === 'x-hesaplar' ? it.title.slice(label.length + 1).trim() || it.title : it.title)}</a>
        ${it.sum ? `<div class="sum">${esc(it.sum)}</div>` : ''}${evAlso(it)}
        <div class="acts">
          <span class="sts">${STATUSES.map((x) => `<button type="button" class="sbtn s-${x.id} ${st === x.id ? 'on' : ''}" style="--sc:var(--st-${x.id})" data-act="st" data-st="${x.id}" title="${esc(x.label)}${st === x.id ? ' (kaldırmak için tekrar basın)' : ''}">${esc(x.id === 'alindi' && st !== 'alindi' ? 'Al' : x.label)}</button>`).join('')}</span>
          <button type="button" data-act="copy">Kopyala</button>
          <button type="button" data-act="draft" title="Başlık, spot ve kaynakla haber iskeleti kopyalar">Taslak</button>
          <button type="button" data-act="assign">Ata</button>
          <button type="button" data-act="share">Paylaş</button>
        </div>
      </div>
    </li>`;
  }
  // Kümeler: KAP, trendler ve ajans akışları gibi yoğun kaynaklar gün gün tek kartta toplanır. Kart, o günün
  // en son öğesinin yerinde durur (yeni öğe geldikçe yukarı çıkar, içinde en yenisi en üstte).
  // Acil öğeler kümeye girmez, tek başına görünür. Neredeyse tamamı aynı türden olan ekranlarda (ör. KAP masası) kümeleme yapılmaz.
  const GROUPS = [
    { id: 'kap', name: 'KAP bildirimleri', mono: 'K', test: (it) => it.s === 'kap' || SRC[it.s]?.type === 'kap' },
    { id: 'trend', name: 'Trendler', mono: 'T', test: (it) => it.c === 'trend' || ['gtrends', 'xtrends', 'wiki'].includes(SRC[it.s]?.type) },
    { id: 'ajans', name: 'Ajans son dakika', mono: 'A', test: (it) => it.c === 'ajans' || SRC[it.s]?.group === 'ajans' },
  ];
  function entries(list0) {
    S.ev = S.mergeEv && !S.q ? buildEvents(list0) : new Map();
    let list = list0;
    if (S.ev.size) {
      const seen = new Set();
      list = list0.filter((i) => { const e = S.ev.get(i.id); if (!e) return true; if (seen.has(e)) return false; seen.add(e); return true; })
        .map((i) => S.ev.get(i.id)?.lead || i)
        .sort((a, b) => (S.ev.get(b.id)?.ts || b.ts).localeCompare(S.ev.get(a.id)?.ts || a.ts));
    }
    const plain = () => list.map((it) => ({ it }));
    if (!S.groupKap || S.q || !list.length) return plain();
    const active = GROUPS.filter((G) => { const n = list0.reduce((k, i) => k + (G.test(i) ? 1 : 0), 0); return n >= 3 && n / list0.length <= 0.85; });
    if (!active.length) return plain();
    const out = [], groups = new Map();
    for (const it of list) {
      const G = it.p < 2 && !S.ev.has(it.id) && active.find((g) => g.test(it));
      if (G) {
        const key = G.id + '|' + dayLabel(it.ts);
        let g = groups.get(key);
        if (!g) { g = { key, G, items: [] }; groups.set(key, g); out.push({ grp: g }); }
        g.items.push(it);
      } else out.push({ it });
    }
    return out.map((e) => (e.grp && e.grp.items.length === 1 ? { it: e.grp.items[0] } : e));
  }
  // Aynı olay: farklı kaynaklarda benzer başlıklı kayıtlar (8 saat içinde) tek kartta toplanır.
  // Kart en güçlü kaynağı (önce öncelik, sonra resmî kaynak, sonra en erken) öne çıkarır; diğerleri "Ayrıca" satırında.
  const STOP = new Set('ve ile bir icin olan olarak gibi daha kadar sonra once uzere yapti yapildi etti edildi dedi oldu olmus bunu buna sizin bizim tum ilgili hakkinda iliskin yonelik ancak ayrica karar aciklama acikladi aciklamasi duyuru haber haberi son dakika bugun yarin ocak subat mart nisan mayis hazira temmuz agusto eylul ekim kasim aralik pazart sali carsam persem cuma cumart pazar the and for with from that this after over into says said will have has were been more than amid'.split(' '));
  const stems = (t) => { const w = new Set(); for (const x of norm(t).split(/[^a-z0-9]+/)) { if (x.length >= 4 && !STOP.has(x)) w.add(/^\d+$/.test(x) ? x : x.slice(0, 6)); else if (/^\d{2,}$/.test(x)) w.add(x); } return w; };
  const evRank = (i) => i.p * 10 + (SRC[i.s]?.group === 'ajans' || i.c === 'ajans' ? 0 : 3) + (i.s === 'x-hesaplar' ? -1 : 0);
  function buildEvents(list) {
    const pool = list.filter((i) => !(i.s === 'kap' || SRC[i.s]?.type === 'kap' || i.c === 'trend' || ['gtrends', 'xtrends', 'wiki'].includes(SRC[i.s]?.type)));
    const W = pool.map((i) => stems(i.title)), idx = new Map(), par = pool.map((_, k) => k);
    const find = (k) => (par[k] === k ? k : (par[k] = find(par[k])));
    pool.forEach((_, k) => W[k].forEach((w) => { if (!idx.has(w)) idx.set(w, []); idx.get(w).push(k); }));
    pool.forEach((a, k) => {
      if (W[k].size < 3) return;
      const cnt = new Map();
      W[k].forEach((w) => { const l = idx.get(w); if (l.length > 40) return; l.forEach((j) => { if (j > k) cnt.set(j, (cnt.get(j) || 0) + 1); }); });
      cnt.forEach((c, j) => {
        const b = pool[j];
        if (c < 3 || b.s === a.s || W[j].size < 3) return;
        if (c / Math.min(W[k].size, W[j].size) < 0.5) return;
        // Kalıp cümleler ("Cumhurbaşkanı … ile bir araya geldi") yanlış birleşmesin: iki başlığın da nadir
        // kelimeleri (özel adlar gibi) varsa en az birini paylaşmaları gerekir.
        const rareA = [...W[k]].filter((w) => idx.get(w).length <= 4), rareB = [...W[j]].filter((w) => idx.get(w).length <= 4);
        if (rareA.length && rareB.length && !rareA.some((w) => W[j].has(w))) return;
        if (Math.abs(new Date(a.ts) - new Date(b.ts)) > 8 * 3600e3) return;
        par[find(j)] = find(k);
      });
    });
    const groups = new Map();
    pool.forEach((it, k) => { const r = find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it); });
    const ev = new Map();
    groups.forEach((m) => {
      if (m.length < 2) return;
      const lead = [...m].sort((x, y) => evRank(y) - evRank(x) || x.ts.localeCompare(y.ts))[0];
      const newest = m.reduce((x, y) => (y.ts > x.ts ? y : x));
      const e = { lead, members: m.sort((x, y) => x.ts.localeCompare(y.ts)), ts: newest.ts, p: Math.max(...m.map((i) => i.p)) };
      m.forEach((i) => ev.set(i.id, e));
    });
    return ev;
  }
  const entryTs = (e) => (e.it ? (S.ev.get(e.it.id)?.ts || e.it.ts) : e.grp.items[0].ts);
  const entryCount = (e) => (e.it ? 1 : e.grp.items.length);
  function grpHTML(g) {
    const open = S.openGrp.has(g.key), n = g.items.length;
    const imp = g.items.filter((i) => i.p === 1).length, unread = g.items.filter((i) => !S.read.has(i.id)).length;
    const fresh = g.items.some((i) => S.fresh.has(i.id) && !S.read.has(i.id));
    const c = CAT[g.items[0].c] || {};
    const shown = open ? g.items : g.items.slice(0, 3);
    const bySrc = g.G.id === 'kap' ? '' : Object.entries(g.items.reduce((m, i) => { const k = SRC[i.s]?.name || i.s; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, v]) => `${esc(k)} ${v}`).join(' · ');
    return `<li class="grp ${open ? 'open' : ''}" data-grp="${esc(g.key)}" style="--cc:${esc(c.color || '#888')}">
      <div class="grphead"><div class="av" aria-hidden="true">${g.G.mono}</div>
        <div class="gt"><b>${esc(g.G.name)}</b>${fresh ? ' <span class="flag new">YENİ</span>' : ''}
          <span class="gmeta">${n} bildirim${imp ? ` · <span class="amb">${imp} önemli</span>` : ''}${unread ? ` · ${unread} okunmamış` : ''} · ${fmtTime(g.items[n - 1].ts)}–${fmtTime(g.items[0].ts)}</span>
          ${bySrc ? `<span class="gmeta">${bySrc}</span>` : ''}</div>
        ${unread ? '<button type="button" class="btn ghost sm" data-act="grpread">Okundu say</button>' : ''}
        <button type="button" class="btn ghost sm" data-act="grp">${open ? 'Daralt' : `Tümü (${n})`}</button></div>
      <ol class="grpl">${shown.map(itemHTML).join('')}</ol>
      ${!open && n > 3 ? `<button type="button" class="grpmore" data-act="grp">+${n - 3} bildirim daha</button>` : ''}
    </li>`;
  }
  function listHTML(ents) {
    let last = '', out = '';
    for (const e of ents) {
      const d = dayLabel(entryTs(e));
      if (d !== last) { out += `<li class="day">${esc(d)}</li>`; last = d; }
      out += e.it ? itemHTML(e.it) : grpHTML(e.grp);
    }
    return out;
  }

  // ------------------------------------------------------------ çizim
  const ICON = {
    all: '<svg viewBox="0 0 24 24" width="17" height="17"><path d="M5 6h14M5 12h14M5 18h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    hot: '<svg viewBox="0 0 24 24" width="17" height="17"><path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-6 1-9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    user: '<svg viewBox="0 0 24 24" width="17" height="17"><rect x="4" y="5" width="16" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 10h8M8 14h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    sum: '<svg viewBox="0 0 24 24" width="17" height="17"><path d="M5 19V11M12 19V5M19 19v-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    x: '<svg viewBox="0 0 24 24" width="17" height="17"><circle cx="12" cy="12" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.5 6.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  };
  function renderNav() {
    const since = new Date(Date.now() - 3600e3).toISOString();
    const cnt = (v) => S.items.filter((i) => i.ts >= since && visibleBase(i) && matchView(v, i)).length;
    const btn = (v, icon) => {
      const n = cnt(v);
      const hot = v.id === 'hot' && n;
      return `<button class="nv ${S.page === 'feed' && !S.colmode && S.view === v.id ? 'on' : ''}" data-view="${esc(v.id)}">${icon || (v.color ? `<i style="background:${esc(v.color)}"></i>` : ICON.user)}<span class="lbl">${esc(v.name)}</span><span class="n ${hot ? 'hot' : ''}" title="Son 1 saat">${n || ''}</span></button>`;
    };
    const B = builtinViews();
    $('#navList').innerHTML =
      `<h3>Akış</h3>${B.filter((v) => v.icon).map((v) => btn(v, ICON[v.icon])).join('')}<button class="nv ${S.page === 'ozet' ? 'on' : ''}" data-page="ozet">${ICON.sum}<span class="lbl">Masa özeti</span><span class="n">${unownedN() || ''}</span></button>` +
      `<h3>Masalar</h3>${B.filter((v) => v.desk).map((v) => btn(v)).join('')}` +
      (B.some((v) => v.follow) ? `<h3>Hesap takibi</h3>${B.filter((v) => v.follow).map((v) => btn(v, ICON.x)).join('')}` : '') +
      `<h3>Ekranlarım <button type="button" data-act="newview" title="Yeni ekran" aria-label="Yeni ekran">+</button></h3>${S.custom.map((v) => btn(v, ICON.user)).join('') || '<p class="hint" style="margin:2px 10px 0">Editöre özel ekran kurmak için + düğmesine basın.</p>'}`;
  }

  // ------------------------------------------------------------ masa özeti (vardiya özeti + masa istatistikleri)
  // Vardiyalar İstanbul saatiyle 00–08, 08–16, 16–24. Tüm hesaplar tarayıcıda, eldeki veriden yapılır.
  function shiftStart(d = new Date()) {
    const ist = new Date(d.getTime() + 3 * 3600e3); const h = ist.getUTCHours();
    ist.setUTCHours(h >= 16 ? 16 : h >= 8 ? 8 : 0, 0, 0, 0); return new Date(ist.getTime() - 3 * 3600e3);
  }
  function ozWindow() {
    const w = S.ozWin || 'shift', now = new Date();
    if (w === 'shift') { const a = shiftStart(now); return [a, `${fmtTime(a.toISOString())} vardiyasından bu yana`]; }
    if (w === 'today') { const a = new Date(now.getTime() + 3 * 3600e3); a.setUTCHours(0, 0, 0, 0); return [new Date(a.getTime() - 3 * 3600e3), 'Bugün']; }
    return [new Date(now - (+w) * 3600e3), w === '168' ? 'Son 7 gün' : `Son ${w} saat`];
  }
  const unownedN = () => { const since = new Date(Date.now() - 12 * 3600e3).toISOString(); return S.masa ? S.items.filter((i) => i.p >= 1 && i.ts >= since && visibleBase(i) && !S.statuses.get(i.id)?.s && !S.read.has(i.id)).length : 0; };
  function ozItems() { const [a] = ozWindow(); const A = a.toISOString(); return S.items.filter((i) => i.ts >= A && visibleBase(i)); }
  const ozRow = (i) => `<li><time>${fmtTime(i.ts)}</time><span class="osrc">${esc(SRC[i.s]?.name || i.s)}</span><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>${statusBadge(i.id)}</li>`;
  const mins = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} dk` : `${Math.floor(m / 60)} sa ${m % 60} dk`; };
  const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  function renderOzet() {
    const tab = S.ozTab || 'vardiya';
    $$('#ozTab button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    $$('#ozWin button').forEach((b) => b.classList.toggle('on', b.dataset.w === (S.ozWin || 'shift')));
    const [, label] = ozWindow();
    const items = ozItems();
    $('#ozTitle').textContent = tab === 'vardiya' ? 'Vardiya özeti' : 'Masa istatistikleri';
    $('#ozSub').innerHTML = `${esc(label)} · <b>${items.length.toLocaleString('tr-TR')}</b> bildirim · <span class="r">${items.filter((i) => i.p === 2).length} acil</span> · ${items.filter((i) => i.p === 1).length} önemli`;
    $('#ozBody').innerHTML = tab === 'vardiya' ? ozVardiya(items) : ozMasa(items);
  }
  function ozVardiya(items) {
    const acil = items.filter((i) => i.p === 2);
    const imp = items.filter((i) => i.p === 1 && !(i.s === 'kap' || i.c === 'trend'));
    const byCat = {};
    imp.forEach((i) => (byCat[i.c] ||= []).push(i));
    const cats = Object.entries(byCat).sort((a, b) => b[1].length - a[1].length);
    const kap = items.filter((i) => i.s === 'kap' && i.p >= 1);
    const xt = items.filter((i) => SRC[i.s]?.type === 'xtrends'), gt = items.filter((i) => SRC[i.s]?.type === 'gtrends');
    const srcCount = Object.entries(items.reduce((m, i) => { const k = SRC[i.s]?.name || i.s; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const ev = buildEvents(items.filter((i) => i.p >= 1 || SRC[i.s]?.group === 'ajans' || i.c === 'ajans'));
    const multi = [...new Set(ev.values())].sort((a, b) => b.members.length - a.members.length || b.ts.localeCompare(a.ts)).slice(0, 8);
    const card = (t, body, n) => `<section class="ocard"><h2>${t}${n != null ? ` <span class="n">${n}</span>` : ''}</h2>${body}</section>`;
    const list = (arr, max = 8) => arr.length ? `<ol class="olist">${arr.slice(0, max).map(ozRow).join('')}</ol>${arr.length > max ? `<p class="hint">+${arr.length - max} kayıt daha akışta</p>` : ''}` : '<p class="hint">Yok</p>';
    return `<div class="ogrid">
      ${card('Acil gelişmeler', list(acil, 12), acil.length)}
      ${card('Birden çok kaynakta geçenler', multi.length ? `<ol class="olist">${multi.map((e) => `<li><time>${fmtTime(e.lead.ts)}</time><span class="flag multi">${new Set(e.members.map((m) => m.s)).size} kaynak</span><a href="${esc(e.lead.url)}" target="_blank" rel="noopener">${esc(e.lead.title)}</a></li>`).join('')}</ol>` : '<p class="hint">Yok</p>', multi.length)}
      ${cats.map(([c, arr]) => card(`${esc(CAT[c]?.label || c)} · önemli`, list(arr, 5), arr.length)).join('')}
      ${card('KAP · önemli bildirimler', list(kap, 6), kap.length)}
      ${card('X gündemine girenler', xt.length ? `<ol class="olist">${xt.slice(0, 10).map(ozRow).join('')}</ol>` : '<p class="hint">Yok</p>', xt.length)}
      ${card('Google’da yükselen aramalar', gt.length ? `<ol class="olist">${gt.slice(0, 8).map(ozRow).join('')}</ol>` : '<p class="hint">Yok</p>', gt.length)}
      ${card('En çok bildirim gelen kaynaklar', `<ol class="obars">${srcCount.map(([k, v]) => `<li><span>${esc(k)}</span><i style="--w:${Math.round((v / srcCount[0][1]) * 100)}%"></i><b>${v}</b></li>`).join('')}</ol>`)}
    </div>`;
  }
  function ozMasa(items) {
    if (!S.masa) return `<div class="note">Masa istatistikleri, kartlardaki <b>Al / Teyit / Yayında / Pas</b> durumlarından hesaplanır. Bunun için ekip durumunu açın: Ayarlar → <b>Ekip durumu</b> → masa kodu ve adınız. <button type="button" class="btn sm" id="ozTeam">Ekip durumunu aç</button></div>`;
    const withSt = items.map((i) => ({ i, st: S.statuses.get(i.id) })).filter((x) => x.st?.s);
    const ed = {};
    withSt.forEach(({ i, st }) => {
      const e = (ed[st.n] ||= { alindi: 0, teyit: 0, yayinda: 0, pas: 0, lat: [] });
      e[st.s] = (e[st.s] || 0) + 1;
      const d = new Date(st.t) - new Date(i.ts); if (d >= 0 && d < 48 * 3600e3) e.lat.push(d);
    });
    const rows = Object.entries(ed).sort((a, b) => (b[1].alindi + b[1].yayinda + b[1].teyit) - (a[1].alindi + a[1].yayinda + a[1].teyit));
    const pub = withSt.filter((x) => x.st.s === 'yayinda').map((x) => new Date(x.st.t) - new Date(x.i.ts)).filter((d) => d >= 0 && d < 48 * 3600e3);
    const important = items.filter((i) => i.p >= 1 && !(i.c === 'trend'));
    const taken = important.filter((i) => S.statuses.get(i.id)?.s);
    const unowned = important.filter((i) => !S.statuses.get(i.id)?.s).sort((a, b) => b.p - a.p || b.ts.localeCompare(a.ts));
    const byCat = {};
    important.forEach((i) => { const c = (byCat[i.c] ||= { n: 0, t: 0 }); c.n++; if (S.statuses.get(i.id)?.s) c.t++; });
    const kpi = (v, l) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`;
    return `<div class="kpis">${kpi(withSt.length, 'durum verilen kayıt')}${kpi(withSt.filter((x) => x.st.s === 'yayinda').length, 'yayına çıkan')}${kpi(pub.length ? mins(median(pub)) : '—', 'kaynaktan yayına (ortanca)')}${kpi(important.length ? Math.round((taken.length / important.length) * 100) + '%' : '—', 'önemli/acil kayıtların sahiplenilme oranı')}</div>
      <div class="ogrid">
        <section class="ocard wide"><h2>Editörler</h2>${rows.length ? `<table class="otable"><thead><tr><th>Editör</th><th>Alındı</th><th>Teyit</th><th>Yayında</th><th>Pas</th><th>İlk tepki (ortanca)</th></tr></thead><tbody>${rows.map(([n, e]) => `<tr><td>${esc(n)}${n === S.me ? ' <span class="hint">(siz)</span>' : ''}</td><td>${e.alindi}</td><td>${e.teyit}</td><td>${e.yayinda}</td><td>${e.pas}</td><td>${e.lat.length ? mins(median(e.lat)) : '—'}</td></tr>`).join('')}</tbody></table><p class="hint">Her kaydın en son durumu sayılır; “ilk tepki”, kaydın akışa düşmesinden durum verilmesine kadar geçen süredir.</p>` : '<p class="hint">Bu dönemde durum verilmiş kayıt yok.</p>'}</section>
        <section class="ocard"><h2>Sahipsiz önemli ve acil <span class="n">${unowned.length}</span></h2>${unowned.length ? `<ol class="olist">${unowned.slice(0, 12).map(ozRow).join('')}</ol>` : '<p class="hint">Hepsi sahiplenilmiş.</p>'}</section>
        <section class="ocard"><h2>Masalara göre sahiplenme</h2><ol class="obars">${Object.entries(byCat).sort((a, b) => b[1].n - a[1].n).map(([c, v]) => `<li><span>${esc(CAT[c]?.label || c)}</span><i style="--w:${Math.round((v.t / v.n) * 100)}%"></i><b>${v.t}/${v.n}</b></li>`).join('')}</ol></section>
      </div>`;
  }
  function ozText() {
    const items = ozItems(), [, label] = ozWindow();
    const acil = items.filter((i) => i.p === 2), imp = items.filter((i) => i.p === 1 && i.s !== 'kap' && i.c !== 'trend');
    const xt = items.filter((i) => SRC[i.s]?.type === 'xtrends');
    const L = [`HABER ATLASI · ${label.toUpperCase()}`, `${items.length} bildirim · ${acil.length} acil · ${imp.length} önemli`, ''];
    if (acil.length) { L.push('ACİL'); acil.slice(0, 10).forEach((i) => L.push(`• ${fmtTime(i.ts)} ${SRC[i.s]?.name || i.s}: ${i.title}`)); L.push(''); }
    if (imp.length) { L.push('ÖNEMLİ'); imp.slice(0, 12).forEach((i) => L.push(`• ${fmtTime(i.ts)} ${SRC[i.s]?.name || i.s}: ${i.title}`)); L.push(''); }
    if (xt.length) { L.push('X GÜNDEMİ'); L.push(xt.slice(0, 8).map((i) => i.title.replace(/^X gündemine hızlı giriş:\s*/i, '')).join(' · ')); L.push(''); }
    L.push(location.href.split('#')[0]);
    return L.join('\n');
  }

  function renderFeed() {
    const v = viewById(S.view);
    const list = filtered(v);
    const ents = entries(list);
    const shownE = ents.slice(0, S.limit);
    const restN = ents.slice(S.limit).reduce((n, e) => n + entryCount(e), 0);
    const p2 = list.filter((i) => i.p === 2).length, p1 = list.filter((i) => i.p === 1).length;
    $('#vTitle').textContent = v.name;
    $('#vSub').innerHTML = `<b>${list.length.toLocaleString('tr-TR')}</b> bildirim${p2 ? ` · <span class="r">${p2} acil</span>` : ''}${p1 ? ` · ${p1} önemli` : ''}${S.q ? ` · “${esc(S.q)}” araması` : ''}`;
    $('#vTools').innerHTML = `<button class="btn ghost sm" data-act="markall">Tümünü okundu say</button>${v.builtin ? '' : `<button class="btn ghost sm" data-act="editview" data-view="${esc(v.id)}">Ekranı düzenle</button>`}`;
    $('#feed').innerHTML = shownE.length ? listHTML(shownE) + (restN ? `<li style="list-style:none"><button class="btn ghost more" data-act="more">${restN.toLocaleString('tr-TR')} bildirim daha</button></li>` : endHTML())
      : `<li class="empty"><b>Bu filtrelerle bildirim yok</b>${S.q ? 'Aramayı sadeleştirin ya da zaman aralığını genişletin.' : 'Yeni bildirimler toplayıcı çalıştıkça buraya kendiliğinden düşer.'}</li>${endHTML()}`;
    // Aşağı kaydırdıkça sonraki kayıtlar kendiliğinden yüklenir.
    const more = $('#feed .more');
    if (more && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); S.limit += 200; renderFeed(); } }, { root: $('#feedView'), rootMargin: '600px' });
      io.observe(more);
    }
  }
  // Liste sonu: neyin gizli olduğunu söyler, eski kayıtlara (arşiv) tek tıkla götürür.
  function hiddenBy() {
    const h = [];
    if (S.range !== 'custom' && +S.range < 72) h.push(`zaman: son ${S.range} saat`);
    if (S.minPri > 0) h.push(`öncelik: ${PRI[S.minPri].toLowerCase()}`);
    if (S.stFilter) h.push('durum filtresi');
    if (S.unreadOnly) h.push('yalnızca okunmamış');
    if (S.q) h.push('arama');
    if (S.muted.size) h.push(`${S.muted.size} kaynak susturulmuş`);
    return h;
  }
  function endHTML() {
    const h = hiddenBy();
    const custom = S.range === 'custom';
    return `<li class="feedend"><div>${custom ? 'Seçili aralığın sonu.' : 'Son 3 günün sonu. Daha eski kayıtlar arşivde.'}</div>
      ${h.length ? `<div class="hint">Gizleyen filtreler: ${esc(h.join(' · '))}</div>` : ''}
      <div class="row">${custom ? '' : '<button class="btn ghost sm" data-act="older" data-d="7">Son 7 günü göster</button><button class="btn ghost sm" data-act="older" data-d="30">Son 30 gün</button>'}${h.length ? '<button class="btn ghost sm" data-act="clearfilters">Filtreleri temizle</button>' : ''}</div></li>`;
  }
  async function showOlder(days) {
    S.range = 'custom'; S.from = new Date(Date.now() - days * 864e5); S.to = new Date(); S.limit = 150;
    $('#from').value = toLocalInput(S.from); $('#to').value = toLocalInput(S.to);
    syncControls(); renderMain();
    await loadArchive(); renderMain();
  }
  function clearFilters() {
    if (S.range !== 'custom') { S.range = '72'; LS.set('range', '72'); }
    S.minPri = 0; S.stFilter = ''; S.unreadOnly = false; S.q = ''; S.limit = 150;
    const q = $('#q'); if (q) q.value = '';
    $('#stFilter').value = '';
    LS.set('minPri', 0);
    syncControls(); renderMain();
  }
  function renderColumns() {
    const ids = (S.colViews?.length ? S.colViews : ['hot', 'cat-devlet', 'cat-ekonomi', 'cat-borsa', 'cat-spor', 'cat-afet']).filter((id) => allViews().some((v) => v.id === id));
    $('#columns').innerHTML = ids.map((id) => {
      const v = viewById(id);
      const list = filtered(v).slice(0, 80);
      return `<section class="col"><div class="colhead"><i style="background:${esc(v.color || 'var(--ink)')}"></i>${esc(v.name)}<span class="n">${list.length}</span></div><ol class="feed">${listHTML(entries(list)) || '<li class="empty">Bildirim yok</li>'}</ol></section>`;
    }).join('');
  }

  // TV tarzı kayan yazı: sabit hız (piksel/sn), kesintisiz döngü, üzerine gelince durur.
  // Kullanıcının istediği bir haber aracı olduğundan "hareketi azalt" ayarından muaftır; yalnızca hız yarıya iner.
  const TK = { x: 0, w: 0, last: 0, paused: false, speed: 80 };
  function renderTicker() {
    const since = new Date(Date.now() - 12 * 3600e3).toISOString();
    let list = S.items.filter((i) => i.p >= 1 && i.ts >= since && visibleBase(i) && i.c !== 'trend').slice(0, 14);
    if (list.length < 5) list = S.items.filter((i) => visibleBase(i) && i.c !== 'trend').slice(0, 12);
    const track = $('#tkTrack');
    const sig = list.map((i) => i.id).join('|');
    $('#ticker').hidden = !list.length;
    if (!list.length || track.dataset.sig === sig) return;
    track.dataset.sig = sig;
    const one = list.map((i) => `<a href="${esc(i.url)}" target="_blank" rel="noopener"><b>${fmtTime(i.ts)}</b>${i.p === 2 ? '<i>ACİL</i>' : ''}<span class="s">${esc(SRC[i.s]?.name || '')}</span>${esc(i.title.slice(0, 140))}</a>`).join('');
    track.innerHTML = `<span class="tk-set">${one}</span>`;
    const set = track.firstElementChild;
    set.style.display = 'inline-flex';
    TK.w = set.getBoundingClientRect().width || 1;
    const vw = $('.tk-viewport').getBoundingClientRect().width;
    const copies = Math.max(2, Math.ceil(vw / TK.w) + 1);
    track.innerHTML = Array.from({ length: copies }, () => `<span class="tk-set" style="display:inline-flex">${one}</span>`).join('');
    if (TK.x <= -TK.w) TK.x = 0;
  }
  function tickLoop(t) {
    if (TK.last && !TK.paused && !document.hidden && TK.w > 1) {
      const dt = Math.min(0.1, (t - TK.last) / 1000);
      const slow = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.5 : 1;
      TK.x -= TK.speed * slow * dt;
      if (TK.x <= -TK.w) TK.x += TK.w;
      $('#tkTrack').style.transform = `translate3d(${TK.x.toFixed(1)}px,0,0)`;
    }
    TK.last = t;
    requestAnimationFrame(tickLoop);
  }
  requestAnimationFrame(tickLoop);
  $('#ticker').addEventListener('mouseenter', () => (TK.paused = true));
  $('#ticker').addEventListener('mouseleave', () => (TK.paused = false));
  $('#ticker').addEventListener('focusin', () => (TK.paused = true));
  $('#ticker').addEventListener('focusout', () => (TK.paused = false));
  window.addEventListener('resize', () => { $('#tkTrack').dataset.sig = ''; renderTicker(); });

  function healthState(s) {
    if (!s.enabled) return 'off';
    const h = S.health[s.xa ? 'x-hesaplar' : s.id];
    if (!h) return 'wait';
    if (!h.ok) return (h.fails || 0) >= 2 ? 'err' : 'warn';
    if (h.note && /bulunamadı|değişmiş/.test(h.note)) return 'warn';
    return 'ok';
  }
  function renderHealth() {
    const on = S.cfg.sources.filter((s) => s.enabled);
    const ok = on.filter((s) => healthState(s) === 'ok').length;
    const bad = on.filter((s) => healthState(s) === 'err').length;
    const pct = on.length ? ok / on.length : 0;
    const C = 2 * Math.PI * 14;
    $('#healthRing').innerHTML = `<circle cx="18" cy="18" r="14" fill="none" stroke="var(--rule)" stroke-width="4"/><circle cx="18" cy="18" r="14" fill="none" stroke="${bad > 3 ? 'var(--amber)' : 'var(--green)'}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(C * pct).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 18 18)"/>`;
    $('#healthText').textContent = `${ok}/${on.length} kaynak sağlıklı`;
    $('#healthSub').textContent = bad ? `${bad} kaynakta sorun var` : 'Tümü çalışıyor';
  }

  function renderRail() {
    const x = S.trends.xtrends;
    $('#xAt').textContent = x?.at ? fmtTime(x.at) : '';
    const maxC = Math.max(1, ...(x?.list || []).map((t) => t.count || 0));
    $('#xList').innerHTML = (x?.list || []).slice(0, 15).map((t) => `<li><span class="rk">${t.rank}</span><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.name)}</a><span class="v">${t.isNew ? '<span class="new">YENİ</span>' : t.delta > 0 ? `<span class="up">▲${t.delta}</span>` : ''}${t.count ? fmtK(t.count) : ''}</span>${t.count ? `<span class="tbar"><i style="width:${Math.max(4, (t.count / maxC) * 100).toFixed(0)}%"></i></span>` : ''}</li>`).join('') || '<li class="sub">Veri bekleniyor</li>';
    const g = S.trends.gtrends || [];
    $('#gList').innerHTML = g.slice(0, 10).map((t, i) => `<li><span class="rk">${i + 1}</span><a href="https://trends.google.com/trends/explore?geo=TR&date=now%201-d&q=${encodeURIComponent(t.name)}" target="_blank" rel="noopener">${esc(t.name)}</a><span class="v">${esc(t.trafficText || '')}</span>${t.news?.[0] ? `<span class="sub">${esc(t.news[0].title)}</span>` : ''}</li>`).join('') || '<li class="sub">Veri bekleniyor</li>';
    const w = S.trends.wiki || [];
    $('#wList').innerHTML = w.slice(0, 8).map((t, i) => `<li><span class="rk">${i + 1}</span><a href="https://tr.wikipedia.org/wiki/${encodeURIComponent(t.title.replace(/ /g, '_'))}" target="_blank" rel="noopener">${esc(t.title)}</a><span class="v">${t.edits} düz.</span></li>`).join('') || '<li class="sub">Şu an olağandışı düzenleme yok</li>';
    renderAccounts();
  }

  const xLive = (handles) => `https://x.com/search?q=${encodeURIComponent('(' + handles.map((h) => 'from:' + h).join(' OR ') + ')')}&f=live`;
  const chunk = (arr, n) => arr.reduce((a, x, i) => (i % n ? a[a.length - 1].push(x) : a.push([x]), a), []);
  function renderAccounts() {
    const groups = S.cfg.accounts || [];
    $('#accCard').hidden = !groups.length;
    $('#accGroups').innerHTML = groups.map((g) => {
      const parts = chunk(g.accounts.filter((a) => a.x).map((a) => a.x), 7);
      const col = CAT[g.cat]?.color || '#888';
      return `<div class="accg"><div class="h">${esc(g.name)}<small>${g.accounts.length} hesap</small></div>
        <div class="faces" style="--cc:${esc(col)}">${g.accounts.map((a) => `<a class="${a.x ? '' : 'nx'}" href="${a.x ? `https://x.com/${encodeURIComponent(a.x)}` : `https://x.com/search?q=${encodeURIComponent(a.name)}&f=user`}" target="_blank" rel="noopener" title="${esc(a.name)}${a.x ? ' · @' + esc(a.x) : ' · hesap doğrulanmadı'}">${esc(initials(a.name))}</a>`).join('')}</div>
        <div class="row">${parts.map((p, i) => `<a class="btn sm" href="${esc(xLive(p))}" target="_blank" rel="noopener">X'te canlı${parts.length > 1 ? ' ' + (i + 1) : ''}</a>`).join('')}<button type="button" class="btn ghost sm" data-goview="acc-${esc(g.id)}">Akışta göster</button></div></div>`;
    }).join('');
  }

  function renderStatus() {
    const el = $('#status');
    if (!S.generated) { $('#stMain').textContent = 'Veri bekleniyor'; $('#stSub').textContent = ''; el.className = 'status down'; return; }
    const m = (Date.now() - new Date(S.generated)) / 60000;
    el.className = 'status' + (m > 40 ? ' down' : m > 20 ? ' stale' : '');
    $('#stMain').textContent = m > 20 ? `Son tarama ${ago(S.generated)}` : 'Canlı';
    const next = Math.max(0, Math.round(SCAN_EVERY_MIN - m));
    $('#stSub').textContent = m > 20 ? 'toplayıcı gecikiyor' : `son tarama ${fmtTime(S.generated)} · sonraki ~${next ? next + ' dk' : 'şimdi'}`;
    el.title = `Toplayıcı son kez ${new Date(S.generated).toLocaleString('tr-TR')} tarihinde çalıştı. Sayfa ${POLL_MS / 1000} saniyede bir yeni veriyi kendiliğinden alır.`;
  }

  function renderSources() {
    const xa = (S.cfg.accounts || []).flatMap((g) => g.accounts.filter((a) => a.user && a.x).map((a) => ({ id: a.uid || 'xa-' + a.x, name: a.name, type: 'xaccount', url: 'https://x.com/' + a.x, cat: a.cat || g.cat, enabled: true, user: true, xa: true })));
    const known = [...S.cfg.sources.filter((s) => !s.id.startsWith('ornek-')), ...xa];
    const all = [...known, ...S.pendingSources.filter((p) => !known.some((s) => s.id === p.id)).map((p) => ({ ...p, url: p.url || 'https://x.com/' + p.x, enabled: true, pending: true }))];
    const q = norm(S.srcQ);
    const list = all.filter((s) => {
      const st = s.pending ? 'wait' : healthState(s);
      if (S.srcFilter === 'err' && !['err', 'warn'].includes(st)) return false;
      if (S.srcFilter === 'user' && !s.user) return false;
      if (S.srcFilter === 'off' && st !== 'off') return false;
      return !q || norm(s.name + ' ' + s.url).includes(q);
    });
    const on = S.cfg.sources.filter((s) => s.enabled).length;
    const bad = S.cfg.sources.filter((s) => healthState(s) === 'err').length;
    $('#srcSub').innerHTML = `<b>${on}</b> etkin kaynak · ${S.cfg.sources.filter((s) => s.user).length} eklenen · ${bad ? `<span class="r">${bad} sorunlu</span>` : 'sorun yok'}`;
    const TYPE = { linkwatch: 'Web sayfası', rss: 'RSS', kap: 'KAP', resmigazete: 'Resmî Gazete', afad: 'AFAD veri', usgs: 'USGS', mgm: 'MGM veri', gtrends: 'Google Trends', xtrends: 'X gündemi', wiki: 'Vikipedi', youtube: 'YouTube', telegram: 'Telegram', xsyndication: 'X hesapları', tuik: 'TÜİK', xaccount: 'X hesabı' };
    const groups = S.cfg.categories.map((c) => ({ c, items: list.filter((s) => s.cat === c.id) })).filter((g) => g.items.length);
    $('#srcGrid').innerHTML = groups.map(({ c, items }) => `<section class="srccat"><h2><i style="background:${esc(c.color)}"></i>${esc(c.label)} <small>${items.length}</small></h2><div class="srclist">${items.map((s) => {
      const h = S.health[s.xa ? 'x-hesaplar' : s.id] || {};
      const st = s.pending ? 'wait' : healthState(s);
      const pill = { ok: ['ok', 'Çalışıyor'], warn: ['warn', 'Uyarı'], err: ['err', 'Hata'], off: ['off', 'Kapalı'], wait: ['wait', s.pending ? 'Ekleniyor' : 'Bekleniyor'] }[st];
      const line = s.pending ? 'İlk tarama bekleniyor (1–3 dk)' : !s.enabled ? (s.note || 'Kapalı') : h.ok === false ? (h.err || 'Hata') : h.lastNew ? `Son yeni ${ago(h.lastNew)} · ${TYPE[s.type] || s.type}` : (h.note || TYPE[s.type] || s.type);
      return `<div class="sc ${S.muted.has(s.id) ? 'muted' : ''}" style="--cc:${esc(c.color)}"><div class="av">${esc(initials(s.name))}</div><b title="${esc(s.url)}">${esc(s.name)}${s.user ? '<span class="ubadge">EKLENDİ</span>' : ''}</b><div class="s2 ${st === 'err' ? 'err' : ''}" title="${esc(line)}">${esc(line)}</div><div class="st"><span class="pill ${pill[0]}">${pill[1]}</span><span class="row" style="display:flex;gap:10px"><a class="mini" href="${esc(s.url)}" target="_blank" rel="noopener">Aç</a><button type="button" class="mini" data-mute="${esc(s.id)}">${S.muted.has(s.id) ? 'Göster' : 'Gizle'}</button>${s.user ? `<button type="button" class="mini" data-remove="${esc(s.id)}">Kaldır</button>` : ''}</span></div></div>`;
    }).join('')}</div></section>`).join('') || '<p class="empty"><b>Eşleşen kaynak yok</b></p>';
    $$('#srcSeg button').forEach((b) => b.classList.toggle('on', b.dataset.f === S.srcFilter));
  }

  function syncControls() {
    $$('#rangeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.r === S.range));
    $$('#priSeg button').forEach((b) => b.classList.toggle('on', +b.dataset.p === S.minPri));
    $('#customRange').hidden = S.range !== 'custom';
    $('#showLow').checked = S.showLow;
    $('#grpKap').checked = S.groupKap;
    $('#mergeEv').checked = S.mergeEv;
    $('#btnCols').classList.toggle('on', S.colmode && S.page === 'feed');
    $('#feedView').hidden = !(S.page === 'feed' && !S.colmode);
    $('#colsView').hidden = !(S.page === 'feed' && S.colmode);
    $('#sourcesView').hidden = S.page !== 'sources';
    $('#ozetView').hidden = S.page !== 'ozet';
    $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === (S.page === 'sources' ? 'sources' : 'feed')));
  }
  function updateTitle() {
    const n = [...S.fresh].filter((id) => !S.read.has(id)).length;
    document.title = (n ? `(${n}) ` : '') + (S.cfg.siteTitle || 'Haber Atlası');
    const b = $('#notifyBadge'); b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
  }
  function renderMain() {
    if (S.page === 'sources') renderSources();
    else if (S.page === 'ozet') renderOzet();
    else if (S.colmode) renderColumns();
    else renderFeed();
  }
  function renderAll() {
    syncControls(); renderNav(); renderMain(); renderRail(); renderTicker(); renderHealth(); renderStatus(); updateTitle();
  }

  // ------------------------------------------------------------ veri
  let useRaw = !!RAW;
  async function getJSON(path) {
    if (useRaw) {
      try {
        const r = await fetch(`${RAW}${path}`, { cache: 'no-store' });
        if (r.ok) return await r.json();
        if (r.status === 404 && path.startsWith('status')) throw new Error('404');
      } catch (e) { if (path.startsWith('status')) throw e; /* ham sunucuya ulaşılamadı: Pages kopyasına düş */ }
    }
    const r = await fetch(`${DATA}${path}${path.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  // Google Haberler'den gelen bazı başlıkların sonunda kalan yayıncı adını temizle (eski kayıtlar için)
  const JUNK = /^((\S+\s+){0,4}dosyas[ıi]n[ıi]\s+)?indir\.?$/i;
  const tidyTitle = (it) => { if (it.s === 'ajans-iha') it.title = it.title.replace(/\s*[-–—|]?\s*İhlas Haber Ajansı\s*$/, ''); return it; };
  function ingest(latest, initial) {
    S.generated = latest.generated;
    S.trends = latest.trends || {};
    S.health = latest.health || {};
    const added = [];
    for (const it of latest.items || []) if (!S.byId.has(it.id) && !JUNK.test(it.title)) { tidyTitle(it); S.byId.set(it.id, it); if (!initial) added.push(it); }
    S.items = [...S.byId.values()].filter((i) => Date.now() - new Date(i.ts) < (S.cfg.keepHours || 72) * 3600e3 + 3600e3).sort((a, b) => b.ts.localeCompare(a.ts));
    S.byId = new Map(S.items.map((i) => [i.id, i]));
    return added;
  }
  async function refresh(initial = false) {
    try {
      if (!initial) {
        const meta = await getJSON('meta.json');
        if (meta.generated === S.generated) { renderStatus(); return 0; }
        try { const c = await getJSON('config.json'); S.cfg = c; indexCfg(); S.pendingSources = S.pendingSources.filter((p) => !S.cfg.sources.some((s) => s.id === p.id) && !(S.cfg.accounts || []).some((g) => g.accounts.some((a) => a.x && p.x && a.x.toLowerCase() === p.x.toLowerCase()))); LS.set('pendingSources', S.pendingSources); } catch { /* eski config ile devam */ }
      }
      const latest = await getJSON('latest.json');
      if (!initial) await loadPersistedStatuses();
      const added = ingest(latest, initial);
      if (S.range === 'custom') await loadArchive();
      if (added.length) onNew(added);
      else renderAll();
      return added.length;
    } catch (e) {
      console.warn(e);
      if (initial) $('#feed').innerHTML = `<li class="empty"><b>Veri henüz yok</b>Toplayıcı ilk kez çalıştığında akış dolacak.</li>`;
      renderStatus();
      return 0;
    }
  }
  // Yeni öğeler: kullanıcı en üstteyse anında, kaydırmışsa "yeni bildirim" düğmesiyle eklenir (sayfa yenilemeden).
  function onNew(added) {
    added.forEach((i) => { S.fresh.add(i.id); S.arrived.add(i.id); });
    setTimeout(() => { added.forEach((i) => S.arrived.delete(i.id)); }, 4000);
    const v = viewById(S.view);
    const visible = added.filter((i) => matchView(v, i) && i.p >= S.minPri && visibleBase(i));
    const scroller = $('#feedView');
    const scrolled = scroller.scrollTop > 140 && S.page === 'feed' && !S.colmode;
    if (scrolled && visible.length) {
      const keep = scroller.scrollHeight - scroller.scrollTop;
      S.pending.push(...visible);
      syncControls(); renderNav(); renderMain(); renderRail(); renderTicker(); renderHealth(); renderStatus(); updateTitle();
      scroller.scrollTop = scroller.scrollHeight - keep; // okuma yerini koru
      const nb = $('#newbar'); nb.hidden = false; nb.textContent = `↑ ${S.pending.length} yeni bildirim`;
    } else renderAll();
    notify(added);
  }
  async function loadArchive() {
    const [a, b] = rangeBounds();
    const keepFrom = Date.now() - (S.cfg.keepHours || 72) * 3600e3;
    if (a.getTime() >= keepFrom) { S.arch = []; $('#rangeHint').textContent = ''; return; }
    let idx;
    try { idx = await getJSON('archive/index.json'); } catch { $('#rangeHint').textContent = 'Arşiv bulunamadı'; return; }
    const dayStr = (d) => new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
    const days = Object.keys(idx.days || {}).filter((d) => d >= dayStr(a) && d <= dayStr(b)).sort();
    $('#rangeHint').textContent = days.length ? `Arşivden ${days.length} gün yükleniyor…` : 'Bu aralık için arşiv yok';
    const got = [];
    for (const d of days) { try { got.push(...(await getJSON(`archive/${d}.json`)).items); } catch { /* atla */ } }
    S.arch = got;
    $('#rangeHint').textContent = days.length ? `Arşivden ${days.length} gün, ${got.length.toLocaleString('tr-TR')} kayıt` : 'Bu aralık için arşiv yok';
  }

  // ------------------------------------------------------------ bildirim
  let audioCtx;
  function beep(urgent) {
    if (!S.notif.sound) return;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      (urgent ? [880, 660, 880] : [740]).forEach((f, i) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime + i * 0.18;
        o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + 0.17);
      });
    } catch { /* ses yok */ }
  }
  function notify(added) {
    const n = S.notif;
    if (!n.enabled) return;
    const views = (n.views || ['all']).map(viewById);
    const hits = added.filter((i) => i.p >= (n.minPri ?? 1) && visibleBase(i) && views.some((v) => matchView(v, i))).sort((a, b) => b.p - a.p);
    if (!hits.length) return;
    beep(hits[0].p === 2);
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const more = hits.length - 3;
    hits.slice(0, 3).forEach((i, k) => showNote(`${i.p === 2 ? '🔴 ' : i.p === 1 ? '🟠 ' : ''}${SRC[i.s]?.name || i.s}`,
      { body: i.title + (k === 2 && more > 0 ? `\n+${more} yeni bildirim daha` : ''), tag: i.id, requireInteraction: i.p === 2 }, i.url, () => markRead(i.id)));
  }
  // Chrome'da (özellikle Android'de) bildirim service worker üzerinden gösterilmeli; new Notification() orada hata verir.
  async function showNote(title, opts, url, onClick) {
    const o = { icon: 'icon-192.png', badge: 'icon-192.png', lang: 'tr', ...opts, data: { url: url || location.href } };
    try {
      const reg = 'serviceWorker' in navigator ? await Promise.race([navigator.serviceWorker.getRegistration(), new Promise((r) => setTimeout(r, 1500))]) : null;
      if (reg?.showNotification) { await reg.showNotification(title, o); return true; }
    } catch (e) { console.warn('SW bildirimi', e); }
    try {
      const nt = new Notification(title, o);
      nt.onclick = () => { window.focus(); if (url) window.open(url, '_blank', 'noopener'); onClick?.(); nt.close(); };
      return true;
    } catch (e) { console.warn('Bildirim', e); return false; }
  }
  function renderBell() {
    const on = S.notif.enabled && 'Notification' in window && Notification.permission === 'granted';
    const b = $('#btnNotify'); b.classList.toggle('off', !on);
    b.title = on ? 'Bildirimler açık' : 'Bildirimler kapalı · açmak için tıklayın';
  }
  async function askPermission() {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* eski tarayıcı */ } }
    return Notification.permission;
  }
  const OS_HINT = /Mac/.test(navigator.platform) ? 'Mac’te: Sistem Ayarları → Bildirimler → Google Chrome → “Bildirimlere izin ver” açık olmalı; “Rahatsız Etme/Odak” kapalı olmalı.'
    : /Win/.test(navigator.platform) ? 'Windows’ta: Ayarlar → Sistem → Bildirimler → Google Chrome açık olmalı; “Rahatsız etmeyin” kapalı olmalı.'
    : /Android/.test(navigator.userAgent) ? 'Android’de: Ayarlar → Uygulamalar → Chrome → Bildirimler açık olmalı.' : '';
  const PERM_FIX = 'Adres çubuğunun solundaki simgeye (kilit/ayar) tıklayın → Bildirimler → İzin ver, sonra sayfayı yenileyin.';

  // ------------------------------------------------------------ eylemler
  function markRead(id) {
    S.read.add(id);
    if (S.read.size > 4000) S.read = new Set([...S.read].slice(-3000));
    LS.set('read', [...S.read]);
    $$(`[data-id="${CSS.escape(id)}"]`).forEach((li) => { li.classList.add('read'); li.querySelector('.flag.new')?.remove(); });
    updateTitle();
  }
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2600);
  }
  // Haber iskeleti: CMS'e yapıştırılıp doldurulacak sade metin (kaynaktaki ifadeler aynen, yorum eklenmez).
  function draftText(it) {
    const e = evOf(it), src = SRC[it.s]?.name || it.s;
    const when = new Date(it.ts).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    const L = [`BAŞLIK: ${it.title}`, `SPOT: ${it.sum || '(spot yazılacak)'}`, '', `KAYNAK: ${src} — ${when}`, `BAĞLANTI: ${it.url}`];
    if (e) { L.push('', 'DİĞER KAYNAKLAR:'); e.members.filter((m) => m.id !== it.id).forEach((m) => L.push(`- ${SRC[m.s]?.name || m.s} (${fmtTime(m.ts)}): ${m.title} — ${m.url}`)); }
    L.push('', `MASA: ${CAT[it.c]?.label || ''}${it.p ? ` · ${it.p === 2 ? 'ACİL' : 'ÖNEMLİ'}` : ''}`);
    if ((it.tags || []).length) L.push(`ETİKETLER: ${it.tags.join(', ')}`);
    return L.join('\n');
  }
  const shareText = (it) => `${SRC[it.s]?.name || it.s} · ${fmtTime(it.ts)}\n${it.title}\n${it.url}`;
  async function copy(text, msg = 'Kopyalandı') {
    try { await navigator.clipboard.writeText(text); toast(msg); }
    catch { openDialog(`<h3>Kopyalayın</h3><div class="field"><textarea readonly>${esc(text)}</textarea></div><div class="row end"><button class="btn" value="close">Kapat</button></div>`); $('#dlgBody textarea').select(); }
  }
  function onFeedClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) { const li = e.target.closest('.it'); if (li && !e.target.closest('a')) li.classList.toggle('open'); return; }
    const li = b.closest('[data-id]');
    const it = li && (S.byId.get(li.dataset.id) || S.arch.find((x) => x.id === li.dataset.id));
    const act = b.dataset.act;
    if (act === 'open' && it) return markRead(it.id);
    if (act === 'more') { S.limit += 200; return renderFeed(); }
    if (act === 'grp' || act === 'grpread') {
      const key = b.closest('[data-grp]')?.dataset.grp; if (!key) return;
      if (act === 'grp') { S.openGrp.has(key) ? S.openGrp.delete(key) : S.openGrp.add(key); }
      else { (entries(S.items).find((e) => e.grp?.key === key)?.grp.items || []).forEach((i) => S.read.add(i.id)); LS.set('read', [...S.read].slice(-3000)); updateTitle(); }
      return renderMain();
    }
    if (act === 'older') return showOlder(+b.dataset.d || 7);
    if (act === 'clearfilters') return clearFilters();
    if (act === 'markall') { filtered(viewById(S.view)).forEach((i) => S.read.add(i.id)); LS.set('read', [...S.read].slice(-3000)); renderFeed(); return updateTitle(); }
    if (act === 'editview') return editView(b.dataset.view);
    if (!it) return;
    if (act === 'copy') { copy(shareText(it)); markRead(it.id); }
    if (act === 'draft') { copy(draftText(it), 'Haber taslağı kopyalandı'); markRead(it.id); }
    if (act === 'st') setStatus(it.id, b.dataset.st);
    if (act === 'share') { if (navigator.share) navigator.share({ title: it.title, text: shareText(it), url: it.url }).catch(() => {}); else assign(it); }
    if (act === 'assign') assign(it);
  }

  // ------------------------------------------------------------ diyaloglar
  const dlg = $('#dlg');
  function openDialog(html) {
    $('#dlgBody').onclick = null;
    $('#dlgBody').innerHTML = html;
    if (!dlg.open) { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } }
  }
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  function assign(it) {
    const text = shareText(it);
    const members = [...(S.cfg.team || []).filter((t) => t.name && (t.telegram || t.whatsapp)), ...S.team];
    const wa = (p, t) => `https://wa.me/${(p || '').replace(/\D/g, '')}?text=${encodeURIComponent(t)}`;
    const tgShare = (t) => `https://t.me/share/url?url=${encodeURIComponent(it.url)}&text=${encodeURIComponent(t.replace(it.url, '').trim())}`;
    openDialog(`<h3>Ekibe gönder</h3><p>${esc(it.title)}</p>
      <label class="field">Not<input type="text" id="asgNote" placeholder="Örn. 15 dakika içinde haberleştirelim" autocomplete="off"></label>
      ${members.length ? `<div class="tbl"><table><tbody>${members.map((m, i) => `<tr><td>${esc(m.name)}</td><td class="row" style="justify-content:flex-end">${m.whatsapp ? `<a class="btn ghost sm" data-m="${i}" data-k="wa" href="#" target="_blank" rel="noopener">WhatsApp</a>` : ''}${m.telegram ? `<a class="btn ghost sm" data-m="${i}" data-k="tg" href="https://t.me/${esc(encodeURIComponent(m.telegram.replace(/^@/, '')))}" target="_blank" rel="noopener">Telegram</a>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="note">Ekip listesi boş. Ayarlar’dan kişileri ekleyince tek tıkla gönderebilirsiniz.</div>'}
      <div class="row"><a class="btn ghost" id="asgTg" href="#" target="_blank" rel="noopener">Telegram’da sohbet seç</a><a class="btn ghost" id="asgWa" href="#" target="_blank" rel="noopener">WhatsApp’ta kişi seç</a><button type="button" class="btn ghost" id="asgCopy">Metni kopyala</button></div>
      <div class="row end"><button class="btn" value="close">Kapat</button></div>`);
    const full = () => { const n = $('#asgNote').value.trim(); return n ? `${n}\n\n${text}` : text; };
    $('#dlgBody').onclick = (e) => {
      if (e.target.id === 'asgCopy') return copy(full());
      const a = e.target.closest('a'); if (!a) return;
      if (a.id === 'asgTg') a.href = tgShare(full());
      if (a.id === 'asgWa') a.href = wa('', full());
      if (a.dataset.k === 'wa') a.href = wa(members[+a.dataset.m].whatsapp, full());
      if (a.dataset.k === 'tg') navigator.clipboard?.writeText(full()).catch(() => {});
      markRead(it.id);
    };
  }

  function editView(id) {
    const v = id ? S.custom.find((x) => x.id === id) : { id: 'u-' + Date.now().toString(36), name: '', cats: [], srcs: [], kw: [], ex: [], minPri: 0 };
    if (!v) return;
    const srcs = S.cfg.sources.filter((s) => s.enabled).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    openDialog(`<h3>${id ? 'Ekranı düzenle' : 'Yeni ekran'}</h3>
      <p>Bir editöre ya da masaya özel akış. Seçilen kategoriler ve kaynaklar birlikte değerlendirilir; anahtar kelimeyle daraltabilirsiniz.</p>
      <label class="field">Ekran adı<input type="text" id="vName" value="${esc(v.name)}" placeholder="Örn. Ekonomi masası" autocomplete="off"></label>
      <div class="field">Kategoriler<div class="checks">${S.cfg.categories.map((c) => `<label><input type="checkbox" name="vc" value="${esc(c.id)}" ${v.cats?.includes(c.id) ? 'checked' : ''}>${esc(c.label)}</label>`).join('')}</div></div>
      <div class="field">Kaynaklar<input type="search" id="vSrcQ" placeholder="Kaynak ara" autocomplete="off"><div class="checks" id="vSrcs">${srcs.map((s) => `<label data-n="${esc(norm(s.name))}"><input type="checkbox" name="vs" value="${esc(s.id)}" ${v.srcs?.includes(s.id) ? 'checked' : ''}>${esc(s.name)}</label>`).join('')}</div></div>
      <label class="field">Anahtar kelimeler <small>virgülle ayırın; herhangi biri geçerse gösterilir</small><input type="text" id="vKw" value="${esc((v.kw || []).join(', '))}" placeholder="emekli, asgari ücret, memur" autocomplete="off"></label>
      <label class="field">Hariç tutulacak kelimeler<input type="text" id="vEx" value="${esc((v.ex || []).join(', '))}" placeholder="ihale, personel alımı" autocomplete="off"></label>
      <label class="field">En düşük öncelik<select id="vPri">${PRI.map((p, i) => `<option value="${i}" ${v.minPri === i ? 'selected' : ''}>${p}${i ? ' ve üstü' : ' (hepsi)'}</option>`).join('')}</select></label>
      <div class="row end">${id ? '<button type="button" class="btn ghost" id="vDel">Sil</button><button type="button" class="btn ghost" id="vShare">Paylaşım kodu</button>' : ''}<button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="vSave">Kaydet</button></div>`);
    $('#vSrcQ').addEventListener('input', (e) => { const q = norm(e.target.value); $$('#vSrcs label').forEach((l) => (l.hidden = q && !l.dataset.n.includes(q))); });
    $('#vSave').onclick = () => {
      const cats = $$('input[name=vc]:checked').map((i) => i.value);
      const nv = { id: v.id, name: $('#vName').value.trim() || 'Ekranım', cats, srcs: $$('input[name=vs]:checked').map((i) => i.value), kw: $('#vKw').value.split(',').map((s) => s.trim()).filter(Boolean), ex: $('#vEx').value.split(',').map((s) => s.trim()).filter(Boolean), minPri: +$('#vPri').value, color: CAT[cats[0]]?.color };
      const i = S.custom.findIndex((x) => x.id === v.id);
      i >= 0 ? (S.custom[i] = nv) : S.custom.push(nv);
      LS.set('views', S.custom); dlg.close(); go('feed', nv.id); toast('Ekran kaydedildi');
    };
    $('#vDel')?.addEventListener('click', () => { S.custom = S.custom.filter((x) => x.id !== v.id); LS.set('views', S.custom); dlg.close(); go('feed', 'all'); });
    $('#vShare')?.addEventListener('click', () => copy(btoa(unescape(encodeURIComponent(JSON.stringify({ ...v, id: undefined }))))));
  }
  function importView(code) {
    try {
      const v = JSON.parse(decodeURIComponent(escape(atob(code.trim().replace(/^.*ekran=/, '')))));
      v.id = 'u-' + Date.now().toString(36);
      S.custom.push(v); LS.set('views', S.custom); go('feed', v.id); toast(`“${v.name}” ekranı eklendi`); return true;
    } catch { toast('Kod okunamadı'); return false; }
  }

  function accountsDialog() {
    const groups = S.cfg.accounts || [];
    openDialog(`<h3>Hesap takibi</h3>
      <p>“X'te canlı” düğmeleri bir gruptaki tüm hesapların son paylaşımlarını X'te tek akışta açar (X oturumu gerekir). Toplayıcı bu hesapları ayrıca deneysel olarak okuyup akışa ekler. Soluk yazılan hesapların kullanıcı adı doğrulanmadı.</p>
      ${groups.map((g) => `<div class="field">${esc(g.name)}<div class="tbl"><table><tbody>${g.accounts.map((a) => `<tr><td>${esc(a.name)}${a.role ? `<div class="hint">${esc(a.role)}</div>` : ''}</td><td>${a.x ? `<a href="https://x.com/${encodeURIComponent(a.x)}" target="_blank" rel="noopener">@${esc(a.x)}</a>` : `<a class="hint" href="https://x.com/search?q=${encodeURIComponent(a.name)}&f=user" target="_blank" rel="noopener">X'te ara</a>`}</td><td>${a.site ? `<a href="${esc(a.site)}" target="_blank" rel="noopener">Site</a>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`).join('')}
      <div class="row end"><button type="button" class="btn ghost" id="accAdd">+ Hesap ekle</button><button class="btn" value="close">Kapat</button></div>`);
    $('#accAdd').onclick = () => addSourceDialog('xaccount');
  }

  // ------------------------------------------------------------ kaynak ekleme
  const KINDS = [
    { id: 'linkwatch', name: 'Web sitesi', sub: 'Kurumun haber/duyuru sayfası', ok: true },
    { id: 'xaccount', name: 'X hesabı', sub: 'Kişi, kurum ya da kulüp', ok: true },
    { id: 'rss', name: 'RSS beslemesi', sub: 'RSS/Atom adresi', ok: true },
    { id: 'youtube', name: 'YouTube', sub: 'Resmi kanal', ok: true },
    { id: 'telegram', name: 'Telegram', sub: 'Herkese açık kanal', ok: true },
    { id: 'meta', name: 'Instagram / Facebook', sub: 'Ücretsiz okunamıyor', ok: false },
  ];
  function detectKind(raw) {
    const s = raw.trim();
    if (!s) return null;
    if (/^@?[A-Za-z0-9_]{2,15}$/.test(s) && !/\./.test(s)) return { kind: 'xaccount', x: s.replace(/^@/, '') };
    let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return null; }
    const h = u.hostname.replace(/^www\.|^m\.|^mobile\./, '');
    if (h === 'x.com' || h === 'twitter.com') { const x = u.pathname.split('/').filter(Boolean)[0]; return x ? { kind: 'xaccount', x } : null; }
    if (h === 'youtube.com' || h === 'youtu.be') return { kind: 'youtube', url: u.href };
    if (h === 't.me' || h === 'telegram.me') return { kind: 'telegram', url: `https://t.me/${u.pathname.replace(/^\/(s\/)?/, '').split('/')[0]}` };
    if (/(instagram|facebook|fb|tiktok|threads)\.(com|net)$/.test(h)) return { kind: 'meta', url: u.href };
    if (/\.(xml|rss)$|\/(rss|feed|atom)(\/|$|\.)/i.test(u.pathname + u.search)) return { kind: 'rss', url: u.href };
    return { kind: 'linkwatch', url: u.href };
  }
  const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'kaynak';
  function addSourceDialog(preset) {
    let kind = preset || 'linkwatch', det = null;
    const cats = S.cfg.categories;
    openDialog(`<h3>Kaynak ekle</h3>
      <p>Bir web sitesi adresi ya da sosyal medya hesabı yapıştırın. Toplayıcı onu da tarar ve her yeni içerik akışa kendiliğinden düşer.</p>
      <label class="field big">Adres ya da hesap<input type="text" id="asIn" placeholder="https://www.kurum.gov.tr/duyurular  ·  @kullaniciadi  ·  t.me/kanal" autocomplete="off" inputmode="url"></label>
      <div class="detect" id="asDet">Türü yapıştırdığınız adresten tanırım.</div>
      <div class="types" id="asTypes">${KINDS.map((k) => `<button type="button" class="type ${k.ok ? '' : 'na'}" data-k="${k.id}">${esc(k.name)}<small>${esc(k.sub)}</small></button>`).join('')}</div>
      <div class="row" style="align-items:start">
        <label class="field" style="flex:2 1 220px">Görünen ad<input type="text" id="asName" placeholder="Örn. Bursa Valiliği" autocomplete="off"></label>
        <label class="field" style="flex:1 1 160px">Masa<select id="asCat">${cats.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</select></label>
      </div>
      <div class="field">Öncelik<div class="seg" id="asPri"><button type="button" data-p="0" class="on">Normal</button><button type="button" data-p="1">Önemli</button><button type="button" data-p="2" class="red">Acil</button></div><small>Bu kaynaktan gelen her şey bu öncelikle işaretlenir. Başlıktaki “istifa”, “PPK” gibi kelimeler önceliği ayrıca yükseltir.</small></div>
      <details id="asAdv"><summary class="hint" style="cursor:pointer">Gelişmiş: yalnızca belirli bağlantılar</summary><label class="field" style="margin-top:10px">Bağlantı süzgeci <small>Sayfadaki menü bağlantılarını elemek için yol kalıbı, örn. <code>/duyurular/</code> ya da <code>/haber</code></small><input type="text" id="asInc" placeholder="/haberler/" autocomplete="off"></label></details>
      <div id="asMsg"></div>
      <div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="asSave">Ekle ve tara</button></div>`);
    const paint = () => {
      $$('#asTypes .type').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
      const k = KINDS.find((x) => x.id === kind);
      $('#asAdv').hidden = kind !== 'linkwatch';
      $('#asSave').disabled = !k.ok;
      $('#asMsg').innerHTML = !k.ok ? '<div class="note warn">Instagram, Facebook ve TikTok paylaşımları oturum açmadan ve ücretsiz okunamıyor. Kurumun web sitesi, X hesabı ya da YouTube kanalı varsa onu ekleyin.</div>'
        : kind === 'xaccount' ? '<div class="note">X hesapları iki yoldan izlenir: hesap takibindeki “X\'te canlı” düğmesi her zaman çalışır; toplayıcı ayrıca hesabı deneysel olarak okur, X sınırladığında beklenir.</div>'
        : kind === 'linkwatch' ? '<div class="note">Sayfa ilk taramada kayda alınır; ondan sonra sayfada beliren her yeni bağlantı akışa düşer. En iyi sonuç için kurumun “Haberler” ya da “Duyurular” sayfasının adresini verin.</div>' : '';
    };
    paint();
    $('#asTypes').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { kind = b.dataset.k; paint(); } };
    $('#asPri').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) $$('#asPri button').forEach((x) => x.classList.toggle('on', x === b)); };
    $('#asIn').addEventListener('input', () => {
      det = detectKind($('#asIn').value);
      if (det) {
        kind = det.kind; paint();
        $('#asDet').innerHTML = `Algılanan tür: <b>${esc(KINDS.find((k) => k.id === det.kind).name)}</b>${det.x ? ` · @${esc(det.x)}` : ''}`;
        if (!$('#asName').dataset.touched) {
          const du = det.url ? new URL(det.url) : null, seg = du ? du.pathname.split('/').filter(Boolean) : [];
          $('#asName').value = det.x ? '@' + det.x
            : det.kind === 'telegram' && seg[0] ? 'Telegram · ' + seg[0]
            : det.kind === 'youtube' && seg[0] ? 'YouTube · ' + decodeURIComponent(seg[seg[0] === 'channel' || seg[0] === 'c' ? 1 : 0] || '').replace(/^@/, '')
            : du ? du.hostname.replace(/^www\./, '') : '';
          if (/\.gov\.tr$|\.bel\.tr$/.test($('#asName').value)) $('#asCat').value = /\.bel\.tr$|^[a-z]+\.gov\.tr$/.test($('#asName').value) ? 'yerel' : 'devlet';
        }
      } else $('#asDet').textContent = 'Türü yapıştırdığınız adresten tanırım.';
    });
    $('#asName').addEventListener('input', () => ($('#asName').dataset.touched = '1'));
    $('#asSave').onclick = async () => {
      const raw = $('#asIn').value.trim();
      det = detectKind(raw);
      if (!det) return toast('Geçerli bir adres ya da hesap girin');
      if (kind === 'xaccount' && !det.x) return toast('X hesabı için @kullaniciadi ya da x.com/kullaniciadi girin');
      const name = $('#asName').value.trim() || det.x || new URL(det.url).hostname;
      const entry = {
        id: 'u-' + slug(det.x || name) + '-' + Date.now().toString(36).slice(-4),
        name, type: kind, cat: $('#asCat').value, pri: +($('#asPri .on')?.dataset.p || 0),
        ...(kind === 'xaccount' ? { x: det.x } : { url: det.url }),
        ...(kind === 'linkwatch' && $('#asInc').value.trim() ? { include: $('#asInc').value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } : {}),
        added: new Date().toISOString(),
      };
      $('#asSave').disabled = true; $('#asSave').textContent = 'Kaydediliyor…';
      const res = await saveUserSources((list) => [...list, entry], `Kaynak eklendi: ${name}`);
      if (res.ok) {
        S.pendingSources.push(entry); LS.set('pendingSources', S.pendingSources);
        dlg.close(); go('sources'); toast('Eklendi. İlk tarama 1–3 dakika içinde yapılacak.');
      } else {
        $('#asSave').disabled = false; $('#asSave').textContent = 'Ekle ve tara';
        $('#asMsg').innerHTML = res.html;
      }
    };
    setTimeout(() => $('#asIn')?.focus(), 50);
  }

  // GitHub üzerinden config/user-sources.json güncellenir; değişiklik toplayıcıyı kendiliğinden başlatır.
  const b64 = (str) => btoa(unescape(encodeURIComponent(str)));
  const unb64 = (str) => decodeURIComponent(escape(atob(str.replace(/\n/g, ''))));
  async function saveUserSources(mutate, message) {
    const token = LS.get('ghToken', ''), repo = LS.get('ghRepo', '') || S.cfg.repo;
    const preview = (list) => esc(JSON.stringify({ sources: list }, null, 2));
    if (!token || !repo) {
      return { ok: false, html: `<div class="note warn">Kaynağı kaydetmek için Ayarlar’a depo adı ve GitHub anahtarı girmeniz gerekiyor. Anahtarın <b>Contents: Read and write</b> ve <b>Actions: Read and write</b> izinleri olmalı.</div><div class="row"><button type="button" class="btn ghost" id="goSet">Ayarları aç</button></div>` };
    }
    const api = `https://api.github.com/repos/${repo}/contents/config/user-sources.json`;
    const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
    try {
      let sha, data = { _aciklama: 'Panelden eklenen kaynaklar.', sources: [] };
      const g = await fetch(api + '?ref=main', { headers: H, cache: 'no-store' });
      if (g.ok) { const j = await g.json(); sha = j.sha; try { data = JSON.parse(unb64(j.content)); } catch { /* bozuksa sıfırdan */ } }
      else if (g.status !== 404) throw Object.assign(new Error('read'), { status: g.status });
      data.sources = mutate(data.sources || []);
      const p = await fetch(api, { method: 'PUT', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ message, content: b64(JSON.stringify(data, null, 2) + '\n'), sha, branch: 'main' }) });
      if (!p.ok) throw Object.assign(new Error('write'), { status: p.status, gh: (await p.json().catch(() => ({}))).message });
      return { ok: true };
    } catch (e) {
      const why = e.status === 401 ? 'Anahtar tanınmadı (yanlış kopyalanmış ya da süresi dolmuş olabilir).'
        : e.status === 403 || e.status === 404 ? 'Anahtarın bu depoya yazma izni yok. GitHub’da anahtarı düzenleyip <b>Repository permissions → Contents: Read and write</b> izni ekleyin.'
        : e.status === 409 ? 'Dosya aynı anda değişti; bir kez daha deneyin.'
        : e.status ? `GitHub yanıtı ${e.status}${e.gh ? ': ' + esc(e.gh) : ''}` : 'GitHub’a bağlanılamadı.';
      const step = e.message === 'read' ? 'okuma' : 'yazma';
      return { ok: false, html: `<div class="note warn">${why}</div><p class="hint">Ayrıntı: ${step} adımında GitHub HTTP ${esc(e.status || '—')}${e.gh ? ' · ' + esc(e.gh) : ''} yanıtı verdi.</p>` };
    }
  }
  async function removeUserSource(id) {
    const s = SRC[id] || S.pendingSources.find((p) => p.id === id);
    openDialog(`<h3>Kaynak kaldırılsın mı?</h3><p><b>${esc(s?.name || id)}</b> artık taranmayacak. Daha önce akışa düşen bildirimler kalır.</p><div id="rmMsg"></div><div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="rmOk">Kaldır</button></div>`);
    $('#rmOk').onclick = async () => {
      $('#rmOk').disabled = true;
      const res = await saveUserSources((list) => list.filter((x) => x.id !== id), `Kaynak kaldırıldı: ${s?.name || id}`);
      if (res.ok) { S.pendingSources = S.pendingSources.filter((p) => p.id !== id); LS.set('pendingSources', S.pendingSources); dlg.close(); toast('Kaldırıldı. Bir sonraki taramadan itibaren listeden çıkar.'); renderSources(); }
      else { $('#rmOk').disabled = false; $('#rmMsg').innerHTML = res.html; }
    };
  }
  $('#dlgBody').addEventListener('click', (e) => { if (e.target.id === 'goSet') settingsDialog(); });

  function notifyDialog() {
    const n = S.notif;
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    openDialog(`<h3>Bildirimler</h3>
      <p>Sayfa açıkken yeni bildirimler ekranınıza ve sesli uyarıyla gelir. Sayfa kapalıyken anlık bildirim için Telegram botu ya da ntfy kullanılır.</p>
      <label class="tog"><input type="checkbox" id="nOn" ${n.enabled ? 'checked' : ''}><span>Tarayıcı bildirimlerini aç</span></label>
      <label class="tog"><input type="checkbox" id="nSound" ${n.sound ? 'checked' : ''}><span>Sesli uyarı</span></label>
      <label class="field">Hangi öncelikte?<select id="nPri">${PRI.map((p, i) => `<option value="${i}" ${n.minPri === i ? 'selected' : ''}>${p}${i ? ' ve üstü' : ' (hepsi)'}</option>`).join('')}</select></label>
      <div class="field">Hangi ekranlar için?<div class="checks">${allViews().map((v) => `<label><input type="checkbox" name="nv" value="${esc(v.id)}" ${(n.views || []).includes(v.id) ? 'checked' : ''}>${esc(v.name)}</label>`).join('')}</div></div>
      <p>İzin durumu: <b>${{ granted: 'izin verildi', denied: 'engellendi', default: 'henüz sorulmadı', unsupported: 'bu tarayıcı desteklemiyor (iPhone’da önce “Ana Ekrana Ekle”)' }[perm]}</b>${perm === 'denied' ? `<br>${PERM_FIX}` : ''}</p>
      <p class="hint">Sekme açık kalmalı (arka planda olabilir). Chrome’un “Bellek Tasarrufu” uzun süre bakılmayan sekmeyi uyutur: Ayarlar → Performans → “Bu siteleri her zaman etkin tut”a <b>tarikkizildag-collab.github.io</b> ekleyin.</p>
      <div id="nMsg"></div>
      <div class="row end"><button type="button" class="btn ghost" id="nTest">Test et</button><button type="button" class="btn red" id="nSave">Kaydet</button></div>`);
    $('#nSave').onclick = async () => {
      S.notif = { enabled: $('#nOn').checked, sound: $('#nSound').checked, minPri: +$('#nPri').value, views: $$('input[name=nv]:checked').map((i) => i.value) };
      if (!S.notif.views.length) S.notif.views = ['all'];
      LS.set('notif', S.notif);
      renderBell();
      if (S.notif.enabled) {
        const p = await askPermission();
        if (p === 'denied') { $('#nMsg').innerHTML = `<div class="note err">Chrome bu site için bildirimleri engellemiş. ${PERM_FIX}</div>`; return; }
      }
      dlg.close(); toast(S.notif.enabled ? 'Bildirimler açık' : 'Bildirimler kapalı');
    };
    $('#nTest').onclick = async () => {
      if (!$('#nOn').checked) $('#nOn').checked = true;
      S.notif = { ...S.notif, enabled: true }; LS.set('notif', S.notif); renderBell();
      S.notif.sound = $('#nSound').checked; beep(true);
      const p = await askPermission();
      const m = $('#nMsg');
      if (p === 'unsupported') { m.innerHTML = '<div class="note err">Bu tarayıcı bildirim desteklemiyor.</div>'; return; }
      if (p === 'denied') { m.innerHTML = `<div class="note err">Chrome bu site için bildirimleri engellemiş. ${PERM_FIX}</div>`; return; }
      if (p !== 'granted') { m.innerHTML = '<div class="note">İzin penceresi kapatıldı. “Test et”e tekrar basıp “İzin ver”i seçin.</div>'; return; }
      const ok = await showNote('Haber Atlası · test', { body: 'Bildirimler çalışıyor. Yeni gelişmeler böyle görünecek.', tag: 'ra-test' }, location.href);
      m.innerHTML = ok ? `<div class="note">Test bildirimi gönderildi. Ekranın köşesinde görmediyseniz sorun işletim sistemi ayarındadır. ${OS_HINT}</div>`
        : `<div class="note err">Bildirim gösterilemedi. Sayfayı yenileyip tekrar deneyin. ${OS_HINT}</div>`;
    };
  }

  function settingsDialog() {
    openDialog(`<h3>Ayarlar</h3>
      <div class="row" style="align-items:end"><label class="field" style="flex:1 1 160px">Tema<select id="sTheme"><option value="">Sistem</option><option value="light" ${S.theme === 'light' ? 'selected' : ''}>Açık</option><option value="dark" ${S.theme === 'dark' ? 'selected' : ''}>Koyu</option></select></label>
      <button type="button" class="btn ghost" id="sTeamSt">Ekip durumu${S.masa ? ' ✓' : ''}</button><button type="button" class="btn ghost" id="sNotif">Bildirimler</button><button type="button" class="btn ghost" id="sCols">Sütun ekranları</button><button type="button" class="btn ghost" id="sImport">Ekran kodu ekle</button></div>
      <div class="field">GitHub bağlantısı <small>“Şimdi tara” ve “Kaynak ekle” için. Anahtar yalnızca bu tarayıcıda saklanır. İzinler: Actions ve Contents için Read and write.</small>
        <div class="row"><input type="text" id="sRepo" value="${esc(LS.get('ghRepo', '') || S.cfg.repo || '')}" placeholder="kullanici/resmi-akis" autocomplete="off" style="flex:1 1 200px"><input type="text" id="sToken" value="${LS.get('ghToken', '') ? '••••••••' : ''}" placeholder="github_pat_…" autocomplete="off" style="flex:1 1 200px"></div></div>
      <div class="field">Ekip listesi <small>“Ata” düğmesi için; satır başına: Ad; telegram_kullanıcı; 905xx telefon</small><textarea id="sTeam" placeholder="Gündem masası; gundem_masasi; 905551112233">${esc(S.team.map((t) => [t.name, t.telegram || '', t.whatsapp || ''].join('; ')).join('\n'))}</textarea></div>
      <div class="row end"><button type="button" class="btn ghost" id="sClear">Okundu işaretlerini sıfırla</button><button type="button" class="btn red" id="sSave">Kaydet</button></div>`);
    $('#sNotif').onclick = notifyDialog;
    $('#sTeamSt').onclick = () => teamDialog();
    $('#sCols').onclick = colsDialog;
    $('#sImport').onclick = () => { openDialog(`<h3>Ekran kodu ekle</h3><label class="field">Paylaşım kodu<textarea id="vCode"></textarea></label><div class="row end"><button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="vImp">Ekle</button></div>`); $('#vImp').onclick = () => { if (importView($('#vCode').value)) dlg.close(); }; };
    $('#sClear').onclick = () => { S.read.clear(); S.done.clear(); LS.set('read', []); LS.set('done', []); renderAll(); toast('Sıfırlandı'); };
    $('#sSave').onclick = () => {
      S.theme = $('#sTheme').value; LS.set('theme', S.theme); applyTheme();
      LS.set('ghRepo', $('#sRepo').value.trim());
      const tk = $('#sToken').value.trim(); if (tk && !tk.startsWith('•')) LS.set('ghToken', tk); if (!tk) LS.set('ghToken', '');
      S.team = $('#sTeam').value.split('\n').map((l) => l.split(';').map((x) => x.trim())).filter((p) => p[0]).map(([name, telegram, whatsapp]) => ({ name, telegram, whatsapp }));
      LS.set('team', S.team);
      dlg.close(); renderAll(); toast('Ayarlar kaydedildi');
    };
  }
  function colsDialog() {
    const cur = S.colViews || ['hot', 'cat-devlet', 'cat-ekonomi', 'cat-borsa', 'cat-spor', 'cat-afet'];
    openDialog(`<h3>Sütun görünümü</h3><p>Masa monitöründe yan yana izlenecek akışları seçin.</p>
      <div class="checks">${allViews().map((v) => `<label><input type="checkbox" name="cv" value="${esc(v.id)}" ${cur.includes(v.id) ? 'checked' : ''}>${esc(v.name)}</label>`).join('')}</div>
      <div class="row end"><button type="button" class="btn red" id="cSave">Kaydet</button></div>`);
    $('#cSave').onclick = () => { S.colViews = $$('input[name=cv]:checked').map((i) => i.value); LS.set('colViews', S.colViews); S.colmode = true; LS.set('colmode', true); dlg.close(); go('feed'); };
  }

  // ------------------------------------------------------------ elle tarama
  async function scan() {
    const btn = $('#btnScan');
    const token = LS.get('ghToken', ''), repo = LS.get('ghRepo', '') || S.cfg.repo;
    if (btn.classList.contains('spin')) return;
    btn.classList.add('spin');
    if (!token || !repo) {
      const n = await refresh(); btn.classList.remove('spin');
      return toast(n ? `${n} yeni bildirim` : 'Akış güncel. Anında tarama için Ayarlar’dan GitHub anahtarı girin.');
    }
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${S.cfg.workflow || 'collect.yml'}/dispatches`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: 'main' }),
      });
      if (r.status !== 204) {
        const gh = (await r.json().catch(() => ({}))).message || '';
        throw Object.assign(new Error(r.status === 401 ? 'Anahtar tanınmadı: yanlış ya da eksik kopyalanmış, silinmiş veya süresi dolmuş olabilir' : r.status === 403 ? 'Anahtarın izni yetmiyor: Actions “Read and write” olmalı ve resmi-akis deposu seçilmiş olmalı' : r.status === 404 ? 'Depo bulunamadı ya da anahtar bu depoyu göremiyor' : `GitHub yanıtı ${r.status}`), { gh, status: r.status });
      }
      toast('Tarama başlatıldı, 1–3 dakika içinde akışa düşer');
      const before = S.generated, t0 = Date.now();
      const poll = async () => {
        try { const m = await getJSON('meta.json'); if (m.generated !== before) { const n = await refresh(); btn.classList.remove('spin'); toast(`Tarama tamamlandı · ${n} yeni bildirim`); return; } } catch { /* tekrar */ }
        if (Date.now() - t0 > 6 * 60e3) { btn.classList.remove('spin'); return toast('Tarama sürüyor; sonuç kendiliğinden gelecek'); }
        setTimeout(poll, 15000);
      };
      setTimeout(poll, 30000);
    } catch (e) {
      btn.classList.remove('spin');
      if (!e.status) return toast(e.message);
      openDialog(`<h3>Tarama başlatılamadı</h3><p><b>${esc(e.message)}</b></p><p>GitHub yanıtı: HTTP ${esc(e.status)}${e.gh ? ` · “${esc(e.gh)}”` : ''}</p><div class="row end"><button type="button" class="btn ghost" id="goSet">Ayarları aç</button><button class="btn" value="close">Kapat</button></div>`);
    }
  }

  // ------------------------------------------------------------ gezinme
  function go(page, view) {
    S.page = page;
    if (view) { S.view = view; S.limit = 150; LS.set('view', view); }
    if (page === 'feed' && view) { S.colmode = false; LS.set('colmode', false); }
    const hash = page === 'sources' ? 'kaynaklar' : page === 'ozet' ? 'ozet' : S.view;
    if (/^[\w-]+$/.test(hash) && location.hash !== '#' + hash) history.replaceState(null, '', '#' + hash);
    closeDrawers();
    syncControls(); renderNav(); renderMain();
    ($(page === 'sources' ? '#sourcesView' : page === 'ozet' ? '#ozetView' : '#feedView')).scrollTop = 0;
  }
  function closeDrawers() { $('#app').classList.remove('nav-open', 'rail-open'); $('#scrim').hidden = true; }
  function applyTheme() { if (S.theme) document.documentElement.dataset.theme = S.theme; else delete document.documentElement.dataset.theme; }
  const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  // ------------------------------------------------------------ olaylar
  $('#navList').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'newview') return editView();
    if (b.dataset.view) go('feed', b.dataset.view);
    if (b.dataset.page) go(b.dataset.page);
  });
  $('#navList').addEventListener('dblclick', (e) => { const b = e.target.closest('[data-view]'); if (b && b.dataset.view.startsWith('u-')) editView(b.dataset.view); });
  $('#rangeSeg').addEventListener('click', (e) => {
    const r = e.target.closest('button')?.dataset.r; if (!r) return;
    S.range = r; LS.set('range', r === 'custom' ? '72' : r);
    if (r === 'custom') { if (!S.from) { S.from = new Date(Date.now() - 24 * 3600e3); S.to = new Date(); } $('#from').value = toLocalInput(S.from); $('#to').value = toLocalInput(S.to); }
    else S.arch = [];
    syncControls(); renderMain();
  });
  $('#applyRange').addEventListener('click', async () => {
    S.from = $('#from').value ? new Date($('#from').value) : null;
    S.to = $('#to').value ? new Date($('#to').value) : null;
    if (!S.from) return toast('Başlangıç zamanı seçin');
    await loadArchive(); renderMain();
  });
  $('#priSeg').addEventListener('click', (e) => { const p = e.target.closest('button')?.dataset.p; if (p == null) return; S.minPri = +p; LS.set('minPri', S.minPri); syncControls(); renderMain(); });
  $('#stFilter').addEventListener('change', (e) => {
    S.stFilter = e.target.value;
    if (S.stFilter && S.stFilter !== 'unread' && (!S.masa || !S.me)) { e.target.value = ''; S.stFilter = ''; return teamDialog(); }
    renderMain();
  });
  $('#ozTab').addEventListener('click', (e) => { const t = e.target.closest('button')?.dataset.t; if (t) { S.ozTab = t; renderOzet(); } });
  $('#ozWin').addEventListener('click', (e) => { const w = e.target.closest('button')?.dataset.w; if (w) { S.ozWin = w; renderOzet(); } });
  $('#ozCopy').addEventListener('click', () => copy(ozText(), 'Özet kopyalandı'));
  $('#ozBody').addEventListener('click', (e) => { if (e.target.id === 'ozTeam') teamDialog(); });
  $('#mergeEv').addEventListener('change', (e) => { S.mergeEv = e.target.checked; LS.set('mergeEv', S.mergeEv); S.limit = 150; renderMain(); });
  $('#grpKap').addEventListener('change', (e) => { S.groupKap = e.target.checked; LS.set('groupKap', S.groupKap); S.limit = 150; renderMain(); });
  $('#showLow').addEventListener('change', (e) => { S.showLow = e.target.checked; LS.set('showLow', S.showLow); renderAll(); });
  let qT;
  $('#q').addEventListener('input', (e) => { clearTimeout(qT); qT = setTimeout(() => { S.q = e.target.value.trim(); S.limit = 150; if (S.page !== 'feed') go('feed'); else renderMain(); }, 160); });
  for (const id of ['#feed', '#columns', '#vTools']) $(id).addEventListener('click', onFeedClick);
  $('#feed').addEventListener('auxclick', (e) => { const a = e.target.closest('[data-act=open]'); if (a) onFeedClick({ target: a }); });
  $('#newbar').addEventListener('click', () => { S.pending = []; $('#newbar').hidden = true; $('#feedView').scrollTo({ top: 0, behavior: 'smooth' }); });
  $('#feedView').addEventListener('scroll', () => { if ($('#feedView').scrollTop < 60 && S.pending.length) { S.pending = []; $('#newbar').hidden = true; } }, { passive: true });
  $('#btnNotify').addEventListener('click', notifyDialog);
  renderBell();
  $('#btnSettings').addEventListener('click', settingsDialog);
  $('#btnScan').addEventListener('click', scan);
  $('#btnCols').addEventListener('click', () => { S.colmode = !S.colmode; LS.set('colmode', S.colmode); go('feed'); });
  $('#btnSources').addEventListener('click', () => go('sources'));
  $('#btnAddSource').addEventListener('click', () => addSourceDialog());
  $('#btnAddSource2').addEventListener('click', () => addSourceDialog());
  $('#openAccounts').addEventListener('click', accountsDialog);
  $('#accGroups').addEventListener('click', (e) => { const b = e.target.closest('[data-goview]'); if (b) go('feed', b.dataset.goview); });
  $('#srcSeg').addEventListener('click', (e) => { const f = e.target.closest('button')?.dataset.f; if (f) { S.srcFilter = f; renderSources(); } });
  $('#srcQ').addEventListener('input', (e) => { S.srcQ = e.target.value; renderSources(); });
  $('#srcGrid').addEventListener('click', (e) => {
    const m = e.target.closest('[data-mute]'), r = e.target.closest('[data-remove]');
    if (m) { const id = m.dataset.mute; S.muted.has(id) ? S.muted.delete(id) : S.muted.add(id); LS.set('muted', [...S.muted]); renderSources(); renderNav(); }
    if (r) removeUserSource(r.dataset.remove);
  });
  $('#brand').addEventListener('click', (e) => { e.preventDefault(); go('feed', 'all'); });
  $('#btnMenu').addEventListener('click', () => { $('#app').classList.add('nav-open'); $('#scrim').hidden = false; });
  $('#scrim').addEventListener('click', closeDrawers);
  $('#tabbar').addEventListener('click', (e) => {
    const t = e.target.closest('button')?.dataset.tab; if (!t) return;
    if (t === 'feed') go('feed');
    if (t === 'trends') { $('#app').classList.add('rail-open'); $('#scrim').hidden = false; }
    if (t === 'add') addSourceDialog();
    if (t === 'sources') go('sources');
    if (t === 'settings') settingsDialog();
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) { if (e.key === 'Escape' && e.target.id === 'q') { e.target.value = ''; S.q = ''; renderMain(); e.target.blur(); } return; }
    if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    if (e.key === 'r') scan();
    if (e.key === 'Escape') closeDrawers();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (id.startsWith('ekran=')) importView(id);
    else if (id === 'kaynaklar') go('sources');
    else if (id === 'ozet') go('ozet');
    else if (allViews().some((v) => v.id === id) && (id !== S.view || S.page !== 'feed' || S.colmode)) go('feed', id);
  });

  // ------------------------------------------------------------ başlat
  (async function start() {
    applyTheme();
    try { S.cfg = await getJSON('config.json'); } catch { /* boş */ }
    indexCfg();
    $('#siteTitle').textContent = S.cfg.siteTitle || 'Haber Atlası';
    let h = location.hash.slice(1);
    if (h.startsWith('masa=')) {
      const code = decodeURIComponent(h.slice(5));
      if (code.length >= 16) { S.masa = code; LS.set('masaKodu', code); }
      history.replaceState(null, '', location.pathname); h = '';
      if (!S.me) setTimeout(() => teamDialog(), 600); else setTimeout(() => toast('Masa koduna katıldınız'), 600);
    }
    if (h.startsWith('ekran=')) importView(h);
    else if (h === 'kaynaklar') S.page = 'sources';
    else if (h === 'ozet') S.page = 'ozet';
    else if (h && allViews().some((v) => v.id === h)) S.view = h;
    if (!allViews().some((v) => v.id === S.view)) S.view = 'all';
    if (S.range === 'custom') S.range = '72';
    syncControls();
    await loadPersistedStatuses();
    await refresh(true);
    connectLive();
    setInterval(() => refresh(), POLL_MS);
    setInterval(renderStatus, 20000);
    if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window) navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
}
