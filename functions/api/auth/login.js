import { json, readBody, readPw64, validPw64, safeEq, createSession, pub, sha, limited, bump, sessionCookie, verifyTurnstile } from '../../_lib.js';

const SAHTE = 'AAAAAAAAAAAAAAAAAAAAAAAA'; // kullanıcı yokken de aynı karşılaştırma yapılır (süre farkından hesap anlaşılmasın)

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: 'Sistem hatası: DB (D1) bağlı değil.' }, 500);
  const b = await readBody(request);
  const mail = String(b.email || b.mail || '').trim().toLowerCase();
  const pw = readPw64(b);
  if (!mail || mail.length > 120 || !validPw64(pw)) return json({ error: 'E-posta ve şifre zorunludur.' }, 400);

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ts = await verifyTurnstile(env, b.ts, ip);
  if (ts === null) return json({ error: 'Bot koruması ayarlı değil (TURNSTILE_SECRET).' }, 503);
  if (!ts) return json({ error: 'Robot doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin.' }, 400);

  const hIp = await sha(ip), rk = 'giris:' + (await sha(ip + '|' + mail)), rkIp = 'giris-ip:' + hIp;
  // hem (IP, hesap) çifti hem de IP'nin toplam başarısız denemesi sınırlı: parola püskürtme (çok hesaba tek şifre) da durur
  if ((await limited(env, rk, 8)) || (await limited(env, rkIp, 15))) return json({ error: 'Çok fazla başarısız deneme. 15 dakika sonra tekrar deneyin.' }, 429);

  const u = await env.DB.prepare('SELECT id, kullanici_adi, eposta, sifre_base64, durum FROM kullanicilar WHERE eposta = ?').bind(mail).first();
  const dogru = safeEq(pw, u ? u.sifre_base64 : SAHTE);
  if (!u || !dogru) {
    await bump(env, rk, 900e3);
    await bump(env, rkIp, 900e3);
    return json({ error: 'Geçersiz e-posta veya şifre.' }, 401);
  }
  if (u.durum !== 'aktif') return json({ error: 'Hesabınız askıya alınmış.' }, 403);
  return json({ success: true, user: pub(u) }, 200, { 'Set-Cookie': sessionCookie(await createSession(env, u.id)) });
}
