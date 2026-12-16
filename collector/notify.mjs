// Telegram ve ntfy bildirimleri (ikisi de ücretsiz). Gizli değerler ortam değişkeninden okunur.
import { makeMatcher } from './util.mjs';

const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ICON = ['⚪', '🟠', '🔴'];
const hhmm = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tgSend(token, chat, html) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) console.log('  ! Telegram:', r.status, (await r.text()).slice(0, 200));
}

export async function sendNotifications(items, { settings, sources }) {
  const n = settings.notify || {};
  const name = Object.fromEntries(sources.map((s) => [s.id, s.name]));
  const kw = makeMatcher(n.keywords || []);
  const sorted = [...items].filter((i) => !i.low).sort((a, b) => b.p - a.p || b.ts.localeCompare(a.ts));
  const max = n.maxPerRun ?? 15;

  // Telegram
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (n.telegram?.enabled && token) {
    for (const route of n.telegram.routes || []) {
      const chat = process.env[route.chatSecret];
      if (!chat) continue;
      const cats = route.categories || ['*'];
      const pick = sorted.filter((i) => (cats.includes('*') || cats.includes(i.c)) && (i.p >= (route.minPri ?? n.minPri ?? 1) || kw(i.title)));
      if (!pick.length) continue;
      const urgent = pick.filter((i) => i.p === 2).slice(0, 5);
      for (const i of urgent) {
        await tgSend(token, chat, `${ICON[2]} <b>${esc(name[i.s] || i.s)}</b> · ${hhmm(i.ts)}\n${esc(i.title)}${i.sum ? `\n<i>${esc(i.sum.slice(0, 200))}</i>` : ''}\n${esc(i.url)}`);
        await sleep(1200);
      }
      const rest = pick.filter((i) => !urgent.includes(i));
      if (rest.length) {
        const lines = rest.slice(0, max).map((i) => `${ICON[i.p]} <b>${esc(name[i.s] || i.s)}</b> · ${hhmm(i.ts)}\n<a href="${esc(i.url)}">${esc(i.title)}</a>`);
        if (rest.length > max) lines.push(`… ve ${rest.length - max} bildirim daha (panelde)`);
        await tgSend(token, chat, lines.join('\n\n'));
      }
      console.log(`  ✉ Telegram (${route.chatSecret}): ${pick.length} öğe`);
    }
  }

  // ntfy (telefon uygulamasına anlık bildirim)
  const topic = process.env[n.ntfy?.topicSecret || 'NTFY_TOPIC'];
  if (n.ntfy?.enabled && topic) {
    const pick = sorted.filter((i) => i.p >= (n.ntfy.minPri ?? 2) || kw(i.title)).slice(0, 6);
    for (const i of pick) {
      await fetch(n.ntfy.server || 'https://ntfy.sh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic, title: `${name[i.s] || i.s} · ${hhmm(i.ts)}`, message: i.title, click: i.url, priority: i.p === 2 ? 5 : 4, tags: [i.p === 2 ? 'rotating_light' : 'bell'] }),
        signal: AbortSignal.timeout(15000),
      }).catch((e) => console.log('  ! ntfy:', e.message));
    }
    if (pick.length) console.log(`  ✉ ntfy: ${pick.length} öğe`);
  }
}

// Vardiya devir özeti: 00:00, 08:00 ve 16:00'dan (İstanbul) sonraki ilk turda, biten vardiyanın özeti Telegram'a gider.
export function shiftSlot(d = new Date()) {
  const ist = new Date(d.getTime() + 3 * 3600e3);
  const h = ist.getUTCHours(), startH = h >= 16 ? 16 : h >= 8 ? 8 : 0;
  ist.setUTCHours(startH, 0, 0, 0);
  return { id: `${ist.toISOString().slice(0, 10)}-${startH}`, start: new Date(ist.getTime() - 3 * 3600e3), startH };
}
export async function sendShiftDigest(items, { settings, sources }) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env[settings.notify?.digest?.chatSecret || 'TELEGRAM_CHAT_ID'];
  if (!token || !chat || settings.notify?.digest?.enabled === false) return false;
  const name = Object.fromEntries(sources.map((s) => [s.id, s.name]));
  const type = Object.fromEntries(sources.map((s) => [s.id, s.type]));
  const cur = shiftSlot(), end = cur.start, start = new Date(end.getTime() - 8 * 3600e3);
  const inWin = items.filter((i) => { const t = new Date(i.ts); return t >= start && t < end && !i.low; });
  const acil = inWin.filter((i) => i.p === 2);
  const imp = inWin.filter((i) => i.p === 1 && type[i.s] !== 'kap' && i.c !== 'trend');
  const kapImp = inWin.filter((i) => type[i.s] === 'kap' && i.p >= 1).length;
  const xt = inWin.filter((i) => type[i.s] === 'xtrends').slice(0, 6).map((i) => i.title.replace(/^X gündemine hızlı giriş:\s*/i, '').replace(/\s*\(\d+\. sıra\)$/, ''));
  const line = (i) => `${ICON[i.p]} ${hhmm(i.ts)} <b>${esc(name[i.s] || i.s)}</b>: <a href="${esc(i.url)}">${esc(i.title.slice(0, 160))}</a>`;
  const repo = process.env.GITHUB_REPOSITORY || '';
  const panel = repo ? `https://${repo.split('/')[0]}.github.io/${repo.split('/')[1]}/#ozet` : '';
  const L = [`🗂 <b>Haber Atlası · Vardiya devir özeti</b> · ${hhmm(start.toISOString())}–${hhmm(end.toISOString())}`, `${inWin.length} bildirim · ${acil.length} acil · ${imp.length} önemli${kapImp ? ` · ${kapImp} önemli KAP` : ''}`];
  if (acil.length) L.push('', '<b>Acil</b>', ...acil.slice(0, 8).map(line));
  if (imp.length) L.push('', '<b>Önemli</b>', ...imp.slice(0, 10).map(line));
  if (xt.length) L.push('', `<b>X gündemine girenler:</b> ${esc(xt.join(' · '))}`);
  if (panel) L.push('', `Ayrıntı: ${panel}`);
  await tgSend(token, chat, L.join('\n'));
  return true;
}
