// Yükleme kapısı: dosya (1) bu kullanıcının sunucu imzalı yüklemesi olmalı, (2) boyut sınırı içinde olmalı (fotoğraf 20 MB, video 100 MB),
// (3) Cloudinary zararlı yazılım taramasından geçmiş olmalı, (4) tek sefer kullanılabilir.
// Dönüş: null = bağlanabilir, aksi halde istemciye gidecek Response (202 = tarama sürüyor, tekrar sorun)
import { json, now, scanOn } from './_lib.js';
import { destroy, scanStatus } from './_cloud.js';

const RE = /^https:\/\/res\.cloudinary\.com\/[\w-]+\/(image|video)\/upload\/(?:v\d+\/)?(aratsa\/[a-f0-9]{32})(?:\.\w+)?$/i;
const LIMIT = { image: 20 * 1048576, video: 100 * 1048576 };

async function reddet(env, id, tur, url, username, durum, sebep) {
  await env.DB.batch([
    env.DB.prepare('UPDATE yuklemeler SET tarama = ?, kullanildi = 1 WHERE public_id = ?').bind(durum, id),
    env.DB.prepare('INSERT OR IGNORE INTO sikayetler (hedef_tur, hedef_id, hedef_kullanici, bildiren_id, bildiren_adi, sebep, medya_url, aciklama, tarih) VALUES (?,?,?,?,?,?,?,?,?)').bind('yukleme', id, username, 'sistem', 'sistem', sebep, String(url), null, now()),
  ]);
  try { await destroy(env, { cloud: env.CLOUDINARY_CLOUD_NAME, type: tur, id }); } catch {}
}

export async function gateUpload(env, url, userId, username) {
  const m = RE.exec(String(url));
  if (!m) return json({ error: 'Bu dosya sizin yüklemeniz değil.' }, 400);
  const tur = m[1].toLowerCase(), id = m[2];
  const row = await env.DB.prepare('SELECT tur, tarama, kullanildi FROM yuklemeler WHERE public_id = ? AND kullanici_id = ?').bind(id, userId).first();
  if (row?.tarama === 'zararli') return json({ error: 'Dosya güvenlik taramasından geçemedi.' }, 422);
  if (row?.tarama === 'buyuk') return json({ error: 'Dosya çok büyük.' }, 413);
  if (!row || row.tur !== tur || row.kullanildi) return json({ error: 'Bu dosya sizin yüklemeniz değil veya zaten kullanıldı.' }, 400);

  const bilgi = await scanStatus(env, tur, id);
  if (bilgi.durum === 'yok') return json({ error: 'Dosya bulunamadı, yeniden yükleyin.' }, 400);
  if (bilgi.durum === 'hata') return json({ error: 'Dosya doğrulanamadı, biraz sonra tekrar deneyin.' }, 503);
  if (bilgi.bytes > LIMIT[tur]) { // boyut sınırı istemciye güvenilmeden sunucuda da uygulanır
    await reddet(env, id, tur, url, username, 'buyuk', 'Boyut sınırı aşıldı: ' + bilgi.bytes + ' bayt');
    return json({ error: tur === 'video' ? 'Video en fazla 100 MB olabilir.' : 'Fotoğraf en fazla 20 MB olabilir.' }, 413);
  }
  let sonuc = 'atlandi';
  if (scanOn(env)) {
    if (bilgi.durum === 'bekliyor') return json({ taraniyor: true }, 202);
    if (bilgi.durum === 'zararli') {
      await reddet(env, id, tur, url, username, 'zararli', 'Zararlı yazılım taraması: reddedildi');
      return json({ error: 'Dosya güvenlik taramasından geçemedi ve silindi.' }, 422);
    }
    if (bilgi.durum !== 'temiz') return json({ error: 'Güvenlik taraması doğrulanamadı. Cloudinary Perception Point eklentisinin etkin olduğundan emin olun.' }, 503);
    sonuc = 'temiz';
  }
  const r = await env.DB.prepare('UPDATE yuklemeler SET kullanildi = 1, tarama = ? WHERE public_id = ? AND kullanici_id = ? AND kullanildi = 0').bind(sonuc, id, userId).run();
  return r.meta.changes === 1 ? null : json({ error: 'Bu dosya zaten kullanıldı.' }, 400);
}
