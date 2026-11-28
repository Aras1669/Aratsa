// Oturum çerezi geçerliyse kullanıcıyı döndürür (tarayıcı localStorage'ı doğrulamak için).
import { json, getUser } from '../../_lib.js';

export async function onRequestGet({ request, env }) {
  const u = await getUser(request, env);
  if (!u) return json({ error: 'Oturum yok.' }, 401);
  return json({ user: { id: u.id, username: u.username, isim: u.username, email: u.email, mail: u.email } });
}
