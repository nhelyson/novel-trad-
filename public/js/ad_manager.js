/**
 * NovelTrad AdManager — Logique Publicitaire "Zéro Gêne / Haut Rendement"
 * - 0 pub sur la page d'accueil
 * - 0 sticky banner (respect total des webviews mobiles TikTok/Discord/iOS)
 * - 1 seul slot discret en bas de fiche série (CLS = 0, lazy-load IntersectionObserver)
 * - Période de grâce en liseuse : 0 pub sur le 1er chapitre de la session,
 *   puis 1 carte sponsor en fin de chapitre (1 chapitre sur 2, cooldown min. 3 min)
 * - 1 carte sponsor propre en fin de volume (au-dessus du bouton Volume Suivant)
 * - 1 slot discret pendant le temps d'attente de traduction PDF/EPUB (#progressSection)
 * - Détection AdBlock douce sur series.html
 */
(function () {
  'use strict';

  const AD_CONFIG = {
    iframeUrl: '/ads/adsterra_300x250.html',
    chapterCooldownMs: 3 * 60 * 1000, // 3 minutes minimum entre deux pubs de fin de chapitre
    spaRefreshCooldownMs: 45000,
    adblockDismissMs: 24 * 60 * 60 * 1000,
    sessionChaptersKey: 'nt_ads_chapters_read',
    sessionLastChapterAdKey: 'nt_ads_last_chapter_ad_ts',
    adblockDismissKey: 'noveltrad_adblock_notice_dismissed'
  };

  const state = {
    loadedSlots: new Map(),
    observer: null
  };

  function trackEvent(name, data) {
    try {
      if (window.umami && typeof window.umami.track === 'function') {
        window.umami.track(name, data || {});
      }
    } catch (_) {}
  }

  function getSessionChapters() {
    try {
      return parseInt(sessionStorage.getItem(AD_CONFIG.sessionChaptersKey) || '0', 10);
    } catch (_) {
      return 0;
    }
  }

  function incrementSessionChapters() {
    const next = getSessionChapters() + 1;
    try {
      sessionStorage.setItem(AD_CONFIG.sessionChaptersKey, String(next));
    } catch (_) {}
    return next;
  }

  function getLastChapterAdTs() {
    try {
      return parseInt(sessionStorage.getItem(AD_CONFIG.sessionLastChapterAdKey) || '0', 10);
    } catch (_) {
      return 0;
    }
  }

  function markChapterAdShown() {
    try {
      sessionStorage.setItem(AD_CONFIG.sessionLastChapterAdKey, String(Date.now()));
    } catch (_) {}
  }

  function isReaderOpen() {
    const pdfReader = document.getElementById('readerOverlay');
    const wnReader = document.getElementById('webnovelReaderOverlay');
    const pdfOpen = pdfReader && getComputedStyle(pdfReader).display !== 'none';
    const wnOpen = wnReader && getComputedStyle(wnReader).display !== 'none';
    return Boolean(pdfOpen || wnOpen);
  }

  function buildIframeHtml(slotId, forceRefresh) {
    const qs = forceRefresh
      ? `?slot=${encodeURIComponent(slotId)}&t=${Date.now()}`
      : `?slot=${encodeURIComponent(slotId)}`;
    return `<iframe src="${AD_CONFIG.iframeUrl}${qs}" width="300" height="250" frameborder="0" scrolling="no" loading="lazy" title="Sponsor NovelTrad" class="nt-ad-iframe"></iframe>`;
  }

  function loadSlot(slotEl, forceRefresh = false) {
    if (!slotEl) return;
    const slotId = slotEl.dataset.adSlot || 'generic';
    const lastLoad = state.loadedSlots.get(slotId) || 0;
    const now = Date.now();

    if (!forceRefresh && lastLoad > 0) return;
    if (forceRefresh && now - lastLoad < AD_CONFIG.spaRefreshCooldownMs) return;

    const frameHost = slotEl.querySelector('.nt-ad-frame-host');
    if (!frameHost) return;

    frameHost.innerHTML = buildIframeHtml(slotId, forceRefresh);
    slotEl.classList.add('is-loaded');
    state.loadedSlots.set(slotId, now);
    trackEvent('ad_slot_impression', { slot: slotId, page: window.location.pathname });
  }

  function createSlotElement(slotId, labelText, extraClass) {
    const slot = document.createElement('div');
    slot.className = `nt-ad-slot ${extraClass || ''}`.trim();
    slot.dataset.adSlot = slotId;
    slot.setAttribute('aria-label', 'Annonce sponsorisée');
    slot.innerHTML = `
      <div class="nt-ad-header">
        <span class="nt-ad-badge"><i class="fa-solid fa-rectangle-ad"></i> ${labelText}</span>
      </div>
      <div class="nt-ad-frame-host nt-ad-frame-300x250"></div>
    `;
    return slot;
  }

  function initIntersectionObserver() {
    const slots = document.querySelectorAll('.nt-ad-slot[data-ad-slot]:not([data-ad-manual])');
    if (!slots.length) return;

    if (!('IntersectionObserver' in window)) {
      slots.forEach((el) => loadSlot(el));
      return;
    }

    if (state.observer) state.observer.disconnect();
    state.observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            loadSlot(entry.target);
            state.observer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '220px 0px', threshold: 0.05 }
    );

    slots.forEach((el) => {
      if (!el.classList.contains('is-loaded')) {
        state.observer.observe(el);
      }
    });
  }

  // --- WEBNOVEL READER : PÉRIODE DE GRÂCE (CH.1 = 0 PUB) + 1/2 + COOLDOWN 3 MIN ---
  function initWebnovelChapterAdHook() {
    const wnContent = document.getElementById('webnovelContent');
    if (!wnContent) return;

    let lastChapterSignature = '';

    const handleChapterRendered = () => {
      const textLen = (wnContent.textContent || '').trim().length;
      if (textLen < 120 || wnContent.querySelector('.wn-error-msg')) return;

      const titleEl = document.getElementById('wnChapterTitle');
      const sig = `${titleEl ? titleEl.textContent : ''}_${textLen}`;
      if (sig === lastChapterSignature) return;
      lastChapterSignature = sig;

      const count = incrementSessionChapters();
      // Règle 1 : Période de grâce sur le 1er chapitre de la session
      if (count <= 1) return;
      // Règle 2 : 1 chapitre sur 2 (chapitres 2, 4, 6...)
      if (count % 2 !== 0) return;
      // Règle 3 : Cooldown minimum de 3 minutes entre deux pubs de chapitre
      const now = Date.now();
      if (now - getLastChapterAdTs() < AD_CONFIG.chapterCooldownMs) return;

      if (wnContent.querySelector('#wnEndChapterAdSlot')) return;

      const slot = createSlotElement(
        'webnovel_chapter_end',
        'Sponsor de fin de chapitre',
        'nt-ad-reader-end'
      );
      slot.id = 'wnEndChapterAdSlot';

      // Insérer juste avant le footer de navigation si présent, sinon à la fin
      const footer = wnContent.querySelector('.wn-chapter-footer, .wn-nav-footer');
      if (footer && footer.parentNode === wnContent) {
        wnContent.insertBefore(slot, footer);
      } else {
        wnContent.appendChild(slot);
      }

      loadSlot(slot, true);
      markChapterAdShown();
    };

    new MutationObserver(() => {
      clearTimeout(wnContent._ntAdTimer);
      wnContent._ntAdTimer = setTimeout(handleChapterRendered, 220);
    }).observe(wnContent, { childList: true });
  }

  // --- ÉCRAN DE TRADUCTION PDF/EPUB (#progressSection) : TEMPS MORT NATUREL ---
  function initTranslationProgressAd() {
    const progressSection = document.getElementById('progressSection');
    const translateSlot = document.getElementById('ntTranslateAdSlot');
    if (!progressSection || !translateSlot) return;

    const checkVisible = () => {
      const visible = !progressSection.classList.contains('hidden') && getComputedStyle(progressSection).display !== 'none';
      if (visible) {
        loadSlot(translateSlot, true);
      }
    };

    new MutationObserver(checkVisible).observe(progressSection, {
      attributes: true,
      attributeFilter: ['class', 'style']
    });
  }

  // --- MASQUAGE DU DOCK MOBILE QUAND UNE LISEUSE S'OUVRE ---
  function initReaderVisibilityWatcher() {
    const mobileNav = document.getElementById('ntMobileBottomNav');
    if (!mobileNav) return;

    document.body.classList.add('nt-has-mobile-bnav');

    const updateVisibility = () => {
      mobileNav.style.display = isReaderOpen() ? 'none' : '';
    };

    const targets = [
      document.getElementById('readerOverlay'),
      document.getElementById('webnovelReaderOverlay')
    ].filter(Boolean);

    targets.forEach((el) => {
      new MutationObserver(updateVisibility).observe(el, {
        attributes: true,
        attributeFilter: ['style', 'class']
      });
    });
  }

  // --- CORRECTION DU WORDING DANS LA MODALE DE TÉLÉCHARGEMENT ---
  function initDownloadModalCopyPatch() {
    const patch = () => {
      const desc = document.querySelector('#downloadSponsorModal .download-sponsor-desc');
      if (desc && desc.textContent.includes('sans pub pendant la lecture')) {
        desc.innerHTML =
          'NovelTrad est <strong>100% gratuit</strong> grâce à nos sponsors. Patientez quelques secondes pour soutenir la traduction et débloquer votre fichier.';
      }
    };
    new MutationObserver(patch).observe(document.body, { childList: true, subtree: false });
  }

  // --- DÉTECTION ADBLOCK DOUCE (UNIQUEMENT SUR SERIES.HTML) ---
  function initGentleAdblockNotice() {
    if (!window.location.pathname.includes('series.html')) return;

    try {
      const dismissedAt = parseInt(localStorage.getItem(AD_CONFIG.adblockDismissKey) || '0', 10);
      if (Date.now() - dismissedAt < AD_CONFIG.adblockDismissMs) return;
    } catch (_) {}

    const bait = document.createElement('div');
    bait.className = 'adsbox ad-banner pub_300x250';
    bait.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;';
    document.body.appendChild(bait);

    setTimeout(() => {
      const blocked = bait.offsetHeight === 0 || getComputedStyle(bait).display === 'none';
      bait.remove();
      if (!blocked) return;

      trackEvent('adblock_detected', { page: 'series' });
      const host = document.querySelector('.series-page-body');
      if (!host || document.getElementById('ntAdblockNotice')) return;

      const notice = document.createElement('div');
      notice.id = 'ntAdblockNotice';
      notice.className = 'nt-adblock-notice';
      notice.innerHTML = `
        <div class="nt-adblock-icon"><i class="fa-solid fa-shield-heart"></i></div>
        <div class="nt-adblock-text">
          <strong>Bloqueur de publicité détecté</strong>
          <p>NovelTrad finance ses serveurs et ses traductions grâce à quelques sponsors discrets. Ajoutez-nous à votre liste blanche pour nous soutenir gratuitement !</p>
        </div>
        <button type="button" class="nt-adblock-close" aria-label="Fermer"><i class="fa-solid fa-xmark"></i></button>
      `;
      host.insertBefore(notice, host.firstChild);

      notice.querySelector('.nt-adblock-close')?.addEventListener('click', () => {
        notice.remove();
        try {
          localStorage.setItem(AD_CONFIG.adblockDismissKey, Date.now().toString());
        } catch (_) {}
      });
    }, 1200);
  }

  function init() {
    initIntersectionObserver();
    initWebnovelChapterAdHook();
    initTranslationProgressAd();
    initReaderVisibilityWatcher();
    initDownloadModalCopyPatch();
    initGentleAdblockNotice();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.NovelTradAds = {
    loadSlot,
    createSlotElement,
    trackEvent
  };
})();
