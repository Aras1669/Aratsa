// IP başına istek denetimi: aşırı veya anormal (çok sayıda hatalı) istek gönderen IP 5 dakika engellenir.
// Sayaçlar çalışan örnekte (bellek) tutulur, engel kararı D1'e yazılır ve tüm örneklere yayılır.
import { sha, now } from './_lib.js';

const PENCERE = 60e3, MAX_ISTEK = 120, MAX_HATA = 40, ENGEL_MS = 300e3;
const sayac = new Map(), engelli = new Map(), temiz = new Map();

async function engelle(env, ip, sebep) {
  const bitis = Date.now() + ENGEL_MS;
  engelli.set(ip, bitis);
  if (engelli.size > 5000) engelli.clear();
  if (env.DB) { try { await env.DB.prepare('INSERT OR REPLACE INTO ip_engel (ip_ozeti, bitis, sebep, tarih) VALUES (?,?,?,?)').bind(await sha('ip|' + ip), new Date(bitis).toISOString(), sebep, now()).run(); } catch {} }
  return Math.ceil(ENGEL_MS / 1000);
}

// İstek gelince çağrılır: engelliyse kalan saniyeyi, değilse 0 döner (ve isteği sayar)
export async function ipGate(env, ip) {
  const t = Date.now(), b = engelli.get(ip);
  if (b && b > t) return Math.ceil((b - t) / 1000);
  if (b) engelli.delete(ip);
  if (env.DB && !(temiz.get(ip) > t)) {
    try {
      const r = await env.DB.prepare('SELECT bitis FROM ip_engel WHERE ip_ozeti = ? AND bitis > ?').bind(await sha('ip|' + ip), now()).first();
      if (r) { const ms = Date.parse(r.bitis); engelli.set(ip, ms); return Math.max(1, Math.ceil((ms - t) / 1000)); }
    } catch {}
    temiz.set(ip, t + 15000);
    if (temiz.size > 5000) temiz.clear();
  }
  let w = sayac.get(ip);
  if (!w || t - w.t0 > PENCERE) { w = { t0: t, n: 0, e: 0 }; sayac.set(ip, w); if (sayac.size > 5000) sayac.clear(); }
  if (++w.n > MAX_ISTEK) return engelle(env, ip, 'istek-fazla');
  return 0;
}

// Yanıt sonrası: hata (4xx) yağdıran IP (tarayıcı/deneme saldırısı) de engellenir
export async function ipError(env, ip, status) {
  if (status < 400 || status === 429) return;
  const w = sayac.get(ip);
  if (w && ++w.e > MAX_HATA) await engelle(env, ip, 'hata-fazla');
}
