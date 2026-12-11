import crypto from 'node:crypto';

export const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('base64url').slice(0, 12);

const TR_MAP = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export function norm(s = '') {
  return String(s).toLocaleLowerCase('tr-TR').normalize('NFC')
    .replace(/[çğıöşüâîû]/g, (c) => TR_MAP[c] || c).replace(/i̇/g, 'i')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}#@%.,/ -]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

// Anahtar kelime eşleşmesi: kelime başından; 4 harf ve altı ifadelerde tam kelime.
export function makeMatcher(words = []) {
  const parts = words.filter(Boolean).map((w) => {
    const n = norm(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return n.length <= 4 ? `(?:^|[^\\p{L}\\p{N}])${n}(?![\\p{L}\\p{N}])` : `(?:^|[^\\p{L}\\p{N}])${n}`;
  });
  if (!parts.length) return () => false;
  const re = new RegExp(parts.join('|'), 'u');
  return (text) => re.test(norm(text));
}

export function clean(s = '') {
  return String(s).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

const MONTHS = {
  oca: 0, ocak: 0, sub: 1, şub: 1, subat: 1, şubat: 1, mar: 2, mart: 2, nis: 3, nisan: 3, may: 4, mayis: 4, mayıs: 4,
  haz: 5, haziran: 5, tem: 6, temmuz: 6, agu: 7, ağu: 7, agustos: 7, ağustos: 7, eyl: 8, eylul: 8, eylül: 8,
  eki: 9, ekim: 9, kas: 10, kasim: 10, kasım: 10, ara: 11, aralik: 11, aralık: 11,
};

// İstanbul saatini (UTC+3, yaz saati yok) UTC'ye çevirir.
function istanbul(y, mo, d, h = 0, mi = 0, s = 0) {
  return new Date(Date.UTC(y, mo, d, h - 3, mi, s));
}

// Türkçe ve uluslararası tarih biçimlerini çözer. Başarısızsa null.
export function parseDate(input) {
  if (!input) return null;
  const s = clean(input);
  // ISO / RFC
  if (/^\d{4}-\d{2}-\d{2}T/.test(s) || /^[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4}/.test(s) || /GMT|[+-]\d{4}$|Z$/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d)) return d;
  }
  let m = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return istanbul(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return istanbul(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.toLocaleLowerCase('tr-TR').match(/(\d{1,2})\s+([a-zçğıöşü]{3,8})\.?\s+(\d{4})(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m && MONTHS[m[2]] !== undefined) return istanbul(+m[3], MONTHS[m[2]], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const d = new Date(s);
  return isNaN(d) ? null : d;
}

// Başlıktaki tarih kalıntılarını temizler ("10.12.2026", "10 Ara", "09 Aralık 2026").
export function stripDates(title) {
  return clean(String(title)
    .replace(/\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/g, ' ')
    .replace(/\b\d{1,2}\s+(Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+\d{4}(\s+(Pazartesi|Salı|Çarşamba|Perşembe|Cuma|Cumartesi|Pazar))?\b/gi, ' ')
    .replace(/^\s*\d{1,2}\s+(Oca|Şub|Mar|Nis|May|Haz|Tem|Ağu|Eyl|Eki|Kas|Ara)\b\.?/i, ' ')
    .replace(/^\s*0\d(?=\p{Lu})/u, ' '));
}

export function istanbulDay(d = new Date()) {
  return new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
}

export function truncate(s, n) {
  s = clean(s);
  return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
}

export async function pool(items, n, fn) {
  const q = [...items];
  const out = [];
  await Promise.all(Array.from({ length: n }, async () => {
    while (q.length) { const it = q.shift(); out.push(await fn(it)); }
  }));
  return out;
}

export const PLATES = ['', 'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Amasya', 'Ankara', 'Antalya', 'Artvin', 'Aydın', 'Balıkesir', 'Bilecik', 'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa', 'Çanakkale', 'Çankırı', 'Çorum', 'Denizli', 'Diyarbakır', 'Edirne', 'Elazığ', 'Erzincan', 'Erzurum', 'Eskişehir', 'Gaziantep', 'Giresun', 'Gümüşhane', 'Hakkari', 'Hatay', 'Isparta', 'Mersin', 'İstanbul', 'İzmir', 'Kars', 'Kastamonu', 'Kayseri', 'Kırklareli', 'Kırşehir', 'Kocaeli', 'Konya', 'Kütahya', 'Malatya', 'Manisa', 'Kahramanmaraş', 'Mardin', 'Muğla', 'Muş', 'Nevşehir', 'Niğde', 'Ordu', 'Rize', 'Sakarya', 'Samsun', 'Siirt', 'Sinop', 'Sivas', 'Tekirdağ', 'Tokat', 'Trabzon', 'Tunceli', 'Şanlıurfa', 'Uşak', 'Van', 'Yozgat', 'Zonguldak', 'Aksaray', 'Bayburt', 'Karaman', 'Kırıkkale', 'Batman', 'Şırnak', 'Bartın', 'Ardahan', 'Iğdır', 'Yalova', 'Karabük', 'Kilis', 'Osmaniye', 'Düzce'];
