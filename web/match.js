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

  // Tek başına bir haberi tanımlamayan kurum/şablon kelimeleri: "T.C. Millî Savunma Bakanlığı", "2027 yılı mesajı"
  const WEAK = new Set([...stems('bakanlığı bakanı bakan başkanı başkanlığı genel müdürlüğü müdürü cumhurbaşkanı cumhurbaşkanlığı türkiye türk millî valilik valiliği vali belediye belediyesi büyükşehir basın yeni yıl yılı mesajı mesaj toplantı toplantısı görüştü kapsamında dolayısıyla gerçekleştirildi düzenlendi yönetmelik yönetmeliği yönetmelikler tebliğ tebliğler tebliği sayılı ilişkin değişiklik yapılmasına uyarınca hayatını kaybetti gözaltı tutuklandı yaralı kişi nedeniyle tedbirleri kanun kanunu uygulanacak verilecek idari para cezalarına ücret tarifesi hakkında yönelik milyon milyar yüzde yıllık günlük'), '2025', '2026', '2027', '2028', '30', '31']);
  const H = 3600e3;

  /* items: [{id, title, sum, ts}]  own: [{s, t, u, d, k, b}]  (b: giriş metninin kelimeleri)
     Dönen: Map(id → { siteId: {u, t, d, score} }) */
  function prepare(own) {
    const T = own.map((o) => stems(o.t));
    const A = own.map((o) => stems(`${o.t} ${o.k || ''} ${String(o.u || '').split('/').pop().replace(/-/g, ' ')} ${o.b || ''}`));
    const df = new Map(), idx = new Map();
    A.forEach((s, k) => s.forEach((w) => { df.set(w, (df.get(w) || 0) + 1); (idx.get(w) || idx.set(w, []).get(w)).push(k); }));
    const N = own.length, idf = (w) => Math.log(1 + N / ((df.get(w) || 0) + 0.5)) * (WEAK.has(w) ? 0.45 : 1);
    const TI = T.map((s) => { let t = 0; s.forEach((w) => { t += idf(w); }); return t || 1; });
    // Aday aramada her habere giren kelimeler atlanır (hız); puanda yine sayılırlar
    return { T, A, idx, idf, TI, rare: (w) => !WEAK.has(w) && (df.get(w) || 0) <= Math.max(12, N * 0.06), done: new Map() };
  }
  let memo = new WeakMap(); // own listesi değişmedikçe yalnızca yeni kayıtlar hesaplanır
  function cover(items, own, opt = {}) {
    const out = new Map();
    if (!own.length) return out;
    const { base = 0.55, short = 0.1, rev = 0.2, inBody = 0.9, info = 7 } = opt;
    let X = memo.get(own);
    if (!X) memo.set(own, (X = prepare(own)));
    const { T, A, idx, idf, TI, rare, done } = X;
    items.forEach((it) => {
      if (done.has(it.id)) { const c = done.get(it.id); if (c) out.set(it.id, c); return; }
      done.set(it.id, null);
      const w = stems(it.title), sm = stems(String(it.sum || '').slice(0, 260)); if (w.size < 2) return;
      let tot = 0, strong = 0; const hit = new Map();
      w.forEach((x) => { const v = idf(x); tot += v; if (!WEAK.has(x)) strong++; if (rare(x)) (idx.get(x) || []).forEach((k) => hit.set(k, 1)); });
      if (strong < 2) return; // başlık yalnızca kurum adı ya da kalıp
      const best = {};
      hit.forEach((_, k) => {
        const dt = (new Date(own[k].d) - new Date(it.ts)) / H; if (dt < -8 || dt > 30) return;
        let v = 0, c = 0, g = 0;
        w.forEach((x) => { if (!A[k].has(x)) return; const y = idf(x); v += T[k].has(x) ? y : y * inBody; c++; if (!WEAK.has(x)) g += y; });
        if (c < 2 || g < info) return;
        let back = 0; T[k].forEach((x) => { if (w.has(x) || sm.has(x)) back += idf(x); });
        const r = v / tot, need = base + short * Math.max(0, 6 - strong) / 4, score = r + rev * (back / TI[k]);
        if (score < need) return;
        if (!best[own[k].s] || score > best[own[k].s].score) best[own[k].s] = { score, u: own[k].u, t: own[k].t, d: own[k].d };
      });
      if (Object.keys(best).length) { out.set(it.id, best); done.set(it.id, best); }
    });
    return out;
  }

  root.HA_MATCH = { norm, stems, STOP, WEAK, cover };
})(globalThis);
