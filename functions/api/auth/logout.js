import { json, sha, readCookie, COOKIE, clearCookie } from '../../_lib.js';

export async function onRequestPost({ request, env }) {
  const t = readCookie(request, COOKIE);
  if (t.length >= 40 && env.DB) await env.DB.prepare('DELETE FROM oturumlar WHERE token_ozeti = ?').bind(await sha(t)).run();
  return json({ success: true }, 200, { 'Set-Cookie': clearCookie() });
}
