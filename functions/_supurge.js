// Cloudinary süpürücüsü: "aratsa/" klasöründe olup sitede karşılığı kalmamış, 24 saati geçmiş dosyaları siler (yer kaplamasın).
// Yalnızca saatlik zamanlayıcıdan çağrılır. Kapatmak için CLOUDINARY_SWEEP=off.
import { parseCloudinary } from './_cloud.js';
import { ago } from './_lib.js';

export async function cloudinarySupurge(env) {
  if (!env.DB || !env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET || env.CLOUDINARY_SWEEP === 'off') return 0;
  const db = env.DB;
  const rows = (await db.prepare('SELECT medya_url AS u FROM gonderiler UNION ALL SELECT medya_url AS u FROM hikayeler').all()).results;
  if (rows.length > 20000) return 0; // güvenlik: beklenmedik büyüklükte veride toplu silme yapma
  const kullanilan = new Set(rows.map((r) => parseCloudinary(r.u)?.id).filter(Boolean));
  (await db.prepare('SELECT public_id FROM yuklemeler WHERE tarih > ?').bind(ago(864e5)).all()).results.forEach((r) => kullanilan.add(r.public_id)); // yeni yüklemeler henüz bağlanmamış olabilir
  const base = `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/resources`;
  const auth = { Authorization: 'Basic ' + btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`) };
  const esik = Date.now() - 864e5;
  let silinen = 0;
  for (const tur of ['image', 'video']) {
    const silinecek = [];
    let imlec = '';
    for (let sayfa = 0; sayfa < 5; sayfa++) {
      const r = await fetch(`${base}/${tur}/upload?prefix=aratsa/&max_results=500${imlec ? '&next_cursor=' + encodeURIComponent(imlec) : ''}`, { headers: auth });
      if (!r.ok) break;
      const d = await r.json();
      for (const x of d.resources || []) if (!kullanilan.has(x.public_id) && Date.parse(x.created_at) < esik) silinecek.push(x.public_id);
      imlec = d.next_cursor || '';
      if (!imlec) break;
    }
    for (let i = 0; i < silinecek.length && i < 200; i += 100) {
      const ids = silinecek.slice(i, i + 100);
      const r = await fetch(`${base}/${tur}/upload?${ids.map((id) => 'public_ids[]=' + encodeURIComponent(id)).join('&')}`, { method: 'DELETE', headers: auth });
      if (!r.ok) continue;
      silinen += ids.length;
      for (let j = 0; j < ids.length; j += 40) await db.batch(ids.slice(j, j + 40).map((id) => db.prepare('DELETE FROM yuklemeler WHERE public_id = ?').bind(id)));
    }
  }
  return silinen;
}
