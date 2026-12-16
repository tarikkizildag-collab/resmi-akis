// HTTP yardımcıları: zaman aşımı, tarayıcı kimliği, karakter seti, eksik sertifika zinciri onarımı (AIA).
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { Agent, EnvHttpProxyAgent, fetch as undiciFetch } from 'undici';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TLS_CHAIN_ERRORS = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT']);
const agentCache = new Map(); // host -> undici Agent (eksik ara sertifika eklenmiş)
// Kamu sitelerinin bir kısmı yurt dışından yavaş el sıkışıyor: bağlantı süresini 10 sn'den 30 sn'ye çıkar.
const hasProxy = !!(process.env.HTTPS_PROXY || process.env.https_proxy);
const baseDispatcher = hasProxy ? new EnvHttpProxyAgent({ connect: { timeout: 30000 } }) : new Agent({ connect: { timeout: 30000 } });
const RETRY_CODES = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNRESET', 'UND_ERR_SOCKET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND']);

function decode(buf, contentType = '') {
  let cs = (contentType.match(/charset=([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = buf.subarray(0, 4000).toString('latin1');
    cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || head.match(/encoding=["']([\w-]+)/i) || [])[1];
  }
  cs = (cs || 'utf-8').toLowerCase();
  if (['windows-1254', 'iso-8859-9', 'latin5', 'cp1254'].includes(cs)) return new TextDecoder('windows-1254').decode(buf);
  if (cs === 'iso-8859-1') return new TextDecoder('windows-1252').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}

// Sunucunun gönderdiği yaprak sertifikayı okuyup "CA Issuers" adresinden ara sertifikayı indirir.
// Doğrulama kapatılmaz: ara sertifika güven deposuna eklenir ve bağlantı tam doğrulamayla yeniden kurulur.
async function buildAgentWithIntermediate(host) {
  if (agentCache.has(host)) return agentCache.get(host);
  const peer = await new Promise((resolve, reject) => {
    const s = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate(true); s.end(); resolve(c);
    });
    s.setTimeout(10000, () => { s.destroy(); reject(new Error('tls timeout')); });
    s.on('error', reject);
  });
  const pems = [];
  let cur = peer, guard = 0;
  while (cur && guard++ < 4) {
    const aia = cur.infoAccess && (cur.infoAccess['CA Issuers - URI'] || [])[0];
    if (!aia) break;
    const r = await fetch(aia, { signal: AbortSignal.timeout(10000) });
    const der = Buffer.from(await r.arrayBuffer());
    let x;
    try { x = new X509Certificate(der); } catch { x = new X509Certificate(der.toString('utf8')); }
    pems.push(x.toString());
    if (x.issuer === x.subject) break;
    cur = { infoAccess: parseInfoAccess(x.infoAccess) };
  }
  if (!pems.length) throw new Error('AIA bulunamadı');
  const agent = new Agent({ connect: { ca: [...tls.rootCertificates, ...pems] } });
  agentCache.set(host, agent);
  return agent;
}
function parseInfoAccess(s = '') {
  const out = {};
  for (const line of String(s).split('\n')) {
    const m = line.match(/^(.+?) - URI:(.+)$/);
    if (m) (out[`${m[1]} - URI`] ??= []).push(m[2].trim());
  }
  return out;
}

export async function fetchRaw(url, { timeout = 40000, headers = {}, method = 'GET', body } = {}) {
  const opts = {
    method, body,
    headers: { 'user-agent': UA, 'accept-language': 'tr-TR,tr;q=0.9,en;q=0.6', accept: '*/*', ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
  };
  try {
    return await undiciFetch(url, { ...opts, dispatcher: baseDispatcher });
  } catch (e) {
    const code = e?.cause?.code || e?.code;
    if (!TLS_CHAIN_ERRORS.has(code)) throw e;
    const host = new URL(url).hostname;
    const dispatcher = await buildAgentWithIntermediate(host);
    return await undiciFetch(url, { ...opts, signal: AbortSignal.timeout(timeout), dispatcher });
  }
}

export async function fetchText(url, opts = {}) {
  let lastErr;
  for (let attempt = 0; attempt < (opts.tries ?? 3); attempt++) {
    try {
      const r = await fetchRaw(url, opts);
      const buf = Buffer.from(await r.arrayBuffer());
      const text = opts.charset ? new TextDecoder(opts.charset).decode(buf) : decode(buf, r.headers.get('content-type') || '');
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, text });
      return { text, url: r.url || url, status: r.status };
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500 && e.status !== 429) break; // 4xx: tekrar deneme anlamsız
      const code = e?.cause?.code || e?.code;
      if (attempt >= 1 && !RETRY_CODES.has(code)) break; // üçüncü deneme yalnızca bağlantı hatalarında
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function fetchJSON(url, opts = {}) {
  const { text } = await fetchText(url, opts);
  return JSON.parse(text);
}

export function errMsg(e) {
  const code = e?.cause?.code || e?.code;
  if (e?.name === 'TimeoutError' || /aborted/i.test(e?.message)) return 'Zaman aşımı';
  if (code === 'ENOTFOUND') return 'Alan adı bulunamadı';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return 'Bağlantı koptu (erişim engeli olabilir)';
  if (code === 'UND_ERR_CONNECT_TIMEOUT') return 'Bağlantı zaman aşımı (yurt dışı erişimi kapalı olabilir)';
  if (TLS_CHAIN_ERRORS.has(code)) return 'Sertifika zinciri eksik';
  if (e?.status === 403) return 'HTTP 403 (bot koruması)';
  if (e?.message === 'fetch failed') return code ? `Bağlantı kurulamadı (${code})` : 'Bağlantı kurulamadı (erişim engeli olabilir)';
  return (e?.message || String(e)).slice(0, 140);
}
