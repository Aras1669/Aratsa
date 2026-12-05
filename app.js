/* Bakım modu: sayfa açıkken siteye bakım açılırsa API 503 + {bakim:true} döner; sayfayı yenileyip bakım sayfasını göster (bir kez). */
(() => {
  const orj = window.fetch.bind(window);
  window.fetch = async (...a) => {
    const r = await orj(...a);
    try {
      const url = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '';
      if (r.status === 503 && url.startsWith('/api/') && !window.__bakim) r.clone().json().then(d => { if (d && d.bakim && !window.__bakim) { window.__bakim = true; location.reload(); } }).catch(() => {});
    } catch {}
    return r;
  };
})();
/* CSP uyumlu olay yönlendirici: data-on-* özniteliklerindeki çağrıları eval kullanmadan çalıştırır. */
(() => {
  const split = (s, ch) => { const out = []; let cur = '', q = null; for (const c of s) { if (q) { cur += c; if (c === q) q = null; } else if (c === "'" || c === '"') { q = c; cur += c; } else if (c === ch) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map(x => x.trim()).filter(Boolean); };
  const arg = (a, el, ev) => {
    if (/^'.*'$|^".*"$/s.test(a)) return a.slice(1, -1);
    if (a === 'this') return el; if (a === 'event') return ev;
    if (a === 'true') return true; if (a === 'false') return false; if (a === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(a)) return Number(a);
    const m = /^this\.(value|dataset\.\w+)$/.exec(a);
    return m ? (m[1] === 'value' ? el.value : el.dataset[m[1].slice(8)]) : undefined;
  };
  const run = (code, el, ev) => {
    for (const st of split(code, ';')) {
      const m = /^([\w.$]+)\((.*)\)$/s.exec(st);
      if (!m) continue;
      const args = split(m[2], ',').map(a => arg(a, el, ev));
      if (m[1] === 'event.preventDefault') ev.preventDefault();
      else if (m[1] === 'event.stopPropagation') ev.stopPropagation();
      else if (typeof window[m[1]] === 'function') window[m[1]].apply(el, args);
    }
  };
  for (const t of ['click', 'submit', 'input', 'change']) {
    const sel = `[data-on-${t}]`;
    document.addEventListener(t, ev => {
      let el = ev.target.closest?.(sel);
      while (el) {
        if (t === 'click' && el.tagName === 'A') ev.preventDefault();
        run(el.getAttribute(`data-on-${t}`), el, ev);
        if (ev.cancelBubble) break;
        el = el.parentElement?.closest(sel);
      }
    });
  }
  // Bozuk görsel: bir kez yedek görsele geç (satır içi onerror yerine)
  document.addEventListener('error', e => { const i = e.target; if (i?.tagName === 'IMG' && !i.dataset.fb) { i.dataset.fb = '1'; i.src = 'icon-512.png'; } }, true);
})();

/**
 * ARATSA - CLOUDFLARE WORKERS KV & CLOUDINARY FULL-STACK ENTEGRASYONU
 */

// 1. AYARLAR
const CONFIG = {
  // Cloudinary: Medya Depolama
  CLOUDINARY_CLOUD_NAME: 'yrvpqiet', 
  
  // Giriş yapmadan görülebilecek maksimum gönderi sınırı
  GUEST_POST_LIMIT: 2
};

// Uygulama Durumu
let currentUser = null;
let currentAuthTab = 'login';
let selectedFile = null;
let posts = [];
let currentActivePostId = null;

// E-posta Onay Durumu (Geçici Bellek)
let pendingRegistration = null;

// Sayfa Yüklendiğinde
document.addEventListener('DOMContentLoaded', () => {
  checkUserSession();
  loadPostsFromCloud();
  initGuestScrollObserver();
});

/* =========================================================
   2. KİMLİK DOĞRULAMA & CLOUDFLARE API ENTEGRASYONU
   ========================================================= */

function checkUserSession() {
  try {
    const saved = localStorage.getItem('aratsa_current_user');
    if (saved) {
      currentUser = JSON.parse(saved);
    }
  } catch (e) {
    currentUser = null;
  }
  updateUIForUser();
  verifySession();
}

function updateUIForUser() {
  const profileText = document.getElementById('nav-profile-text');
  const sidebarSection = document.getElementById('sidebar-user-section');
  const sidebarAccountBox = document.getElementById('sidebar-account-box');

  if (currentUser) {
    const email = currentUser.email || JSON.parse(localStorage.getItem("aratsa_current_user")).mail;
    const username = currentUser.username || JSON.parse(localStorage.getItem("aratsa_current_user")).isim;

    if (profileText) profileText.textContent = username;

    if (sidebarSection) {
      sidebarSection.innerHTML = `
        <div class="logged-in-badge">
          <span class="logged-in-email"><i class="fa-solid fa-circle-user"></i>${" "+username}</span>
        </div>
      `;
    }

    if (sidebarAccountBox) {
      sidebarAccountBox.innerHTML = `
        <div class="account-avatar"><i class="fa-solid fa-user-check" style="color: #0095f6;"></i></div>
        <div class="account-meta">
          <span class="user-status">${escapeHtml(username)}</span>
          <span class="user-sub">${escapeHtml(email)}</span>
        </div>
        <button type="button" class="logout-btn" data-on-click="handleSignOut()">Çıkış</button>
      `;
    }
  } else {
    if (profileText) profileText.textContent = 'Giriş Yap';
    if (sidebarSection) sidebarSection.innerHTML = '';

    if (sidebarAccountBox) {
      sidebarAccountBox.innerHTML = `
        <div class="account-avatar"><i class="fa-solid fa-user"></i></div>
        <div class="account-meta">
          <span class="user-status" style="font-size: 14px;">Misafir Kullanıcı</span>
          <br>
          <span class="user-sub" style="font-size: 10px;">Lütfen ilk önce oturum açın</span>
        </div>
        <div class="account-btn-group">
          <button type="button" class="auth-action-link" data-on-click="openAuthModal('login')">Giriş Yap</button>
        </div>
      `;
    }
  }
}

// Modal Yönetimi

window.closeAuthModal = function() {
  const modal = document.getElementById('auth-modal');
  if (modal) modal.style.display = 'none';
  const err = document.getElementById('auth-error');
  if (err) err.style.display = 'none';
  cancelVerification();
};


// Form Gönderimi (Cloudflare API ile Haberleşme)
window.handleAuthSubmit = async function(e) {
  e.preventDefault();
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const username = document.getElementById('auth-username')?.value.trim() || email.split('@')[0];
  const errorElem = document.getElementById('auth-error');
  const submitBtn = document.getElementById('auth-submit-btn');

  if (errorElem) errorElem.style.display = 'none';

  // 1. KAYIT OLMA ADIMI: Önce 6 Haneli E-posta Onay Kodu Simülasyonu
  if (currentAuthTab === 'register') {
    if (!/^(?!\.)(?!.*\.\.)(?!.*\.$)[A-Za-z0-9_.]{3,20}$/.test(username)) {
      errorElem.textContent = 'Kullanıcı adı 3-20 karakter olmalı; yalnızca harf (a-z), rakam, _ ve . kullanılabilir (tire ve boşluk yok).';
      errorElem.style.display = 'block';
      return;
    }
    pendingRegistration = { email: email.toLowerCase(), username, password };
    submitBtn.disabled = true;
    try {
      await requestCode('kayit', pendingRegistration.email, username, 'ts-auth');
      document.getElementById('auth-form').style.display = 'none';
      document.getElementById('verify-step-box').style.display = 'block';
      document.getElementById('verify-email-desc').textContent = `${email} adresine gönderilen 6 haneli onay kodunu girin:`;
      document.getElementById('verify-code-input').value = '';
      document.getElementById('verify-code-input').focus();
    } catch (err) {
      pendingRegistration = null;
      errorElem.textContent = err.message;
      errorElem.style.display = 'block';
    }
    submitBtn.disabled = false;
    return;
  }

  // 2. GİRİŞ YAPMA ADIMI (/api/auth/login)
  submitBtn.disabled = true;
  submitBtn.textContent = 'Bulut sunucuya bağlanıyor...';

  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, pw64: toB64(password), ts: requireTs('ts-auth') })
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Giriş yapılamadı!');
    }

    currentUser = { ...result.user };
    localStorage.setItem('aratsa_current_user', JSON.stringify(currentUser));

    closeAuthModal();
    document.getElementById('auth-form').reset();
    updateUIForUser();
    closeGuestBarrier();
    renderPosts();
    showToast(`Hoş geldin, ${currentUser.username}!`);
  } catch (err) {
    errorElem.textContent = err.message;
    errorElem.style.display = 'block';
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Giriş Yap';
  }
};

// Onay Kodunu Doğrulama ve Cloudflare KV'ye Kayıt (/api/auth/register)
window.confirmVerificationCode = async function() {
  const enteredCode = document.getElementById('verify-code-input')?.value.trim();
  const verifyError = document.getElementById('verify-error');
  if (verifyError) verifyError.style.display = 'none';

  if (!pendingRegistration) {
    cancelVerification();
    return;
  }


  try {
    // Cloudflare Workers KV / D1 kayıt isteği
    const response = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: pendingRegistration.email,
        pw64: toB64(pendingRegistration.password),
        code: enteredCode,
        username: pendingRegistration.username
      })
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Kayıt işlemi başarısız oldu.');
    }

    currentUser = { ...result.user };
    localStorage.setItem('aratsa_current_user', JSON.stringify(currentUser));

    pendingRegistration = null;
    cancelVerification();
    closeAuthModal();
    updateUIForUser();
    closeGuestBarrier();
    renderPosts();

    showToast('Tebrikler! E-posta adresiniz doğrulandı ve bulut hesabınız açıldı.');
  } catch (err) {
    if (verifyError) {
      verifyError.textContent = err.message;
      verifyError.style.display = 'block';
    }
  }
};


window.cancelVerification = function() {
  pendingRegistration = null;
  const authForm = document.getElementById('auth-form');
  const verifyBox = document.getElementById('verify-step-box');
  if (authForm) authForm.style.display = 'block';
  if (verifyBox) verifyBox.style.display = 'none';
  const verifyError = document.getElementById('verify-error');
  if (verifyError) verifyError.style.display = 'none';
};


/* =========================================================
   3. GÖNDERİ OLUŞTURMA & CLOUDINARY + CLOUDFLARE POSTS API
   ========================================================= */







/* =========================================================
   4. GÖNDERİLERİ BULUTTAN ÇEKME (GET /api/posts)
   ========================================================= */


function renderPosts() {
  const container = document.getElementById('posts-stream');
  const emptyState = document.getElementById('empty-state');
  if (!container) return;

  container.querySelectorAll('.post-card').forEach(el => el.remove());

  const visible = getVisiblePosts();
  updateFilterBar();
  if (visible.length === 0) {
    if (emptyState) emptyState.style.display = 'flex';
    return;
  }

  if (emptyState) emptyState.style.display = 'none';

  visible.forEach(post => {
    const postEl = createPostElement(post);
    container.appendChild(postEl);
  });
}

function createPostElement(post) {
  const card = document.createElement('article');
  card.className = 'post-card';
  card.dataset.postId = post.id;

  const isVideo = post.media_type === 'video' || (post.media_url && post.media_url.match(/\.(mp4|webm|mov)$/i));
  const isLiked = currentUser && Array.isArray(post.liked_by) && post.liked_by.includes(currentUser.id);

  const mediaHTML = isVideo ? `
    <video src="${escapeHtml(post.media_url)}" controls playsinline class="post-media"></video>
  ` : `
    <img src="${escapeHtml(post.media_url)}" alt="Post" class="post-media">
    <div class="floating-heart"><i class="fa-solid fa-heart"></i></div>
  `;

  card.innerHTML = `
    <header class="post-header">
      <div class="post-author">
        <div class="author-avatar-ring"><i class="fa-solid fa-user"></i></div>
        <div class="author-details">
          <span class="username">${escapeHtml(post.username || 'kullanici')}</span>
          <span class="time">• ${timeAgo(post.created_at)}</span>
        </div>
      </div>
      <button type="button" class="close-modal-btn" data-on-click="openPostOptions('${post.id}')"><i class="fa-solid fa-ellipsis"></i></button>
    </header>

    <div class="post-media-container">${mediaHTML}</div>

    <div class="post-actions">
      <div class="action-buttons-left">
        <button type="button" class="action-btn like-btn ${isLiked ? 'liked' : ''}" data-liked="${isLiked}">
          <i class="${isLiked ? 'fa-solid' : 'fa-regular'} fa-heart"></i>
        </button>
        <button type="button" class="action-btn comment-btn" data-on-click="openComments('${post.id}')"><i class="fa-regular fa-comment"></i></button>
        <button type="button" class="action-btn share-btn" data-on-click="sharePost('${post.id}')"><i class="fa-regular fa-paper-plane"></i></button>
      </div>
      <button type="button" class="action-btn save-btn"><i class="fa-regular fa-bookmark"></i></button>
    </div>

    <div class="post-likes"><span class="likes-count">${post.likes_count || 0}</span> beğenme</div>

    <div class="post-caption">
      <span class="username">${escapeHtml(post.username || 'kullanici')}</span>
      <span class="caption-text">${escapeHtml(post.caption || '')}</span>
    </div>

    <button type="button" class="view-comments" data-on-click="openComments('${post.id}')">Yorumlar</button>

    <form class="comment-form" data-on-submit="event.preventDefault(); submitComment('${post.id}', this);">
      <input type="text" placeholder="Yorum ekle..." class="comment-input" id="comment-input-${post.id}">
      <button type="submit" class="comment-submit">Paylaş</button>
    </form>
  `;

  setupCardInteractions(card, post, isVideo);
  hydrateCard(card, post);
  return card;
}

function setupCardInteractions(card, post, isVideo) {
  const likeBtn = card.querySelector('.like-btn');
  const likesCountElem = card.querySelector('.likes-count');
  const mediaContainer = card.querySelector('.post-media-container');
  const floatingHeart = card.querySelector('.floating-heart');
  const saveBtn = card.querySelector('.save-btn');

  likeBtn?.addEventListener('click', () => {
    if (!requireAuth('Beğenmek')) return;
    togglePostLike(post, likeBtn, likesCountElem);
  });

  if (!isVideo && mediaContainer && floatingHeart) {
    mediaContainer.addEventListener('dblclick', () => {
      if (!requireAuth('Beğenmek')) return;
      floatingHeart.classList.add('animate');
      setTimeout(() => floatingHeart.classList.remove('animate'), 750);
      
      const isLiked = likeBtn.dataset.liked === 'true';
      if (!isLiked) {
        togglePostLike(post, likeBtn, likesCountElem);
      }
    });
  }

  saveBtn?.addEventListener('click', () => {
    if (!requireAuth('Kaydetmek')) return;
    const icon = saveBtn.querySelector('i');
    icon.classList.toggle('fa-regular');
    icon.classList.toggle('fa-solid');
    showToast(icon.classList.contains('fa-solid') ? 'Gönderi kaydedildi' : 'Kayıtlardan çıkarıldı');
  });
}

function togglePostLike(post, likeBtn, likesCountElem) {
  let isLiked = likeBtn.dataset.liked === 'true';
  const icon = likeBtn.querySelector('i');

  if (!Array.isArray(post.liked_by)) post.liked_by = [];

  if (isLiked) {
    likeBtn.dataset.liked = 'false';
    likeBtn.classList.remove('liked');
    icon.classList.replace('fa-solid', 'fa-regular');
    post.likes_count = Math.max(0, (post.likes_count || 1) - 1);
    post.liked_by = post.liked_by.filter(id => id !== currentUser.id);
  } else {
    likeBtn.dataset.liked = 'true';
    likeBtn.classList.add('liked');
    icon.classList.replace('fa-regular', 'fa-solid');
    post.likes_count = (post.likes_count || 0) + 1;
    if (!post.liked_by.includes(currentUser.id)) {
      post.liked_by.push(currentUser.id);
    }
  }

  likesCountElem.textContent = post.likes_count;
  syncLike(post, likesCountElem);
}

window.focusComment = function(postId) {
  document.getElementById(`comment-input-${postId}`)?.focus();
};



/* =========================================================
   5. DİĞER YARDIMCI FONKSİYONLAR & MİSAFİR KİLİDİ
   ========================================================= */

window.openLegalModal = function() {
  document.getElementById('legal-modal').style.display = 'flex';
};

window.closeLegalModal = function() {
  document.getElementById('legal-modal').style.display = 'none';
};

function initGuestScrollObserver() {
  window.addEventListener('scroll', () => {
    if (currentUser || feedFilter === 'reels') return;
    const visiblePosts = document.querySelectorAll('.post-card');
    if (visiblePosts.length > CONFIG.GUEST_POST_LIMIT) {
      const secondPost = visiblePosts[CONFIG.GUEST_POST_LIMIT - 1];
      const rect = secondPost.getBoundingClientRect();
      if (rect.bottom < 150) {
        document.getElementById('guest-barrier-modal').style.display = 'flex';
      }
    }
  });
}

function closeGuestBarrier() {
  document.getElementById('guest-barrier-modal').style.display = 'none';
}

window.closeBarrierAndOpen = function(tab) {
  closeGuestBarrier();
  openAuthModal(tab);
};

function requireAuth(actionName = 'Bu işlemi yapmak') {
  if (!currentUser) {
    openAuthModal('login');
    showToast(`${actionName} için lütfen giriş yapın`);
    return false;
  }
  return true;
}



window.showToast = function(msg) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 2600);
};


window.closePostOptionsModal = function() {
  document.getElementById('post-options-modal').style.display = 'none';
  currentActivePostId = null;
};


function escapeHtml(text) {
  if (!text) return '';
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}

/* =========================================================
   6. ETKİLEŞİMLER, FİLTRELER VE SUNUCU SENKRONU
   ========================================================= */
let feedFilter = 'home';
let searchQuery = '';
let reportPostId = null;

function authHeaders() {
  const h = { 'Content-Type': 'application/json' };
  return h;
}

async function react(payload) {
  const res = await fetch('/api/react', { method: 'POST', headers: authHeaders(), body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { handleSignOut(true); openAuthModal('login'); }
  if (!res.ok) throw new Error(data.error || 'İşlem başarısız.');
  return data;
}

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (isNaN(s)) return 'Bulut';
  if (s < 60) return 'şimdi';
  if (s < 3600) return Math.floor(s / 60) + ' dk';
  if (s < 86400) return Math.floor(s / 3600) + ' sa';
  return Math.floor(s / 86400) + ' gün';
}

function getVisiblePosts() {
  let list = posts.slice();
  if (feedFilter === 'mine') list = list.filter(p => p.user_id === currentUser?.id);
  if (feedFilter === 'reels') {
    list = list.filter(isReel).sort((a, b) => (b.likes_count || 0) - (a.likes_count || 0));
    if (!currentUser) list = list.slice(0, GUEST_REELS_LIMIT);
  }
  if (feedFilter === 'explore') list.sort((a, b) => (b.likes_count || 0) - (a.likes_count || 0));
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(p => ((p.username || '') + ' ' + (p.caption || '')).toLowerCase().includes(q));
  }
  if (!currentUser && feedFilter !== 'reels') list = list.slice(0, CONFIG.GUEST_POST_LIMIT);
  return list;
}

function updateFilterBar() {
  const bar = document.getElementById('filter-bar');
  if (!bar) return;
  const names = { mine: 'Gönderilerim', reels: 'Reels (en çok beğenilenler)', explore: 'Keşfet (en çok beğenilenler)' };
  const label = searchQuery ? `Arama: “${searchQuery}”` : names[feedFilter];
  bar.style.display = label ? 'flex' : 'none';
  bar.innerHTML = label ? `<span>${escapeHtml(label)}</span><button type="button" class="auth-action-link" data-on-click="handleNavClick('home')">Temizle</button>` : '';
}

function openPanel(title, html, onReady) {
  document.getElementById('panel-title').textContent = title;
  document.getElementById('panel-body').innerHTML = html;
  document.getElementById('panel-modal').style.display = 'flex';
  onReady?.();
}
window.closePanel = () => { document.getElementById('panel-modal').style.display = 'none'; document.body.classList.remove('searching'); };

window.handleNavClick = function(section, btn) {
  if (section === 'search') {
    return openPanel('Ara', `<input type="search" id="search-input" class="comment-input" style="width:100%" placeholder="Kullanıcı veya açıklama ara..." value="${escapeHtml(searchQuery)}"><div id="people-results"></div>`, () => {
      const input = document.getElementById('search-input');
      input.focus();
      input.addEventListener('input', () => { searchQuery = input.value.trim(); document.body.classList.add('searching'); renderPosts(); showPeople(input.value); });
      input.addEventListener('keydown', e => { if (e.key === 'Enter') closePanel(); });
    });
  }
  if (section === 'notifications') return openNotifications();
  searchQuery = '';
  feedFilter = section;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  (btn || (section === 'home' && document.querySelector('.nav-item')))?.classList.add('active');
  renderPosts();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.handleProfileNavClick = function() {
  if (!currentUser) return openAuthModal('login');
  handleNavClick('mine', document.getElementById('nav-profile-btn'));
};


window.handleSignOut = function(silent) {
  if (currentUser) fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() }).catch(() => {});
  localStorage.removeItem('aratsa_current_user');
  currentUser = null;
  feedFilter = 'home';
  searchQuery = '';
  updateUIForUser();
  renderPosts();
  if (silent !== true) showToast('Oturum kapatıldı.');
};

async function syncLike(post, countEl) {
  try {
    const r = await react({ action: 'like', id: post.id });
    post.likes_count = r.likes_count;
    post.liked_by = r.liked && currentUser ? [currentUser.id] : [];
    countEl.textContent = r.likes_count;
  } catch (err) {
    showToast(err.message);
    loadPostsFromCloud();
  }
}


function hydrateCard(card, post) {
  decorateCard(card, post);

  const key = 'aratsa_saved_' + (currentUser?.id || 'guest');
  const read = () => { try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; } };
  const btn = card.querySelector('.save-btn');
  const icon = btn.querySelector('i');
  if (currentUser && read().includes(post.id)) icon.classList.replace('fa-regular', 'fa-solid');
  btn.addEventListener('click', () => { // ilk dinleyici ikonu çevirir, bu da kalıcı kaydeder
    if (!currentUser) return;
    const set = new Set(read());
    icon.classList.contains('fa-solid') ? set.add(post.id) : set.delete(post.id);
    try { localStorage.setItem(key, JSON.stringify([...set])); } catch {}
  });
}


window.openPostOptions = function(postId) {
  currentActivePostId = postId;
  const post = posts.find(p => p.id === postId);
  document.getElementById('opt-delete-btn').style.display = currentUser && post?.user_id === currentUser.id ? 'block' : 'none';
  document.getElementById('post-options-modal').style.display = 'flex';
};

window.confirmDeleteCurrentPost = async function() {
  const id = currentActivePostId;
  if (!id || !confirm('Bu gönderiyi silmek istediğine emin misin?')) return;
  try {
    await react({ action: 'delete', id });
    posts = posts.filter(p => p.id !== id);
    closePostOptionsModal();
    renderPosts();
    showToast('Gönderi silindi.');
  } catch (err) {
    showToast(err.message);
  }
};

window.openReportModalFromOptions = function() {
  if (!requireAuth('Şikayet etmek')) return;
  reportPostId = currentActivePostId;
  closePostOptionsModal();
  document.getElementById('report-modal').style.display = 'flex';
};
window.closeReportModal = () => { document.getElementById('report-modal').style.display = 'none'; };

async function copyLink(id) {
  const url = `${location.origin}${location.pathname}#${id}`;
  try { await navigator.clipboard.writeText(url); showToast('Bağlantı kopyalandı!'); }
  catch { prompt('Bağlantıyı kopyala:', url); }
}
window.sharePost = id => copyLink(id);
window.copyCurrentPostLink = function() { const id = currentActivePostId; closePostOptionsModal(); copyLink(id); };

// Modal dışına tıklama / Esc ile kapatma (misafir sınırı modalı hariç)
document.addEventListener('click', e => {
  if (e.target.classList?.contains('modal-overlay') && e.target.id !== 'guest-barrier-modal') e.target.style.display = 'none';
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') document.querySelectorAll('.modal-overlay').forEach(m => { if (m.id !== 'guest-barrier-modal') m.style.display = 'none'; });
});

/* =========================================================
   7. YORUM PANELİ, REELS, TAKİP, ŞİFRELİ MESAJLAR
   ========================================================= */
const GUEST_REELS_LIMIT = 5;
const isReel = p => p.media_type === 'video' || /\.(mp4|webm|mov)$/i.test(p.media_url || '');
const me = () => String(currentUser?.username || '').toLowerCase();
let commentsPostId = null;
let myFollowing = new Set();
let myFollowers = [];

// ---- Yorumlar: akışta sadece "Yorumlar (n)" yazar, tıklayınca panel açılır ----
function setCommentCount(card, post) {
  const n = (post.comments || []).length;
  const b = card.querySelector('.view-comments');
  if (b) b.textContent = n ? `Yorumlar (${n})` : 'Yorumlar';
}

async function addComment(postId, text) {
  const { comment } = await react({ action: 'comment', id: postId, text });
  const post = posts.find(p => p.id === postId);
  if (post) (post.comments ||= []).push(normalizeComment(comment));
  document.querySelectorAll(`[data-post-id="${postId}"]`).forEach(card => setCommentCount(card, post));
}

window.submitComment = async function(postId, form) {
  if (!requireAuth('Yorum yapmak')) return;
  const input = form.querySelector('.comment-input');
  const text = input.value.trim();
  if (!text) return;
  input.disabled = true;
  try { await addComment(postId, text); input.value = ''; showToast('Yorumun eklendi'); }
  catch (err) { showToast(err.message); }
  input.disabled = false;
};

window.openComments = function(id) {
  commentsPostId = id;
  renderCommentsPanel();
  document.getElementById('comments-modal').style.display = 'flex';
  document.getElementById('comments-input').focus();
};
window.closeCommentsModal = () => { document.getElementById('comments-modal').style.display = 'none'; };
window.submitPanelComment = async function() {
  if (!requireAuth('Yorum yapmak')) return;
  const input = document.getElementById('comments-input');
  const text = input.value.trim();
  if (!text) return;
  input.disabled = true;
  try { await addComment(commentsPostId, text); input.value = ''; renderCommentsPanel(); }
  catch (err) { showToast(err.message); }
  input.disabled = false;
  input.focus();
};

// ---- Takip ----
function decorateCard(card, post) {
  setCommentCount(card, post);
  const u = String(post.username || '').toLowerCase();
  card.dataset.user = u;
  if (u && u !== me()) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'follow-btn'; b.dataset.user = u;
    b.onclick = () => toggleFollow(u);
    card.querySelector('.author-details')?.appendChild(b);
  }
}
function refreshFollow() {
  document.querySelectorAll('.follow-btn').forEach(b => {
    const on = myFollowing.has(b.dataset.user);
    b.classList.toggle('following', on);
    b.textContent = on ? 'Takiptesin' : 'Takip Et';
  });
  const c = document.getElementById('follow-counts');
  if (c) c.textContent = `${myFollowers.length} takipçi • ${myFollowing.size} takip`;
}
async function loadFollow() {
  myFollowing = new Set(); myFollowers = [];
  if (currentUser) {
    try {
      const r = await fetch('/api/follow', { headers: authHeaders() });
      if (r.ok) { const d = await r.json(); myFollowing = new Set(d.following); myFollowers = d.followers; }
    } catch {}
  }
  refreshFollow();
}
window.toggleFollow = async function(user) {
  if (!requireAuth('Takip etmek')) return;
  const action = myFollowing.has(user) ? 'unfollow' : 'follow';
  try {
    const r = await fetch('/api/follow', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ target: user, action }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    action === 'follow' ? myFollowing.add(user) : myFollowing.delete(user);
    refreshFollow();
    showToast(action === 'follow' ? `@${user} takip ediliyor` : `@${user} takipten çıkarıldı`);
  } catch (err) { showToast(err.message || 'İşlem başarısız.'); }
};

// ---- Sağ panel (misafir: Giriş Yap + Kayıt Ol), videoların otomatik oynaması, Reels sınırı ----
function decorateAccountBox() {
  const box = document.getElementById('sidebar-account-box');
  if (!box) return;
  if (!currentUser) {
    box.innerHTML = `<div class="account-avatar"><i class="fa-solid fa-user"></i></div>
      <div class="account-meta"><span class="user-status">Misafir Kullanıcı</span><span class="user-sub">Gönderi paylaşmak için oturum açın</span></div>
      <div class="account-btn-group"><button type="button" class="auth-action-link" data-on-click="openAuthModal('login')">Giriş Yap</button><span class="divider">•</span><button type="button" class="auth-action-link highlight" data-on-click="openAuthModal('register')">Kayıt Ol</button></div>`;
  } else {
    box.querySelector('.account-meta')?.insertAdjacentHTML('beforeend', '<span class="user-sub" id="follow-counts"></span>');
  }
}

const videoIO = new IntersectionObserver(entries => entries.forEach(e => {
  if (e.isIntersecting && e.intersectionRatio > 0.6) e.target.play().catch(() => {}); else e.target.pause();
}), { threshold: [0, 0.6] });


const _renderPosts = renderPosts;
renderPosts = function() {
  _renderPosts();
  document.querySelectorAll('.skeleton-card').forEach(e => e.remove());
  document.querySelectorAll('.post-media-container video').forEach(v => { v.muted = true; v.loop = true; videoIO.observe(v); });
  addGuestGate();
  refreshFollow();
  showFeedError();
};

const _updateUI = updateUIForUser;
updateUIForUser = function() {
  _updateUI();
  decorateAccountBox();
  loadFollow();
  const uid = currentUser?.id || '';
  if (lastUid !== null && uid !== lastUid) loadPostsFromCloud();
  lastUid = uid;
  loadUsers();
  loadStories();
  refreshBadges();
  if (!currentUser) { try { closeDM(); } catch {} }
};

// ---- Cihazda çalışan yardımcılar (sunucuyu yormaz) ----
let lastUid = null;
let allUsers = [];

function toB64(s) { return btoa(String.fromCharCode(...new TextEncoder().encode(s))); }
function normalizeComment(c) { return { ...c, user_id: c.mine ? currentUser?.id : 'u:' + c.username }; }
function normalizePost(p) {
  return { ...p, id: String(p.id).replace(/[^\w-]/g, ''), user_id: p.mine ? currentUser?.id : 'u:' + p.username, liked_by: p.liked && currentUser ? [currentUser.id] : [], comments: (p.comments || []).map(normalizeComment) };
}

// Fotoğraflar yüklenmeden önce telefonda küçültülür (hız + depolama tasarrufu)
async function shrinkImage(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

function addGuestGate() {
  document.querySelectorAll('.guest-gate').forEach(e => e.remove());
  if (currentUser || !posts.length) return;
  const g = document.createElement('div');
  g.className = 'guest-gate';
  g.innerHTML = '<i class="fa-solid fa-lock"></i><h3>Daha fazlası seni bekliyor</h3><p>Tüm gönderi ve reels’leri görmek için giriş yap veya kayıt ol.</p><button type="button" class="primary-btn" data-on-click="openAuthModal(\'register\')">Kayıt Ol</button>';
  document.getElementById('posts-stream').appendChild(g);
}

// ---- Kullanıcı arama: liste bir kez indirilir, en yakın eşleşmeler cihazda hesaplanır ----
async function loadUsers() {
  allUsers = [];
  if (!currentUser) return;
  try {
    const c = JSON.parse(sessionStorage.getItem('aratsa_users') || 'null');
    if (c && c.uid === currentUser.id && Date.now() - c.t < 300000) { allUsers = c.u; return; }
    const r = await fetch('/api/users', { headers: authHeaders() });
    if (r.ok) {
      allUsers = (await r.json()).users || [];
      sessionStorage.setItem('aratsa_users', JSON.stringify({ uid: currentUser.id, t: Date.now(), u: allUsers }));
    }
  } catch {}
}

function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

function suggest(q, n = 5) {
  q = String(q || '').toLowerCase().replace(/^@/, '').trim();
  if (!q) return [];
  const limit = 2 + Math.max(2, Math.ceil(q.length * 0.6));
  return allUsers.filter(u => u !== me())
    .map(u => [u, u.startsWith(q) ? 0 : u.includes(q) ? 1 : 2 + lev(q, u)])
    .filter(([, s]) => s <= limit)
    .sort((a, b) => a[1] - b[1] || a[0].length - b[0].length)
    .slice(0, n)
    .map(([u]) => u);
}

function showPeople(q) {
  const box = document.getElementById('people-results');
  if (!box) return;
  box.innerHTML = suggest(q, 5).map(u => `<div class="person"><i class="fa-solid fa-circle-user"></i><span>@${escapeHtml(u)}</span><button type="button" class="follow-btn" data-user="${escapeHtml(u)}" data-on-click="toggleFollow(this.dataset.user)"></button><button type="button" class="mini-btn" data-user="${escapeHtml(u)}" data-on-click="closePanel(); openDM(this.dataset.user)">Mesaj</button></div>`).join('');
  refreshFollow();
}

/* =========================================================
   8. E-POSTA KODU, ŞİFRE SIFIRLAMA, HİKAYE, PROFİL, ŞİKAYET
   ========================================================= */
window.alert = (m) => showToast(String(m)); // tarayıcı uyarı kutuları yerine bildirim

async function requestCode(amac, email, username, widget) {
  const ts = takeTs(widget);
  if (tsKey && !ts) throw new Error('Lütfen robot olmadığınızı doğrulayın.');
  const r = await fetch('/api/auth/kod', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ email, amac, username, ts }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Kod gönderilemedi.');
}
window.resendVerificationCode = async function() {
  if (!pendingRegistration) return;
  try { await requestCode('kayit', pendingRegistration.email, pendingRegistration.username, 'ts-auth'); showToast('Yeni kod gönderildi.'); }
  catch (err) { showToast(err.message); }
};

let resetStep = 1;
window.openReset = function() {
  closeAuthModal();
  resetStep = 1;
  document.getElementById('reset-step2').style.display = 'none';
  document.getElementById('reset-btn').textContent = 'Kod Gönder';
  document.getElementById('reset-error').style.display = 'none';
  document.getElementById('reset-modal').style.display = 'flex';
  showTs('ts-reset');
};
window.closeReset = () => { document.getElementById('reset-modal').style.display = 'none'; };
window.resetSubmit = async function() {
  const err = document.getElementById('reset-error'), btn = document.getElementById('reset-btn');
  const email = document.getElementById('reset-email').value.trim().toLowerCase();
  err.style.display = 'none';
  btn.disabled = true;
  try {
    if (resetStep === 1) {
      await requestCode('sifre', email, undefined, 'ts-reset');
      resetStep = 2;
      document.getElementById('reset-step2').style.display = 'block';
      btn.textContent = 'Şifreyi Değiştir';
      showToast('Hesap kayıtlıysa e-postana kod gönderdik.');
    } else {
      const r = await fetch('/api/auth/sifre', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ email, code: document.getElementById('reset-code').value.trim(), pw64: toB64(document.getElementById('reset-pw').value) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Şifre değiştirilemedi.');
      closeReset();
      showToast('Şifren değişti. Şimdi giriş yapabilirsin.');
      openAuthModal('login');
    }
  } catch (e) { err.textContent = e.message; err.style.display = 'block'; }
  btn.disabled = false;
};
window.switchAuthTab = function(tab) {
  currentAuthTab = tab;
  cancelVerification();

  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  const title = document.getElementById('auth-modal-title');
  const submitBtn = document.getElementById('auth-submit-btn');
  const usernameGroup = document.getElementById('group-username');
  const legalNoticeBox = document.getElementById('legal-notice-box');
  const errorElem = document.getElementById('auth-error');

  if (errorElem) errorElem.style.display = 'none';

  if (tab === 'login') {
    tabLogin?.classList.add('active');
    tabRegister?.classList.remove('active');
    if (title) title.textContent = "Aratsa'ya Giriş Yap";
    if (submitBtn) submitBtn.textContent = 'Giriş Yap';
    if (usernameGroup) usernameGroup.style.display = 'none';
    if (legalNoticeBox) legalNoticeBox.style.display = 'none';
  } else {
    tabRegister?.classList.add('active');
    tabLogin?.classList.remove('active');
    if (title) title.textContent = 'Yeni Hesap Oluştur';
    if (submitBtn) submitBtn.textContent = 'Kayıt Ol ve Onay Kodu İste';
    if (usernameGroup) usernameGroup.style.display = 'flex';
    if (legalNoticeBox) legalNoticeBox.style.display = 'block';
  }
};
const _switchTab = window.switchAuthTab;
window.switchAuthTab = function(tab) {
  _switchTab(tab);
  const f = document.getElementById('forgot-link'); if (f) f.style.display = tab === 'login' ? 'block' : 'none';
  showTs('ts-auth');
};

// ---- Gönderi / hikaye oluşturma ----
let createMode = 'post';
window.setCreateMode = function(m) {
  createMode = m;
  document.querySelectorAll('#create-mode .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  document.getElementById('create-title').textContent = m === 'story' ? 'Yeni Hikaye (24 saat sonra silinir)' : 'Yeni Gönderi Paylaş';
  document.getElementById('new-post-caption').parentElement.style.display = m === 'story' ? 'none' : '';
};
window.handleCreatePostClick = function() {
  if (!currentUser) {
    openAuthModal('login');
    showToast('Gönderi paylaşmak için lütfen giriş yapın');
    return;
  }
  const modal = document.getElementById('create-modal');
  if (modal) modal.style.display = 'flex';
};
const _hcp = window.handleCreatePostClick;
window.handleCreatePostClick = function() { _hcp(); setCreateMode('post'); };
window.openStoryCreate = function() { if (!currentUser) return openAuthModal('login'); _hcp(); setCreateMode('story'); };


// ---- Akış hatası ----
let feedError = false;
function showFeedError() {
  document.querySelectorAll('.feed-error').forEach(e => e.remove());
  if (!feedError) return;
  document.querySelectorAll('.empty-state').forEach(e => { e.style.display = 'none'; });
  const d = document.createElement('div');
  d.className = 'guest-gate feed-error';
  d.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><h3>Gönderiler yüklenemedi</h3><p>Bağlantını kontrol edip tekrar dene.</p><button type="button" class="primary-btn" data-on-click="loadPostsFromCloud()">Tekrar dene</button>';
  document.getElementById('posts-stream').appendChild(d);
}
async function loadPostsFromCloud() {
  feedError = false;
  showSkeleton();
  try {
    const r = await fetch('/api/posts', { headers: authHeaders() });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    posts = Array.isArray(data) ? data.map(normalizePost) : [];
  } catch { posts = []; feedError = true; }
  renderPosts();
  if (!feedError && location.hash && !window.hashDone) {
    window.hashDone = true;
    document.querySelector(`[data-post-id="${CSS.escape(location.hash.slice(1))}"]`)?.scrollIntoView();
  }
}

// ---- Hikayeler ----
let stories = [], svGroups = [], svG = 0, svI = 0, svTimer = null;
const SEEN = 'aratsa_seen_stories';
const seenSet = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN) || '[]')); } catch { return new Set(); } };

async function loadStories() {
  stories = [];
  if (currentUser) {
    try { const r = await fetch('/api/hikaye', { headers: authHeaders() }); if (r.ok) stories = await r.json(); } catch {}
  }
  renderStories();
}
function groupStories() {
  const g = {}, sd = seenSet();
  stories.forEach(s => (g[s.username.toLowerCase()] ||= { user: s.username, items: [], mine: s.mine }).items.push(s));
  return Object.values(g)
    .sort((a, b) => (b.mine - a.mine) || (myFollowing.has(b.user.toLowerCase()) - myFollowing.has(a.user.toLowerCase())) || a.user.localeCompare(b.user))
    .map(x => ({ ...x, allSeen: x.items.every(i => sd.has(i.id)) }));
}
function renderStories() {
  const bar = document.getElementById('stories-bar');
  if (!bar) return;
  bar.style.display = currentUser ? '' : 'none';
  if (!currentUser) return;
  bar.innerHTML = '<button type="button" class="st-bubble" data-add="1"><span class="st-ring add"><i class="fa-solid fa-plus"></i></span><span class="st-name">Hikaye ekle</span></button>'
    + groupStories().map((g, i) => `<button type="button" class="st-bubble" data-g="${i}"><span class="st-ring${g.allSeen ? ' seen' : ''}"><i class="fa-solid fa-user"></i></span><span class="st-name">${g.mine ? 'Hikayen' : escapeHtml(g.user)}</span></button>`).join('');
  bar.onclick = e => { const b = e.target.closest('.st-bubble'); if (b) b.dataset.add ? openStoryCreate() : openStory(Number(b.dataset.g)); };
}
window.openStory = function(g) { svGroups = groupStories(); svG = g; svI = 0; document.getElementById('story-viewer').style.display = 'flex'; document.body.classList.add('no-scroll'); showStory(); };
function showStory() {
  clearTimeout(svTimer);
  const grp = svGroups[svG], s = grp?.items[svI];
  if (!s) return closeStory();
  const sd = seenSet(); sd.add(s.id);
  try { localStorage.setItem(SEEN, JSON.stringify([...sd].slice(-300))); } catch {}
  document.getElementById('sv-user').textContent = '@' + grp.user;
  document.getElementById('sv-user').onclick = () => { closeStory(); openProfile(grp.user); };
  document.getElementById('sv-time').textContent = timeAgo(s.created_at);
  const act = document.getElementById('sv-action');
  act.textContent = s.mine ? 'Sil' : 'Şikayet Et'; act.dataset.id = s.id; act.dataset.mine = s.mine ? '1' : '';
  document.getElementById('sv-bars').innerHTML = grp.items.map((_, k) => `<span class="sv-bar ${k < svI ? 'done' : k === svI ? 'run' : ''}"><i></i></span>`).join('');
  const bar = () => (ms) => document.querySelector('.sv-bar.run')?.style.setProperty('--d', ms + 'ms');
  const box = document.getElementById('sv-media');
  box.innerHTML = '';
  const isV = s.media_type === 'video';
  const el = document.createElement(isV ? 'video' : 'img');
  el.className = 'sv-el'; el.src = s.media_url; el.onerror = () => storyStep(1);
  if (isV) {
    el.playsInline = true; el.onended = () => storyStep(1);
    el.onloadedmetadata = () => bar()(el.duration * 1000);
    el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  } else {
    el.alt = 'Hikaye';
    el.onload = () => { bar()(5000); svTimer = setTimeout(() => storyStep(1), 5000); };
  }
  box.appendChild(el);
}
window.storyStep = function(d) {
  svI += d;
  if (svI < 0) { if (svG === 0) svI = 0; else { svG--; svI = svGroups[svG].items.length - 1; } }
  else if (svI >= svGroups[svG].items.length) { svG++; svI = 0; }
  if (svG >= svGroups.length) return closeStory();
  showStory();
};
window.storyAction = async function() {
  const a = document.getElementById('sv-action'), id = a.dataset.id;
  if (a.dataset.mine) {
    if (!confirm('Bu hikayeyi silmek istediğine emin misin?')) return;
    try { await fetch('/api/hikaye?id=' + encodeURIComponent(id), { method: 'DELETE', headers: authHeaders() }); stories = stories.filter(s => s.id !== id); showToast('Hikaye silindi.'); } catch { showToast('Silinemedi.'); }
    closeStory();
  } else {
    closeStory();
    reportTarget = { tur: 'hikaye', id };
    document.getElementById('report-modal').style.display = 'flex';
  }
};

// ---- Şikayet (D1 > sikayetler) ----
let reportTarget = null;
window.submitReport = async function(reason) {
  const t = reportTarget || { tur: 'gonderi', id: reportPostId };
  try {
    const r = await fetch('/api/sikayet', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ tur: t.tur, id: t.id, sebep: reason }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Şikayet gönderilemedi.');
    showToast('Şikayetin alındı, teşekkürler.');
  } catch (err) { showToast(err.message); }
  reportTarget = null;
  closeReportModal();
};

// ---- Profil (yalnızca giriş yapmış kullanıcılar) ----
window.closeProfile = () => { document.getElementById('profile-modal').style.display = 'none'; };
window.handleProfileNavClick = () => openProfile(me());
window.openProfile = async function(name) {
  if (!currentUser) return openAuthModal('login');
  const body = document.getElementById('prof-body');
  document.getElementById('prof-title').textContent = '@' + String(name).toLowerCase();
  body.innerHTML = '<p class="dm-note">Yükleniyor...</p>';
  document.getElementById('profile-modal').style.display = 'flex';
  try {
    const r = await fetch('/api/profil?u=' + encodeURIComponent(String(name).toLowerCase()), { headers: authHeaders() });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { closeProfile(); return handleSignOut(true); }
    if (!r.ok) throw new Error(d.error || 'Profil yüklenemedi.');
    renderProfile(d);
  } catch (err) { body.innerHTML = `<p class="dm-note">${escapeHtml(err.message)}</p>`; }
};
function renderProfile(d) {
  document.getElementById('prof-title').textContent = '@' + d.username;
  const body = document.getElementById('prof-body');
  body.innerHTML = `<div class="prof-head"><span class="prof-avatar"><i class="fa-solid fa-user"></i></span><div class="prof-stats"><b>${d.posts.length}</b><small>gönderi</small></div><div class="prof-stats"><b id="prof-followers">${d.followers}</b><small>takipçi</small></div><div class="prof-stats"><b>${d.following}</b><small>takip</small></div></div><p class="prof-bio" id="prof-bio"></p><div class="prof-actions" id="prof-actions"></div><div class="prof-grid" id="prof-grid"></div>`;
  const bio = document.getElementById('prof-bio'), act = document.getElementById('prof-actions');
  bio.textContent = d.bio || (d.mine ? 'Henüz biyografi eklemedin.' : 'Biyografi yok.');
  const mk = (txt, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = txt; b.onclick = fn; act.appendChild(b); return b; };
  if (d.mine) {
    mk('Biyografiyi düzenle', 'mini-btn', () => {
      bio.outerHTML = `<textarea class="bio-edit" id="bio-edit" maxlength="150" rows="3"></textarea>`;
      const ta = document.getElementById('bio-edit'); ta.value = d.bio; ta.focus();
      act.innerHTML = '';
      mk('Kaydet', 'mini-btn', async () => {
        try {
          const r = await fetch('/api/profil', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ bio: ta.value }) });
          if (!r.ok) throw new Error();
          showToast('Biyografin güncellendi.'); openProfile(d.username);
        } catch { showToast('Kaydedilemedi.'); }
      });
    });
    mk('Çıkış yap', 'mini-btn danger-btn', () => { closeProfile(); handleSignOut(); });
  } else {
    const lower = d.username.toLowerCase();
    const f = mk('', 'mini-btn follow-btn', async () => {
      const before = myFollowing.has(lower);
      await toggleFollow(lower);
      const cnt = document.getElementById('prof-followers');
      if (cnt && before !== myFollowing.has(lower)) cnt.textContent = Number(cnt.textContent) + (myFollowing.has(lower) ? 1 : -1);
    });
    f.dataset.user = lower;
    mk('Mesaj', 'mini-btn', () => { closeProfile(); openDM(lower); });
    mk('Şikayet', 'mini-btn', () => { reportTarget = { tur: 'kullanici', id: lower }; closeProfile(); document.getElementById('report-modal').style.display = 'flex'; });
  }
  const grid = document.getElementById('prof-grid');
  grid.innerHTML = d.posts.map(p => `<button type="button" class="prof-cell" data-id="${escapeHtml(p.id)}">${p.media_type === 'video' ? `<video src="${escapeHtml(p.media_url)}" muted preload="metadata"></video>` : `<img loading="lazy" src="${escapeHtml(p.media_url)}" alt="">`}</button>`).join('');
  grid.onclick = e => { const c = e.target.closest('.prof-cell'); if (!c) return; closeProfile(); document.querySelector(`[data-post-id="${CSS.escape(c.dataset.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  refreshFollow();
}
document.getElementById('posts-stream')?.addEventListener('click', e => {
  const a = e.target.closest('.post-author');
  const u = a?.closest('.post-card')?.dataset.user;
  if (u) openProfile(u);
});


/* =========================================================
   9. GÜVENLİK: çerezli oturum, imzalı yükleme, robot doğrulaması
   ========================================================= */
async function verifySession() {
  if (!currentUser) return;
  try {
    const r = await fetch('/api/auth/ben');
    if (r.status === 401) return handleSignOut(true);
    if (r.ok) { currentUser = (await r.json()).user; localStorage.setItem('aratsa_current_user', JSON.stringify(currentUser)); }
  } catch {}
}

// Dosya önce sunucudan imza alır; Cloudinary yalnızca imzalı, sunucunun adlandırdığı dosyayı kabul eder
async function uploadToCloudinary(file) {
  const r = await fetch('/api/yukle', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ tur: file.type.startsWith('video/') ? 'video' : 'image' }) });
  const s = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(s.error || 'Yükleme izni alınamadı.');
  const fd = new FormData();
  fd.append('file', file); fd.append('api_key', s.api_key); fd.append('timestamp', s.timestamp); fd.append('signature', s.signature); fd.append('public_id', s.public_id); fd.append('allowed_formats', s.allowed_formats);
  if (s.moderation) fd.append('moderation', s.moderation);
  const up = await fetch(s.url, { method: 'POST', body: fd });
  const d = await up.json().catch(() => ({}));
  if (!up.ok || !d.secure_url) throw new Error(d.error?.message || 'Yükleme başarısız oldu.');
  return d.secure_url;
}

let tsKey = null, tsLoading = null;
const tsTok = {};
function loadTs() {
  tsLoading ||= (async () => {
    try { tsKey = (await (await fetch('/api/ayar')).json()).turnstile; } catch {}
    if (!tsKey) return false;
    await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    return true;
  })().catch(() => false);
  return tsLoading;
}
async function showTs(id) {
  const box = document.getElementById(id);
  if (!box || !(await loadTs())) return;
  box.style.display = 'block';
  if (!box.dataset.w) box.dataset.w = window.turnstile.render(box, { sitekey: tsKey, callback: t => { tsTok[id] = t; }, 'expired-callback': () => { tsTok[id] = ''; }, 'error-callback': () => { tsTok[id] = ''; } });
}
function requireTs(id) {
  const t = takeTs(id);
  if (tsKey && !t) throw new Error('Lütfen robot olmadığınızı doğrulayın.');
  return t;
}
function takeTs(id) {
  const t = tsTok[id] || '';
  tsTok[id] = '';
  const box = id && document.getElementById(id);
  if (t && box?.dataset.w) window.turnstile.reset(box.dataset.w);
  return t;
}
loadTs();

// Giriş penceresi hangi sekmeyle açılırsa açılsın robot doğrulaması görünür
window.openAuthModal = function(tab = 'login') {
  cancelVerification();
  switchAuthTab(tab);
  const modal = document.getElementById('auth-modal');
  if (modal) modal.style.display = 'flex';
};
const _oam = window.openAuthModal;
window.openAuthModal = function(t) { _oam(t); showTs('ts-auth'); };


/* =========================================================
   10. MESAJLAR (TAM EKRAN), ETKİNLİKLER, HİKAYE ETKİLEŞİMİ, DOSYA EKLEME
   ========================================================= */
const MB = 1048576;
const AYLAR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const AYLAR_UZUN = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const byId = (id) => document.getElementById(id);
function mkEl(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function paintAvatar(el, name) { const s = String(name || '?'); el.textContent = (s[0] || '?').toUpperCase(); let n = 0; for (const c of s) n = (n * 31 + c.charCodeAt(0)) % 360; el.style.background = `linear-gradient(135deg, hsl(${n} 65% 52%), hsl(${(n + 40) % 360} 65% 42%))`; return el; }
const avatarEl = (name, cls = 'avatar-ini') => paintAvatar(mkEl('span', cls), name);
const fmtSize = (b) => (b >= MB ? (b / MB).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const two = (n) => String(n).padStart(2, '0');
const fmtClock = (iso) => { const d = new Date(iso); return two(d.getHours()) + ':' + two(d.getMinutes()); };
const sameDay = (a, b) => a.toDateString() === b.toDateString();
function fmtStamp(iso) { // mesajın sağ altındaki tarih
  const d = new Date(iso), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return fmtClock(iso);
  if (sameDay(d, y)) return 'Dün ' + fmtClock(iso);
  return d.getDate() + ' ' + AYLAR[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + fmtClock(iso);
}
function fmtDay(iso) { const d = new Date(iso), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1); return sameDay(d, now) ? 'Bugün' : sameDay(d, y) ? 'Dün' : d.getDate() + ' ' + AYLAR_UZUN[d.getMonth()] + ' ' + d.getFullYear(); }

// ---- Rozetler ----
function setBadge(id, n) { const b = byId(id); if (!b) return; b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n || ''); }
async function refreshBadges() {
  const ids = ['badge-act', 'badge-act-m', 'badge-dm', 'badge-dm-m'];
  if (!currentUser) return ids.forEach(i => setBadge(i, 0));
  try {
    const r = await fetch('/api/bildirim?ozet=1', { headers: authHeaders() });
    if (r.status === 401) return handleSignOut(true);
    if (!r.ok) return;
    const d = await r.json();
    setBadge('badge-act', d.unread); setBadge('badge-act-m', d.unread); setBadge('badge-dm', d.dm_unread); setBadge('badge-dm-m', d.dm_unread);
  } catch {}
}
setInterval(() => { if (currentUser && !document.hidden) refreshBadges(); }, 45000);

// ---- Etkinlikler ----
const ACT_TEXT = { ilk_mesaj: 'sana ilk kez mesaj gönderdi', takip: 'seni takip etmeye başladı', hikaye_izleme: 'hikayeni izledi', hikaye_yorum: 'hikayene yorum yaptı' };
const ACT_ICON = { ilk_mesaj: 'fa-regular fa-paper-plane', takip: 'fa-solid fa-user-plus', hikaye_izleme: 'fa-regular fa-eye', hikaye_yorum: 'fa-regular fa-comment', begeni: 'fa-solid fa-heart', yorum: 'fa-regular fa-comment' };
function scrollToPost(id) { document.querySelector(`[data-post-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
function actRow(x) {
  const b = mkEl('button', 'act-row' + (x.read ? '' : ' unread')); b.type = 'button';
  const ic = mkEl('span', 'act-ic'); ic.appendChild(mkEl('i', ACT_ICON[x.type] || 'fa-regular fa-bell')); b.appendChild(ic);
  const body = mkEl('div', 'act-body'), line = mkEl('p', 'act-text');
  if (x.from) line.appendChild(mkEl('b', '', '@' + x.from + ' '));
  line.appendChild(document.createTextNode(ACT_TEXT[x.type] ? ACT_TEXT[x.type] + (x.text && x.type === 'hikaye_yorum' ? ': ' + x.text : '') : x.text));
  body.appendChild(line); body.appendChild(mkEl('small', '', timeAgo(x.t))); b.appendChild(body);
  b.onclick = () => {
    closePanel();
    if (x.type === 'ilk_mesaj') openDM(x.from);
    else if (x.type === 'takip') openProfile(x.from);
    else if (x.type === 'hikaye_izleme' || x.type === 'hikaye_yorum') { const g = groupStories().findIndex(s => s.mine); if (g >= 0) openStory(g); else showToast('Hikayenin süresi doldu.'); }
    else if (x.target) scrollToPost(x.target);
  };
  return b;
}
window.openNotifications = async function() {
  if (!requireAuth('Etkinlikleri görmek')) return;
  openPanel('Etkinlikler', '<div class="act-list" id="act-list"><p class="dm-note">Yükleniyor...</p></div>');
  const box = byId('act-list'), items = [];
  try { const r = await fetch('/api/bildirim', { headers: authHeaders() }); if (r.status === 401) return handleSignOut(true); const d = await r.json(); if (r.ok) items.push(...(d.items || [])); } catch {}
  posts.filter(p => p.mine).forEach(p => { // gönderi beğeni ve yorumları (cihazda hesaplanır)
    if (p.likes_count) items.push({ type: 'begeni', from: '', text: `${p.likes_count} kişi gönderini beğendi`, t: p.created_at, read: true, target: p.id });
    (p.comments || []).filter(c => !c.mine).forEach(c => items.push({ type: 'yorum', from: c.username, text: c.text, t: c.created_at, read: true, target: p.id }));
  });
  items.sort((a, b) => new Date(b.t) - new Date(a.t));
  box.innerHTML = '';
  if (!items.length) { const e = mkEl('div', 'comments-empty'); e.append(mkEl('i', 'fa-regular fa-bell'), mkEl('p', '', 'Henüz etkinlik yok.')); box.appendChild(e); }
  items.forEach((x, i) => { const r = actRow(x); r.style.animationDelay = Math.min(i, 10) * 35 + 'ms'; box.appendChild(r); });
  fetch('/api/bildirim', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ action: 'oku' }) }).then(refreshBadges).catch(() => {});
};

// ---- Mesajlar: tam ekran ----
let dmSeq = 0; // her açma/kapamada artar: yükleme bitince ekran kapatılmışsa zamanlayıcı kurulmasın
let dmPeer = null, dmTimer = null, dmListTimer = null, dmSig = '', dmEditId = null, dmMsgs = [], dmSearchTimer = null;
const isMobileView = () => matchMedia('(max-width: 768px)').matches;
const dmScreen = () => byId('dm-screen');

window.openDM = async function(peer) {
  if (!requireAuth('Mesajları görmek')) return;
  const s = dmScreen();
  const seq = ++dmSeq;
  s.hidden = false; requestAnimationFrame(() => s.classList.add('open'));
  document.body.classList.add('no-scroll');
  loadUsers();
  await dmLoadList();
  if (seq !== dmSeq) return; // yüklenirken kapatıldı
  clearInterval(dmListTimer);
  dmListTimer = setInterval(() => { if (!document.hidden && !byId('dm-search').value.trim()) dmLoadList(); }, 20000);
  if (typeof peer === 'string' && peer) dmOpen(peer); else dmBack();
};
window.closeDM = function() {
  const s = dmScreen(); if (!s || s.hidden) return;
  dmSeq++;
  clearInterval(dmTimer); clearInterval(dmListTimer); hideMsgMenu();
  dmPeer = null; dmEditId = null;
  s.classList.remove('open', 'chat-open');
  setTimeout(() => { if (!s.classList.contains('open')) s.hidden = true; }, 280);
  document.body.classList.remove('no-scroll');
  refreshBadges();
};
window.dmBack = function() {
  clearInterval(dmTimer); hideMsgMenu(); dmPeer = null; dmCancelEdit();
  dmScreen().classList.remove('chat-open');
  byId('dm-chat').hidden = true; byId('dm-empty').hidden = false;
  document.querySelectorAll('.dm-item.active').forEach(e => e.classList.remove('active'));
};
window.dmProfile = function() { if (dmPeer) { const p = dmPeer; closeDM(); openProfile(p); } };

async function dmLoadList() {
  const box = byId('dm-list');
  try {
    const r = await fetch('/api/messages', { headers: authHeaders() });
    if (r.status === 401) return handleSignOut(true);
    const d = await r.json(); if (!r.ok) throw new Error(d.error);
    const list = d.conversations || [];
    box.innerHTML = '';
    if (!list.length) { const e = mkEl('div', 'comments-empty'); e.append(mkEl('i', 'fa-regular fa-comments'), mkEl('p', '', 'Henüz sohbet yok. Yukarıdan bir kişi arayıp başla.')); box.appendChild(e); }
    list.forEach(c => box.appendChild(convItem(c)));
    refreshBadges();
  } catch (err) { box.innerHTML = ''; box.appendChild(mkEl('p', 'dm-note', err.message || 'Mesajlar yüklenemedi.')); }
}
function convItem(c) {
  const b = mkEl('button', 'dm-item' + (c.with === dmPeer ? ' active' : '') + (c.unread ? ' unread' : '')); b.type = 'button'; b.dataset.user = c.with;
  b.appendChild(avatarEl(c.with));
  const body = mkEl('div', 'dm-item-body'); body.appendChild(mkEl('b', '', '@' + c.with)); body.appendChild(mkEl('span', 'dm-prev', (c.from_me ? 'Sen: ' : '') + c.preview));
  b.appendChild(body);
  const meta = mkEl('div', 'dm-item-meta'); meta.appendChild(mkEl('small', '', fmtStamp(c.last_at)));
  if (c.unread) meta.appendChild(mkEl('b', 'badge inline', c.unread > 9 ? '9+' : String(c.unread)));
  b.appendChild(meta);
  b.onclick = () => dmOpen(c.with);
  return b;
}

window.dmSearch = function() { clearTimeout(dmSearchTimer); dmSearchTimer = setTimeout(dmSearchRun, 250); };
function markText(text, q) { const f = document.createDocumentFragment(), i = text.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) { f.append(text); return f; } f.append(text.slice(0, i)); f.appendChild(mkEl('mark', '', text.slice(i, i + q.length))); f.append(text.slice(i + q.length)); return f; }
async function dmSearchRun() {
  const input = byId('dm-search'), q = input.value.trim(), res = byId('dm-results'), list = byId('dm-list');
  if (!q) { res.hidden = true; list.hidden = false; return; }
  res.hidden = false; list.hidden = true;
  let users = suggest(q, 5), msgs = []; // yazım hatasına karşı en yakın kullanıcılar cihazda bulunur
  try { const r = await fetch('/api/messages?q=' + encodeURIComponent(q), { headers: authHeaders() }); if (r.ok) { const d = await r.json(); users = [...new Set([...(d.users || []), ...users])].slice(0, 8); msgs = d.messages || []; } } catch {}
  if (input.value.trim() !== q) return; // eski aramanın sonucu
  res.innerHTML = '';
  if (users.length) {
    res.appendChild(mkEl('h4', 'dm-sec', 'Kişiler'));
    users.forEach(u => { const b = mkEl('button', 'dm-item'); b.type = 'button'; b.appendChild(avatarEl(u)); const body = mkEl('div', 'dm-item-body'); body.appendChild(mkEl('b', '', '@' + u)); body.appendChild(mkEl('span', 'dm-prev', 'Mesaj göndermek için dokun')); b.appendChild(body); b.onclick = () => { input.value = ''; dmSearchRun(); dmOpen(u); }; res.appendChild(b); });
  }
  if (msgs.length) {
    res.appendChild(mkEl('h4', 'dm-sec', 'Mesajlar'));
    msgs.forEach(m => { const b = mkEl('button', 'dm-item'); b.type = 'button'; b.appendChild(avatarEl(m.with)); const body = mkEl('div', 'dm-item-body'); body.appendChild(mkEl('b', '', '@' + m.with)); const p = mkEl('span', 'dm-prev'); p.appendChild(markText((m.from_me ? 'Sen: ' : '') + m.text, q)); body.appendChild(p); b.appendChild(body); b.appendChild(mkEl('small', '', fmtStamp(m.t))); b.onclick = () => { input.value = ''; dmSearchRun(); dmOpen(m.with, m.id); }; res.appendChild(b); });
  }
  if (!users.length && !msgs.length) res.appendChild(mkEl('p', 'dm-note', `“${q}” için sonuç yok.`));
}

window.dmOpen = async function(name, focusId) {
  const peer = String(name).toLowerCase(), seq = dmSeq;
  dmPeer = peer; dmSig = ''; dmCancelEdit();
  byId('dm-empty').hidden = true; byId('dm-chat').hidden = false; dmScreen().classList.add('chat-open');
  byId('dm-title').textContent = '@' + peer; paintAvatar(byId('dm-avatar'), peer);
  document.querySelectorAll('.dm-item').forEach(e => e.classList.toggle('active', e.dataset.user === peer));
  const th = byId('dm-thread'); th.innerHTML = ''; delete th.dataset.has;
  await dmLoad(true, focusId);
  if (seq !== dmSeq || dmPeer !== peer) return; // yüklenirken kapatıldı veya başka sohbete geçildi
  clearInterval(dmTimer); dmTimer = setInterval(() => dmLoad(false), 6000);
  if (matchMedia('(pointer: fine)').matches) byId('dm-input').focus();
};
async function dmLoad(force, focusId) {
  if (!dmPeer || dmScreen().hidden || (document.hidden && !force)) return;
  try {
    const r = await fetch('/api/messages?with=' + encodeURIComponent(dmPeer), { headers: authHeaders() });
    if (r.status === 401) return handleSignOut(true);
    const d = await r.json(); if (!r.ok) throw new Error(d.error);
    const msgs = d.msgs || [], sig = msgs.map(m => m.id + (m.edited ? 'e' : '') + (m.deleted ? 'd' : '') + (m.can_edit ? 'c' : '')).join();
    if (!force && sig === dmSig) return;
    dmSig = sig; dmMsgs = msgs; dmRender(msgs, focusId); refreshBadges();
  } catch (err) { showToast(err.message || 'Mesajlar yüklenemedi.'); }
}
function dmRender(msgs, focusId) {
  const th = byId('dm-thread'), nearBottom = th.scrollHeight - th.scrollTop - th.clientHeight < 140, first = !th.dataset.has;
  th.innerHTML = ''; th.dataset.has = '1';
  if (!msgs.length) th.appendChild(mkEl('p', 'dm-note', 'Henüz mesaj yok. Merhaba de!'));
  let lastDay = '';
  msgs.forEach(m => {
    const day = new Date(m.t).toDateString();
    if (day !== lastDay) { lastDay = day; th.appendChild(mkEl('div', 'dm-day', fmtDay(m.t))); }
    const b = mkEl('div', 'dm-msg' + (m.from === me() ? ' me' : '') + (m.deleted ? ' deleted' : '')); b.dataset.id = m.id;
    b.appendChild(mkEl('span', 'dm-text', m.deleted ? 'Bu mesaj silindi' : m.text));
    const meta = mkEl('span', 'dm-meta'); if (m.edited && !m.deleted) meta.appendChild(mkEl('i', '', 'düzenlendi'));
    const tm = mkEl('time', '', fmtStamp(m.t)); tm.title = new Date(m.t).toLocaleString('tr-TR'); meta.appendChild(tm);
    b.appendChild(meta); th.appendChild(b);
  });
  const hit = focusId && th.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
  if (hit) { hit.scrollIntoView({ block: 'center' }); hit.classList.add('flash'); return; }
  if (first || nearBottom) th.scrollTop = th.scrollHeight;
}

// Mesaj menüsü: bilgisayarda sağ tık, telefonda uzun basma
function hideMsgMenu() { const m = byId('msg-menu'); if (m) { m.hidden = true; m.innerHTML = ''; } }
function showMsgMenu(x, y, m) {
  const menu = byId('msg-menu'); menu.innerHTML = '';
  // offsetWidth/Height animasyondan (küçükten büyüyen açılış) etkilenmez; getBoundingClientRect etkilenir ve menü taşardı
  const place = () => { menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px'; menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px'; };
  const add = (icon, label, fn, cls = '') => { const b = mkEl('button', 'mm-item ' + cls); b.type = 'button'; b.append(mkEl('i', icon), mkEl('span', '', label)); b.onclick = (e) => { e.stopPropagation(); fn(); }; menu.appendChild(b); };
  const mine = m.from === me(), editable = mine && !m.deleted && Date.now() - Date.parse(m.t) < 2 * 3600e3;
  if (!m.deleted) add('fa-regular fa-copy', 'Kopyala', () => { navigator.clipboard?.writeText(m.text).then(() => showToast('Kopyalandı')).catch(() => {}); hideMsgMenu(); });
  if (editable) add('fa-solid fa-pen', 'Düzenle', () => { hideMsgMenu(); dmStartEdit(m); });
  if (mine && !m.deleted) add('fa-regular fa-trash-can', 'Sil', () => {
    menu.innerHTML = ''; menu.appendChild(mkEl('p', 'mm-q', 'Bu mesaj silinsin mi?'));
    const yes = mkEl('button', 'mm-item danger'); yes.type = 'button'; yes.append(mkEl('i', 'fa-regular fa-trash-can'), mkEl('span', '', 'Evet, sil')); yes.onclick = async (e) => { e.stopPropagation(); hideMsgMenu(); await dmDelete(m.id); };
    const no = mkEl('button', 'mm-item'); no.type = 'button'; no.append(mkEl('i', 'fa-solid fa-xmark'), mkEl('span', '', 'Vazgeç')); no.onclick = (e) => { e.stopPropagation(); hideMsgMenu(); };
    menu.append(yes, no); place();
  }, 'danger');
  if (!menu.children.length) return;
  menu.hidden = false; place();
}
let lpTimer = null, lpPos = null, lastMenuAt = 0, longPressAt = 0;
const msgOf = (e) => { const b = e.target.closest?.('#dm-thread .dm-msg'); return b ? dmMsgs.find(m => m.id === b.dataset.id) : null; };
document.addEventListener('contextmenu', e => { const m = msgOf(e); if (!m) return; e.preventDefault(); if (Date.now() - longPressAt < 900) return; lastMenuAt = Date.now(); showMsgMenu(e.clientX, e.clientY, m); });
document.addEventListener('touchstart', e => {
  const t = e.target.closest?.('#dm-thread .dm-msg'); if (!t || e.touches.length !== 1) return;
  const m = dmMsgs.find(x => x.id === t.dataset.id); if (!m) return;
  lpPos = { x: e.touches[0].clientX, y: e.touches[0].clientY }; clearTimeout(lpTimer);
  lpTimer = setTimeout(() => { lpTimer = null; longPressAt = lastMenuAt = Date.now(); navigator.vibrate?.(15); t.classList.add('pressed'); showMsgMenu(lpPos.x, lpPos.y, m); }, 450);
}, { passive: true });
document.addEventListener('touchmove', e => { if (lpTimer && Math.hypot(e.touches[0].clientX - lpPos.x, e.touches[0].clientY - lpPos.y) > 10) { clearTimeout(lpTimer); lpTimer = null; } }, { passive: true });
['touchend', 'touchcancel'].forEach(t => document.addEventListener(t, () => { clearTimeout(lpTimer); lpTimer = null; document.querySelectorAll('.dm-msg.pressed').forEach(x => x.classList.remove('pressed')); }, { passive: true }));
document.addEventListener('click', e => { if (Date.now() - lastMenuAt > 400 && !e.target.closest?.('#msg-menu')) hideMsgMenu(); });
document.addEventListener('scroll', hideMsgMenu, true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const menu = byId('msg-menu');
  if (menu && !menu.hidden) return hideMsgMenu();
  if (!dmScreen().hidden) { if (dmEditId) dmCancelEdit(); else if (isMobileView() && dmPeer) dmBack(); else closeDM(); }
});
function dmStartEdit(m) { dmEditId = m.id; byId('dm-editbar').hidden = false; const i = byId('dm-input'); i.value = m.text; i.focus(); }
window.dmCancelEdit = function() { dmEditId = null; byId('dm-editbar').hidden = true; byId('dm-input').value = ''; };
window.dmSend = async function() {
  const input = byId('dm-input'), text = input.value.trim();
  if (!text || !dmPeer) return;
  input.disabled = true;
  try {
    const editing = dmEditId;
    const r = await fetch('/api/messages', { method: editing ? 'PATCH' : 'POST', headers: authHeaders(), body: JSON.stringify(editing ? { id: editing, text } : { to: dmPeer, text }) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Gönderilemedi.');
    dmCancelEdit(); dmSig = ''; await dmLoad(true); dmLoadList();
  } catch (err) { showToast(err.message); }
  input.disabled = false; input.focus();
};
async function dmDelete(id) {
  try {
    const r = await fetch('/api/messages?id=' + encodeURIComponent(id), { method: 'DELETE', headers: authHeaders() });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Silinemedi.');
    dmSig = ''; await dmLoad(true); dmLoadList(); showToast('Mesaj silindi');
  } catch (err) { showToast(err.message); }
}

// ---- Yorumlar paneli (yeni tasarım) ----
function commentEl(c) {
  const d = mkEl('div', 'comment-item'); d.appendChild(avatarEl(c.username, 'c-avatar'));
  const b = mkEl('div', 'c-body'), head = mkEl('div', 'c-head');
  head.append(mkEl('b', 'username', c.username), mkEl('time', '', timeAgo(c.created_at)));
  b.append(head, mkEl('p', 'c-text', c.text)); d.appendChild(b); return d;
}
function renderCommentsPanel() {
  const post = posts.find(p => p.id === commentsPostId), box = byId('comments-modal-list'); box.innerHTML = '';
  byId('comments-sub').textContent = post ? '@' + post.username + (post.caption ? ' · ' + String(post.caption).slice(0, 40) : '') : '';
  (post?.comments || []).forEach((c, i) => { const el = commentEl(c); el.style.animationDelay = Math.min(i, 8) * 40 + 'ms'; box.appendChild(el); });
  if (!box.children.length) { const e = mkEl('div', 'comments-empty'); e.append(mkEl('i', 'fa-regular fa-comments'), mkEl('p', '', 'Henüz yorum yok. İlk yorumu sen yaz!')); box.appendChild(e); }
  box.scrollTop = box.scrollHeight;
}

// ---- Hikaye etkileşimi: yorum, izleyenler, yorumları yönetme ----
const viewedSent = new Set();
let svHeld = false;
const curStory = () => svGroups[svG]?.items[svI];
async function storyApi(action, id, extra = {}) {
  const r = await fetch('/api/hikaye-etkilesim', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ action, id, ...extra }) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'İşlem başarısız.'); return d;
}
const _showStory = showStory;
showStory = function() { _showStory(); storyAfterShow(); };
function storyAfterShow() {
  const s = curStory(); if (!s) return;
  paintAvatar(byId('sv-avatar'), svGroups[svG].user);
  byId('sv-owner').hidden = !s.mine; byId('sv-reply').hidden = !!s.mine;
  if (s.mine) { byId('sv-views').textContent = s.views ?? 0; byId('sv-ccount').textContent = s.comments ?? 0; }
  else if (!viewedSent.has(s.id)) { viewedSent.add(s.id); storyApi('izle', s.id).catch(() => {}); }
  byId('sv-sheet').hidden = true;
}
function storyPause() { svHeld = true; clearTimeout(svTimer); document.querySelector('#sv-media video')?.pause(); byId('sv-bars').classList.add('paused'); }
function storyResume() { if (!svHeld) return; svHeld = false; byId('sv-bars').classList.remove('paused'); showStory(); }
byId('sv-comment-input')?.addEventListener('focus', storyPause);
byId('sv-comment-input')?.addEventListener('blur', () => setTimeout(storyResume, 150));
window.storyComment = async function() {
  const s = curStory(), input = byId('sv-comment-input'), text = input.value.trim(); if (!s || !text) return;
  input.disabled = true;
  try { await storyApi('yorum', s.id, { text }); input.value = ''; showToast('Yorumun gönderildi'); input.blur(); } catch (err) { showToast(err.message); }
  input.disabled = false;
};
function openStorySheet(title) { storyPause(); byId('sv-sheet-title').textContent = title; const b = byId('sv-sheet-body'); b.innerHTML = ''; b.appendChild(mkEl('p', 'dm-note', 'Yükleniyor...')); byId('sv-sheet').hidden = false; return b; }
window.closeStorySheet = function() { byId('sv-sheet').hidden = true; storyResume(); };
window.storyViewers = async function() {
  const s = curStory(); if (!s) return; const body = openStorySheet('İzleyenler');
  try {
    const d = await storyApi('izleyenler', s.id); body.innerHTML = '';
    if (!d.viewers.length) { const e = mkEl('div', 'comments-empty'); e.append(mkEl('i', 'fa-regular fa-eye'), mkEl('p', '', 'Henüz kimse izlemedi.')); body.appendChild(e); }
    d.viewers.forEach(v => { const row = mkEl('div', 'sv-row'); row.appendChild(avatarEl(v.username)); const t = mkEl('div', 'sv-row-body'); t.append(mkEl('b', '', '@' + v.username), mkEl('small', '', timeAgo(v.t))); row.appendChild(t); body.appendChild(row); });
  } catch (err) { body.innerHTML = ''; body.appendChild(mkEl('p', 'dm-note', err.message)); }
};
window.storyComments = async function() {
  const s = curStory(); if (!s) return; const body = openStorySheet('Yorumlar');
  try {
    const d = await storyApi('yorumlar', s.id); body.innerHTML = '';
    if (!d.comments.length) { const e = mkEl('div', 'comments-empty'); e.append(mkEl('i', 'fa-regular fa-comments'), mkEl('p', '', 'Henüz yorum yok.')); body.appendChild(e); }
    d.comments.forEach(c => {
      const row = mkEl('div', 'sv-row'); row.appendChild(avatarEl(c.username)); const t = mkEl('div', 'sv-row-body'); t.append(mkEl('b', '', '@' + c.username), mkEl('p', 'c-text', c.text), mkEl('small', '', timeAgo(c.t))); row.appendChild(t);
      const del = mkEl('button', 'sv-del'); del.type = 'button'; del.setAttribute('aria-label', 'Yorumu sil'); del.appendChild(mkEl('i', 'fa-regular fa-trash-can'));
      del.onclick = async () => { try { await storyApi('yorum_sil', s.id, { cid: c.id }); row.classList.add('leaving'); setTimeout(() => row.remove(), 260); s.comments = Math.max(0, (s.comments || 1) - 1); byId('sv-ccount').textContent = s.comments; } catch (err) { showToast(err.message); } };
      row.appendChild(del); body.appendChild(row);
    });
  } catch (err) { body.innerHTML = ''; body.appendChild(mkEl('p', 'dm-note', err.message)); }
};
window.closeStory = function() {
  clearTimeout(svTimer);
  document.getElementById('sv-media').innerHTML = '';
  document.getElementById('story-viewer').style.display = 'none';
  document.body.classList.remove('no-scroll');
  renderStories();
};
const _closeStory = window.closeStory;
window.closeStory = function() { svHeld = false; byId('sv-sheet').hidden = true; byId('sv-bars').classList.remove('paused'); _closeStory(); };

// ---- İskelet yükleme görünümü ----
function showSkeleton() {
  const s = byId('posts-stream'); if (!s || s.querySelector('.post-card') || s.querySelector('.skeleton-card')) return;
  for (let i = 0; i < 2; i++) { const c = mkEl('div', 'skeleton-card'); c.innerHTML = '<div class="sk-head"><span class="sk sk-circle"></span><span class="sk sk-line w40"></span></div><div class="sk sk-media"></div><span class="sk sk-line w70"></span><span class="sk sk-line w50"></span>'; s.appendChild(c); }
}

// ---- Dosya ekleme: sürükle-bırak, önizleme, küçültme ----
let selectedKind = null, objUrl = null, dragDepth = 0, workSignal = null;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
function rejectFile(msg) { showToast(msg); const z = byId('file-drop-zone'); z.classList.remove('shake'); void z.offsetWidth; z.classList.add('shake'); }
window.acceptFile = function(f) {
  if (!f) return;
  const isImg = /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name), isVid = /^video\//.test(f.type) || /\.(mp4|webm|mov)$/i.test(f.name);
  if (!isImg && !isVid) return rejectFile('Yalnızca fotoğraf (JPG, PNG, WEBP, GIF, HEIC) veya video (MP4, WEBM, MOV) yükleyebilirsiniz.');
  if (isVid && f.size > 100 * MB) return rejectFile('Video en fazla 100 MB olabilir.');
  if (!isVid && f.size > 20 * MB) return rejectFile('Fotoğraf en fazla 20 MB olabilir.');
  setSelected(f, isVid ? 'video' : 'image');
};
window.handleFileSelect = function(input) { window.acceptFile(input.files[0]); input.value = ''; };
function buildPreview(f, kind) {
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = URL.createObjectURL(f);
  const wrap = mkEl('div', 'pv-item enter');
  const m = mkEl(kind === 'video' ? 'video' : 'img'); m.src = objUrl;
  if (kind === 'video') { m.muted = true; m.loop = true; m.autoplay = true; m.playsInline = true; } else m.alt = 'Önizleme';
  const info = mkEl('div', 'pv-info'); info.append(mkEl('b', '', f.name.length > 30 ? f.name.slice(0, 27) + '…' : f.name), mkEl('small', '', fmtSize(f.size) + (kind === 'video' ? ' · gönderirken yaklaşık 10 MB’a küçültülür' : ' · gönderirken yaklaşık 5 MB’a küçültülür')));
  const x = mkEl('button', 'pv-remove'); x.type = 'button'; x.setAttribute('aria-label', 'Kaldır'); x.setAttribute('data-on-click', 'event.preventDefault(); clearSelectedFile()'); x.appendChild(mkEl('i', 'fa-solid fa-xmark'));
  wrap.append(m, info, x); return wrap;
}
function setSelected(f, kind) {
  selectedFile = f; selectedKind = kind;
  byId('radio-image').checked = kind === 'image'; byId('radio-video').checked = kind === 'video';
  byId('opt-image').classList.toggle('gone', kind === 'video'); // video eklenince "Fotoğraf" seçeneği animasyonla kaybolur
  byId('opt-video').classList.toggle('gone', kind === 'image');
  const prev = byId('drop-preview'), old = prev.firstElementChild;
  byId('drop-idle').hidden = true; prev.hidden = false; byId('compress-info').hidden = true;
  if (old) { old.classList.add('leaving'); setTimeout(() => { prev.replaceChildren(buildPreview(f, kind)); }, 260); } else prev.replaceChildren(buildPreview(f, kind));
}
window.clearSelectedFile = function() {
  selectedFile = null; selectedKind = null;
  const prev = byId('drop-preview'), old = prev.firstElementChild;
  const finish = () => { prev.replaceChildren(); prev.hidden = true; byId('drop-idle').hidden = false; if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; } };
  if (old) { old.classList.add('leaving'); setTimeout(finish, 240); } else finish();
  byId('opt-image').classList.remove('gone'); byId('opt-video').classList.remove('gone'); byId('radio-image').checked = true; byId('compress-info').hidden = true;
};
{
  const zone = byId('file-drop-zone'), box = document.querySelector('#create-modal .modal-box');
  const on = (t, fn) => box.addEventListener(t, fn);
  on('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; zone.classList.add('dragover'); });
  on('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  on('dragleave', e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) zone.classList.remove('dragover'); });
  on('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; zone.classList.remove('dragover'); window.acceptFile(e.dataTransfer.files[0]); });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', e => { if (hasFiles(e)) e.preventDefault(); }); // pencere dışına bırakınca tarayıcı dosyayı açmasın
}
window.closeCreateModal = function() {
  const modal = document.getElementById('create-modal');
  if (modal) modal.style.display = 'none';
  selectedFile = null;
  const label = document.getElementById('file-label-text');
  if (label) label.textContent = 'Bilgisayardan dosya seç (Fotoğraf veya Video)';
  const progress = document.getElementById('upload-progress-box');
  if (progress) progress.style.display = 'none';
};
const _closeCreate = window.closeCreateModal;
window.closeCreateModal = function() { workSignal?.abort?.(); _closeCreate(); byId('file-drop-zone').classList.remove('dragover'); dragDepth = 0; clearSelectedFile(); };

// Fotoğraf: her seferinde yaklaşık 5 MB'a küçültülür, yeniden kodlandığı için konum (EXIF) bilgisi de silinir
async function compressImage(file) {
  const TARGET = 5 * MB;
  if (file.type === 'image/gif') { if (file.size > TARGET) throw new Error('GIF en fazla 5 MB olabilir.'); return file; }
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { try { bmp = await createImageBitmap(file); } catch { throw new Error('Bu fotoğraf biçimi tarayıcıda işlenemedi. JPG veya PNG seçin.'); } }
  let scale = Math.min(1, 2560 / Math.max(bmp.width, bmp.height)), q = 0.9, blob = null;
  for (let i = 0; i < 9; i++) {
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
    blob = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= TARGET) break;
    if (q > 0.6) q = Math.round((q - 0.1) * 100) / 100; else scale *= 0.8;
  }
  bmp.close?.();
  if (!blob || blob.size > TARGET) throw new Error('Fotoğraf 5 MB altına küçültülemedi.');
  return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
}
// Video: her seferinde yaklaşık 10 MB'a küçültülür (tarayıcıda gerçek zamanlı yeniden kodlama, süre kadar sürer)
async function compressVideo(file, onProgress, signal) {
  const TARGET = 10 * MB;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return { file, note: 'Bu tarayıcı video küçültmeyi desteklemiyor, video olduğu gibi yüklenecek.' };
  const url = URL.createObjectURL(file), v = document.createElement('video');
  v.playsInline = true; v.preload = 'auto'; v.src = url;
  let stream = null, ac = null;
  try {
    await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error('Video okunamadı.')); });
    if (!isFinite(v.duration)) { // tarayıcıda kaydedilmiş .webm dosyalarında süre bilgisi olmaz; sona sarınca ortaya çıkar
      await new Promise(res => { v.onseeked = res; v.currentTime = 1e9; setTimeout(res, 3000); });
      await new Promise(res => { v.onseeked = res; v.currentTime = 0; setTimeout(res, 1500); });
    }
    const dur = v.duration;
    if (!isFinite(dur) || dur <= 0) return { file, note: 'Video süresi okunamadı, olduğu gibi yüklenecek.' };
    if (dur > 180) throw new Error('Video en fazla 3 dakika olabilir.');
    const sc = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), w = Math.max(2, Math.round(v.videoWidth * sc / 2) * 2), hh = Math.max(2, Math.round(v.videoHeight * sc / 2) * 2);
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = hh; const ctx = canvas.getContext('2d');
    stream = canvas.captureStream(30);
    try { ac = new (window.AudioContext || window.webkitAudioContext)(); const src = ac.createMediaElementSource(v), dest = ac.createMediaStreamDestination(); src.connect(dest); dest.stream.getAudioTracks().forEach(t => stream.addTrack(t)); } catch { ac = null; }
    const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
    const audioBps = 64000, videoBps = Math.max(250000, Math.floor((TARGET * 8 * 0.9) / dur - audioBps));
    const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: videoBps, audioBitsPerSecond: audioBps });
    const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    const stopped = new Promise(res => { rec.onstop = res; }), ended = new Promise(res => { v.onended = res; });
    let cancelled = false; signal.abort = () => { cancelled = true; try { v.pause(); } catch {} v.dispatchEvent(new Event('ended')); };
    rec.start(1000);
    try { await v.play(); } catch { throw new Error('Tarayıcı video işlemeye izin vermedi, tekrar deneyin.'); }
    (function frame() { if (cancelled || v.ended) return; ctx.drawImage(v, 0, 0, w, hh); onProgress?.(Math.min(1, v.currentTime / dur)); if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(frame); else requestAnimationFrame(frame); })();
    await ended; if (!cancelled) ctx.drawImage(v, 0, 0, w, hh);
    if (rec.state !== 'inactive') rec.stop(); await stopped;
    if (cancelled) throw new Error('İptal edildi.');
    const type = (rec.mimeType || mime || 'video/webm').split(';')[0], blob = new Blob(chunks, { type });
    if (!blob.size) throw new Error('Video küçültülemedi.');
    if (blob.size >= file.size) return { file, note: 'Video zaten küçük, olduğu gibi yüklenecek.' };
    return { file: new File([blob], type === 'video/mp4' ? 'video.mp4' : 'video.webm', { type }) };
  } finally { try { v.pause(); } catch {} URL.revokeObjectURL(url); stream?.getTracks().forEach(t => t.stop()); ac?.close?.(); }
}

window.submitNewPost = async function() {
  if (!currentUser) return openAuthModal('login');
  if (!selectedFile) return showToast('Lütfen bir fotoğraf veya video seçin.');
  const progress = byId('upload-progress-box'), status = byId('upload-status-text'), btn = byId('submit-new-post'), info = byId('compress-info');
  btn.disabled = true; progress.style.display = 'flex'; info.hidden = true;
  const signal = {}; workSignal = signal;
  let cancel = progress.querySelector('.cancel-work'); if (!cancel) { cancel = mkEl('button', 'mini-btn cancel-work', 'Vazgeç'); cancel.type = 'button'; progress.appendChild(cancel); } cancel.hidden = false; cancel.onclick = () => signal.abort?.();
  try {
    const kind = selectedKind || (selectedFile.type.startsWith('video/') ? 'video' : 'image');
    let file = selectedFile, note = '';
    if (kind === 'image') { status.textContent = 'Fotoğraf küçültülüyor...'; file = await compressImage(selectedFile); }
    else { status.textContent = 'Video küçültülüyor %0'; const r = await compressVideo(selectedFile, p => { status.textContent = `Video küçültülüyor %${Math.round(p * 100)}`; }, signal); file = r.file; note = r.note || ''; }
    cancel.hidden = true;
    if (file.size > (kind === 'video' ? 100 : 20) * MB) throw new Error(kind === 'video' ? 'Video en fazla 100 MB olabilir.' : 'Fotoğraf en fazla 20 MB olabilir.');
    info.textContent = note || `${fmtSize(selectedFile.size)} → ${fmtSize(file.size)} (küçültüldü)`; info.hidden = false;
    status.textContent = 'Yükleniyor...';
    let url; try { url = await uploadToCloudinary(file); } catch (e) { throw new Error(e.message && !/fetch/i.test(e.message) ? e.message : 'Dosya yüklenemedi. Bağlantını kontrol edip tekrar dene.'); }
    const story = createMode === 'story';
    const payload = JSON.stringify({ media_url: url, media_type: kind, caption: byId('new-post-caption').value.trim() });
    let r, d;
    for (let i = 0; i < 30; i++) { // her dosya zararlı yazılım taramasından geçer: bitene kadar en fazla ~90 sn bekle
      status.textContent = i ? 'Güvenlik taraması yapılıyor...' : 'Kaydediliyor...';
      r = await fetch(story ? '/api/hikaye' : '/api/posts', { method: 'POST', headers: authHeaders(), body: payload });
      d = await r.json().catch(() => ({}));
      if (r.status !== 202) break;
      status.textContent = 'Güvenlik taraması yapılıyor...';
      await new Promise(res => setTimeout(res, 3000));
    }
    if (r.status === 202) throw new Error('Güvenlik taraması uzun sürdü. Birkaç dakika sonra tekrar dene.');
    if (!r.ok) throw new Error(d.error || 'Kaydedilemedi.');
    if (story) await loadStories(); else { posts.unshift(normalizePost(d.post)); renderPosts(); }
    byId('new-post-caption').value = '';
    closeCreateModal();
    showToast(story ? 'Hikayen paylaşıldı, 24 saat görünecek.' : 'Gönderin paylaşıldı!');
  } catch (err) { if (err.message !== 'İptal edildi.') showToast(err.message); }
  workSignal = null; btn.disabled = false; progress.style.display = 'none';
};
