// Hikaye etkileşimleri: izle (izleyen kaydı), yorum (hikaye sahibine), izleyenler/yorumlar (yalnızca sahip), yorum_sil (yazar veya sahip).
import { json, readBody, getUser, N, now, limited, bump, isStoryId, isUUID, cleanText } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const me = await getUser(request, env);
  if (!me) return json({ error: 'Giriş yapmalısınız.' }, 401);
  if (await limited(env, 'hik:' + me.id, 120)) return json({ error: 'Çok hızlı işlem yapıyorsunuz.' }, 429);
  await bump(env, 'hik:' + me.id, 60e3);
  const b = await readBody(request), db = env.DB, mine = N(me.username);
  if (!isStoryId(b.id)) return json({ error: 'Geçersiz hikaye.' }, 400);
  const s = await db.prepare('SELECT id, kullanici_id, kullanici_adi FROM hikayeler WHERE id = ? AND bitis > ?').bind(b.id, now()).first();
  if (!s) return json({ error: 'Hikaye bulunamadı veya süresi doldu.' }, 404);
  const sahip = s.kullanici_id === me.id, sahipAd = N(s.kullanici_adi);
  const bildir = (tur, hedef, metin) => db.prepare('INSERT OR IGNORE INTO bildirimler (id, alici, tur, kaynak, hedef_id, metin, tarih) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(), sahipAd, tur, mine, hedef, metin, now()).run();

  if (b.action === 'izle') {
    if (sahip) return json({ success: true });
    const r = await db.prepare('INSERT OR IGNORE INTO hikaye_goruntuleme (hikaye_id, izleyen, izleyen_adi, tarih) VALUES (?,?,?,?)').bind(s.id, mine, me.username, now()).run();
    if (r.meta.changes === 1) await bildir('hikaye_izleme', s.id, '');
    return json({ success: true });
  }
  if (b.action === 'yorum') {
    if (sahip) return json({ error: 'Kendi hikayene yorum yapamazsın.' }, 400);
    const t = cleanText(b.text, 300);
    if (!t) return json({ error: 'Yorum boş olamaz.' }, 400);
    if (await limited(env, 'hikyorum:' + me.id, 10)) return json({ error: 'Çok hızlı yorum yazıyorsunuz.' }, 429);
    await bump(env, 'hikyorum:' + me.id, 60e3);
    const cid = crypto.randomUUID();
    await db.prepare('INSERT INTO hikaye_yorumlari (id, hikaye_id, kullanici_id, kullanici_adi, metin, tarih) VALUES (?,?,?,?,?,?)').bind(cid, s.id, me.id, me.username, t, now()).run();
    await bildir('hikaye_yorum', cid, t.slice(0, 80));
    return json({ success: true });
  }
  if (b.action === 'yorum_sil') {
    if (!isUUID(b.cid)) return json({ error: 'Geçersiz yorum.' }, 400);
    const r = await db.prepare('DELETE FROM hikaye_yorumlari WHERE id = ?1 AND hikaye_id = ?2 AND (kullanici_id = ?3 OR ?4 = 1)').bind(b.cid, s.id, me.id, sahip ? 1 : 0).run();
    return r.meta.changes ? json({ success: true }) : json({ error: 'Yorum bulunamadı.' }, 404);
  }
  if (!sahip) return json({ error: 'Bu bilgi yalnızca hikaye sahibine açıktır.' }, 403);
  if (b.action === 'izleyenler') {
    const { results } = await db.prepare('SELECT izleyen_adi, tarih FROM hikaye_goruntuleme WHERE hikaye_id = ? ORDER BY tarih DESC LIMIT 200').bind(s.id).all();
    return json({ viewers: results.map((x) => ({ username: x.izleyen_adi, t: x.tarih })) });
  }
  if (b.action === 'yorumlar') {
    const { results } = await db.prepare('SELECT id, kullanici_adi, metin, tarih FROM hikaye_yorumlari WHERE hikaye_id = ? ORDER BY tarih DESC LIMIT 100').bind(s.id).all();
    return json({ comments: results.map((x) => ({ id: x.id, username: x.kullanici_adi, text: x.metin, t: x.tarih })) });
  }
  return json({ error: 'Geçersiz işlem.' }, 400);
}
