// Herkese açık ayar: Turnstile site anahtarı (gizli değildir).
import { json } from '../_lib.js';

export async function onRequestGet({ env }) {
  return json({ turnstile: env.TURNSTILE_SITE_KEY || null }, 200, { 'Cache-Control': 'public, max-age=300' });
}
