/**
 * NovelTrad Growth & Option 3 In-Reader Navigation Controller
 * - Accès à tout moment :
 *     1) Titre cliquable (▾) en haut de la liseuse -> menu Précédent / Suivant + liste des volumes/chapitres
 *     2) Sélecteur Précédent / Suivant + liste en haut du Sommaire (☰)
 * - En fin de lecture :
 *     Bloc « ← Volume/Chapitre précédent | Volume/Chapitre suivant → » + sponsor discret au-dessus
 * - Gère automatiquement les séries à Volumes (Light Novels) ET les séries à Chapitres uniquement.
 */
(function () {
  'use strict';

  const seriesCache = new Map();

  async function getSeriesData(seriesId) {
    if (!seriesId) return window.currentSeries || null;
    if (window.currentSeries && window.currentSeries.id === seriesId) {
      return window.currentSeries;
    }
    if (seriesCache.has(seriesId)) {
      return seriesCache.get(seriesId);
    }
    try {
      const res = await fetch(`/api/catalog/series/${encodeURIComponent(seriesId)}`);
      if (!res.ok) return null;
      const data = await res.json();
      const series = data.series || data;
      if (series && series.id) {
        seriesCache.set(series.id, series);
        return series;
      }
    } catch (_) {}
    return null;
  }

  function normalizeVolumeNumber(vol, fallbackIndex) {
    if (!vol) return fallbackIndex + 1;
    const raw = vol.volume_number ?? vol.volumeNumber ?? vol.number;
    const num = Number(raw);
    if (!Number.isNaN(num) && num > 0) return num;
    const titleStr = String(vol.title || '');
    const m = titleStr.match(/(?:tome|volume|vol\.?|chapitre|ch\.?)\s*(\d+)/i);
    if (m) return Number(m[1]);
    return fallbackIndex + 1;
  }

  function extractFileKey(val) {
    if (!val) return '';
    return String(val).replace(/^.*[/\\]/, '').replace(/\.(epub|pdf)$/i, '').toLowerCase();
  }

  function buildBookEntry(series, vol, idx, isChapter) {
    const num = normalizeVolumeNumber(vol, idx);
    const unitLabel = isChapter ? 'Chapitre' : 'Volume';
    const shortTitle = vol.title || `${unitLabel} ${num}`;
    const formatRaw = String(vol.format || vol.file_type || vol.file_path || '').toLowerCase();

    return {
      index: idx,
      num,
      isChapter,
      unitLabel,
      shortTitle,
      book: {
        id: vol.id || `${series.id}_vol_${num}`,
        title: `${series.title || 'Série'} - ${shortTitle}`,
        seriesId: series.id,
        volumeNumber: num,
        format: formatRaw.includes('pdf') ? 'pdf' : 'epub',
        file_path: vol.file_path || vol.filePath || '',
        fileKey: vol.file_key || vol.fileKey || extractFileKey(vol.file_path || vol.filePath || vol.id),
        cover: vol.cover || vol.cover_url || series.cover || series.cover_url || ''
      }
    };
  }

  async function resolveSeriesUnitsContext(bookRef) {
    if (!bookRef) return null;
    const seriesId = bookRef.seriesId || bookRef.series_id || (window.currentSeries && window.currentSeries.id);
    const series = await getSeriesData(seriesId);
    if (!series) return null;

    const isChapter = series.unit_type === 'chapters';
    const rawVolumes = Array.isArray(series.volumes) ? [...series.volumes] : [];
    if (!rawVolumes.length) return null;

    rawVolumes.sort((a, b) => normalizeVolumeNumber(a, 0) - normalizeVolumeNumber(b, 0));
    const units = rawVolumes.map((v, i) => buildBookEntry(series, v, i, isChapter));

    const currentKey = extractFileKey(bookRef.file_path || bookRef.filePath || bookRef.fileKey || bookRef.id);
    const currentNum = Number(bookRef.volumeNumber ?? bookRef.volume_number);

    let currentIndex = units.findIndex((u) => {
      if (bookRef.id && u.book.id && u.book.id === bookRef.id) return true;
      const uKey = extractFileKey(u.book.file_path || u.book.fileKey || u.book.id);
      if (currentKey && uKey && uKey === currentKey) return true;
      return false;
    });

    if (currentIndex === -1 && !Number.isNaN(currentNum) && currentNum > 0) {
      currentIndex = units.findIndex((u) => u.num === currentNum);
    }
    if (currentIndex === -1) return null;

    return {
      series,
      isChapter,
      unitWord: isChapter ? 'chapitre' : 'volume',
      unitWordCap: isChapter ? 'Chapitre' : 'Volume',
      units,
      currentIndex,
      current: units[currentIndex],
      prev: currentIndex > 0 ? units[currentIndex - 1] : null,
      next: currentIndex + 1 < units.length ? units[currentIndex + 1] : null
    };
  }

  function openUnitEntry(entry, mode) {
    if (!entry || !entry.book) return;
    closeUnitDropdown();
    window._nextVolumeInReader = entry.book;

    if (mode === 'webnovel-eco' && typeof window.openVolumeWebnovelReader === 'function' && entry.book.fileKey) {
      window.openVolumeWebnovelReader(entry.book.fileKey, 1, entry.book.title);
      return;
    }
    if (typeof window.openBookReader === 'function') {
      window.openBookReader(entry.book);
    }
  }

  // =========================================================================
  // 1. MENU DÉROULANT SUR LE TITRE (▾) + SÉLECTEUR DANS LE SOMMAIRE (☰)
  // =========================================================================
  function getOrCreateDropdown() {
    let dd = document.getElementById('ntUnitDropdown');
    if (!dd) {
      dd = document.createElement('div');
      dd.id = 'ntUnitDropdown';
      dd.className = 'nt-unit-dropdown';
      document.body.appendChild(dd);

      document.addEventListener('click', (e) => {
        if (!dd.classList.contains('open')) return;
        if (dd.contains(e.target) || e.target.closest('#readerTitle')) return;
        dd.classList.remove('open');
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') dd.classList.remove('open');
      });
    }
    return dd;
  }

  function closeUnitDropdown() {
    const dd = document.getElementById('ntUnitDropdown');
    if (dd) dd.classList.remove('open');
  }

  function renderDropdownContent(ctx) {
    const dd = getOrCreateDropdown();
    dd.innerHTML = `
      <div class="nt-unit-dropdown-head">
        <div class="nt-unit-dropdown-label">${ctx.isChapter ? 'Chapitres' : 'Volumes'} de la série (${ctx.units.length})</div>
        <div class="nt-unit-nav-pair">
          <button type="button" class="nt-unit-nav-btn" id="ntDdPrevBtn" ${ctx.prev ? '' : 'disabled'}>
            <i class="fa-solid fa-chevron-left"></i> ${ctx.unitWordCap} préc.
          </button>
          <button type="button" class="nt-unit-nav-btn primary" id="ntDdNextBtn" ${ctx.next ? '' : 'disabled'}>
            ${ctx.unitWordCap} suiv. <i class="fa-solid fa-chevron-right"></i>
          </button>
        </div>
      </div>
      <ul class="nt-unit-list">
        ${ctx.units
          .map(
            (u) => `
          <li>
            <button type="button" class="nt-unit-list-item ${u.index === ctx.currentIndex ? 'current' : ''}" data-unit-idx="${u.index}">
              <span>${u.shortTitle}</span>
              ${u.index === ctx.currentIndex ? '<i class="fa-solid fa-book-open"></i>' : ''}
            </button>
          </li>`
          )
          .join('')}
      </ul>
    `;

    dd.querySelector('#ntDdPrevBtn')?.addEventListener('click', () => openUnitEntry(ctx.prev));
    dd.querySelector('#ntDdNextBtn')?.addEventListener('click', () => openUnitEntry(ctx.next));
    dd.querySelectorAll('[data-unit-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-unit-idx'));
        if (idx !== ctx.currentIndex && ctx.units[idx]) {
          openUnitEntry(ctx.units[idx]);
        } else {
          closeUnitDropdown();
        }
      });
    });
  }

  function renderSidebarSwitcher(ctx) {
    const sidebar = document.getElementById('readerSidebar');
    if (!sidebar) return;

    let box = sidebar.querySelector('#ntSidebarSeriesBox');
    if (ctx.units.length <= 1) {
      if (box) box.remove();
      return;
    }

    if (!box) {
      box = document.createElement('div');
      box.id = 'ntSidebarSeriesBox';
      box.className = 'nt-sidebar-series-box';
      const tocList = sidebar.querySelector('#readerTocList');
      if (tocList && tocList.parentNode) {
        tocList.parentNode.insertBefore(box, tocList);
      } else {
        sidebar.insertBefore(box, sidebar.firstChild);
      }
    }

    box.innerHTML = `
      <div class="nt-unit-dropdown-label">${ctx.isChapter ? 'Navigation Chapitres' : 'Navigation Volumes'} (${ctx.currentIndex + 1}/${ctx.units.length})</div>
      <select class="nt-sidebar-series-select" id="ntSidebarUnitSelect" aria-label="Changer de ${ctx.unitWord}">
        ${ctx.units
          .map(
            (u) =>
              `<option value="${u.index}" ${u.index === ctx.currentIndex ? 'selected' : ''}>${u.shortTitle}</option>`
          )
          .join('')}
      </select>
      <div class="nt-unit-nav-pair">
        <button type="button" class="nt-unit-nav-btn" id="ntSbPrevBtn" ${ctx.prev ? '' : 'disabled'}>
          <i class="fa-solid fa-chevron-left"></i> Précédent
        </button>
        <button type="button" class="nt-unit-nav-btn primary" id="ntSbNextBtn" ${ctx.next ? '' : 'disabled'}>
          Suivant <i class="fa-solid fa-chevron-right"></i>
        </button>
      </div>
    `;

    box.querySelector('#ntSidebarUnitSelect')?.addEventListener('change', (e) => {
      const idx = Number(e.target.value);
      if (idx !== ctx.currentIndex && ctx.units[idx]) {
        openUnitEntry(ctx.units[idx]);
      }
    });
    box.querySelector('#ntSbPrevBtn')?.addEventListener('click', () => openUnitEntry(ctx.prev));
    box.querySelector('#ntSbNextBtn')?.addEventListener('click', () => openUnitEntry(ctx.next));
  }

  // =========================================================================
  // 2. CONTRÔLEUR PRINCIPAL DE LA LISEUSE EPUB / PDF (#readerOverlay)
  // =========================================================================
  function initReaderNavigationOption3() {
    const readerOverlay = document.getElementById('readerOverlay');
    const readerTitle = document.getElementById('readerTitle');
    if (!readerOverlay) return;

    let lastResolvedKey = '';

    async function syncReaderUnits() {
      const isOpen = getComputedStyle(readerOverlay).display !== 'none';
      if (!isOpen || !window.currentBookRef) {
        closeUnitDropdown();
        return;
      }

      const key =
        window.currentBookRef.id ||
        window.currentBookRef.file_path ||
        window.currentBookRef.title ||
        '';
      if (key && key === lastResolvedKey && window._ntUnitsCtx) {
        return;
      }
      lastResolvedKey = key;

      const ctx = await resolveSeriesUnitsContext(window.currentBookRef);
      window._ntUnitsCtx = ctx;
      window._nextVolumeInReader = ctx && ctx.next ? ctx.next.book : null;

      if (!ctx || ctx.units.length <= 1) {
        if (readerTitle) {
          readerTitle.classList.remove('nt-title-switcher-active');
          readerTitle.onclick = null;
          readerTitle.querySelector('.nt-title-caret')?.remove();
        }
        return;
      }

      // 1. Rendre le titre de la liseuse cliquable (▾)
      if (readerTitle) {
        readerTitle.classList.add('nt-title-switcher-active');
        readerTitle.title = `Cliquer pour changer de ${ctx.unitWord}`;
        if (!readerTitle.querySelector('.nt-title-caret')) {
          const caret = document.createElement('i');
          caret.className = 'fa-solid fa-chevron-down nt-title-caret';
          readerTitle.appendChild(caret);
        }
        readerTitle.onclick = (e) => {
          e.stopPropagation();
          renderDropdownContent(ctx);
          const dd = getOrCreateDropdown();
          const rect = readerTitle.getBoundingClientRect();
          dd.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - 356)) + 'px';
          dd.classList.toggle('open');
        };
      }

      // 2. Injecter le sélecteur dans le Sommaire (☰)
      renderSidebarSwitcher(ctx);
    }

    new MutationObserver(() => {
      clearTimeout(readerOverlay._ntSyncTimer);
      readerOverlay._ntSyncTimer = setTimeout(syncReaderUnits, 220);
    }).observe(readerOverlay, { attributes: true, attributeFilter: ['style', 'class'] });

    if (readerTitle) {
      new MutationObserver(() => {
        lastResolvedKey = '';
        clearTimeout(readerOverlay._ntSyncTimer);
        readerOverlay._ntSyncTimer = setTimeout(syncReaderUnits, 220);
      }).observe(readerTitle, { childList: true, characterData: true });
    }

    // 3. Carte de fin de lecture : Sponsor + « ← Volume/Chapitre précédent | suivant → »
    new MutationObserver(async () => {
      const completionWrap = document.getElementById('streamVolumeCompletionWrap');
      if (!completionWrap || completionWrap.dataset.ntEnhanced === '1') return;
      completionWrap.dataset.ntEnhanced = '1';

      // Bloc sponsor propre au-dessus de la carte de fin
      if (window.NovelTradAds && !completionWrap.querySelector('#ntEndVolumeAdSlot')) {
        const adSlot = window.NovelTradAds.createSlotElement(
          'reader_volume_end',
          'Sponsor de fin de lecture',
          'nt-ad-reader-end'
        );
        adSlot.id = 'ntEndVolumeAdSlot';
        completionWrap.insertBefore(adSlot, completionWrap.firstChild);
        window.NovelTradAds.loadSlot(adSlot, true);
      }

      const ctx = window._ntUnitsCtx || (await resolveSeriesUnitsContext(window.currentBookRef));
      if (!ctx || (!ctx.prev && !ctx.next)) return;

      const cardHost = completionWrap.querySelector('.stream-book-completed-card');
      if (!cardHost || cardHost.querySelector('#ntEndUnitNavCard')) return;

      const navCard = document.createElement('div');
      navCard.id = 'ntEndUnitNavCard';
      navCard.className = 'nt-end-unit-nav-card';
      navCard.innerHTML = `
        ${
          ctx.next
            ? `<div class="nt-end-unit-preview">
                ${ctx.next.book.cover ? `<img src="${ctx.next.book.cover}" alt="${ctx.next.shortTitle}" class="nt-next-unit-cover" loading="lazy">` : ''}
                <div class="nt-next-unit-body">
                  <div class="nt-next-unit-eyebrow"><i class="fa-solid fa-bolt"></i> ${ctx.unitWordCap} suivant disponible</div>
                  <h4 class="nt-next-unit-title">${ctx.next.shortTitle}</h4>
                </div>
              </div>`
            : ''
        }
        <div class="nt-end-unit-buttons">
          <button type="button" class="nt-end-unit-btn" id="ntEndPrevUnitBtn" ${ctx.prev ? '' : 'disabled'}>
            <i class="fa-solid fa-arrow-left"></i>
            <span>${ctx.unitWordCap} précédent</span>
          </button>
          <button type="button" class="nt-end-unit-btn primary" id="ntEndNextUnitBtn" ${ctx.next ? '' : 'disabled'}>
            <span>${ctx.unitWordCap} suivant</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      `;

      const actionsRow = cardHost.querySelector('.completed-actions-row');
      if (actionsRow) {
        cardHost.insertBefore(navCard, actionsRow);
      } else {
        cardHost.appendChild(navCard);
      }

      navCard.querySelector('#ntEndPrevUnitBtn')?.addEventListener('click', () => openUnitEntry(ctx.prev));
      navCard.querySelector('#ntEndNextUnitBtn')?.addEventListener('click', () => openUnitEntry(ctx.next));
    }).observe(readerOverlay, { childList: true, subtree: true });
  }

  // =========================================================================
  // 3. WEBNOVEL READER (MODE ÉCO VOLUME) : PRÉCÉDENT / SUIVANT EN FIN DE VOLUME
  // =========================================================================
  function initWebnovelVolumeNavHook() {
    const wnContent = document.getElementById('webnovelContent');
    if (!wnContent) return;

    const enhanceEndOfVolume = async () => {
      const ctxVol = window._activeVolumeContext;
      if (!ctxVol || !ctxVol.isVolume || !ctxVol.volumeKey) return;

      const nextBtn = wnContent.querySelector('#wnFooterNextBtn');
      if (!nextBtn || !nextBtn.disabled) return;
      if (wnContent.querySelector('#ntWnEndUnitCard')) return;

      const ctx = await resolveSeriesUnitsContext({
        fileKey: ctxVol.volumeKey,
        file_path: ctxVol.volumeKey,
        title: ctxVol.volumeTitle,
        seriesId: window.currentSeries && window.currentSeries.id
      });
      if (!ctx || (!ctx.prev && !ctx.next)) return;

      const card = document.createElement('div');
      card.id = 'ntWnEndUnitCard';
      card.className = 'nt-end-unit-nav-card';
      card.innerHTML = `
        ${
          ctx.next
            ? `<div class="nt-end-unit-preview">
                ${ctx.next.book.cover ? `<img src="${ctx.next.book.cover}" alt="${ctx.next.shortTitle}" class="nt-next-unit-cover" loading="lazy">` : ''}
                <div class="nt-next-unit-body">
                  <div class="nt-next-unit-eyebrow"><i class="fa-solid fa-trophy"></i> Fin du ${ctx.unitWord}</div>
                  <h4 class="nt-next-unit-title">${ctx.next.shortTitle}</h4>
                </div>
              </div>`
            : ''
        }
        <div class="nt-end-unit-buttons">
          <button type="button" class="nt-end-unit-btn" id="ntWnPrevVolBtn" ${ctx.prev ? '' : 'disabled'}>
            <i class="fa-solid fa-arrow-left"></i> <span>${ctx.unitWordCap} précédent</span>
          </button>
          <button type="button" class="nt-end-unit-btn primary" id="ntWnNextVolBtn" ${ctx.next ? '' : 'disabled'}>
            <span>${ctx.unitWordCap} suivant</span> <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      `;
      wnContent.appendChild(card);

      card.querySelector('#ntWnPrevVolBtn')?.addEventListener('click', () => openUnitEntry(ctx.prev, 'webnovel-eco'));
      card.querySelector('#ntWnNextVolBtn')?.addEventListener('click', () => openUnitEntry(ctx.next, 'webnovel-eco'));
    };

    new MutationObserver(() => {
      clearTimeout(wnContent._ntNextVolTimer);
      wnContent._ntNextVolTimer = setTimeout(enhanceEndOfVolume, 260);
    }).observe(wnContent, { childList: true });
  }

  // =========================================================================
  // 4. MOBILE BOTTOM APP BAR (SERIES.HTML)
  // =========================================================================
  function initMobileBottomBar() {
    const nav = document.getElementById('ntMobileBottomNav');
    if (!nav) return;

    const isSeriesPage = window.location.pathname.includes('series.html');
    const btns = nav.querySelectorAll('.nt-bnav-btn');

    function setActive(id) {
      btns.forEach((b) => b.classList.toggle('active', b.id === id));
    }

    const bind = (id, handler) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', (e) => {
          e.preventDefault();
          handler();
        });
      }
    };

    bind('ntBnavHome', () => {
      if (isSeriesPage) {
        window.location.href = '/index.html';
        return;
      }
      document.getElementById('tabHomeBtn')?.click();
      setActive('ntBnavHome');
    });

    bind('ntBnavCatalog', () => {
      if (isSeriesPage) {
        window.location.href = '/index.html#catalog';
        return;
      }
      document.getElementById('tabCatalogBtn')?.click();
      setActive('ntBnavCatalog');
    });

    bind('ntBnavLibrary', () => {
      if (isSeriesPage) {
        window.location.href = '/index.html#library';
        return;
      }
      document.getElementById('tabLibraryBtn')?.click();
      setActive('ntBnavLibrary');
    });

    bind('ntBnavSearch', () => {
      setActive('ntBnavSearch');
      const mobileToggle = document.getElementById('navMobileSearchToggle');
      const desktopSearch = document.getElementById('navGlobalSearchInput');
      if (mobileToggle && getComputedStyle(mobileToggle).display !== 'none') {
        mobileToggle.click();
      } else if (desktopSearch) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setTimeout(() => desktopSearch.focus(), 200);
      }
    });
  }

  // =========================================================================
  // 5. HYDRATATION DU HERO ÉDITORIAL (SCORE RING, SYNOPSIS 3 LIGNES, ORIGINE)
  // =========================================================================
  function initSeriesEditorialHero() {
    const teaserEl = document.getElementById('ntHeroSynopsisTeaser');
    const moreBtn = document.getElementById('ntHeroSynopsisMoreBtn');
    const scoreNumEl = document.getElementById('ntScoreRingNumber');
    const scoreCircle = document.getElementById('ntScoreRingCircle');
    const scoreCaption = document.getElementById('ntScoreRingCaption');
    const viewsPill = document.getElementById('ntHeroViewsPill');
    const viewsVal = document.getElementById('ntHeroViewsVal');
    const originItem = document.getElementById('ntHeroOriginItem');
    const originVal = document.getElementById('ntHeroOriginVal');
    const fullSynopsisEl = document.getElementById('seriesSynopsis');

    if (!teaserEl && !scoreNumEl) return;

    const cleanSynopsisText = (raw) =>
      String(raw || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s*\(Source\s*:[^)]+\)\s*/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    const syncHeroData = () => {
      const s = window.currentSeries;

      // 1. Synopsis teaser (3 lignes)
      const synText = cleanSynopsisText(
        (s && (s.synopsis_fr || s.synopsis)) ||
          (fullSynopsisEl ? fullSynopsisEl.textContent : '')
      );
      if (teaserEl && synText && !/Chargement des informations/i.test(synText)) {
        teaserEl.textContent = synText;
        if (moreBtn && synText.length > 160) {
          moreBtn.classList.remove('hidden');
        }
      }

      if (!s) return;

      // 2. Origine dans la ligne pipe (ex: Japon / Corée / France)
      if (originItem && originVal && s.origin && String(s.origin).trim()) {
        originVal.textContent = String(s.origin).trim();
        originItem.classList.remove('hidden');
      }

      // 3. Score Ring SVG (note sur 5)
      const rating = Math.min(5, Math.max(0, parseFloat(s.rating) || 4.8));
      if (scoreNumEl) scoreNumEl.textContent = rating.toFixed(1);
      if (scoreCircle) {
        const circumference = 2 * Math.PI * 40; // r=40 -> 251.33
        const offset = circumference * (1 - rating / 5);
        scoreCircle.style.strokeDasharray = circumference.toFixed(2);
        scoreCircle.style.strokeDashoffset = offset.toFixed(2);
      }

      const ratingCount = s.rating_count || (s.ratings_data && s.ratings_data.count) || 0;
      if (scoreCaption) {
        scoreCaption.textContent = ratingCount > 0 ? `${ratingCount} avis` : 'Note lecteurs';
      }

      // 4. Vues
      const views = Number(s.views || 0);
      if (viewsPill && viewsVal && views > 0) {
        viewsVal.textContent = `${views} vue${views > 1 ? 's' : ''}`;
        viewsPill.classList.remove('hidden');
      }
    };

    if (moreBtn) {
      moreBtn.addEventListener('click', () => {
        const synTabBtn = document.querySelector('#seriesNavTabsBar .series-tab-btn[data-tab="synopsis"]');
        if (synTabBtn) {
          synTabBtn.click();
          document.getElementById('seriesNavTabsBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    syncHeroData();
    if (fullSynopsisEl) {
      new MutationObserver(syncHeroData).observe(fullSynopsisEl, { childList: true, subtree: true, characterData: true });
    }
    // Poll briefly until window.currentSeries is populated by series_logic.js
    let tries = 0;
    const poll = setInterval(() => {
      syncHeroData();
      if (window.currentSeries || ++tries > 25) clearInterval(poll);
    }, 200);
  }

  function initCtrlKSearch() {
    if (window._ntCtrlKBound) return;
    window._ntCtrlKBound = true;
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const searchInput = document.getElementById('navGlobalSearchInput');
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
      }
    });
  }

  // =========================================================================
  // 6. BIBLIOTHÈQUE ÉDITORIALE : ONGLET « FICHIERS LOCAUX » DÉDIÉ
  // =========================================================================
  function initLibraryLocalTab() {
    const localTab = document.getElementById('ntLibLocalTab');
    const localBar = document.getElementById('ntLibLocalBar');
    const subMenu = document.getElementById('librarySubMenu');
    if (!localTab || !localBar || !subMenu) return;

    const realEpubPill = subMenu.querySelector('.lib-pill[data-filter="epub"]');
    const realPdfPill = subMenu.querySelector('.lib-pill[data-filter="pdf"]');
    const chips = localBar.querySelectorAll('.nt-lib-local-chip');

    localTab.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      subMenu.querySelectorAll('.lib-pill').forEach((p) => p.classList.remove('active'));
      localTab.classList.add('active');
      localBar.classList.add('open');
      // Activer EPUB par défaut dans l'onglet Fichiers locaux
      chips.forEach((c) => c.classList.toggle('active', c.dataset.localFmt === 'epub'));
      realEpubPill?.click();
      // Garder l'état visuel actif sur Fichiers locaux
      setTimeout(() => {
        subMenu.querySelectorAll('.lib-pill').forEach((p) => p.classList.remove('active'));
        localTab.classList.add('active');
      }, 0);
    });

    // Fermer le tiroir Fichiers locaux quand on clique sur un onglet lecteur (Tous / En cours / Ma Liste / Terminés)
    subMenu.querySelectorAll('.lib-pill[data-filter]').forEach((pill) => {
      const f = pill.dataset.filter;
      if (f === 'epub' || f === 'pdf') return;
      pill.addEventListener('click', () => {
        localTab.classList.remove('active');
        localBar.classList.remove('open');
      });
    });

    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const fmt = chip.dataset.localFmt;
        chips.forEach((c) => c.classList.toggle('active', c === chip));
        if (fmt === 'pdf') realPdfPill?.click();
        else realEpubPill?.click();
        setTimeout(() => {
          subMenu.querySelectorAll('.lib-pill').forEach((p) => p.classList.remove('active'));
          localTab.classList.add('active');
        }, 0);
      });
    });

    // Relier les boutons d'import/dossiers du tiroir aux vrais handlers existants
    document.getElementById('ntLocalImportBtn')?.addEventListener('click', () => {
      document.getElementById('btnSmartAdd')?.click();
    });
    document.getElementById('ntLocalFoldersBtn')?.addEventListener('click', () => {
      document.getElementById('btnManageFolders')?.click();
    });
  }

  function init() {
    initCtrlKSearch();
    initReaderNavigationOption3();
    initWebnovelVolumeNavHook();
    initMobileBottomBar();
    initSeriesEditorialHero();
    initLibraryLocalTab();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
