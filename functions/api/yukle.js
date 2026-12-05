// Sunucu imzalı Cloudinary yükleme izni. Dosya adı (public_id) ve izinli biçimler sunucuda belirlenir.
import { json, readBody, getUser, now, limited, bump, scanOn, scanKind } from '../_lib.js';
const FORMATS = { image: 'jpg,jpeg,png,webp,gif,heic,heif', video: 'mp4,webm,mov' };

export async function onRequestPost({ request, env }) {
  const me = await getUser(request, env);
  if (!me) return json({ error: 'Yükleme için giriş yapmalısınız.' }, 401);
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) return json({ error: 'Cloudinary ayarları eksik.' }, 500);
  const gun = now().slice(0, 10), GENEL = Number(env.YUKLEME_GUNLUK_LIMIT) || 400;
  if (await limited(env, 'yukle:' + me.id, 30)) return json({ error: 'Çok fazla yükleme yaptınız, bir saat sonra tekrar deneyin.' }, 429);
  if (await limited(env, 'yukle-gun:' + me.id, 40)) return json({ error: 'Günlük yükleme sınırına ulaştınız.' }, 429);
  if (await limited(env, 'yukle-genel:' + gun, GENEL)) return json({ error: 'Bugünlük yükleme kotası doldu. Yarın tekrar deneyin.' }, 503);
  const tur = (await readBody(request)).tur === 'video' ? 'video' : 'image';
  const public_id = 'aratsa/' + crypto.randomUUID().replaceAll('-', '');
  const timestamp = Math.floor(Date.now() / 1000), allowed_formats = FORMATS[tur];
  const moderation = scanOn(env) ? scanKind(env) : null; // her yükleme Cloudinary'de zararlı yazılım taramasına girer, imzanın parçasıdır (istemci kaldıramaz)
  const raw = new TextEncoder().encode(`allowed_formats=${allowed_formats}${moderation ? '&moderation=' + moderation : ''}&public_id=${public_id}&timestamp=${timestamp}${env.CLOUDINARY_API_SECRET}`);
  const signature = [...new Uint8Array(await crypto.subtle.digest('SHA-1', raw))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await bump(env, 'yukle:' + me.id, 3600e3); await bump(env, 'yukle-gun:' + me.id, 86400e3); await bump(env, 'yukle-genel:' + gun, 86400e3);
  await env.DB.prepare('INSERT INTO yuklemeler (public_id, kullanici_id, tur, tarih, tarama) VALUES (?,?,?,?,?)').bind(public_id, me.id, tur, now(), moderation ? 'bekliyor' : 'atlandi').run();
  return json({ url: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${tur}/upload`, api_key: env.CLOUDINARY_API_KEY, timestamp, signature, public_id, allowed_formats, moderation });
}
