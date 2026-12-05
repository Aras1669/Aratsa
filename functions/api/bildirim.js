// Etkinlikler: ilk kez mesaj atanlar, takip edenler, hikaye izleyenler ve hikaye yorumları. ?ozet=1 yalnızca sayıları verir (rozetler için).
import { json, readBody, getUser, N } from '../_lib.js';

export async function onRequest({ request, env }) {
  const me = await getUser(request, env);
  if (!me) return json({ error: 'Giriş yapmalısınız.' }, 401);
  const db = env.DB, mine = N(me.username);
  if (request.method === 'POST') {
    if ((await readBody(request)).action !== 'oku') return json({ error: 'Geçersiz işlem.' }, 400);
    await db.prepare('UPDATE bildirimler SET okundu = 1 WHERE alici = ? AND okundu = 0').bind(mine).run();
    return json({ success: true });
  }
  const [c, items] = (await db.batch([
    db.prepare('SELECT (SELECT COUNT(*) FROM bildirimler WHERE alici = ?1 AND okundu = 0) AS bildirim, (SELECT COUNT(*) FROM mesajlar WHERE alici = ?1 AND okundu = 0 AND silindi = 0) AS dm').bind(mine),
    db.prepare('SELECT id, tur, kaynak, hedef_id, metin, tarih, okundu FROM bildirimler WHERE alici = ? ORDER BY tarih DESC LIMIT 50').bind(mine),
  ])).map((r) => r.results);
  if (new URL(request.url).searchParams.get('ozet')) return json({ unread: c[0].bildirim, dm_unread: c[0].dm });
  return json({ unread: c[0].bildirim, dm_unread: c[0].dm, items: items.map((x) => ({ id: x.id, type: x.tur, from: x.kaynak, target: x.hedef_id, text: x.metin, t: x.tarih, read: !!x.okundu })) });
}
