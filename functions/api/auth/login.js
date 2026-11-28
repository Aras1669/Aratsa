import { json, readBody, readPw64, validPw64, safeEq, createSession, pub, sha, limited, bump, sessionCookie, verifyTurnstile } from '../../_lib.js';

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'Sistem hatası: DB (D1) bağlı değil.' }, 500);
  const b = await readBody(request);
  const mail = String(b.email || b.mail || '').trim().toLowerCase();
  const pw = readPw64(b);
  if (!mail || mail.length > 120 || !validPw64(pw)) return json({ error: 'E-posta ve şifre zorunludur.' }, 400);

  const ts = await verifyTurnstile(env, b.ts, request.headers.get('CF-Connecting-IP'));
  if (ts === null) return json({ error: 'Bot koruması ayarlı değil (TURNSTILE_SECRET).' }, 503);
  if (!ts) return json({ error: 'Robot doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin.' }, 400);

  const rk = 'giris:' + (await sha((request.headers.get('CF-Connecting-IP') || '') + '|' + mail));
  if (await limited(env, rk, 8)) return json({ error: 'Çok fazla başarısız deneme. 15 dakika sonra tekrar deneyin.' }, 429);

  const u = await env.DB.prepare('SELECT id, kullanici_adi, eposta, sifre_base64, durum FROM kullanicilar WHERE eposta = ?').bind(mail).first();
  if (!u || !safeEq(pw, u.sifre_base64)) {
    await bump(env, rk, 900e3);
    return json({ error: 'Geçersiz e-posta veya şifre.' }, 401);
  }
  if (u.durum !== 'aktif') return json({ error: 'Hesabınız askıya alınmış.' }, 403);
  return json({ success: true, user: pub(u) }, 200, { 'Set-Cookie': sessionCookie(await createSession(env, u.id)) });
}
