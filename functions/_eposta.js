// ============================================================================
//  E-POSTA İÇERİKLERİ  -  BU DOSYAYI İSTEDİĞİNİZ GİBİ DÜZENLEYEBİLİRSİNİZ
// ============================================================================
//  Her işlev { konu, html, metin } döndürür:
//    konu  : e-postanın başlığı
//    html  : görünen tasarım. E-posta programları <style> ve dış dosyaları kısıtlar, bu yüzden style="..." (satır içi stil) kullanın.
//    metin : HTML göstermeyen programlar için düz yazı sürümü (spam filtreleri için de iyidir, boş bırakmayın)
//
//  KULLANABİLECEĞİNİZ DEĞERLER
//    kod            : 6 haneli doğrulama kodu (yalnızca rakam)
//    SITE_ADI       : sitenin adı
//    SITE_ADRESI    : sitenin adresi
//    GECERLILIK_DK  : kodun geçerlilik süresi (dakika)
//
//  GÜVENLİK KURALI: Kullanıcıdan gelen bir metni HTML'in içine koyarsanız mutlaka esc(...) ile geçirin.
//  (kod yalnızca rakamdır, esc gerekmez.)
// ============================================================================

export const SITE_ADI = 'Aratsa';
export const SITE_ADRESI = 'https://aratsa.pages.dev';
export const GECERLILIK_DK = 10;

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 1) Doğrulama kodu e-postası. amac: 'kayit' (hesap oluşturma) veya 'sifre' (şifre sıfırlama)
export function kodEpostasi({ kod, amac }) {
  const baslik = amac === 'sifre' ? 'Şifre sıfırlama kodunuz' : 'Hesap doğrulama kodunuz';
  return {
    konu: `${SITE_ADI}: ${baslik} ${kod}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #dbdbdb;border-radius:12px">
  <h2 style="margin:0 0 12px">${SITE_ADI}</h2>
  <p>${baslik}:</p>
  <p style="font-size:32px;letter-spacing:6px;font-weight:bold;margin:16px 0">${kod}</p>
  <p>Bu kod ${GECERLILIK_DK} dakika geçerlidir. İsteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz.</p>
  <p style="color:#8e8e8e;font-size:12px">${SITE_ADRESI}</p>
</div>`,
    metin: `${SITE_ADI}\n\n${baslik}: ${kod}\n\nBu kod ${GECERLILIK_DK} dakika geçerlidir. İsteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz.\n${SITE_ADRESI}`,
  };
}

// 2) Kayıt sırasında girilen e-posta zaten kayıtlıysa gönderilen bilgilendirme (kod içermez)
export function zatenKayitliEpostasi() {
  return {
    konu: `${SITE_ADI}: Bu e-posta ile zaten bir hesabınız var`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #dbdbdb;border-radius:12px">
  <h2 style="margin:0 0 12px">${SITE_ADI}</h2>
  <p>Bu e-posta adresiyle yeni hesap açılmak istendi, ancak adresiniz zaten kayıtlı.</p>
  <p>Giriş yapabilir, şifrenizi unuttuysanız "Şifremi unuttum" bağlantısını kullanabilirsiniz. İsteği siz yapmadıysanız bu e-postayı yok sayın.</p>
  <p style="color:#8e8e8e;font-size:12px">${SITE_ADRESI}</p>
</div>`,
    metin: `${SITE_ADI}\n\nBu e-posta adresiyle yeni hesap açılmak istendi, ancak adresiniz zaten kayıtlı.\nGiriş yapabilir veya "Şifremi unuttum" bağlantısını kullanabilirsiniz. İsteği siz yapmadıysanız yok sayın.\n${SITE_ADRESI}`,
  };
}
