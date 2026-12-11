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
