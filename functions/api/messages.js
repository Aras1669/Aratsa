// Mesajlar: düz metin. sohbet = "a - b" (kullanıcı adları, küçük harf, alfabetik).
// GET: liste | ?with=ad (sohbet, okundu işaretlenir) | ?q=metin (kullanıcı ve mesaj arama). POST: gönder. PATCH: düzenle (2 saat). DELETE: sil.
import { json, readBody, getUser, N, now, limited, bump, isName, isUUID, cleanText } from '../_lib.js';

const DUZENLEME_MS = 2 * 3600e3;
const likeKac = (s) => s.replace(/[!%_]/g, '!$&');

export async function onRequest({ request, env }) {
  const me = await getUser(request, env);
  if (!me) return json({ error: 'Giriş yapmalısınız.' }, 401);
  const db = env.DB, mine = N(me.username), url = new URL(request.url);

  if (request.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 40);
    const peer = N(url.searchParams.get('with')).slice(0, 40);
    if (q) {
      if (await limited(env, 'dmara:' + me.id, 40)) return json({ error: 'Çok hızlı arama yapıyorsunuz.' }, 429);
      await bump(env, 'dmara:' + me.id, 60e3);
      const like = '%' + likeKac(q) + '%';
      const [u, m] = (await db.batch([
        db.prepare("SELECT kullanici_adi FROM kullanicilar WHERE durum = 'aktif' AND kullanici_adi LIKE ?1 ESCAPE '!' AND kullanici_adi != ?2 ORDER BY kullanici_adi LIMIT 8").bind(like, me.username),
        db.prepare("SELECT id, gonderen, alici, metin, tarih FROM mesajlar WHERE (gonderen = ?1 OR alici = ?1) AND silindi = 0 AND metin LIKE ?2 ESCAPE '!' ORDER BY tarih DESC, rowid DESC LIMIT 30").bind(mine, like),
      ])).map((r) => r.results);
      return json({ users: u.map((x) => x.kullanici_adi.toLowerCase()), messages: m.map((x) => ({ id: x.id, with: x.gonderen === mine ? x.alici : x.gonderen, from_me: x.gonderen === mine, text: String(x.metin).slice(0, 160), t: x.tarih })) });
    }
    if (peer) {
      if (!isName(peer)) return json({ msgs: [] });
      const sohbet = [mine, peer].sort().join(' - ');
      const [, r] = await db.batch([
        db.prepare('UPDATE mesajlar SET okundu = 1 WHERE sohbet = ? AND alici = ? AND okundu = 0').bind(sohbet, mine),
        db.prepare('SELECT id, gonderen, metin, tarih, duzenlendi, silindi FROM (SELECT rowid AS rid, * FROM mesajlar WHERE sohbet = ? ORDER BY tarih DESC, rowid DESC LIMIT 300) ORDER BY tarih, rid').bind(sohbet),
      ]);
      const sinir = Date.now() - DUZENLEME_MS;
      return json({ msgs: r.results.map((m) => ({ id: m.id, from: m.gonderen, text: m.silindi ? '' : m.metin, t: m.tarih, edited: !!m.duzenlendi, deleted: !!m.silindi, can_edit: m.gonderen === mine && !m.silindi && Date.parse(m.tarih) > sinir })) });
    }
    const { results } = await db.prepare('SELECT m.gonderen, m.alici, m.metin, m.silindi, m.tarih, (SELECT COUNT(*) FROM mesajlar x WHERE x.sohbet = m.sohbet AND x.alici = ?1 AND x.okundu = 0 AND x.silindi = 0) AS okunmamis FROM mesajlar m WHERE m.id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY sohbet ORDER BY tarih DESC, rowid DESC) AS sira FROM mesajlar WHERE gonderen = ?1 OR alici = ?1) WHERE sira = 1) ORDER BY m.tarih DESC, m.rowid DESC LIMIT 100').bind(mine).all();
    return json({ conversations: results.map((m) => ({ with: m.gonderen === mine ? m.alici : m.gonderen, last_at: m.tarih, preview: m.silindi ? 'Bu mesaj silindi' : String(m.metin).slice(0, 80), from_me: m.gonderen === mine, unread: m.okunmamis })) });
  }

  if (!['POST', 'PATCH', 'DELETE'].includes(request.method)) return json({ error: 'Desteklenmeyen yöntem.' }, 405);
  if (await limited(env, 'mesaj:' + me.id, 30)) return json({ error: 'Çok hızlı mesaj gönderiyorsunuz, biraz bekleyin.' }, 429);

  if (request.method === 'POST') {
    const { to, text } = await readBody(request);
    const t = cleanText(text, 1000, true), peer = N(to).slice(0, 40);
    if (!isName(peer) || peer === mine || !t) return json({ error: 'Geçersiz mesaj.' }, 400);
    if (!(await db.prepare("SELECT 1 AS x FROM kullanicilar WHERE kullanici_adi = ? AND durum = 'aktif'").bind(peer).first())) return json({ error: 'Kullanıcı bulunamadı.' }, 404);
    await bump(env, 'mesaj:' + me.id, 60e3);
    const sohbet = [mine, peer].sort().join(' - ');
    const ilk = !(await db.prepare('SELECT 1 AS x FROM mesajlar WHERE sohbet = ? LIMIT 1').bind(sohbet).first());
    const id = crypto.randomUUID(), at = now();
    await db.prepare('INSERT INTO mesajlar (id, sohbet, gonderen, alici, metin, tarih) VALUES (?,?,?,?,?,?)').bind(id, sohbet, mine, peer, t, at).run();
    if (ilk) await db.prepare('INSERT OR IGNORE INTO bildirimler (id, alici, tur, kaynak, hedef_id, metin, tarih) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(), peer, 'ilk_mesaj', mine, '', '', at).run(); // ilk kez mesaj atan etkinliklere düşer
    return json({ success: true, id, t: at });
  }

  if (request.method === 'PATCH') {
    const { id, text } = await readBody(request), t = cleanText(text, 1000, true);
    if (!isUUID(id) || !t) return json({ error: 'Geçersiz istek.' }, 400);
    const m = await db.prepare('SELECT gonderen, tarih, silindi FROM mesajlar WHERE id = ?').bind(id).first();
    if (!m || m.gonderen !== mine || m.silindi) return json({ error: 'Mesaj bulunamadı.' }, 404);
    if (Date.now() - Date.parse(m.tarih) > DUZENLEME_MS) return json({ error: 'Düzenleme süresi (2 saat) doldu.' }, 403);
    await db.prepare('UPDATE mesajlar SET metin = ?, duzenlendi = 1 WHERE id = ? AND gonderen = ? AND silindi = 0').bind(t, id, mine).run();
    return json({ success: true });
  }

  const id = url.searchParams.get('id') || '';
  if (!isUUID(id)) return json({ error: 'Geçersiz istek.' }, 400);
  const r = await db.prepare("UPDATE mesajlar SET silindi = 1, metin = '' WHERE id = ? AND gonderen = ? AND silindi = 0").bind(id, mine).run();
  return r.meta.changes ? json({ success: true }) : json({ error: 'Mesaj bulunamadı.' }, 404);
}
