// Tüm API yanıtlarına güvenlik başlıkları ekler ve durum değiştiren isteklerde aynı-site kontrolü yapar (CSRF).
export async function onRequest({ request, next }) {
  const u = new URL(request.url);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && u.pathname !== '/api/temizle') { // temizle: sunucudan sunucuya, CRON_KEY ile korunur
    const o = request.headers.get('Origin');
    if (o ? o !== u.origin : request.headers.get('Sec-Fetch-Site') !== 'same-origin') {
      return new Response(JSON.stringify({ error: 'İstek reddedildi.' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
  }
  if (Number(request.headers.get('Content-Length') || 0) > 65536) return new Response(JSON.stringify({ error: 'İstek çok büyük.' }), { status: 413, headers: { 'Content-Type': 'application/json' } });
  let res;
  try { res = await next(); } catch (e) { console.error(e); res = new Response(JSON.stringify({ error: 'Sunucu hatası.' }), { status: 500, headers: { 'Content-Type': 'application/json' } }); } // SQL/iç hata ayrıntısı istemciye gitmez
  const h = new Headers(res.headers);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
