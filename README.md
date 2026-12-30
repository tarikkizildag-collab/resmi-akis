# Haber Atlası: haber masası için resmi açıklama paneli

Bakanlıklardan, Cumhurbaşkanlığından, KAP'tan, Resmî Gazete'den, AFAD ve MGM'den, valiliklerden, kulüplerden ve düzenleyici kurumlardan gelen son açıklamaları tek bir canlı akışta toplar. X ve Google'da ani yükselen konuları, Vikipedi'deki düzenleme sıçramalarını da yakalar. Önemli olanları Telegram'a ve telefona bildirir.

**Sunucu yok, API ücreti yok.** Toplayıcı GitHub Actions'ta 10 dakikada bir çalışır, site GitHub Pages'te yayınlanır. Herkese açık (public) depolarda ikisi de ücretsizdir.

```
GitHub Actions (10 dk'da bir)                GitHub Pages
┌───────────────────────────┐   JSON    ┌────────────────────────┐
│ collector/collect.mjs     │ ────────▶ │ index.html + app.js    │ ◀── editörler (masaüstü / mobil, PWA)
│  · 67 kaynak tarar        │           │ data/latest.json       │
│  · yenileri ayıklar       │           │ data/archive/GÜN.json  │
│  · önceliklendirir        │           └────────────────────────┘
│  · Telegram / ntfy bildirir│ ───────▶  Telegram grupları, ntfy telefon bildirimi
└───────────────────────────┘
```

---

## 1. Kurulum (yaklaşık 10 dakika)

1. **GitHub'da yeni bir depo açın.** Adı örneğin `resmi-akis`, görünürlük **Public** olsun (Actions ve Pages böyle ücretsiz).
2. **Dosyaları yükleyin.** Bu klasörün içeriğini depoya yükleyin (`Add file → Upload files`, klasörleri sürükleyip bırakabilirsiniz). `.github` klasörünün de yüklendiğinden emin olun: macOS'ta gizli dosyaları görmek için Finder'da `Cmd + Shift + .` tuşlarına basın. GitHub Desktop kullanmak daha kolaydır.
3. **Pages'i açın:** `Settings → Pages → Build and deployment → Source: GitHub Actions`.
4. **Yazma izni verin:** `Settings → Actions → General → Workflow permissions → Read and write permissions → Save`.
5. **İlk çalıştırma:** `Actions` sekmesi → (istenirse "I understand… enable") → soldan **Haber Atlası toplayıcı** → **Run workflow**.
6. 1–2 dakika sonra site şu adreste açılır: `https://KULLANICI_ADINIZ.github.io/resmi-akis/`

> İlk taramada sitelerdeki mevcut bağlantılar "görüldü" olarak kayda alınır, akışa düşmez. Böylece ilk gün eski haberlerle dolmaz. Tarihli kaynaklar (KAP, TCMB, Dışişleri RSS, AFAD, MGM) son 72 saatini hemen gösterir; diğerlerinde bundan sonra yayımlanan her yeni içerik akışa düşer.

## 2. Bildirimler

### Tarayıcı bildirimi (sayfa açıkken)
Sağ üstteki zil → "Tarayıcı bildirimlerini aç". Hangi ekranlar ve hangi öncelik için öteceğini seçebilirsiniz, sesli uyarı da var. iPhone'da önce Safari'de **Paylaş → Ana Ekrana Ekle** yapın; iOS bildirimleri yalnızca ana ekrana eklenmiş uygulamada çalışır.

### Telegram (önerilen, sayfa kapalıyken de gelir)
1. Telegram'da **@BotFather**'a yazın: `/newbot`, bir ad verin, size bir **token** verecek.
2. Botu masanın Telegram grubuna ekleyin ve gruba bir mesaj yazın.
3. Tarayıcıda `https://api.telegram.org/bot<TOKEN>/getUpdates` adresini açın, `"chat":{"id":-100...}` değerini kopyalayın.
4. Depoda `Settings → Secrets and variables → Actions → New repository secret`:
   - `TELEGRAM_BOT_TOKEN`: bottan aldığınız token
   - `TELEGRAM_CHAT_ID`: ana masa grubunun kimliği (önemli ve acil olanlar buraya gelir)
   - İsteğe bağlı: `TELEGRAM_CHAT_SPOR`, `TELEGRAM_CHAT_EKONOMI` (masaya özel gruplar)

Acil öğeler tek tek, diğerleri her taramada toplu tek mesaj olarak gelir. Yönlendirme kuralları `config/settings.json → notify.telegram.routes` içinde. Yeni bir masa eklemek için oraya bir satır ekleyip aynı adla yeni bir secret tanımlamanız yeterli.

### ntfy (telefona anlık bildirim, hesap gerektirmez)
1. Telefona **ntfy** uygulamasını kurun (App Store / Google Play).
2. Tahmin edilmesi zor bir konu adıyla abone olun, örneğin `resmi-akis-7k2q9x`.
3. Depoya `NTFY_TOPIC` adında secret olarak aynı konu adını girin.

Varsayılan olarak yalnızca **acil** öğeler ntfy'a gider (`settings.json → notify.ntfy.minPri`).

## 3. Kullanım

- **Tüm akış:** her şey zaman sırasıyla. Kırmızı satırlar acil, sarı etiketliler önemli.
- **Ekranlar:** üstteki sekmeler. Hazır kategori ekranları (Ekonomi, Spor, Afet…) var. **+ Yeni ekran** ile editöre özel ekran kurun: kategori, kaynak, anahtar kelime, hariç kelime, en düşük öncelik. "Paylaşım kodu" ile ekranı ekip arkadaşınıza gönderin, o da Ekranlar → "Kodu içe aktar" ile ekler.
- **Sütun görünümü** (üstteki üç sütun simgesi): masa monitörü için birden çok ekranı yan yana izleme.
- **Arama:** Türkçe karakter duyarsız. Birden çok kelime hepsinin geçmesini ister. `-kelime` hariç tutar, `"tam ifade"` tırnakla aranır. Hisse kodu da arayabilirsiniz (`THYAO`). Kısayol: `/`.
- **Zaman:** 1 saat, 6 saat, 24 saat, 3 gün ya da **Tarih seç** ile istediğiniz aralık. 3 günden eskisi gün gün arşivden yüklenir (60 gün saklanır).
- **Ata / Paylaş:** öğeyi not ekleyerek WhatsApp ya da Telegram'dan bir editöre gönderin. Ekip listesini Ayarlar'dan girin.
- **İşlendi:** haberleştirilen öğeyi işaretleyin (sizin tarayıcınızda saklanır).
- **Kaynak durumu:** sağ alttaki kareler her kaynağın sağlığını gösterir. "Tüm kaynaklar" listesinde hata veren kaynaklar ve nedenleri görünür, istemediğiniz kaynağı kendi ekranınızda gizleyebilirsiniz.

### Ekip durumları (Alındı / Teyit bekleniyor / Yayında / Pas)
Her kartın üzerine gelince (telefonda karta dokununca) dört durum düğmesi çıkar: **Al**, **Teyit bekleniyor**, **Yayında**, **Pas**. Seçilen durum, kimin işaretlediği ve saatiyle birlikte ekipteki herkesin ekranına birkaç saniyede düşer. Aynı düğmeye tekrar basmak durumu kaldırır. Süzgeçteki "Tüm durumlar" listesinden **Sahipsiz**, **Benim aldıklarım**, **Teyit bekleyen**, **Yayında** ya da **Pas** kayıtları ayrıca görülebilir.

Kurulum (bir kez):
1. Ayarlar → **Ekip durumu** → adınızı yazın → **Yeni kod oluştur** → **Kaydet**.
2. Aynı pencerede çıkan **davet bağlantısını** editörlere gönderin. Bağlantıyı açan editörden yalnızca adı istenir.
3. Kalıcı kayıt için masa kodunu GitHub'a secret olarak girin: `Settings → Secrets and variables → Actions → New repository secret`, ad `RA_MASA_KODU`. Girmezseniz durumlar 12 saat görünür kalır; girerseniz toplayıcı her turda durumları şifreleyip 7 gün saklar.

Durumlar ücretsiz ntfy.sh kanalı üzerinden taşınır; kanal adı masa kodundan türetilir, kodu bilmeyen göremez. ntfy.sh'nin ücretsiz kullanımında **IP başına günde 250 mesaj** sınırı vardır; ofisteki herkes aynı internet çıkışını kullanıyorsa bu, masa için günde toplam yaklaşık 250 durum değişikliği demektir.

## 4. Kaynaklar ve yöntemleri

| Alan | Kaynaklar | Nasıl çekiliyor |
|---|---|---|
| Devlet | Cumhurbaşkanlığı (haber, basın açıklaması, sözcülük), İletişim Başkanlığı, DMM, Resmî Gazete (bölüm bölüm), Ulaştırma, Aile, Diyanet | Sayfa izleme, Resmî Gazete özel okuyucu |
| Dış politika | Dışişleri açıklamaları, duyuruları, güncel gelişmeler | Resmi RSS |
| Ekonomi | TCMB (basın duyuruları, PPK, başkan konuşmaları, veri yayımları), TÜİK bültenleri, SPK, BDDK, EPDK, Rekabet, BTK, Ticaret, Enerji, ÇSGB, SGK | RSS, sayfa izleme, TÜİK özel okuyucu |
| KAP ve Borsa | Tüm KAP bildirimleri (rutin fon/varant/bono bildirimleri ayıklanır), Borsa İstanbul | KAP'ın sitesinin kullandığı veri uç noktası |
| Spor | Süper Lig'in 18 kulübünün X hesapları, 13 kulübün resmi sitesi, TFF, Gençlik ve Spor Bak., GSRAY/FENER/BJKAS/TSPOR KAP bildirimleri (transfer, sözleşme) | X (deneysel + canlı akış düğmesi), RSS, sayfa izleme, KAP |
| Kabine | Cumhurbaşkanı, Cumhurbaşkanı Yardımcısı ve 17 bakanın X hesapları | X (deneysel + canlı akış düğmesi) |
| Afet ve hava | AFAD deprem (M3.5+, 4.5+ önemli, 5.5+ acil), dünyada M6+ (USGS), MGM sarı/turuncu/kırmızı uyarılar (il il), AFAD duyuruları, Kızılay | AFAD ve MGM'nin açık veri uçları |
| Yerel | İstanbul, Ankara, İzmir, Bursa, Antalya, Konya, Adana, Gaziantep, Kocaeli, Diyarbakır valilikleri (kar tatili, yasaklar, uyarılar), İBB, ABB, İzmir BB | Sayfa izleme |
| Yargı ve güvenlik | İçişleri, Adalet, MSB, EGM, Jandarma, Yargıtay, HSK, Anayasa Mahkemesi, RTÜK | Sayfa izleme |
| Siyaset | TBMM, YSK, CHP, MHP | Sayfa izleme |
| Eğitim ve sağlık | MEB, ÖSYM, YÖK, Sağlık Bakanlığı | Sayfa izleme |
| Trend ve sıçrama | X Türkiye gündemine son saatlerde olmayıp ilk 10'a giren konular, Google'da hızla yükselen aramalar, Vikipedi'de 30 dakikada çok kişinin düzenlediği maddeler (ölüm, istifa, olay sinyali) | trends24.in, Google Trends RSS, Vikipedi API |

**Sayfa izleme** (`linkwatch`): kurumun ana sayfası ya da duyuru sayfası taranır, daha önce görülmemiş her bağlantı yeni bir açıklama olarak akışa düşer. RSS'i olmayan kurumların neredeyse tamamı böyle izlenir ve site tasarımı değişse de çoğunlukla çalışmaya devam eder.

### Kaynak eklemek
`config/sources.json` dosyasına bir satır ekleyin:

```json
{ "id": "bursa-bb", "name": "Bursa Büyükşehir Bel.", "type": "linkwatch", "url": "https://www.bursa.bel.tr/", "cat": "yerel", "pri": 0 }
```

- `include`: yalnızca bu düzenli ifadeye uyan bağlantılar (örn. `"^/haberler/"`). Ana sayfada menü çok kalabalıksa kullanın.
- `pri`: 0 normal, 1 önemli, 2 acil (o kaynaktan gelen her şey).
- Resmi bir **YouTube** kanalı: `"type": "youtube", "url": "https://www.youtube.com/@kanaladi"`
- Herkese açık bir **Telegram** kanalı: `"type": "telegram", "url": "https://t.me/kanaladi"`
- Herhangi bir **RSS**: `"type": "rss"`.

Başlıkta geçtiğinde önceliği yükselten kelimeler (`istifa`, `görevden alındı`, `PPK`, `kar tatili`…) `config/settings.json → priority` içinde. KAP için izlenen hisseler ve ayıklanan konular da orada.

## 5. Bilinmesi gerekenler (dürüst sınırlar)

- **X hesapları iki yoldan izleniyor.** (1) Paneldeki **Hesap takibi** bölümünde her grup için "X'te canlı aç" düğmeleri var: grubun tüm hesaplarının son paylaşımları X'te tek bir canlı akışta açılır (X oturumunuz açık olmalı). Bu yol her zaman çalışır. (2) Toplayıcı aynı hesapları X'in gömülü zaman akışı ucundan **deneysel** olarak okuyup akışa ekler. Denemede Erdoğan, Galatasaray, Beşiktaş, Fenerbahçe, Trabzonspor ve Kasımpaşa güncel geldi; küçük hesaplarda X eski önbellek döndürebiliyor (eski gönderiler 72 saat filtresine takılır). X bu ucu sınırlarsa toplayıcı 1 saat bekler, sonra yeniden dener. Öncelikli hesaplar (`fast: true`) her taramada sırayla, diğerleri daha seyrek okunur. Hesap listesi `config/accounts.json` içinde. Resmi kullanıcı adı doğrulanamayan 7 hesap (Eyüpspor, Çorum FK ve bakanlardan Göktaş, Işıkhan, Bayraktar, Çiftçi, Yumaklı) dosyada `null` duruyor; Yaşar Güler için bakanlık hesabı (@tcsavunma) kullanıldı, doğrulayınca yazmanız yeterli. Bakanların bir kısmı artık daha çok NSosyal'de paylaşım yapıyor; NSosyal bot korumalı olduğu için sunucudan okunamıyor.
- **Şimdi tara düğmesi:** Üstteki yenile düğmesi panelin verisini hemen tazeler. Toplayıcının 10 dakikayı beklemeden **hemen** çalışması için Ayarlar'a depo adını ve yalnızca bu depoda "Actions: Read and write" yetkisi olan ince ayarlı bir GitHub anahtarı (fine-grained token, `Settings → Developer settings → Fine-grained tokens`) girin. Anahtar yalnızca o tarayıcıda saklanır; sonuç 1–3 dakikada akışa düşer.
- **Bazı siteler yurt dışından erişime kapalı.** GitHub'ın sunucuları ABD'de. Denemelerde MSB, Kızılay, DMM, Ankara BB ve ÖSYM zaman zaman açılmadı. Bot korumalı olduğu için AK Parti, Fenerbahçe, Beşiktaş, Trabzonspor, Eyüpspor ve Erzurumspor siteleri kapalı tutuldu (bu kulüpler X ve KAP üzerinden izlenir). Başakşehir, Göztepe ve Alanyaspor siteleri denemede HTTP 503 döndü, açık bırakıldı. Bunlar için ofisteki herhangi bir bilgisayarı **self-hosted runner** yapıp iş akışında `runs-on: ubuntu-latest` satırını `runs-on: self-hosted` yapabilirsiniz (`Settings → Actions → Runners → New self-hosted runner`). O zaman tarama Türkiye IP'sinden yapılır.
- **Zamanlama:** GitHub'ın zamanlayıcısı yeni depolarda saatlerce gecikebiliyor ya da atlanabiliyor. Bu yüzden her tur bittikten sonra iş akışı yaklaşık 8 dakika bekleyip bir sonraki turu kendisi başlatır (aralık ~10 dakika). Zincir koparsa 15 dakikalık zamanlayıcı yedek olarak yeniden başlatır; panelden "Şimdi tara" ile de başlatabilirsiniz. Herkese açık depolarda Actions dakikaları ücretsizdir.
- **Depo herkese açık olmalı** (özel depoda Actions dakikaları ve Pages ücretli plan ister). Toplanan veriler zaten kamuya açık resmi içerik. Bot token'ları ve chat kimlikleri gizli "secret" olarak durur, görünmez.
- Bir kurum sitesini yenilerse o kaynak bir süre boş dönebilir. Ayarlar → Kaynaklar listesinde "Sayfada uygun bağlantı bulunamadı" ya da hata görürseniz `url` veya `include` değerini güncelleyin.

## 6. Yerelde çalıştırma (isteğe bağlı)

```bash
npm install
node collector/collect.mjs --dry          # yazmadan dener
node collector/collect.mjs --only=kap,afad-deprem
node collector/collect.mjs                # data/ klasörüne yazar
mkdir -p _site && cp -r web/* _site/ && cp -r data/public _site/data && npx serve _site
```

## Dosyalar

```
config/sources.json      kaynak listesi ve kategoriler
config/accounts.json     takip edilen X hesapları (Süper Lig, kabine)
config/settings.json     öncelik kelimeleri, KAP filtreleri, bildirim kuralları, ekip listesi
collector/               toplayıcı (Node 20+): http.mjs, fetchers.mjs, collect.mjs, notify.mjs
web/                     arayüz: index.html, app.js, style.css, sw.js (PWA)
.github/workflows/collect.yml   10 dakikalık zamanlanmış iş + Pages yayını
```

Veriler `data` dalında tek bir commit olarak tutulur, geçmiş şişmez. Akış son 72 saati, arşiv 60 günü saklar.

## Aralık 2026 eklemeleri

- **Ajans son dakika** masası: Anadolu Ajansı (güncel RSS), DHA (son dakika sayfası), İHA, Reuters ve AFP (Google Haberler araması üzerinden; bu ajansların herkese açık son dakika akışı yok). Ajans kayıtları anahtar kelimeyle "acil"e yükseltilmez; başlıkta "son dakika / flaş / breaking" geçerse "önemli" olur.
- **Kümeler**: KAP, trendler ve ajans kayıtları gün gün tek kartta toplanır (filtrelerde "Kümele").
- **Aynı olayı birleştir**: farklı kaynaklarda benzer başlıklı kayıtlar (8 saat içinde) tek kartta, "N kaynakta" rozetiyle gösterilir.
- **Taslak** düğmesi: başlık, spot, kaynak ve diğer kaynaklarla haber iskeleti kopyalar.
- **Masa özeti** sayfası: vardiya özeti (00–08, 08–16, 16–24) ve masa istatistikleri (ekip durumu açıksa). Telegram kuruluysa her vardiya değişiminde biten vardiyanın devir özeti gider (`settings.json → notify.digest.enabled: false` ile kapatılır).
- **Genel başlıklar** ("BASIN AÇIKLAMASI" gibi) sayfanın kendisinden gerçek başlık ya da ilk cümleyle doldurulur.
- 30 büyükşehir belediyesi izleniyor; MSB ve DMM GitHub'dan açılmadığı için Google Haberler'in dizinlediği sayfaları üzerinden izleniyor.

## v3 (30 Aralık 2026)

**Daha hızlı veri.** Toplayıcı artık ~50 dakika süren tek bir iş içinde döner (`collector/loop.mjs`): 10 dakikada bir tam tur, aralarda ~2,5 dakikada bir hızlı tur (`sources.json` içinde `"fast": true` olanlar: KAP, AA, DHA, bakanlıklar, X ve Google trendleri). Panel yeni kaydı son commit'in adresinden okur; GitHub'ın 5 dakikalık önbelleğine takılmaz. "Şimdi tara" sıraya girince dönen iş ~20 sn içinde yerini bırakır.

**Tarayıcıdan canlı gelenler** (toplayıcıyı beklemez): Bitcoin (Binance), dolar, euro ve gram altın (Truncgil, dakikada bir), depremler (EMSC canlı kanalı). BIST 100 ve Brent toplayıcıdan gelir ve gecikmelidir (Yahoo Finance).

**Ekranlar**
- *Şu an*: büyüyen gelişmeler, bizde yok, harita, ajanda, yükselen konular, resmî kaynaklar.
- *Bizde yok*: ajans ve resmî gelişmeleri kendi üç sitemizin yayın listesiyle karşılaştırır (`settings.json → ownSites`). Yalnızca kendi sitelerimiz okunur. Eşleştirme başlık ve anahtar kelime benzerliğiyle yapılır, kesin değildir.
- *Harita*: il il haber yoğunluğu, MGM uyarıları, son 24 saatin depremleri. Sınırlar Natural Earth (kamu malı).
- *Haber dosyaları*, *Başlık atölyesi*, *Doğrula*: tarayıcıda çalışır, veriler o tarayıcıda saklanır.
- *Ajanda*: `config/calendar.json` (hazır takvim) ve `config/calendar-user.json` (panelden eklenenler). `est: 1` olan tarihler kurala göre hesaplanmıştır, teyit edilmelidir.
- *Duvar ekranı*: `#duvar` adresi ya da `w` tuşu.

**Diğer ayarlar**: `keepHoursByGroup` (ajans kayıtları 30 saat tutulur, resmî kayıtları listeden itmez), `priority.urgentExclude` (acil kelimesi geçse de acil sayılmayacak kalıplar).

## v4 (30 Aralık 2026): giriş, şifreli veri, bağımsız tarama

**Giriş.** Panel kullanıcı adı ve şifre ister. Sunucu olmadığı için koruma şifrelemeyle sağlanır: "data" dalındaki bütün veri dosyaları AES-256-GCM ile şifrelidir (`*.enc`), linki ya da ham dosyayı bulan biri okuyamaz.
- `config/users.json`: her kullanıcının açık anahtarı ve şifresiyle (PBKDF2, 600.000 tur) kilitlenmiş özel anahtarı. Şifrenin kendisi hiçbir yerde durmaz.
- Veri anahtarını toplayıcı üretir ve depodaki **taslak sürümde** (Releases → "Haber Atlası panel anahtarı") saklar; bunu yalnızca depoya yazma izni olanlar görür. **Silmeyin, yayınlamayın.** Silinirse yeni anahtar üretilir, eski kayıtlar ve arşiv kaybolur.
- Kullanıcı eklemek, kaldırmak, şifre değiştirmek: Ayarlar → Hesap. Kaldırma ve şifre değişiminde veri anahtarı yenilenir, bütün dosyalar yeniden şifrelenir; eski oturumlar kapanır.
- Şifresini unutan için: `PANEL_SIFRE=… node collector/user.mjs <kullanıcı adı> "<ad>"` çalıştırılıp `config/users.json` kaydedilir.
- Ekip durumlarının kanal kodu artık şifreli ayar dosyasından gelir; `RA_MASA_KODU` girmek gerekmez.
- Depo herkese açık olduğundan kod, kaynak listesi ve takvim görünür kalır.

**Tarama.** `collector/loop.mjs` her kaynağı kendi takvimiyle tarar, yavaş kaynak diğerlerini bekletmez: `"turbo": true` 45 sn, `"fast": true` 2,5 dk, diğerleri 10 dk, Google Haberler aramaları 5 ve 30 dk. Yeni kayıt gelince yalnızca küçük `live.enc` gönderilir; tam liste, arşiv ve takvim 10 dakikada bir yazılır. `collector/collect.mjs` elle tek tur içindir.

**Panel.** GitHub anahtarı girilmişse 10 saniyede, girilmemişse 75 saniyede bir yeni veri sorar. Önemli kayıtlarda toplayıcı ntfy.sh üzerinden "yeni veri var" işareti yollar (yalnızca commit kimliği), panel beklemeden okur. Yeni sürüm yayınlanınca sayfa boşta kendini yeniler (`surum.json`).

**Yerelde denemek**: `VAULT_FILE=/tmp/kasa.json DATA_DIR=/tmp/veri NO_PUSH=1 LOOP_MINUTES=3 node collector/loop.mjs`

## v4.1 (30 Aralık 2026)

- **"Bizde yok" eşleştirmesi** (`web/match.js`, panel ve toplayıcı ortak kullanır): kendi haberlerimizin yalnızca başlığına değil giriş metnine de bakar. Toplayıcı, sitelerimizin haber listesindeki yeni haberlerin sayfasını bir kez okur (`collector/extras.mjs → readIntros`), metnin kendisini değil kelime köklerini saklar. "Yayında" ya da "Pas" denilen gelişme listeden düşer.
- **Durma uyarısı**: veri 10 dakika ilerlemezse açık panellerde alt şerit ve bildirim çıkar. Tarama mı durdu, bilgisayarın bağlantısı mı koptu ayrımını yapar.
- Trend eşleşmesinde "Türkiye'den", "İstanbul" gibi her habere uyan başlıklar sayılmaz.
