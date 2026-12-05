// Tüm isteklerin ilk geçtiği yer: bakım modu, açık olmayan dosyaların gizlenmesi, IP engeli, CSRF ve güvenlik başlıkları.
// _routes.json tüm yolları buraya yönlendirir. Yeni bir herkese açık dosya eklerseniz PUBLIC listesine de ekleyin.
import { CSP, safeEq, sha, readCookie } from './_lib.js';
import { ipGate, ipError } from './_ratelimit.js';

const PUBLIC = new Set(['/', '/index.html', '/app.js', '/style.css', '/favicon.ico', '/manifest.webmanifest', '/icon-light.png', '/icon-dark.png', '/icon-512.png', '/apple-touch-icon.png']);
const BAKIM_COOKIE = '__Host-aratsa_bakim';
const BAKIM_YEDEK = '<!DOCTYPE html><html lang="tr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Aratsa Bakımda</title></head><body style="font-family:sans-serif;text-align:center;margin-top:100px"><p>Bu site şu anda bakımdadır.</p></body></html>';
let bakimCache = { t: 0, v: false };

const jsonRes = (d, status, extra = {}) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

function guvenlik(res, api) {
  const h = new Headers(res.headers);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  h.set('Content-Security-Policy', CSP);
  if (api && !h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// Bakım modu: BAKIM_MODU=1 (değişken, yeniden dağıtım ister) veya D1'de ayarlar.bakim = 1 (anında).
async function bakimdaMi(env) {
  if (['1', 'true', 'acik'].includes(String(env.BAKIM_MODU || '').toLowerCase())) return true;
  if (!env.DB) return false;
  if (Math.abs(Date.now() - bakimCache.t) > 10000) { // saat geri/ileri kaysa bile önbellek yenilenir
    try { const r = await env.DB.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'bakim'").first(); bakimCache = { t: Date.now(), v: r?.deger === '1' }; }
    catch { bakimCache = { t: Date.now(), v: false }; }
  }
  return bakimCache.v;
}
async function gecisVar(request, key) {
  if (!key || key.length < 16) return false;
  const c = readCookie(request, BAKIM_COOKIE);
  return !!c && safeEq(c, await sha('bakim|' + key));
}

export async function onRequest({ request, env, next }) {
  const u = new URL(request.url), path = u.pathname, ip = request.headers.get('CF-Connecting-IP') || 'bilinmiyor';
  const api = path.startsWith('/api/'), cron = path === '/api/temizle'; // temizle: sunucudan sunucuya, CRON_KEY ile korunur

  if (!cron) {
    const key = env.BAKIM_ANAHTARI, q = u.searchParams.get('bakim');
    if (q && key && key.length >= 16 && safeEq(q, key)) { // yönetici geçişi: ?bakim=ANAHTAR
      u.searchParams.delete('bakim');
      return new Response(null, { status: 302, headers: { Location: u.pathname + u.search, 'Set-Cookie': `${BAKIM_COOKIE}=${await sha('bakim|' + key)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`, 'Cache-Control': 'no-store' } });
    }
    if ((await bakimdaMi(env)) && !(await gecisVar(request, key))) {
      if (api) return jsonRes({ error: 'Site bakımda.', bakim: true }, 503, { 'Retry-After': '300' });
      let html = BAKIM_YEDEK;
      try { const r = await env.ASSETS.fetch(new Request(new URL('/bakim.html', request.url))); if (r.ok) html = await r.text(); } catch {}
      return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '300', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } });
    }
  }

  if (!api) { // yalnızca bilinen herkese açık dosyalar sunulur, geri kalan her şey (şema, kaynak, README, eski ayar dosyaları) 404
    if (!PUBLIC.has(path)) return new Response('Bulunamadı', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    return guvenlik(await next(), false);
  }

  if (!cron) {
    const bekle = await ipGate(env, ip);
    if (bekle) return jsonRes({ error: 'Çok fazla istek. 5 dakika sonra tekrar deneyin.', bekleme: bekle }, 429, { 'Retry-After': String(bekle) });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) { // CSRF: yalnızca kendi sitemizden gelen istekler
      const o = request.headers.get('Origin');
      if (o ? o !== u.origin : request.headers.get('Sec-Fetch-Site') !== 'same-origin') return jsonRes({ error: 'İstek reddedildi.' }, 403);
    }
  }
  if (Number(request.headers.get('Content-Length') || 0) > 65536) return jsonRes({ error: 'İstek çok büyük.' }, 413);
  let res;
  try { res = await next(); } catch (e) { console.error(e); res = jsonRes({ error: 'Sunucu hatası.' }, 500); } // SQL/iç hata ayrıntısı istemciye gitmez
  if (!cron) await ipError(env, ip, res.status);
  return guvenlik(res, true);
}
