/* Haber Atlası — metin eşleştirme: "bu gelişme bizde var mı?"
   Hem panel (tarayıcı) hem toplayıcı (Node) kullanır; bu yüzden tek başına çalışır ve globalThis.HA_MATCH altında durur.

   Sitelerin başlıkları ajanstan çok farklı yazılıyor ("26 günde 4'üncü! Kapan gibi kaldırım" ↔ "Derince'de göçük").
   Bu yüzden kendi haberimizin başlığı kadar giriş metnine de bakılır: gelişmenin başlığındaki ayırt edici kelimelerin
   (yer, kişi, kurum, sayı ve nadir kelimeler) ne kadarı bizim haberimizde geçiyor? */
(function (root) {
  const TRM = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
  const norm = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/[çğıöşüâîû]/g, (c) => TRM[c]).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const STOP = new Set('ve ile bir icin olan olarak gibi daha kadar sonra once uzere yapti yapildi etti edildi dedi oldu olmus bunu buna sizin bizim tum ilgili hakkinda iliskin yonelik ancak ayrica karar aciklama acikladi aciklamasi duyuru haber haberi son dakika bugun yarin ocak subat mart nisan mayis hazira temmuz agusto eylul ekim kasim aralik pazart sali carsam persem cuma cumart pazar the and for with from that this after over into says said will have has were been more than amid'.split(' '));
  const stem = (x) => (/^\d+$/.test(x) ? x : x.slice(0, 6));
  const stems = (t) => { const w = new Set(); for (const x of norm(t).split(/[^a-z0-9]+/)) { if (x.length >= 4 && !STOP.has(x)) w.add(stem(x)); else if (/^\d{2,}$/.test(x)) w.add(x); } return w; };

  // Eşleştirme kökleri: Türkçe ekler için ilk 5 harf ("iddiaya", "iddialar", "iddiası" → "iddia"); ayrıca F-16, S-400
  // gibi adlar ve DMM, SPK, TFF gibi üç harfli kısaltmalar da korunur.
  const STOP5 = new Set([...STOP].map((x) => x.slice(0, 5)));
  const roots = (t) => {
    const w = new Set(), raw = String(t ?? '');
    for (const m of raw.matchAll(/(?<![\p{L}\d])(\p{Lu}{1,3})-?(\d{2,4})(?!\d)/gu)) w.add(norm(m[1]) + m[2]);
    for (const m of raw.matchAll(/(?<![\p{L}\d])\p{Lu}{3}(?![\p{L}\d])/gu)) w.add(norm(m[0]));
    for (const x of norm(raw).split(/[^a-z0-9]+/)) { if (/^\d+$/.test(x)) { if (x.length >= 2) w.add(x); } else if (x.length >= 4 && !STOP.has(x) && !STOP5.has(x.slice(0, 5))) w.add(x.slice(0, 5)); }
    return w;
  };

  // Tek başına bir haberi tanımlamayan kurum/şablon kelimeleri: "T.C. Millî Savunma Bakanlığı", "2027 yılı mesajı"
  const WEAK = new Set([...roots('bakanlığı bakanı bakan başkanı başkanlığı genel müdürlüğü müdürü cumhurbaşkanı cumhurbaşkanlığı türkiye türk millî valilik valiliği vali belediye belediyesi büyükşehir basın yeni yıl yılı mesajı mesaj toplantı toplantısı görüştü kapsamında dolayısıyla gerçekleştirildi düzenlendi yönetmelik yönetmeliği yönetmelikler tebliğ tebliğler tebliği sayılı ilişkin değişiklik yapılmasına uyarınca hayatını kaybetti gözaltı tutuklandı yaralı kişi nedeniyle tedbirleri kanun kanunu uygulanacak verilecek idari para cezalarına ücret tarifesi hakkında yönelik milyon milyar yüzde yıllık günlük MSB MEB EGM TFF ABD'), '2025', '2026', '2027', '2028', '30', '31']);
  const H = 3600e3, isWeak = (x) => WEAK.has(x) || WEAK.has(x.slice(0, 5));

  // Başlıktaki özel adlar (yer, kişi, kurum): cümle başındaki kelime ancak kesme işareti alıyorsa sayılır.
  // Tamamı büyük harfli ya da her kelimesi büyük başlayan başlıklarda ayırt edilemez, null döner.
  function names(title) {
    const w = String(title || '').split(/[\s"“”()«»,:;!?…/–—-]+/).filter(Boolean), up = (x) => /^[‘'’]?\p{Lu}/u.test(x);
    const long = w.filter((x) => x.replace(/[^\p{L}]/gu, '').length >= 4);
    if (long.length > 3 && long.filter(up).length / long.length > 0.7) return null;
    const out = new Set();
    w.forEach((x, k) => { if (up(x) && (k > 0 || /['’‘`]/.test(x.slice(1)))) for (const y of roots(x.replace(/^[‘'’]/, '').split(/['’‘`]/)[0])) if (!WEAK.has(y)) out.add(y); });
    return out;
  }

  /* items: [{id, title, sum, ts}]  own: [{s, t, u, d, k, b}]  (b: giriş metninin kelimeleri)
     Dönen: Map(id → { siteId: {u, t, d, score} }) */
  function prepare(own) {
    const T = own.map((o) => { const r = roots(o.t); r.digest = (String(o.t).match(/\.\.\.|…/g) || []).length > 1; return r; });
    const A = own.map((o) => roots(`${o.t} ${o.k || ''} ${String(o.u || '').split('/').pop().replace(/-/g, ' ')} ${o.b || ''}`));
    const df = new Map(), idx = new Map();
    A.forEach((s, k) => s.forEach((w) => { df.set(w, (df.get(w) || 0) + 1); (idx.get(w) || idx.set(w, []).get(w)).push(k); }));
    const N = own.length, idf = (w) => Math.log(1 + N / ((df.get(w) || 0) + 0.5)) * (WEAK.has(w) ? 0.45 : 1);
    const TI = T.map((s) => { let t = 0; s.forEach((w) => { t += idf(w); }); return t || 1; });
    // Aday aramada her habere giren kelimeler atlanır (hız); puanda yine sayılırlar
    const X = { T, A, idx, idf, TI, near: new Map(), rare: (w) => !WEAK.has(w) && (df.get(w) || 0) <= Math.max(12, N * 0.06), done: new Map() };
    // Aynı olayı anlatan kendi haberlerimiz: biri gelişmeyle eşleşirse diğer sitedeki kardeşi de sayılır.
    // (Haber güncellendikçe metni ajansın ilk başlığından uzaklaşıyor, ama iki sitemizin metni birbirine benzer kalıyor.)
    const sib = new Map();
    X.sibling = (k, site, sim, least) => {
      const key = k + site; if (sib.has(key)) return sib.get(key);
      const c = new Map(); let tot = 0;
      A[k].forEach((w) => { if (WEAK.has(w)) return; const v = idf(w); tot += v; const l = idx.get(w); if (l.length > N * 0.1) return; l.forEach((j) => { if (own[j].s === site) { const e = c.get(j) || [0, 0]; e[0] += v; e[1]++; c.set(j, e); } }); });
      let best = null;
      c.forEach(([v, n], j) => {
        if (n < least || Math.abs(new Date(own[j].d) - new Date(own[k].d)) > 18 * H || T[j].digest) return;
        let tj = 0; A[j].forEach((w) => { if (!WEAK.has(w)) tj += idf(w); });
        const r = v / Math.min(tot, tj); if ((r >= sim || (r >= 0.38 && n >= 18)) && (!best || r > best.r)) best = { r, j };
      });
      sib.set(key, best); return best;
    };
    return X;
  }
  let memo = new WeakMap(); // own listesi değişmedikçe yalnızca yeni kayıtlar hesaplanır
  function cover(items, own, opt = {}) {
    const out = new Map(); // out.near: eşik altında kalan en yakın haberimiz ("benzer olabilir")
    out.near = new Map();
    if (!own.length) return out;
    const { base = 0.55, short = 0.1, rev = 0.2, inBody = 0.9, info = 7, nameMin = 0.6, noName = 0.1, minStrong = 3, sim = 0.45, least = 9 } = opt;
    let X = memo.get(own);
    if (!X) memo.set(own, (X = prepare(own)));
    const { T, A, idx, idf, TI, rare, done } = X;
    out.near = X.near;
    const sites = [...new Set(own.map((o) => o.s))];
    items.forEach((it) => {
      if (done.has(it.id)) { const c = done.get(it.id); if (c) out.set(it.id, c); return; }
      done.set(it.id, null);
      const w = roots(it.title), sm = roots(String(it.sum || '').slice(0, 260)); if (w.size < 2) return;
      let tot = 0, strong = 0; const hit = new Map();
      w.forEach((x) => { const v = idf(x); tot += v; if (!WEAK.has(x)) strong++; if (rare(x)) (idx.get(x) || []).forEach((k) => hit.set(k, 1)); });
      if (strong < 2) return; // başlık yalnızca kurum adı ya da kalıp
      const P = names(it.title); let pt = 0; P?.forEach((x) => { pt += idf(x); });
      if (!pt && strong < minStrong) return; // "Vefat ve başsağlığı", "Otomobil ile tır çarpıştı": hangi olay olduğu belli değil
      const best = {}; let near = null;
      hit.forEach((_, k) => {
        if (T[k].digest) return; // gün özeti: birçok konuyu tek cümleyle anar, tek bir gelişmeyi karşılamaz
        const dt = (new Date(own[k].d) - new Date(it.ts)) / H; if (dt < -8 || dt > 30) return;
        let v = 0, c = 0, g = 0;
        w.forEach((x) => { if (!A[k].has(x)) return; const y = idf(x); v += T[k].has(x) ? y : y * inBody; c++; if (!WEAK.has(x)) g += y; });
        if (c < 2) return;
        // Başlıktaki adların en az yarısı bizim haberde geçmeli: "Bursa'da silahlı kavga" ile "Erzurum'da kavga" aynı haber değildir
        if (pt) { let ph = 0; P.forEach((x) => { if (A[k].has(x)) ph += idf(x); }); if (ph / pt < nameMin) return; }
        let back = 0; T[k].forEach((x) => { if (w.has(x) || sm.has(x)) back += idf(x); });
        const r = v / tot, need = base + short * Math.max(0, 6 - strong) / 4 + (pt ? 0 : noName), score = r + rev * (back / TI[k]);
        if (score < need || (g < info && !(r >= 0.8 && g >= 5))) { if (score > 0.42 && (!near || score > near.score)) near = { score, s: own[k].s, u: own[k].u, t: own[k].t, d: own[k].d }; return; }
        if (!best[own[k].s] || score > best[own[k].s].score) best[own[k].s] = { score, k, u: own[k].u, t: own[k].t, d: own[k].d };
      });
      for (const [site, m] of Object.entries(best)) for (const o of sites) {
        if (best[o] || o === site) continue;
        const z = X.sibling(m.k, o, sim, least);
        if (z) best[o] = { score: m.score * z.r, k: z.j, u: own[z.j].u, t: own[z.j].t, d: own[z.j].d, via: site };
      }
      if (Object.keys(best).length) { out.set(it.id, best); done.set(it.id, best); }
      else if (near) X.near.set(it.id, near);
    });
    return out;
  }

  root.HA_MATCH = { norm, stems, roots, STOP, isWeak, names, cover };
})(globalThis);
