// Cloudinary + D1 temizliği: süresi dolan gönderi ve hikayeleri kalıcı siler (önce Cloudinary dosyası, sonra veritabanı satırları).
import { ago, now } from './_lib.js';

export function parseCloudinary(url) {
  const m = String(url || '').match(/^https:\/\/res\.cloudinary\.com\/([^/]+)\/(image|video|raw)\/upload\/(?:v\d+\/)?(.+?)(?:\.[A-Za-z0-9]+)?$/);
  return m ? { cloud: m[1], type: m[2], id: decodeURIComponent(m[3]) } : null;
}

export async function destroy(env, { cloud, type, id }) {
  const ts = Math.floor(Date.now() / 1000);
  const raw = new TextEncoder().encode(`public_id=${id}&timestamp=${ts}${env.CLOUDINARY_API_SECRET}`);
  const sig = [...new Uint8Array(await crypto.subtle.digest('SHA-1', raw))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const fd = new FormData();
  fd.append('public_id', id); fd.append('timestamp', ts); fd.append('api_key', env.CLOUDINARY_API_KEY); fd.append('signature', sig);
  const r = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/${type}/destroy`, { method: 'POST', body: fd });
  const j = await r.json().catch(() => ({}));
  return r.ok && (j.result === 'ok' || j.result === 'not found');
}

// Cloudinary'deki dosyanın tarama durumu ve boyutu: { durum: temiz|zararli|bekliyor|yok|hata|bilinmiyor, bytes }
export async function scanStatus(env, type, id) {
  try {
    const r = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/resources/${type}/upload/${id}`, { headers: { Authorization: 'Basic ' + btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`) } });
    if (r.status === 404) return { durum: 'yok', bytes: 0 };
    if (!r.ok) return { durum: 'hata', bytes: 0 };
    const d = await r.json(), kind = env.MALWARE_KIND || 'perception_point';
    const m = (d.moderation || []).find((x) => x.kind === kind);
    return { durum: m?.status === 'approved' ? 'temiz' : m?.status === 'rejected' ? 'zararli' : m?.status === 'pending' ? 'bekliyor' : 'bilinmiyor', bytes: Number(d.bytes) || 0 };
  } catch { return { durum: 'hata', bytes: 0 }; }
}

// true: dosya artık yok (veya başka bir içerik kullanıyor) ve satır silinebilir
async function dropMedia(env, url, selfId) {
  const job = parseCloudinary(url);
  if (!job) return true;
  const used = await env.DB.prepare('SELECT 1 AS x FROM gonderiler WHERE medya_url = ?1 AND id != ?2 AND silinme_istegi IS NULL UNION ALL SELECT 1 FROM hikayeler WHERE medya_url = ?1 AND id != ?2 AND bitis > ?3').bind(url, selfId, now()).first();
  if (used) return true;
  const ok = !!(env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET && (await destroy(env, job)));
  if (ok) await env.DB.prepare('DELETE FROM yuklemeler WHERE public_id = ?').bind(job.id).run();
  return ok;
}

export async function temizle(env) {
  if (!env.DB) return 0;
  const db = env.DB;
  let n = 0;
  const posts = (await db.prepare('SELECT id, medya_url FROM gonderiler WHERE silinme_istegi IS NOT NULL AND silinme_istegi <= ? LIMIT 5').bind(ago(864e5)).all()).results;
  for (const p of posts) {
    if (!(await dropMedia(env, p.medya_url, p.id))) continue; // Cloudinary silinemezse satır kalır, sonraki turda tekrar denenir
    await db.batch([db.prepare('DELETE FROM begeniler WHERE gonderi_id = ?').bind(p.id), db.prepare('DELETE FROM yorumlar WHERE gonderi_id = ?').bind(p.id), db.prepare('DELETE FROM gonderiler WHERE id = ?').bind(p.id)]);
    n++;
  }
  const stories = (await db.prepare('SELECT id, medya_url FROM hikayeler WHERE bitis <= ? LIMIT 5').bind(now()).all()).results;
  for (const s of stories) {
    if (!(await dropMedia(env, s.medya_url, s.id))) continue;
    await db.batch([db.prepare('DELETE FROM hikaye_goruntuleme WHERE hikaye_id = ?').bind(s.id), db.prepare('DELETE FROM hikaye_yorumlari WHERE hikaye_id = ?').bind(s.id), db.prepare("DELETE FROM bildirimler WHERE tur = 'hikaye_izleme' AND hedef_id = ?").bind(s.id), db.prepare('DELETE FROM hikayeler WHERE id = ?').bind(s.id)]);
    n++;
  }
  // Gönderiye hiç bağlanmamış imzalı yüklemeler 24 saat sonra Cloudinary'den silinir
  const orphans = (await db.prepare('SELECT public_id, tur FROM yuklemeler WHERE kullanildi = 0 AND tarih <= ? LIMIT 3').bind(ago(864e5)).all()).results;
  for (const o of orphans) {
    if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET && (await destroy(env, { cloud: env.CLOUDINARY_CLOUD_NAME, type: o.tur, id: o.public_id }))) {
      await db.prepare('DELETE FROM yuklemeler WHERE public_id = ?').bind(o.public_id).run();
      n++;
    }
  }
  return n;
}
