# Aratsa

Cloudflare Pages + Functions + D1. Alan adı: aratsa.pages.dev

## Kurulum
1. D1 veritabanı oluşturun (ad: aratsa-db). Konsol sekmesinde `schema.sql` içeriğini çalıştırın. Boş veritabanına kurun, DROP satırları eski tabloları siler.
2. Pages > Settings > Bindings: D1 database, değişken adı `DB` (Production ve Preview). Sonra yeniden dağıtın.
3. Pages > Settings > Variables and secrets (secret olarak ekleyin):
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
   - `BREVO_API_KEY`, `MAIL_FROM` (Brevo'da doğruladığınız gönderen adresi)
   - `CRON_KEY` (uzun rastgele metin)
   - `TURNSTILE_SITE_KEY` (herkese açık) ve `TURNSTILE_SECRET` (gizli): Cloudflare paneli > Turnstile > Add widget, hostname `aratsa.pages.dev`
4. Brevo: hesap açın, Senders (Gönderenler) bölümünde kendi e-posta adresinizi doğrulayın, SMTP & API bölümünden API anahtarı (v3) oluşturun. Ücretsiz plan günde 300 e-posta. Alan adı gerekmez. Kod e-postaları bazen spam klasörüne düşebilir.
5. `cron-worker/` ayrı Worker olarak yayınlanır (Cron `0 * * * *`, secret `CRON_KEY` aynı değer). Süresi dolan hikaye ve silinen gönderileri saat başı temizler. Ziyaretçi geldiğinde de kontrol edilir.

## İsteğe bağlı değişkenler
| Değişken | Anlamı | Varsayılan |
|---|---|---|
| `BAKIM_MODU` | `1` ise site bakıma girer (değiştirince yeniden dağıtım gerekir) | kapalı |
| `BAKIM_ANAHTARI` | En az 16 karakter. Bakımdayken yönetici olarak girmek için `?bakim=ANAHTAR` | yok |
| `EPOSTA_GUNLUK_LIMIT` | Site genelinde günlük en fazla kaç doğrulama e-postası gideceği | 250 |
| `YUKLEME_GUNLUK_LIMIT` | Site genelinde günlük en fazla kaç yükleme imzası verileceği | 400 |
| `CLOUDINARY_SWEEP` | `off` yazılırsa Cloudinary'de sitede karşılığı olmayan dosyaları silen süpürücü kapanır | açık |

## Bakım modu
- Anında açmak (yeniden dağıtım gerekmez): D1 Konsolu'nda `UPDATE ayarlar SET deger = '1' WHERE anahtar = 'bakim'`. Kapatmak için `'0'`.
- Bakımdayken site dosyaları ve API `503` verir ve `bakim.html` gösterilir. Yalnızca saatlik temizlik çalışmaya devam eder. Sayfa açıkken bakım başlarsa kullanıcının sayfası kendiliğinden yenilenip bakım sayfasına geçer.
- Yönetici geçişi: `BAKIM_ANAHTARI` ayarlıysa `https://aratsa.pages.dev/?bakim=ANAHTAR` adresi tarayıcıya 12 saatlik bir çerez verir.
- Bakım sayfasını değiştirmek için `bakim.html` dosyasını düzenleyin. Doğrulama e-postalarının metinleri `functions/_eposta.js` dosyasındadır.

## Sınırlar ve korumalar
- Dosya boyutu: fotoğraf en fazla 20 MB, video en fazla 100 MB (sunucu da denetler). Tarayıcı fotoğrafı yaklaşık 5 MB'a, videoyu (en fazla 3 dakika) yaklaşık 10 MB'a küçültür.
- Hesap başına günde 40 yükleme imzası. Site geneli tavanlar yukarıdaki değişkenlerle ayarlanır.
- Şifre: en az 8 karakter, tek karakterin tekrarı olamaz, yaygın şifre listesinde olamaz.
- E-posta: bir adres ilk 2 kodu bekletmeden alır, 3. ve sonrası için 10 dakika beklenir. Adres başına günde en fazla 10, IP başına saatte 6 kod. Kayıtlı ve kayıtsız adreslere aynı yanıt verilir.
- IP engeli: dakikada 120'yi aşan istek veya 40'ı aşan hatalı istek, IP'yi 5 dakika engeller (D1'de `ip_engel`, IP yalnızca özet olarak tutulur).
- Etkinlik (bildirim) kayıtları 30 gün sonra silinir. Hikayeler 24 saat sonra silinir.

## Şikayetleri incelemek (D1 Konsolu)
- Bekleyenler: `SELECT id, hedef_tur, hedef_id, hedef_kullanici, bildiren_adi, sebep, medya_url, aciklama, tarih FROM sikayetler WHERE durum = 'bekliyor' ORDER BY tarih`
- Kapatmak: `UPDATE sikayetler SET durum = 'kapandi', yonetici_notu = 'not' WHERE id = 5`
- Gönderiyi kaldırmak (24 saat sonra Cloudinary'den de silinir): `UPDATE gonderiler SET silinme_istegi = '2020-01-01T00:00:00.000Z' WHERE id = 'post_...'`
- Hikayeyi kaldırmak: `UPDATE hikayeler SET bitis = '2020-01-01T00:00:00.000Z' WHERE id = 'st_...'`
- Kullanıcıyı yasaklamak: `UPDATE kullanicilar SET durum = 'yasakli' WHERE kullanici_adi = 'ad'`

## Güvenlik notları
- Oturum HttpOnly çerezdedir, JavaScript okuyamaz. Durum değiştiren isteklerde Origin kontrolü yapılır.
- Cloudinary'de eski unsigned upload preset'ini (İmages) SİLİN veya Signed yapın. Yeni yükleme sunucu imzasıyla çalışır, açık preset kalırsa herkes doğrudan yükleyebilir.
- Turnstile ayarlı değilse kod isteği 503 verir. Bilinçli kapatmak için `TURNSTILE_DISABLED=1` ekleyin (önerilmez).
- Gönderiye bağlanmayan yüklemeler 24 saat sonra Cloudinary'den silinir.
- Şifreler veritabanında Base64 olarak saklanır (bilinçli tercih). Base64 şifreleme veya özet (hash) DEĞİLDİR, veritabanını okuyan herkes şifreleri görebilir.
- Mesajlar şifrelenmez, D1'de düz metindir. Silinen mesaj "Bu mesaj silindi" izi bırakır, metni tablodan temizlenir. Mesaj düzenleme süresi 2 saattir.

## Giriş bot koruması, virüs taraması, SQL güvenliği
- Giriş, kayıt kodu ve şifre sıfırlama Turnstile ister. Turnstile ayarlı değilse bu uçlar 503 verir.
- Her yükleme Cloudinary'de zararlı yazılım taramasından geçer. Önce Cloudinary > Settings > Add-ons > Perception Point Malware Detection eklentisini Free planla etkinleştirin. Tarama sonucu gelene kadar gönderi yayınlanmaz, reddedilen dosya silinir ve sikayetler tablosuna hedef_tur = yukleme olarak düşer.
- Taramayı bilinçli kapatmak için MALWARE_SCAN_DISABLED=1 ekleyin (önerilmez). Virüs bulunan yüklemeler: `SELECT * FROM yuklemeler WHERE tarama = 'zararli'`
- Bütün SQL sorguları sabit metindir, değerler yalnızca bind ile gider. Denetim: `node tools/sql-audit.mjs functions`
