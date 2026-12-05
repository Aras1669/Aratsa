export const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', ...h } });
// Gövde yalnızca düz bir nesne olabilir. İçinde sadece metin, sayı, doğru/yanlış ve null kabul edilir (iç içe nesne ve dizi atılır).
export const readBody = async (r) => {
  try {
    const j = await r.json();
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {};
    const out = {};
    for (const [k, v] of Object.entries(j)) if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = v;
    return out;
  } catch { return {}; }
};
export const N = (s) => String(s || '').toLowerCase();
export const now = () => new Date().toISOString();
export const ago = (ms) => new Date(Date.now() - ms).toISOString();

// Şifre: istemci Base64 (pw64) yollar; sunucu Base64 olarak saklar ve karşılaştırır.
export const encodePw = (p) => btoa(String.fromCharCode(...new TextEncoder().encode(p)));
export const decodePw = (b) => { try { return new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))); } catch { return ''; } };
export const readPw64 = (b) => String(b.pw64 || (b.password ? encodePw(String(b.password)) : ''));
export const validPw64 = (s) => /^[A-Za-z0-9+/]+={0,2}$/.test(s) && s.length <= 700;
export const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const safeEq = (a, b) => { a = String(a); b = String(b); let r = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return r === 0; };
export const pub = (u) => ({ id: u.id, username: u.kullanici_adi, isim: u.kullanici_adi, email: u.eposta, mail: u.eposta });

// Oturum anahtarı veritabanında yalnızca SHA-256 özeti olarak tutulur
export async function createSession(env, userId) {
  const token = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oturumlar WHERE bitis < ?').bind(now()),
    env.DB.prepare('INSERT INTO oturumlar (token_ozeti, kullanici_id, bitis) VALUES (?,?,?)').bind(await sha(token), userId, new Date(Date.now() + 2592e6).toISOString()),
  ]);
  return token;
}
export async function getUser(request, env) {
  const t = readCookie(request, COOKIE);
  if (t.length < 40 || !env.DB) return null;
  return env.DB.prepare('SELECT k.id AS id, k.kullanici_adi AS username, k.eposta AS email FROM oturumlar o JOIN kullanicilar k ON k.id = o.kullanici_id WHERE o.token_ozeti = ? AND o.bitis > ? AND k.durum = \'aktif\'').bind(await sha(t), now()).first();
}

// Hız sınırı: limited() dolu mu bakar, bump() sayacı artırır (süre dolunca sıfırlanır)
export async function limited(env, key, max) {
  const r = await env.DB.prepare('SELECT sayi FROM deneme_sayaci WHERE anahtar = ? AND bitis > ?').bind(key, now()).first();
  return (r?.sayi || 0) >= max;
}
export const bump = (env, key, ttlMs) => env.DB.prepare('INSERT INTO deneme_sayaci (anahtar, sayi, bitis) VALUES (?1, 1, ?2) ON CONFLICT(anahtar) DO UPDATE SET sayi = CASE WHEN bitis > ?3 THEN sayi + 1 ELSE 1 END, bitis = CASE WHEN bitis > ?3 THEN bitis ELSE ?2 END').bind(key, new Date(Date.now() + ttlMs).toISOString(), now()).run();

export const validUsername = (s) => /^(?!\.)(?!.*\.\.)(?!.*\.$)[A-Za-z0-9_.]{3,20}$/.test(s) && !['admin', 'aratsa', 'root', 'support', 'destek', 'moderator', 'system', 'null'].includes(String(s).toLowerCase());
// Medya yalnızca kendi Cloudinary hesabımızdan (CLOUDINARY_CLOUD_NAME tanımlıysa o hesaptan) kabul edilir
export const mediaOk = (env, url) => {
  const m = /^https:\/\/res\.cloudinary\.com\/([\w-]+)\/(image|video)\/upload\/[^\s"'<>]{1,800}$/i.exec(String(url));
  return !!m && (!env.CLOUDINARY_CLOUD_NAME || m[1] === env.CLOUDINARY_CLOUD_NAME);
};

// Oturum yalnızca HttpOnly + Secure + SameSite=Strict çerezde taşınır (JavaScript okuyamaz, başka site gönderemez)
export const COOKIE = '__Host-aratsa_s';
export const readCookie = (request, name) => { for (const p of (request.headers.get('Cookie') || '').split(';')) { const i = p.indexOf('='); if (i > 0 && p.slice(0, i).trim() === name) return p.slice(i + 1).trim(); } return ''; };
export const sessionCookie = (token) => `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000`;
export const clearCookie = () => `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;

// Cloudflare Turnstile. null = ayarsız, true/false = sonuç. TURNSTILE_DISABLED=1 bilinçli kapatmadır.
export async function verifyTurnstile(env, token, ip) {
  if (env.TURNSTILE_DISABLED === '1') return true;
  if (!env.TURNSTILE_SECRET) return null;
  if (!token || String(token).length > 2048) return false;
  const fd = new FormData();
  fd.append('secret', env.TURNSTILE_SECRET); fd.append('response', String(token)); if (ip) fd.append('remoteip', ip);
  try { return !!(await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: fd })).json()).success; } catch { return false; }
}


// Giriş doğrulama (izinli liste): kimlikler ve adlar yalnızca beklenen biçimde kabul edilir. SQL'e her zaman bind ile gider.
export const isPostId = (s) => typeof s === 'string' && /^post_[a-f0-9]{14}$/.test(s);
export const isStoryId = (s) => typeof s === 'string' && /^st_[a-f0-9]{14}$/.test(s);
export const isName = (s) => typeof s === 'string' && /^[A-Za-z0-9_.]{1,40}$/.test(s);
// Zararlı yazılım taraması her yüklemede açıktır. Yalnızca MALWARE_SCAN_DISABLED=1 ile bilinçli kapatılır.
export const scanOn = (env) => env.MALWARE_SCAN_DISABLED !== '1';
export const scanKind = (env) => env.MALWARE_KIND || 'perception_point';

// Tek kaynak: güvenlik başlıkları (CSP). _headers dosyası bununla aynı tutulur.
export const CSP = "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; font-src 'self' data: https://cdnjs.cloudflare.com; img-src 'self' data: blob: https://res.cloudinary.com; media-src 'self' blob: https://res.cloudinary.com; connect-src 'self' https://api.cloudinary.com https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

// Kullanıcı metni: kontrol karakterleri, yazı yönünü bozan (sağdan sola) ve görünmez karakterler atılır. Emoji bileşik karakterleri (ZWJ) korunur.
// Yalnızca metin/sayı/mantıksal değerler metne çevrilir; nesne ve dizi gibi her şey boş metin olur (String(nesne) hata fırlatabilir).
const asText = (s) => typeof s === 'string' ? s : (typeof s === 'number' || typeof s === 'boolean') ? String(s) : '';
export const cleanText = (s, max, multiline = false) => asText(s).normalize('NFC')
  .replace(multiline ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, '')
  .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '').trim().slice(0, max);
export const isUUID = (s) => typeof s === 'string' && /^[0-9a-f-]{36}$/.test(s);

// Sayaç yardımcıları (deneme_sayaci tablosu)
export async function countOf(env, key) { const r = await env.DB.prepare('SELECT sayi FROM deneme_sayaci WHERE anahtar = ? AND bitis > ?').bind(key, now()).first(); return r?.sayi || 0; }
export async function waitLeft(env, key) { const r = await env.DB.prepare('SELECT bitis FROM deneme_sayaci WHERE anahtar = ? AND bitis > ?').bind(key, now()).first(); return r ? Math.max(1, Math.ceil((Date.parse(r.bitis) - Date.now()) / 1000)) : 0; }
export const setWait = (env, key, ms) => env.DB.prepare('INSERT OR REPLACE INTO deneme_sayaci (anahtar, sayi, bitis) VALUES (?,1,?)').bind(key, new Date(Date.now() + ms).toISOString()).run();

// Şifre kuralı: en az 8 karakter, tek karakterden oluşmamalı ve en yaygın şifrelerden biri olmamalı (parola püskürtmeyi zorlaştırır)
const ZAYIF = new Set(['12345678', '123456789', '1234567890', 'password', 'password1', 'qwerty123', 'qwertyui', '11111111', '00000000', 'iloveyou', 'sifre123', 'sifre1234', 'sifresifre', 'aratsa123', '12341234', 'abcd1234', '1q2w3e4r', 'asdfghjk', '987654321', 'passw0rd', 'admin123', 'letmein1', 'welcome1', 'parola123', '123123123', 'qazwsx123', 'qwertyuiop', 'asdfasdf', 'aaaaaaaa']);
export const zayifSifre = (p) => String(p).length < 8 || /^(.)\1+$/.test(p) || ZAYIF.has(String(p).toLowerCase());
export const SIFRE_HATA = 'Şifre en az 8 karakter olmalı ve çok yaygın bir şifre (örn. 12345678) olmamalı.';
