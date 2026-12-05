// E-postaya 6 haneli kod gönderir. amac: kayit veya sifre.
// Politika: bir adres ilk 2 kodu bekletmeden alır, 3. ve sonrası için 10 dakika bekleme vardır (günde en fazla 10).
// Bir IP saatte en fazla 6 e-posta ister, site genelinde günlük tavan vardır (EPOSTA_GUNLUK_LIMIT, varsayılan 250).
import { json, readBody, N, sha, validUsername, verifyTurnstile, limited, bump, countOf, waitLeft, setWait, now } from '../../_lib.js';
import { issueCode } from '../../_kod.js';
import { sendMail } from '../../_mail.js';
import { kodEpostasi, zatenKayitliEpostasi } from '../../_eposta.js';

const ILK_SERBEST = 2, BEKLEME_MS = 600e3, IP_SAAT = 6, ADRES_GUN = 10;

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'Sistem hatası: DB (D1) bağlı değil.' }, 500);
  const b = await readBody(request);
  const mail = N(b.email).trim(), amac = b.amac === 'sifre' ? 'sifre' : 'kayit', isim = String(b.username || '').trim();
  if (!/^[^\s@:]+@[^\s@]+\.[^\s@]+$/.test(mail) || mail.length > 120) return json({ error: 'Geçersiz e-posta formatı.' }, 400);
  if (amac === 'kayit' && !validUsername(isim)) return json({ error: 'Kullanıcı adı 3-20 karakter olmalı; yalnızca harf (a-z), rakam, _ ve . kullanılabilir (tire ve boşluk yok).' }, 400);

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ts = await verifyTurnstile(env, b.ts, ip);
  if (ts === null) return json({ error: 'Bot koruması ayarlı değil (TURNSTILE_SECRET).' }, 503);
  if (!ts) return json({ error: 'Robot doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin.' }, 400);

  const hIp = await sha(ip), hMail = await sha(mail), gun = now().slice(0, 10), GENEL = Number(env.EPOSTA_GUNLUK_LIMIT) || 250;
  if (await limited(env, 'e-ip:' + hIp, IP_SAAT)) return json({ error: 'Bu bağlantıdan çok fazla e-posta istendi. Bir süre sonra tekrar deneyin.' }, 429);
  if (await limited(env, 'e-genel:' + gun, GENEL)) return json({ error: 'Bugünlük e-posta kotası doldu. Yarın tekrar deneyin.' }, 503);
  if (await limited(env, 'e-gun:' + hMail, ADRES_GUN)) return json({ error: 'Bu adrese bugün çok fazla kod gönderildi. Yarın tekrar deneyin.' }, 429);
  const left = await waitLeft(env, 'e-bekle:' + hMail);
  if (left) return json({ error: `Yeni kod için ${Math.ceil(left / 60)} dakika bekleyin.`, bekleme: left }, 429);

  // Sayaçlar hesap olsun olmasın aynı şekilde artar (hesap varlığı sızmaz)
  const gonderilen = await countOf(env, 'e-sayi:' + hMail);
  await bump(env, 'e-ip:' + hIp, 3600e3); await bump(env, 'e-genel:' + gun, 86400e3); await bump(env, 'e-gun:' + hMail, 86400e3); await bump(env, 'e-sayi:' + hMail, 86400e3);
  if (gonderilen + 1 >= ILK_SERBEST) await setWait(env, 'e-bekle:' + hMail, BEKLEME_MS);

  const user = await env.DB.prepare('SELECT durum FROM kullanicilar WHERE eposta = ?').bind(mail).first();
  if (amac === 'sifre') { // yanıt süresi hesap olsa da olmasa da aynı: e-posta arka planda gider
    if (user && user.durum === 'aktif') context.waitUntil?.(sendMail(env, mail, kodEpostasi({ kod: await issueCode(env, mail, 'sifre'), amac })).catch(() => {}));
    return json({ success: true });
  }
  let icerik;
  if (user) icerik = zatenKayitliEpostasi(); // adres kayıtlı: kod yok, bilgilendirme gider, istemci farkı göremez
  else {
    if (await env.DB.prepare('SELECT 1 AS x FROM kullanicilar WHERE kullanici_adi = ?').bind(isim).first()) return json({ error: 'Bu kullanıcı adı alınmış.' }, 409);
    icerik = kodEpostasi({ kod: await issueCode(env, mail, 'kayit'), amac });
  }
  try { await sendMail(env, mail, icerik); } catch { return json({ error: 'E-posta gönderilemedi. Biraz sonra tekrar deneyin.' }, 503); }
  return json({ success: true });
}
