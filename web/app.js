/* Resmî Akış — istemci. Veri: data/config.json, data/latest.json, data/meta.json, data/archive/*.json */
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
  const DATA = 'data/';

  const S = {
    cfg: { categories: [], sources: [], team: [], keepHours: 72 },
    items: [], byId: new Map(), arch: [], trends: {}, health: {}, generated: null,
    view: LS.get('view', 'all'), range: LS.get('range', '72'), from: null, to: null,
    minPri: LS.get('minPri', 0), unreadOnly: false, showLow: LS.get('showLow', false), q: '',
    read: new Set(LS.get('read', [])), done: new Set(LS.get('done', [])),
    custom: LS.get('views', []), muted: new Set(LS.get('muted', [])),
    colmode: LS.get('colmode', false), colViews: LS.get('colViews', null),
    notif: LS.get('notif', { enabled: false, sound: true, minPri: 1, views: ['all'] }),
    team: LS.get('team', []), theme: LS.get('theme', ''),
    fresh: new Set(), pending: [], limit: 150, tab: 'feed', loadedAt: Date.now(),
  };
  const catById = () => Object.fromEntries(S.cfg.categories.map((c) => [c.id, c]));
  const srcById = () => Object.fromEntries(S.cfg.sources.map((s) => [s.id, s]));
  let CAT = {}, SRC = {};

  // ------------------------------------------------------------ görünümler (ekranlar)
  function builtinViews() {
    return [
      { id: 'all', name: 'Tüm akış', builtin: true },
      { id: 'hot', name: 'Acil & önemli', minPri: 1, builtin: true, color: 'var(--red)' },
      ...S.cfg.categories.map((c) => ({ id: 'cat-' + c.id, name: c.label, cats: [c.id], color: c.color, builtin: true })),
    ];
  }
  const allViews = () => [...builtinViews(), ...S.custom];
  const viewById = (id) => allViews().find((v) => v.id === id) || allViews()[0];

  function matchView(v, it) {
    const cats = v.cats || [], srcs = v.srcs || [];
    if ((cats.length || srcs.length) && !(cats.includes(it.c) || srcs.includes(it.s))) return false;
    if (v.minPri && it.p < v.minPri) return false;
    if (v.kw?.length || v.ex?.length) {
      const t = it._n || (it._n = norm(`${it.title} ${it.sum || ''} ${(it.tags || []).join(' ')} ${SRC[it.s]?.name || ''}`));
      if (v.kw?.length && !v.kw.some((k) => t.includes(norm(k)))) return false;
      if (v.ex?.some((k) => t.includes(norm(k)))) return false;
    }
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
    const h = +S.range || 72;
    return [new Date(Date.now() - h * 3600e3), new Date(Date.now() + 3600e3)];
  }

  function filtered(view, { ignorePri = false } = {}) {
    const [a, b] = rangeBounds();
    const A = a.toISOString(), B = b.toISOString();
    const { inc, exc } = parseQuery(S.q);
    const pool = S.range === 'custom' && S.arch.length ? mergeArch() : S.items;
    return pool.filter((it) => {
      if (it.ts < A || it.ts > B) return false;
      if (S.muted.has(it.s)) return false;
      if (it.low && !S.showLow) return false;
      if (!ignorePri && it.p < S.minPri) return false;
      if (S.unreadOnly && S.read.has(it.id)) return false;
      if (!matchView(view, it)) return false;
      if (inc.length || exc.length) {
        const t = it._n || (it._n = norm(`${it.title} ${it.sum || ''} ${(it.tags || []).join(' ')} ${SRC[it.s]?.name || ''}`));
        if (!inc.every((w) => t.includes(w))) return false;
        if (exc.some((w) => t.includes(w))) return false;
      }
      return true;
    });
  }
  function mergeArch() {
    const m = new Map(S.arch.map((i) => [i.id, i]));
    for (const i of S.items) m.set(i.id, i);
    return [...m.values()].sort((x, y) => y.ts.localeCompare(x.ts));
  }

  // ------------------------------------------------------------ biçimlendirme
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  function fmtDay(iso) {
    const d = new Date(iso), n = new Date();
    const y = new Date(n); y.setDate(n.getDate() - 1);
    if (d.toDateString() === n.toDateString()) return '';
    if (d.toDateString() === y.toDateString()) return 'Dün';
    return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  }
  function ago(iso) {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return 'az önce';
    if (m < 60) return `${m} dk önce`;
    const h = Math.floor(m / 60);
    return h < 24 ? `${h} sa ${m % 60 ? (m % 60) + ' dk ' : ''}önce` : `${Math.floor(h / 24)} gün önce`;
  }

  function itemHTML(it) {
    const c = CAT[it.c] || {}, s = SRC[it.s] || { name: it.s };
    const day = fmtDay(it.ts);
    const cls = ['it', 'p' + it.p, S.read.has(it.id) ? 'read' : '', S.done.has(it.id) ? 'done' : ''].join(' ');
    const tags = (it.tags || []).filter((t) => !['deprem', 'google', 'x', 'vikipedi', 'hava'].includes(t)).slice(0, 4).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
    return `<li class="${cls}" data-id="${esc(it.id)}" style="--cc:${esc(c.color || '#888')}">
      <div class="time">${fmtTime(it.ts)}<small>${esc(day)}</small></div>
      <div>
        <div class="meta">${S.fresh.has(it.id) && !S.read.has(it.id) ? '<i class="unread-dot" title="Yeni"></i>' : ''}<span class="src">${esc(s.name)}</span><span class="cat">${esc(c.label || '')}</span>${it.p ? `<span class="flag p${it.p}">${it.p === 2 ? 'ACİL' : 'ÖNEMLİ'}</span>` : ''}${tags}</div>
        <a class="ttl" href="${esc(it.url)}" target="_blank" rel="noopener" data-act="open">${esc(it.title)}</a>
        ${it.sum ? `<div class="sum">${esc(it.sum)}</div>` : ''}
        <div class="acts">
          <button type="button" data-act="copy" title="Başlık ve bağlantıyı kopyala">Kopyala</button>
          <button type="button" data-act="assign" title="Ekipten birine gönder">Ata</button>
          <button type="button" data-act="share" title="Paylaş">Paylaş</button>
          <button type="button" data-act="done" class="${S.done.has(it.id) ? 'on' : ''}" title="İşlendi olarak işaretle">${S.done.has(it.id) ? 'İşlendi ✓' : 'İşlendi'}</button>
        </div>
      </div>
    </li>`;
  }

  // ------------------------------------------------------------ çizim
  function renderViews() {
    const counts = {};
    const since = new Date(Date.now() - 3600e3).toISOString();
    for (const v of allViews()) counts[v.id] = S.items.filter((i) => i.ts >= since && !S.muted.has(i.s) && (!i.low || S.showLow) && matchView(v, i)).length;
    $('#views').innerHTML = allViews().map((v) => `<button class="vbtn ${S.view === v.id ? 'on' : ''}" data-view="${esc(v.id)}" title="${v.builtin ? '' : 'Düzenlemek için çift tıklayın'}">${v.color ? `<i style="background:${esc(v.color)}"></i>` : ''}${esc(v.name)}<span class="n" title="Son 1 saatte">${counts[v.id] || ''}</span></button>`).join('') +
      `<button class="vbtn add" data-act="newview">+ Yeni ekran</button>`;
  }

  function renderFeed() {
    if (S.colmode) return renderColumns();
    const v = viewById(S.view);
    const list = filtered(v);
    const shown = list.slice(0, S.limit);
    const p2 = list.filter((i) => i.p === 2).length, p1 = list.filter((i) => i.p === 1).length;
    $('#summary').innerHTML = `<b>${esc(v.name)}</b> · ${list.length.toLocaleString('tr-TR')} bildirim${p2 ? ` · <b style="color:var(--red)">${p2} acil</b>` : ''}${p1 ? ` · ${p1} önemli` : ''}${S.q ? ` · “${esc(S.q)}” araması` : ''} · <button class="linkbtn" data-act="markall">Tümünü okundu say</button>${v.builtin ? '' : ` · <button class="linkbtn" data-act="editview" data-view="${esc(v.id)}">Ekranı düzenle</button>`}`;
    $('#feed').innerHTML = shown.length ? shown.map(itemHTML).join('') + (list.length > shown.length ? `<li><button class="btn ghost more" data-act="more">${(list.length - shown.length).toLocaleString('tr-TR')} bildirim daha göster</button></li>` : '')
      : `<li class="empty"><b>Bu filtrelerle bildirim yok</b>${S.q ? 'Aramayı sadeleştirin ya da zaman aralığını genişletin.' : S.range !== 'custom' && +S.range < 24 ? 'Zaman aralığını genişletin.' : 'Yeni bildirimler toplayıcı çalıştıkça buraya düşer.'}</li>`;
  }

  function renderColumns() {
    const ids = (S.colViews && S.colViews.length ? S.colViews : ['hot', 'cat-devlet', 'cat-ekonomi', 'cat-borsa', 'cat-spor', 'cat-afet']).filter((id) => allViews().some((v) => v.id === id));
    $('#columns').innerHTML = ids.map((id) => {
      const v = viewById(id);
      const list = filtered(v).slice(0, 80);
      return `<section class="col" style="--cc:${esc(v.color || 'var(--ink)')}"><div class="colhead">${esc(v.name)}<span class="n">${list.length}</span></div><ol class="feed">${list.map(itemHTML).join('') || '<li class="empty">Bildirim yok</li>'}</ol></section>`;
    }).join('');
  }

  function renderTrends() {
    const x = S.trends.xtrends;
    $('#xAt').textContent = x?.at ? fmtTime(x.at) : '';
    $('#xList').innerHTML = (x?.list || []).slice(0, 20).map((t) => `<li><span class="rk">${t.rank}</span><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.name)}</a><span class="v">${t.isNew ? '<span class="new">YENİ</span>' : t.delta > 0 ? `<span class="up">▲${t.delta}</span>` : ''} ${t.count ? fmtK(t.count) : ''}</span></li>`).join('') || '<li class="sub">Veri yok</li>';
    const g = S.trends.gtrends || [];
    $('#gList').innerHTML = g.slice(0, 15).map((t, i) => `<li><span class="rk">${i + 1}</span><a href="https://trends.google.com/trends/explore?geo=TR&date=now%201-d&q=${encodeURIComponent(t.name)}" target="_blank" rel="noopener">${esc(t.name)}</a><span class="v">${esc(t.trafficText || '')}</span>${t.news?.[0] ? `<span class="sub">${esc(t.news[0].title)}</span>` : ''}</li>`).join('') || '<li class="sub">Veri yok</li>';
    const w = S.trends.wiki || [];
    $('#wList').innerHTML = w.slice(0, 10).map((t, i) => `<li><span class="rk">${i + 1}</span><a href="https://tr.wikipedia.org/wiki/${encodeURIComponent(t.title.replace(/ /g, '_'))}" target="_blank" rel="noopener">${esc(t.title)}</a><span class="v">${t.edits} düz.</span></li>`).join('') || '<li class="sub">Şu an olağandışı düzenleme yok</li>';
    renderAccounts();
    const hs = S.cfg.sources.map((s) => healthState(s));
    $('#healthMini').innerHTML = S.cfg.sources.map((s, i) => `<i class="${hs[i]}" title="${esc(s.name)}"></i>`).join('');
    const bad = hs.filter((h) => h === 'err').length;
    $('#openSources').textContent = bad ? `${bad} kaynakta sorun var · tüm kaynaklar →` : 'Tüm kaynaklar ve durumları →';
  }
  // ------------------------------------------------------------ hesap takibi (X)
  const xLive = (handles) => `https://x.com/search?q=${encodeURIComponent('(' + handles.map((h) => 'from:' + h).join(' OR ') + ')')}&f=live`;
  const chunk = (arr, n) => arr.reduce((a, x, i) => (i % n ? a[a.length - 1].push(x) : a.push([x]), a), []);
  function renderAccounts() {
    const groups = S.cfg.accounts || [];
    $('#accPanel').hidden = !groups.length;
    $('#accGroups').innerHTML = groups.map((g) => {
      const hs = g.accounts.filter((a) => a.x).map((a) => a.x);
      const parts = chunk(hs, 7);
      return `<div class="accg"><b>${esc(g.name)} <span class="muted">· ${g.accounts.length}</span></b><div class="row">${parts.map((p, i) => `<a class="live" href="${esc(xLive(p))}" target="_blank" rel="noopener" title="${esc(p.map((h) => '@' + h).join(', '))}">X'te canlı aç${parts.length > 1 ? ' ' + (i + 1) : ''}</a>`).join('')}<button type="button" class="linkbtn" data-accview="${esc(g.id)}">Akışta göster</button></div></div>`;
    }).join('');
  }
  function accountsDialog() {
    const groups = S.cfg.accounts || [];
    openDialog(`<h3>Hesap takibi</h3>
      <p>"X'te canlı aç" düğmeleri bir gruptaki tüm hesapların son paylaşımlarını X'te tek bir canlı akışta açar (X oturumunuz açık olmalı). Toplayıcı ayrıca bu hesapları deneysel olarak okuyup akışa ekler. Adı soluk yazılan hesapların resmi kullanıcı adı doğrulanamadı; tıklayınca X'te adla arama açılır.</p>
      ${groups.map((g) => `<div class="field">${esc(g.name)}<div class="tbl"><table class="acclist"><tbody>${g.accounts.map((a) => `<tr><td>${esc(a.name)}${a.role ? `<div class="hint">${esc(a.role)}</div>` : ''}</td><td>${a.x ? `<a href="https://x.com/${encodeURIComponent(a.x)}" target="_blank" rel="noopener">@${esc(a.x)}</a>` : `<a class="muted" href="https://x.com/search?q=${encodeURIComponent(a.name)}&f=user" target="_blank" rel="noopener">X'te ara</a>`}</td><td>${a.site ? `<a href="${esc(a.site)}" target="_blank" rel="noopener">Resmi site</a>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`).join('')}
      <p>Hesap eklemek ya da düzeltmek için depodaki <b>config/accounts.json</b> dosyasını düzenleyin.</p>
      <div class="row end"><button class="btn" value="close">Kapat</button></div>`);
  }

  // ------------------------------------------------------------ elle tarama
  async function scan() {
    const btn = $('#btnScan');
    const token = LS.get('ghToken', ''), repo = LS.get('ghRepo', '') || S.cfg.repo;
    if (!token || !repo) {
      btn.classList.add('spin'); await refresh(); btn.classList.remove('spin');
      toast('Veri yenilendi. Anında tarama için Ayarlar’dan GitHub anahtarı girin.');
      return;
    }
    if (btn.classList.contains('spin')) return;
    btn.classList.add('spin');
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${S.cfg.workflow || 'collect.yml'}/dispatches`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: LS.get('ghRef', 'main') }),
      });
      if (r.status !== 204) {
        let gh = '';
        try { gh = (await r.json()).message || ''; } catch { /* gövde yok */ }
        const why = r.status === 401 ? 'Anahtar tanınmadı: yanlış ya da eksik kopyalanmış, silinmiş veya süresi dolmuş olabilir'
          : r.status === 403 ? 'Anahtarın izni yetmiyor: Repository permissions → Actions “Read and write” olmalı ve resmi-akis deposu seçilmiş olmalı'
          : r.status === 404 ? 'Depo bulunamadı ya da anahtar bu depoyu göremiyor: depo adını ve “Only select repositories” seçimini kontrol edin'
          : r.status === 422 ? 'İş akışı elle başlatılamadı (dal adı main olmalı)'
          : `GitHub yanıtı ${r.status}`;
        throw Object.assign(new Error(why), { gh, status: r.status });
      }
      toast('Tarama başlatıldı, 1–3 dakika içinde akışa düşer');
      const before = S.generated, t0 = Date.now();
      const poll = async () => {
        try { const m = await getJSON('meta.json'); if (m.generated !== before) { await refresh(); btn.classList.remove('spin'); toast(`Tarama tamamlandı · ${m.added || 0} yeni bildirim`); return; } } catch { /* tekrar dene */ }
        if (Date.now() - t0 > 6 * 60e3) { btn.classList.remove('spin'); toast('Tarama sürüyor; sonuç birazdan kendiliğinden gelecek'); return; }
        setTimeout(poll, 15000);
      };
      setTimeout(poll, 30000);
    } catch (e) {
      btn.classList.remove('spin');
      if (!e.status) { toast(e.message); return; }
      openDialog(`<h3>Tarama başlatılamadı</h3><p><b>${esc(e.message)}</b></p><p>GitHub’ın yanıtı: HTTP ${esc(e.status)}${e.gh ? ` · “${esc(e.gh)}”` : ''}</p><p>Kullanılan depo: <b>${esc(repo)}</b> · anahtar ${esc(token.slice(0, 11))}… (${token.length} karakter)</p><div class="row end"><button type="button" class="btn ghost" id="scanSettings">Ayarları aç</button><button class="btn" value="close">Kapat</button></div>`);
      $('#scanSettings').onclick = settingsDialog;
    }
  }

  const fmtK = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' Mn' : n >= 1000 ? Math.round(n / 1000) + ' B' : String(n);
  function healthState(s) {
    if (!s.enabled) return 'off';
    const h = S.health[s.id];
    if (!h) return 'warn';
    if (!h.ok) return (h.fails || 0) >= 3 ? 'err' : 'warn';
    if (h.note && /bulunamadı|değişmiş/.test(h.note)) return 'warn';
    return '';
  }

  function renderLive() {
    const el = $('#live');
    if (!S.generated) { $('#liveText').textContent = 'Veri bekleniyor'; el.className = 'live down'; return; }
    const m = (Date.now() - new Date(S.generated)) / 60000;
    el.className = 'live' + (m > 60 ? ' down' : m > 25 ? ' stale' : '');
    $('#liveText').textContent = `Son tarama ${fmtTime(S.generated)} · ${ago(S.generated)}`;
    el.title = `Toplayıcı son kez ${new Date(S.generated).toLocaleString('tr-TR')} tarihinde çalıştı`;
  }

  function renderAll() {
    renderViews(); renderFeed(); renderTrends(); renderLive(); syncControls(); updateTitle();
  }
  function syncControls() {
    $$('#rangeChips button').forEach((b) => b.classList.toggle('on', b.dataset.r === S.range));
    $$('#priSeg button').forEach((b) => b.classList.toggle('on', +b.dataset.p === S.minPri));
    $('#customRange').hidden = S.range !== 'custom';
    $('#unreadOnly').checked = S.unreadOnly;
    $('#showLow').checked = S.showLow;
    $('#btnCols').classList.toggle('on', S.colmode);
    $('#main').classList.toggle('colmode', S.colmode);
    $('#columns').hidden = !S.colmode;
    $('#feed').hidden = S.colmode;
  }
  function updateTitle() {
    const n = [...S.fresh].filter((id) => !S.read.has(id)).length;
    document.title = (n ? `(${n}) ` : '') + (S.cfg.siteTitle || 'Resmî Akış');
    const b = $('#notifyBadge');
    b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
  }

  // ------------------------------------------------------------ veri
  async function getJSON(path) {
    const r = await fetch(`${DATA}${path}${path.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }

  function ingest(latest, initial) {
    S.generated = latest.generated;
    S.trends = latest.trends || {};
    S.health = latest.health || {};
    const added = [];
    for (const it of latest.items || []) {
      if (!S.byId.has(it.id)) { S.byId.set(it.id, it); if (!initial) added.push(it); }
    }
    S.items = [...S.byId.values()].filter((i) => Date.now() - new Date(i.ts) < (S.cfg.keepHours || 72) * 3600e3 + 3600e3).sort((a, b) => b.ts.localeCompare(a.ts));
    S.byId = new Map(S.items.map((i) => [i.id, i]));
    if (added.length) onNew(added);
  }

  function onNew(added) {
    added.forEach((i) => S.fresh.add(i.id));
    const v = viewById(S.view);
    const visible = added.filter((i) => matchView(v, i) && i.p >= S.minPri && !S.muted.has(i.s) && (!i.low || S.showLow));
    const scrolled = $('#feedcol').scrollTop > 120;
    if (visible.length && scrolled && !S.colmode) {
      S.pending.push(...visible);
      const nb = $('#newbar');
      nb.hidden = false;
      nb.textContent = `${S.pending.length} yeni bildirim · göster`;
    }
    notify(added);
  }

  async function refresh(initial = false) {
    try {
      if (!initial) {
        const meta = await getJSON('meta.json');
        if (meta.generated === S.generated) { renderLive(); return; }
      }
      const latest = await getJSON('latest.json');
      ingest(latest, initial);
      if (S.range === 'custom') await loadArchive();
      renderAll();
    } catch (e) {
      console.warn(e);
      if (initial) $('#feed').innerHTML = `<li class="empty"><b>Veri henüz yok</b>Toplayıcı ilk kez çalıştığında akış dolacak. GitHub'da Actions sekmesinden “Resmî Akış toplayıcı” iş akışını elle başlatabilirsiniz.</li>`;
      renderLive();
    }
  }

  async function loadArchive() {
    const [a, b] = rangeBounds();
    const keepFrom = Date.now() - (S.cfg.keepHours || 72) * 3600e3;
    if (a.getTime() >= keepFrom) { S.arch = []; $('#rangeHint').textContent = ''; return; }
    let idx;
    try { idx = await getJSON('archive/index.json'); } catch { $('#rangeHint').textContent = 'Arşiv bulunamadı'; return; }
    const days = Object.keys(idx.days || {}).filter((d) => d >= dayStr(a) && d <= dayStr(b)).sort();
    $('#rangeHint').textContent = days.length ? `Arşivden ${days.length} gün yükleniyor…` : 'Bu aralık için arşiv yok';
    const got = [];
    for (const d of days) { try { const j = await getJSON(`archive/${d}.json`); got.push(...j.items); } catch { /* atla */ } }
    S.arch = got;
    $('#rangeHint').textContent = days.length ? `Arşivden ${days.length} gün, ${got.length.toLocaleString('tr-TR')} kayıt` : 'Bu aralık için arşiv yok';
  }
  const dayStr = (d) => { const x = new Date(d.getTime() + 3 * 3600e3); return x.toISOString().slice(0, 10); };

  // ------------------------------------------------------------ bildirim
  let audioCtx;
  function beep(urgent) {
    if (!S.notif.sound) return;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      const tones = urgent ? [880, 660, 880] : [740];
      tones.forEach((f, i) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.frequency.value = f; o.type = 'sine';
        g.gain.setValueAtTime(0.0001, audioCtx.currentTime + i * 0.18);
        g.gain.exponentialRampToValueAtTime(0.18, audioCtx.currentTime + i * 0.18 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + i * 0.18 + 0.16);
        o.connect(g).connect(audioCtx.destination); o.start(audioCtx.currentTime + i * 0.18); o.stop(audioCtx.currentTime + i * 0.18 + 0.17);
      });
    } catch { /* ses yok */ }
  }
  function notify(added) {
    const n = S.notif;
    if (!n.enabled) return;
    const views = (n.views || ['all']).map(viewById);
    const hits = added.filter((i) => i.p >= (n.minPri ?? 1) && !i.low && !S.muted.has(i.s) && views.some((v) => matchView(v, i))).sort((a, b) => b.p - a.p);
    if (!hits.length) return;
    beep(hits[0].p === 2);
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const show = hits.slice(0, 3);
    for (const i of show) {
      try {
        const nt = new Notification(`${i.p === 2 ? '🔴 ' : ''}${SRC[i.s]?.name || i.s}`, { body: i.title, tag: i.id, icon: 'icon.svg', requireInteraction: i.p === 2 });
        nt.onclick = () => { window.focus(); window.open(i.url, '_blank', 'noopener'); markRead(i.id); };
      } catch { /* mobil tarayıcıda yalnızca kurulu uygulamada çalışır */ }
    }
    if (hits.length > show.length) { try { new Notification('Resmî Akış', { body: `+${hits.length - show.length} bildirim daha`, tag: 'more' }); } catch { /* yok */ } }
  }

  // ------------------------------------------------------------ eylemler
  function markRead(id) {
    S.read.add(id);
    if (S.read.size > 4000) S.read = new Set([...S.read].slice(-3000));
    LS.set('read', [...S.read]);
    $$(`[data-id="${CSS.escape(id)}"]`).forEach((li) => { li.classList.add('read'); li.querySelector('.unread-dot')?.remove(); });
    updateTitle();
  }
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2200);
  }
  const shareText = (it) => `${SRC[it.s]?.name || it.s} · ${fmtTime(it.ts)}\n${it.title}\n${it.url}`;
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Kopyalandı'); }
    catch { openDialog(`<h3>Kopyalayın</h3><div class="field"><textarea readonly>${esc(text)}</textarea></div><div class="row end"><button class="btn" value="close">Kapat</button></div>`); $('#dlgBody textarea').select(); }
  }

  function onFeedClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) { const li = e.target.closest('.it'); if (li && !e.target.closest('a')) li.classList.toggle('open'); return; }
    const li = b.closest('[data-id]');
    const it = li && (S.byId.get(li.dataset.id) || S.arch.find((x) => x.id === li.dataset.id));
    const act = b.dataset.act;
    if (act === 'open' && it) { markRead(it.id); return; }
    if (act === 'more') { S.limit += 200; renderFeed(); return; }
    if (act === 'markall') { filtered(viewById(S.view)).forEach((i) => S.read.add(i.id)); LS.set('read', [...S.read].slice(-3000)); renderFeed(); updateTitle(); return; }
    if (act === 'editview') { editView(b.dataset.view); return; }
    if (!it) return;
    if (act === 'copy') { copy(shareText(it)); markRead(it.id); }
    if (act === 'done') { S.done.has(it.id) ? S.done.delete(it.id) : S.done.add(it.id); LS.set('done', [...S.done].slice(-3000)); markRead(it.id); li.outerHTML = itemHTML(it); }
    if (act === 'share') {
      if (navigator.share) navigator.share({ title: it.title, text: shareText(it), url: it.url }).catch(() => {});
      else assign(it);
    }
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

  function team() { return [...(S.cfg.team || []).filter((t) => t.name), ...S.team]; }
  function assign(it) {
    const text = shareText(it);
    const members = team();
    const tg = (u) => u ? `https://t.me/${encodeURIComponent(u.replace(/^@/, ''))}` : `https://t.me/share/url?url=${encodeURIComponent(it.url)}&text=${encodeURIComponent(`${SRC[it.s]?.name || ''}: ${it.title}`)}`;
    const wa = (p) => `https://wa.me/${(p || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
    openDialog(`<h3>Ekibe gönder</h3><p>${esc(it.title)}</p>
      <div class="field">Not ekle<input type="text" id="asgNote" placeholder="Örn. 15 dk içinde haberleştirelim" autocomplete="off"></div>
      <div class="tbl"><table><thead><tr><th>Kişi / masa</th><th>Gönder</th></tr></thead><tbody>
      ${members.map((m) => `<tr><td>${esc(m.name)}</td><td class="row">${m.whatsapp ? `<a class="btn ghost" data-wa="${esc(m.whatsapp)}" href="${esc(wa(m.whatsapp))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}<a class="btn ghost" data-tg="${esc(m.telegram || '')}" href="${esc(m.telegram ? tg(m.telegram) : tg(''))}" target="_blank" rel="noopener">Telegram</a></td></tr>`).join('') || '<tr><td colspan="2">Ekip listesi boş. Ayarlar’dan kişi ekleyebilirsiniz.</td></tr>'}
      </tbody></table></div>
      <div class="row"><a class="btn ghost" href="${esc(tg(''))}" target="_blank" rel="noopener" id="asgTg">Telegram’da sohbet seç</a><a class="btn ghost" href="${esc(wa(''))}" target="_blank" rel="noopener" id="asgWa">WhatsApp’ta kişi seç</a><button type="button" class="btn ghost" id="asgCopy">Metni kopyala</button></div>
      <p>Telegram kullanıcı adına gönderimde metin kopyalanır; sohbet açılınca yapıştırın.</p>
      <div class="row end"><button class="btn" value="close">Kapat</button></div>`);
    const full = () => { const n = $('#asgNote').value.trim(); return n ? `${n}\n\n${text}` : text; };
    $('#dlgBody').onclick = (e) => {
      const a = e.target.closest('a');
      if (e.target.id === 'asgCopy') { copy(full()); return; }
      if (!a) return;
      if (a.dataset.wa !== undefined || a.id === 'asgWa') a.href = wa(a.dataset.wa || '').replace(/text=.*/, 'text=' + encodeURIComponent(full()));
      if (a.dataset.tg) navigator.clipboard?.writeText(full()).catch(() => {});
      if (a.id === 'asgTg') a.href = `https://t.me/share/url?url=${encodeURIComponent(it.url)}&text=${encodeURIComponent(full().replace(it.url, '').trim())}`;
      markRead(it.id);
    };
  }

  function editView(id) {
    const v = id ? S.custom.find((x) => x.id === id) : { id: 'u-' + Date.now().toString(36), name: '', cats: [], srcs: [], kw: [], ex: [], minPri: 0 };
    if (!v) return;
    const srcs = [...S.cfg.sources].filter((s) => s.enabled).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    openDialog(`<h3>${id ? 'Ekranı düzenle' : 'Yeni ekran'}</h3>
      <p>Bir editöre ya da masaya özel akış: kategori ve kaynakları seçin, isterseniz anahtar kelime ekleyin. Seçilen kategoriler ve kaynaklar birlikte (veya) değerlendirilir.</p>
      <label class="field">Ekran adı<input type="text" id="vName" value="${esc(v.name)}" placeholder="Örn. Ekonomi masası" autocomplete="off"></label>
      <div class="field">Kategoriler<div class="checks">${S.cfg.categories.map((c) => `<label><input type="checkbox" name="vc" value="${esc(c.id)}" ${v.cats?.includes(c.id) ? 'checked' : ''}>${esc(c.label)}</label>`).join('')}</div></div>
      <div class="field">Kaynaklar <input type="search" id="vSrcQ" placeholder="Kaynak ara…" autocomplete="off"><div class="checks" id="vSrcs">${srcs.map((s) => `<label data-n="${esc(norm(s.name))}"><input type="checkbox" name="vs" value="${esc(s.id)}" ${v.srcs?.includes(s.id) ? 'checked' : ''}>${esc(s.name)}</label>`).join('')}</div></div>
      <label class="field">Anahtar kelimeler (virgülle; herhangi biri geçerse)<input type="text" id="vKw" value="${esc((v.kw || []).join(', '))}" placeholder="Örn. emekli, asgari ücret, memur" autocomplete="off"></label>
      <label class="field">Hariç tutulacak kelimeler<input type="text" id="vEx" value="${esc((v.ex || []).join(', '))}" placeholder="Örn. ihale, personel alımı" autocomplete="off"></label>
      <label class="field">En düşük öncelik<select id="vPri">${PRI.map((p, i) => `<option value="${i}" ${v.minPri === i ? 'selected' : ''}>${p}${i ? ' ve üstü' : ' (hepsi)'}</option>`).join('')}</select></label>
      <div class="row end">${id ? '<button type="button" class="btn ghost" id="vDel">Sil</button><button type="button" class="btn ghost" id="vShare">Paylaşım kodu</button>' : ''}<button class="btn ghost" value="close">Vazgeç</button><button type="button" class="btn red" id="vSave">Kaydet</button></div>`);
    $('#vSrcQ').addEventListener('input', (e) => { const q = norm(e.target.value); $$('#vSrcs label').forEach((l) => (l.hidden = q && !l.dataset.n.includes(q))); });
    $('#vSave').addEventListener('click', () => {
      const nv = {
        id: v.id, name: $('#vName').value.trim() || 'Ekranım',
        cats: $$('input[name=vc]:checked').map((i) => i.value), srcs: $$('input[name=vs]:checked').map((i) => i.value),
        kw: $('#vKw').value.split(',').map((s) => s.trim()).filter(Boolean), ex: $('#vEx').value.split(',').map((s) => s.trim()).filter(Boolean),
        minPri: +$('#vPri').value, color: CAT[$$('input[name=vc]:checked')[0]?.value]?.color,
      };
      const i = S.custom.findIndex((x) => x.id === v.id);
      i >= 0 ? (S.custom[i] = nv) : S.custom.push(nv);
      LS.set('views', S.custom); setView(nv.id); dlg.close(); toast('Ekran kaydedildi');
    });
    $('#vDel')?.addEventListener('click', () => { S.custom = S.custom.filter((x) => x.id !== v.id); LS.set('views', S.custom); setView('all'); dlg.close(); });
    $('#vShare')?.addEventListener('click', () => copy(shareCode(v)));
  }
  const shareCode = (v) => btoa(unescape(encodeURIComponent(JSON.stringify({ ...v, id: undefined }))));
  function importView(code) {
    try {
      const v = JSON.parse(decodeURIComponent(escape(atob(code.trim().replace(/^.*ekran=/, '')))));
      v.id = 'u-' + Date.now().toString(36);
      S.custom.push(v); LS.set('views', S.custom); setView(v.id); toast(`“${v.name}” ekranı eklendi`); return true;
    } catch { toast('Kod okunamadı'); return false; }
  }

  function viewsDialog() {
    openDialog(`<h3>Ekranlar</h3><p>Her editör kendi ekranını kurabilir. Paylaşım koduyla bir ekranı ekip arkadaşınıza gönderebilirsiniz.</p>
      <div class="tbl"><table><tbody>${allViews().map((v) => `<tr><td><button type="button" class="linkbtn" data-goto="${esc(v.id)}">${esc(v.name)}</button></td><td>${v.builtin ? '<span class="hint">Hazır</span>' : `<button type="button" class="btn ghost" data-edit="${esc(v.id)}">Düzenle</button>`}</td></tr>`).join('')}</tbody></table></div>
      <div class="row"><button type="button" class="btn red" id="vNew">+ Yeni ekran</button></div>
      <label class="field">Paylaşım koduyla ekran ekle<textarea id="vCode" placeholder="Kodu buraya yapıştırın"></textarea></label>
      <div class="row end"><button type="button" class="btn ghost" id="vImport">Kodu içe aktar</button><button class="btn" value="close">Kapat</button></div>`);
    $('#dlgBody').onclick = (e) => {
      const g = e.target.closest('[data-goto]'), ed = e.target.closest('[data-edit]');
      if (g) { setView(g.dataset.goto); setTab('feed'); dlg.close(); }
      if (ed) editView(ed.dataset.edit);
      if (e.target.id === 'vNew') editView();
      if (e.target.id === 'vImport' && importView($('#vCode').value)) dlg.close();
    };
  }

  function notifyDialog() {
    const n = S.notif;
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    openDialog(`<h3>Bildirimler</h3>
      <p>Bu sayfa açıkken yeni bildirimler masaüstü/mobil bildirim ve ses ile gelir. Sayfa kapalıyken anlık bildirim için Telegram botu ya da ntfy uygulaması kullanılır (kurulum kılavuzunda).</p>
      <label class="tog"><input type="checkbox" id="nOn" ${n.enabled ? 'checked' : ''}> Tarayıcı bildirimlerini aç</label>
      <label class="tog"><input type="checkbox" id="nSound" ${n.sound ? 'checked' : ''}> Sesli uyarı</label>
      <label class="field">Hangi öncelikte?<select id="nPri">${PRI.map((p, i) => `<option value="${i}" ${n.minPri === i ? 'selected' : ''}>${p}${i ? ' ve üstü' : ' (hepsi)'}</option>`).join('')}</select></label>
      <div class="field">Hangi ekranlar için?<div class="checks">${allViews().map((v) => `<label><input type="checkbox" name="nv" value="${esc(v.id)}" ${(n.views || []).includes(v.id) ? 'checked' : ''}>${esc(v.name)}</label>`).join('')}</div></div>
      <p>İzin durumu: <b>${{ granted: 'izin verildi', denied: 'engellendi (tarayıcı ayarlarından açın)', default: 'henüz sorulmadı', unsupported: 'bu tarayıcı desteklemiyor (iPhone’da önce “Ana Ekrana Ekle”)' }[perm]}</b></p>
      <div class="row end"><button type="button" class="btn ghost" id="nTest">Test bildirimi</button><button type="button" class="btn red" id="nSave">Kaydet</button></div>`);
    $('#nSave').onclick = async () => {
      S.notif = { enabled: $('#nOn').checked, sound: $('#nSound').checked, minPri: +$('#nPri').value, views: $$('input[name=nv]:checked').map((i) => i.value) };
      if (!S.notif.views.length) S.notif.views = ['all'];
      LS.set('notif', S.notif);
      if (S.notif.enabled && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* yok */ } }
      dlg.close(); toast('Bildirim ayarları kaydedildi');
    };
    $('#nTest').onclick = async () => {
      beep(true);
      if ('Notification' in window) {
        if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* yok */ } }
        try { new Notification('Resmî Akış', { body: 'Test: bildirimler çalışıyor.' }); } catch { toast('Bu ortamda bildirim gösterilemiyor'); }
      }
    };
  }

  function settingsDialog() {
    const rows = S.cfg.sources.map((s) => {
      const h = S.health[s.id] || {}; const st = healthState(s);
      return `<tr><td><span class="st ${st}"></span><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a><div class="hint">${esc(CAT[s.cat]?.label || '')} · ${esc(s.type)}</div></td>
        <td>${!s.enabled ? `<span class="hint">Kapalı${s.note ? ': ' + esc(s.note) : ''}</span>` : h.ok === false ? `<b style="color:var(--red)">${esc(h.err || 'Hata')}</b>${h.lastOk ? `<div class="hint">Son başarılı: ${esc(ago(h.lastOk))}</div>` : ''}` : h.at ? `${h.lastNew ? 'Son yeni: ' + esc(ago(h.lastNew)) : 'Henüz yeni yok'}${h.note ? `<div class="hint">${esc(h.note)}</div>` : ''}` : '<span class="hint">Bekleniyor</span>'}</td>
        <td><label class="tog"><input type="checkbox" data-mute="${esc(s.id)}" ${S.muted.has(s.id) ? '' : 'checked'}> Göster</label></td></tr>`;
    }).join('');
    openDialog(`<h3>Ayarlar ve kaynaklar</h3>
      <div class="row"><label class="field">Tema<select id="sTheme"><option value="">Sistem</option><option value="light" ${S.theme === 'light' ? 'selected' : ''}>Açık</option><option value="dark" ${S.theme === 'dark' ? 'selected' : ''}>Koyu</option></select></label>
      <button type="button" class="btn ghost" id="sNotif">Bildirim ayarları</button><button type="button" class="btn ghost" id="sViews">Ekranlar</button><button type="button" class="btn ghost" id="sCols">Sütun ekranlarını seç</button></div>
      <div class="field">Anında tarama (isteğe bağlı) — GitHub depo adı ve yalnızca “Actions: Read and write” yetkili ince ayarlı anahtar (fine-grained token). Anahtar yalnızca bu tarayıcıda saklanır.
        <div class="row"><input type="text" id="sRepo" value="${esc(LS.get('ghRepo', '') || S.cfg.repo || '')}" placeholder="kullanici/resmi-akis" autocomplete="off"><input type="text" id="sToken" value="${esc(LS.get('ghToken', '') ? '••••••••' : '')}" placeholder="github_pat_…" autocomplete="off"></div></div>
      <div class="field">Ekip listesi (Ata düğmesi için; satır başına: Ad; telegram_kullanıcı; 905xx telefon)<textarea id="sTeam" placeholder="Gündem masası; gundem_masasi; 905551112233">${esc(S.team.map((t) => [t.name, t.telegram || '', t.whatsapp || ''].join('; ')).join('\n'))}</textarea></div>
      <div class="field">Kaynaklar (${S.cfg.sources.filter((s) => s.enabled).length} etkin) — işareti kaldırdığınız kaynak sizin ekranınızda gizlenir<div class="tbl"><table><thead><tr><th>Kaynak</th><th>Durum</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <p>Kaynak eklemek, kaldırmak ya da bildirim kuralını değiştirmek için GitHub deposundaki <b>config/sources.json</b> ve <b>config/settings.json</b> dosyalarını düzenleyin.</p>
      <div class="row end"><button type="button" class="btn ghost" id="sClear">Okundu işaretlerini sıfırla</button><button type="button" class="btn red" id="sSave">Kaydet</button></div>`);
    $('#sNotif').onclick = notifyDialog;
    $('#sViews').onclick = viewsDialog;
    $('#sCols').onclick = colsDialog;
    $('#sClear').onclick = () => { S.read.clear(); S.done.clear(); LS.set('read', []); LS.set('done', []); renderFeed(); updateTitle(); toast('Sıfırlandı'); };
    $('#sSave').onclick = () => {
      S.theme = $('#sTheme').value; LS.set('theme', S.theme); applyTheme();
      LS.set('ghRepo', $('#sRepo').value.trim());
      const tk = $('#sToken').value.trim(); if (tk && !tk.startsWith('•')) LS.set('ghToken', tk); if (!tk) LS.set('ghToken', '');
      S.team = $('#sTeam').value.split('\n').map((l) => l.split(';').map((x) => x.trim())).filter((p) => p[0]).map(([name, telegram, whatsapp]) => ({ name, telegram, whatsapp }));
      LS.set('team', S.team);
      S.muted = new Set($$('[data-mute]').filter((c) => !c.checked).map((c) => c.dataset.mute)); LS.set('muted', [...S.muted]);
      dlg.close(); renderAll(); toast('Ayarlar kaydedildi');
    };
  }

  function colsDialog() {
    const cur = S.colViews || ['hot', 'cat-devlet', 'cat-ekonomi', 'cat-borsa', 'cat-spor', 'cat-afet'];
    openDialog(`<h3>Sütun görünümü</h3><p>Masa ekranında yan yana izlenecek akışları seçin (geniş ekranlar için).</p>
      <div class="checks">${allViews().map((v) => `<label><input type="checkbox" name="cv" value="${esc(v.id)}" ${cur.includes(v.id) ? 'checked' : ''}>${esc(v.name)}</label>`).join('')}</div>
      <div class="row end"><button type="button" class="btn red" id="cSave">Kaydet</button></div>`);
    $('#cSave').onclick = () => { S.colViews = $$('input[name=cv]:checked').map((i) => i.value); LS.set('colViews', S.colViews); S.colmode = true; LS.set('colmode', true); dlg.close(); renderAll(); };
  }

  // ------------------------------------------------------------ durum değişimi
  function setView(id) { S.view = id; S.limit = 150; LS.set('view', id); if (location.hash !== '#' + id && /^[\w-]+$/.test(id)) history.replaceState(null, '', '#' + id); renderViews(); renderFeed(); $('#feedcol').scrollTop = 0; }
  function setTab(t) {
    S.tab = t;
    $('#app').classList.toggle('tab-trends', t === 'trends');
    $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    if (t === 'views') viewsDialog();
    if (t === 'settings') settingsDialog();
  }
  function applyTheme() { if (S.theme) document.documentElement.dataset.theme = S.theme; else delete document.documentElement.dataset.theme; }
  function toLocalInput(d) { const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return x.toISOString().slice(0, 16); }

  // ------------------------------------------------------------ olaylar
  $('#views').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'newview') return editView();
    if (b.dataset.view) { if (S.colmode) { S.colmode = false; LS.set('colmode', false); syncControls(); } setView(b.dataset.view); }
  });
  $('#views').addEventListener('dblclick', (e) => { const b = e.target.closest('[data-view]'); if (b && b.dataset.view.startsWith('u-')) editView(b.dataset.view); });
  $('#rangeChips').addEventListener('click', async (e) => {
    const r = e.target.closest('button')?.dataset.r; if (!r) return;
    S.range = r; LS.set('range', r);
    if (r === 'custom') {
      if (!S.from) { S.from = new Date(Date.now() - 24 * 3600e3); S.to = new Date(); }
      $('#from').value = toLocalInput(S.from); $('#to').value = toLocalInput(S.to);
    } else S.arch = [];
    syncControls(); renderFeed(); renderViews();
  });
  $('#applyRange').addEventListener('click', async () => {
    S.from = $('#from').value ? new Date($('#from').value) : null;
    S.to = $('#to').value ? new Date($('#to').value) : null;
    if (!S.from) return toast('Başlangıç zamanı seçin');
    await loadArchive(); renderFeed();
  });
  $('#priSeg').addEventListener('click', (e) => { const p = e.target.closest('button')?.dataset.p; if (p == null) return; S.minPri = +p; LS.set('minPri', S.minPri); syncControls(); renderFeed(); });
  $('#unreadOnly').addEventListener('change', (e) => { S.unreadOnly = e.target.checked; renderFeed(); });
  $('#showLow').addEventListener('change', (e) => { S.showLow = e.target.checked; LS.set('showLow', S.showLow); renderFeed(); renderViews(); });
  let qT;
  $('#q').addEventListener('input', (e) => { clearTimeout(qT); qT = setTimeout(() => { S.q = e.target.value.trim(); S.limit = 150; renderFeed(); }, 160); });
  $('#feed').addEventListener('click', onFeedClick);
  $('#columns').addEventListener('click', onFeedClick);
  $('#summary').addEventListener('click', onFeedClick);
  $('#feed').addEventListener('auxclick', (e) => { const a = e.target.closest('[data-act=open]'); if (a) onFeedClick({ target: a }); });
  $('#newbar').addEventListener('click', () => { S.pending = []; $('#newbar').hidden = true; renderFeed(); $('#feedcol').scrollTo({ top: 0, behavior: 'smooth' }); });
  $('#feedcol').addEventListener('scroll', () => { if ($('#feedcol').scrollTop < 40 && S.pending.length) { S.pending = []; $('#newbar').hidden = true; renderFeed(); } }, { passive: true });
  $('#btnNotify').addEventListener('click', notifyDialog);
  $('#btnScan').addEventListener('click', scan);
  $('#openAccounts').addEventListener('click', accountsDialog);
  $('#accGroups').addEventListener('click', (e) => {
    const b = e.target.closest('[data-accview]'); if (!b) return;
    const g = (S.cfg.accounts || []).find((x) => x.id === b.dataset.accview); if (!g) return;
    const id = 'u-acc-' + g.id;
    if (!S.custom.some((v) => v.id === id)) { S.custom.push({ id, name: g.name, srcs: ['x-hesaplar'], kw: g.accounts.filter((a) => a.x).map((a) => '@' + a.x), cats: [], ex: [], minPri: 0 }); LS.set('views', S.custom); }
    if (S.colmode) { S.colmode = false; LS.set('colmode', false); }
    setTab('feed'); setView(id); renderAll();
  });
  $('#btnSettings').addEventListener('click', settingsDialog);
  $('#openSources').addEventListener('click', settingsDialog);
  $('#btnCols').addEventListener('click', () => { S.colmode = !S.colmode; LS.set('colmode', S.colmode); renderAll(); });
  $('#brand').addEventListener('click', (e) => { e.preventDefault(); setTab('feed'); setView('all'); });
  $('#tabbar').addEventListener('click', (e) => { const t = e.target.closest('button')?.dataset.tab; if (t) setTab(t === S.tab && t !== 'feed' ? 'feed' : t); });
  dlg.addEventListener('close', () => { if (S.tab === 'views' || S.tab === 'settings') setTab('feed'); });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) { if (e.key === 'Escape' && e.target.id === 'q') { e.target.value = ''; S.q = ''; renderFeed(); e.target.blur(); } return; }
    if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    if (e.key === 'r') refresh();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('hashchange', () => { const id = location.hash.slice(1); if (id.startsWith('ekran=')) importView(id); else if (allViews().some((v) => v.id === id)) setView(id); });

  // ------------------------------------------------------------ başlat
  (async function start() {
    applyTheme();
    try {
      S.cfg = await getJSON('config.json');
    } catch { /* config yoksa boş kategorilerle devam */ }
    CAT = catById(); SRC = srcById();
    $('#siteTitle').textContent = S.cfg.siteTitle || 'Resmî Akış';
    const h = location.hash.slice(1);
    if (h.startsWith('ekran=')) importView(h);
    else if (h && allViews().some((v) => v.id === h)) S.view = h;
    if (!allViews().some((v) => v.id === S.view)) S.view = 'all';
    if (S.range === 'custom') S.range = '72';
    syncControls();
    await refresh(true);
    setInterval(() => refresh(), 60000);
    setInterval(renderLive, 30000);
    if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window) navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
}
