/* ==========================================================================
   NOVELTRAD — MA BIBLIOTHÈQUE HUB (REFONTE ÉDITORIALE + LISTES UTILISATEUR)
   - Corrige la lecture de getAllLocalLibrary() + getFavorites()
   - En-tête sobre + Carte Reprendre compacte + Onglets + Grille 5 colonnes
   - Listes personnalisées créées par l'utilisateur dans "Ma Liste"
   ========================================================================== */

(function () {
  if (window.__ntLibraryHubLoaded) return;
  window.__ntLibraryHubLoaded = true;

  const DAYS_STORAGE_KEY = 'noveltrad_reading_days_v1';
  const CUSTOM_LISTS_KEY = 'noveltrad_custom_lists_v1';

  const state = {
    tab: 'reading',
    sort: 'recent',
    search: '',
    activeCustomListId: 'all',
    catalog: [],
    catalogMap: new Map(),
    items: {
      reading: [],
      favorites: [],
      completed: [],
      history: []
    },
    readingDays: new Set(),
    customLists: [],
    initializedTab: false,
    bound: false
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toDayKey(ts) {
    const d = new Date(ts || Date.now());
    if (isNaN(d.getTime())) return null;
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function loadStoredDays() {
    try {
      const raw = JSON.parse(localStorage.getItem(DAYS_STORAGE_KEY) || '[]');
      if (Array.isArray(raw)) raw.forEach((k) => state.readingDays.add(k));
    } catch (_) {}
  }

  function saveStoredDays() {
    try {
      const list = [...state.readingDays].sort().slice(-120);
      localStorage.setItem(DAYS_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function recordReadingDay(ts) {
    const k = toDayKey(ts);
    if (k && !state.readingDays.has(k)) {
      state.readingDays.add(k);
      saveStoredDays();
    }
  }

  function computeStreak() {
    let streak = 0;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    for (let i = 0; i < 90; i++) {
      const key = toDayKey(d.getTime());
      if (state.readingDays.has(key)) {
        streak++;
      } else if (i === 0) {
        // Aujourd'hui pas encore lu : on vérifie à partir d'hier
      } else {
        break;
      }
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  // ── LISTES PERSONNALISÉES UTILISATEUR ─────────────────────────────────────
  function loadCustomLists() {
    try {
      const raw = JSON.parse(localStorage.getItem(CUSTOM_LISTS_KEY) || '[]');
      if (Array.isArray(raw)) {
        state.customLists = raw.filter((l) => l && l.id && l.name && Array.isArray(l.seriesIds));
        return;
      }
    } catch (_) {}
    state.customLists = [];
  }

  function saveCustomLists() {
    try {
      localStorage.setItem(CUSTOM_LISTS_KEY, JSON.stringify(state.customLists));
    } catch (_) {}
  }

  function createCustomList() {
    const name = window.prompt('Nom de votre nouvelle liste (ex. À lire, Coups de cœur, Isekai) :');
    if (!name || !name.trim()) return;
    const cleanName = name.trim().slice(0, 32);
    const id = 'list_' + Date.now().toString(36);
    state.customLists.push({ id, name: cleanName, seriesIds: [] });
    saveCustomLists();
    state.activeCustomListId = id;
    renderCollection();
  }

  function deleteCustomList(listId) {
    const target = state.customLists.find((l) => l.id === listId);
    if (!target) return;
    if (!window.confirm(`Supprimer la liste « ${target.name} » ? (Les romans restent dans Ma Liste)`)) return;
    state.customLists = state.customLists.filter((l) => l.id !== listId);
    saveCustomLists();
    if (state.activeCustomListId === listId) state.activeCustomListId = 'all';
    renderCollection();
  }

  function assignSeriesToList(seriesId, title) {
    if (state.customLists.length === 0) {
      const name = window.prompt(`Aucune liste perso créée. Entrez un nom de liste pour y ajouter « ${title} » :`);
      if (!name || !name.trim()) return;
      const id = 'list_' + Date.now().toString(36);
      state.customLists.push({ id, name: name.trim().slice(0, 32), seriesIds: [seriesId] });
      saveCustomLists();
      renderCollection();
      return;
    }

    const choices = state.customLists
      .map((l, idx) => `${idx + 1}. ${l.name}${l.seriesIds.includes(seriesId) ? ' ✓ (déjà dedans)' : ''}`)
      .join('\n');
    const answer = window.prompt(`Choisissez le numéro de la liste pour « ${title} » (re-sélectionner pour retirer) :\n${choices}`);
    if (!answer) return;
    const idx = parseInt(answer.trim(), 10) - 1;
    const list = state.customLists[idx];
    if (!list) return;

    if (list.seriesIds.includes(seriesId)) {
      list.seriesIds = list.seriesIds.filter((id) => id !== seriesId);
    } else {
      list.seriesIds.push(seriesId);
    }
    saveCustomLists();
    renderCollection();
  }

  // ── COVERS & HELPERS ──────────────────────────────────────────────────────
  function extractRawCover(obj, fallbackObj) {
    const pick = (o) => {
      if (!o || typeof o !== 'object') return '';
      const candidate =
        o.cover ||
        o.cover_url ||
        o.coverUrl ||
        o.coverImage ||
        (o.metadata && (o.metadata.cover || o.metadata.cover_url)) ||
        (Array.isArray(o.volumes) && o.volumes[0] && (o.volumes[0].cover || o.volumes[0].cover_url)) ||
        o.banner ||
        '';
      return String(candidate || '').trim();
    };
    const primary = pick(obj);
    const secondary = pick(fallbackObj);
    if (primary && !primary.includes('placehold.co')) return primary;
    if (secondary && !secondary.includes('placehold.co')) return secondary;
    return primary || secondary || '';
  }

  function resolveCoverUrl(raw) {
    if (!raw || raw === 'null' || raw === 'undefined') {
      return 'https://placehold.co/400x600/111625/818cf8/png?text=NovelTrad';
    }
    const str = String(raw).trim();
    if (str.startsWith('data:') || str.startsWith('blob:') || str.startsWith('/api/')) {
      return str;
    }
    if (str.startsWith('http://') || str.startsWith('https://')) {
      if (
        str.startsWith(window.location.origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(str) ||
        /^https?:\/\/placehold\.co\//i.test(str)
      ) {
        return str;
      }
      return `/api/cover-proxy?url=${encodeURIComponent(str)}&w=420`;
    }
    return str.startsWith('/') ? str : '/' + str;
  }

  function buildCoverImgAttrs(rawCover, title) {
    const resolved = resolveCoverUrl(rawCover);
    const directFallback =
      rawCover && /^https?:\/\//i.test(String(rawCover)) ? String(rawCover).replace(/"/g, '&quot;') : '';
    const placeholder = `https://placehold.co/400x600/111625/818cf8/png?text=${encodeURIComponent((title || 'NovelTrad').slice(0, 20))}`;
    const safeDirect = directFallback.replace(/'/g, "\\'");
    const safePlaceholder = placeholder.replace(/'/g, "\\'");
    const onerror = directFallback
      ? `if(!this.dataset.fb){this.dataset.fb='1';this.src='${safeDirect}';}else{this.onerror=null;this.src='${safePlaceholder}';}`
      : `this.onerror=null;this.src='${safePlaceholder}';`;
    return `src="${resolved.replace(/"/g, '&quot;')}" onerror="${onerror}"`;
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'Récent';
    const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60000));
    if (diffMin < 60) return `Il y a ${diffMin} min`;
    const diffH = Math.round(diffMin / 60);
    if (diffH < 24) return `Il y a ${diffH}h`;
    const diffD = Math.round(diffH / 24);
    return `Il y a ${diffD} j`;
  }

  async function loadCatalog() {
    if (state.catalog.length > 0) return;
    try {
      const res = await fetch('/api/catalog/explore?sort=latest&limit=120');
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data.series) ? data.series : [];
      state.catalog = list;
      state.catalogMap.clear();
      list.forEach((s) => state.catalogMap.set(s.id, s));
    } catch (_) {}
  }

  function matchSeries(item) {
    if (!item) return null;
    const sId = item.seriesId || item.series_id || item.id;
    if (sId && state.catalogMap.has(sId)) return state.catalogMap.get(sId);
    const title = String(item.title || '').toLowerCase();
    if (!title) return null;
    return state.catalog.find((s) => title.includes(String(s.title || '').toLowerCase())) || null;
  }

  async function collectUserActivity() {
    loadStoredDays();
    loadCustomLists();
    await loadCatalog();

    let books = [];
    let history = [];
    let localLib = [];
    let favoritesStore = [];

    try {
      if (window.libraryDB) {
        if (typeof window.libraryDB.getAllBooks === 'function') {
          books = (await window.libraryDB.getAllBooks()) || [];
        }
        if (typeof window.libraryDB.getAllHistory === 'function') {
          history = (await window.libraryDB.getAllHistory()) || [];
        }
        // FIX : library_db.js expose getAllLocalLibrary() (et pas getLocalLibrary())
        if (typeof window.libraryDB.getAllLocalLibrary === 'function') {
          localLib = (await window.libraryDB.getAllLocalLibrary()) || [];
        } else if (typeof window.libraryDB.getLocalLibrary === 'function') {
          localLib = (await window.libraryDB.getLocalLibrary()) || [];
        }
        if (typeof window.libraryDB.getFavorites === 'function') {
          favoritesStore = (await window.libraryDB.getFavorites()) || [];
        }
      }
    } catch (_) {}

    [...books, ...history].forEach((entry) => {
      const ts = entry.lastReadDate || entry.timestamp || entry.updatedAt || entry.updated_at;
      if (ts) recordReadingDay(ts);
    });

    const bySeriesReading = new Map();
    const completedList = [];
    const historyList = [];

    const allProgress = [...history, ...books].sort(
      (a, b) => (b.lastReadDate || b.timestamp || 0) - (a.lastReadDate || a.timestamp || 0)
    );

    allProgress.forEach((raw) => {
      const series = matchSeries(raw);
      const seriesId = (series && series.id) || raw.seriesId || raw.series_id;
      const pct = Math.min(100, Math.max(0, Math.round(Number(raw.progress || raw.percentage || 0))));
      const lastTs = raw.lastReadDate || raw.timestamp || raw.updatedAt || Date.now();
      const title = (series && series.title) || raw.title || 'Roman';
      const rawCover = extractRawCover(series, raw);
      const rawBanner = (series && series.banner) || rawCover;
      const author = (series && series.author) || raw.author || '';
      const volLabel = raw.volumeNumber
        ? `Tome ${raw.volumeNumber}`
        : raw.chapterNumber
        ? `Ch. ${raw.chapterNumber}`
        : 'En cours';

      const normalized = {
        id: raw.id || raw.bookId || seriesId || title,
        seriesId,
        series,
        title,
        author,
        rawCover,
        cover: resolveCoverUrl(rawCover),
        banner: resolveCoverUrl(rawBanner),
        progress: pct,
        volLabel,
        lastReadDate: lastTs,
        rawBook: raw
      };

      if (historyList.length < 40 && !historyList.some((h) => h.id === normalized.id)) {
        historyList.push(normalized);
      }

      const dedupeKey = seriesId || title.toLowerCase();
      if (pct >= 98) {
        if (!completedList.some((c) => (c.seriesId || c.title.toLowerCase()) === dedupeKey)) {
          completedList.push(normalized);
        }
      } else if (pct > 0 || raw.lastReadDate || raw.timestamp) {
        if (!bySeriesReading.has(dedupeKey)) {
          bySeriesReading.set(dedupeKey, normalized);
        }
      }
    });

    // MA LISTE : construite par l'utilisateur (getAllLocalLibrary + getFavorites + favoris)
    const favMap = new Map();
    const pushToFavMap = (item) => {
      if (!item) return;
      const series = matchSeries(item) || item;
      const sId = (series && series.id) || item.seriesId || item.id;
      if (!sId || favMap.has(sId)) return;
      const fullSeries = state.catalogMap.get(sId) || series;
      const readingMatch = bySeriesReading.get(sId);
      const rawCover = extractRawCover(fullSeries, item);
      const unitCount =
        fullSeries.unit_type === 'chapters' || fullSeries.unit_type === 'chapter'
          ? `${fullSeries.chapter_count || fullSeries.volume_count || 1} Ch.`
          : `${fullSeries.volume_count || (fullSeries.volumes && fullSeries.volumes.length) || 1} Vol.`;

      favMap.set(sId, {
        id: sId,
        seriesId: sId,
        series: fullSeries,
        title: fullSeries.title || item.title || 'Série',
        author: fullSeries.author || item.author || '',
        rawCover,
        cover: resolveCoverUrl(rawCover),
        banner: resolveCoverUrl(fullSeries.banner || rawCover),
        progress: readingMatch ? readingMatch.progress : 0,
        volLabel: readingMatch ? readingMatch.volLabel : unitCount,
        lastReadDate: readingMatch ? readingMatch.lastReadDate : item.addedAt || item.timestamp || Date.now(),
        rawBook: readingMatch ? readingMatch.rawBook : null
      });
    };

    localLib.forEach(pushToFavMap);
    favoritesStore.forEach(pushToFavMap);
    books.filter((b) => b.isFavorite || b.favorite).forEach(pushToFavMap);

    state.items.reading = [...bySeriesReading.values()];
    state.items.favorites = [...favMap.values()];
    state.items.completed = completedList;
    state.items.history = historyList;

    if (!state.initializedTab) {
      state.initializedTab = true;
      if (state.items.reading.length === 0 && state.items.favorites.length > 0) {
        state.tab = 'favorites';
      }
    }
  }

  function openItem(item, preferSeriesPage = false) {
    if (!item) return;
    if (
      !preferSeriesPage &&
      item.rawBook &&
      typeof window.openBookReader === 'function' &&
      (item.rawBook.file_path || item.rawBook.filePath || item.rawBook.id)
    ) {
      recordReadingDay(Date.now());
      window.openBookReader(item.rawBook);
      return;
    }
    if (item.seriesId) {
      window.location.href = `/series.html?id=${encodeURIComponent(item.seriesId)}`;
      return;
    }
    document.getElementById('tabCatalogBtn')?.click();
  }

  async function removeFromMyList(seriesId, title) {
    try {
      if (window.libraryDB && typeof window.libraryDB.removeFromLocalLibrary === 'function') {
        await window.libraryDB.removeFromLocalLibrary(seriesId);
      }
      if (window.libraryDB && typeof window.libraryDB.removeFavorite === 'function') {
        await window.libraryDB.removeFavorite(seriesId).catch(() => {});
      }
      state.customLists.forEach((l) => {
        l.seriesIds = l.seriesIds.filter((id) => id !== seriesId);
      });
      saveCustomLists();
      if (window.authManager && typeof window.authManager.showToast === 'function') {
        window.authManager.showToast(`« ${title} » retiré de votre liste.`);
      }
      await refreshHub();
    } catch (e) {
      console.warn('[LibraryHub] Remove error:', e);
    }
  }

  function buildCalendarHtml() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const today = now.getDate();
    const monthName = now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
    const totalDays = new Date(year, month + 1, 0).getDate();
    const streak = computeStreak();

    let cells = '';
    for (let i = 0; i < firstDay; i++) cells += `<span class="nt-cal-day"></span>`;
    for (let d = 1; d <= totalDays; d++) {
      const k = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const cls = `nt-cal-day${d === today ? ' is-today' : ''}${state.readingDays.has(k) ? ' has-read' : ''}`;
      cells += `<span class="${cls}">${d}</span>`;
    }

    return `
      <div class="nt-cal-head">
        <span class="nt-cal-month">${escapeHtml(monthName)}</span>
        <span class="nt-cal-sub"><i class="fa-solid fa-fire"></i> ${streak} j</span>
      </div>
      <div class="nt-cal-weekdays"><span>Lu</span><span>Ma</span><span>Me</span><span>Je</span><span>Ve</span><span>Sa</span><span>Di</span></div>
      <div class="nt-cal-days">${cells}</div>
    `;
  }

  function renderHeaderAndTabs() {
    const host = document.getElementById('ntBentoFrameHost');
    if (!host) return;

    const streak = computeStreak();
    const latestRead = state.items.reading[0] || null;

    const tabs = [
      { id: 'reading', label: 'En cours', count: state.items.reading.length },
      { id: 'favorites', label: 'Ma Liste', count: state.items.favorites.length },
      { id: 'completed', label: 'Terminés', count: state.items.completed.length },
      { id: 'history', label: 'Historique', count: state.items.history.length }
    ];

    const resumeHtml = latestRead
      ? `
      <section class="nt-lib-resume-card" aria-label="Reprendre la lecture">
        <div class="nt-lib-resume-glow" style="background-image:url('${(latestRead.banner || latestRead.cover).replace(/'/g, "\\'")}')"></div>
        <img ${buildCoverImgAttrs(latestRead.rawCover || latestRead.cover, latestRead.title)} alt="${escapeHtml(latestRead.title)}" class="nt-lib-resume-cover" id="ntLibResumeCover">
        <div class="nt-lib-resume-body">
          <span class="nt-lib-resume-kicker"><i class="fa-solid fa-clock-rotate-left"></i> Reprendre votre lecture</span>
          <h2 class="nt-lib-resume-title" translate="no">${escapeHtml(latestRead.title)}</h2>
          <div class="nt-lib-resume-meta">
            <span>${escapeHtml(latestRead.volLabel)}</span>
            ${latestRead.author ? `<span class="nt-lib-dot">•</span><span>${escapeHtml(latestRead.author)}</span>` : ''}
            <span class="nt-lib-dot">•</span>
            <span>${formatRelativeTime(latestRead.lastReadDate)}</span>
          </div>
          ${
            latestRead.progress > 0
              ? `<div class="nt-lib-resume-prog-wrap">
                  <div class="nt-lib-prog-track"><div class="nt-lib-prog-fill" style="width:${Math.max(4, latestRead.progress)}%"></div></div>
                  <span class="nt-lib-prog-pct">${latestRead.progress}%</span>
                </div>`
              : ''
          }
        </div>
        <div class="nt-lib-resume-actions">
          <button type="button" class="nt-lib-btn-primary" id="ntLibResumeBtn">
            <i class="fa-solid fa-play"></i> <span>Reprendre</span>
          </button>
          <button type="button" class="nt-lib-btn-ghost" id="ntLibResumeSeriesBtn">
            <span>Fiche série</span>
          </button>
        </div>
      </section>`
      : '';

    host.innerHTML = `
      <header class="nt-lib-header">
        <div class="nt-lib-title-group">
          <h1 class="nt-lib-title">Ma Bibliothèque</h1>
          <div class="nt-lib-subtitle">
            <span><strong>${state.items.reading.length}</strong> en cours</span>
            <span class="nt-lib-dot">•</span>
            <span><strong>${state.items.favorites.length}</strong> dans ma liste</span>
            <span class="nt-lib-dot">•</span>
            <span><strong>${state.items.completed.length}</strong> terminés</span>
          </div>
        </div>

        <div class="nt-lib-header-right">
          <button type="button" class="nt-lib-streak-btn" id="ntLibStreakBtn" title="Voir votre calendrier de lecture">
            <i class="fa-solid fa-fire"></i>
            <span>${streak} jour${streak > 1 ? 's' : ''}</span>
            <i class="fa-solid fa-calendar-days"></i>
          </button>
          <div class="nt-lib-cal-popover" id="ntLibCalPop">${buildCalendarHtml()}</div>
        </div>
      </header>

      ${resumeHtml}

      <div class="nt-lib-tabs-bar">
        <div class="nt-lib-tabs-list" role="tablist">
          ${tabs
            .map(
              (t) => `
            <button type="button" class="nt-lib-tab ${state.tab === t.id ? 'active' : ''}" data-lib-tab="${t.id}" role="tab" aria-selected="${state.tab === t.id}">
              <span>${t.label}</span>
              <span class="nt-lib-tab-count">${t.count}</span>
            </button>`
            )
            .join('')}
        </div>

        <div class="nt-lib-controls-inline">
          <select id="ntLibSortSelect" class="nt-lib-sort-select" aria-label="Trier la bibliothèque">
            <option value="recent" ${state.sort === 'recent' ? 'selected' : ''}>Récemment lu / ajouté</option>
            <option value="title" ${state.sort === 'title' ? 'selected' : ''}>Titre (A → Z)</option>
            <option value="progress" ${state.sort === 'progress' ? 'selected' : ''}>Progression</option>
          </select>
        </div>
      </div>
    `;

    // Events
    const streakBtn = document.getElementById('ntLibStreakBtn');
    const calPop = document.getElementById('ntLibCalPop');
    if (streakBtn && calPop) {
      streakBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        calPop.classList.toggle('open');
      });
    }

    if (latestRead) {
      document.getElementById('ntLibResumeBtn')?.addEventListener('click', () => openItem(latestRead, false));
      document.getElementById('ntLibResumeCover')?.addEventListener('click', () => openItem(latestRead, true));
      document.getElementById('ntLibResumeSeriesBtn')?.addEventListener('click', () => openItem(latestRead, true));
    }

    host.querySelectorAll('[data-lib-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.libTab;
        renderHeaderAndTabs();
        renderCollection();
      });
    });

    const sortSel = document.getElementById('ntLibSortSelect');
    if (sortSel) {
      sortSel.addEventListener('change', () => {
        state.sort = sortSel.value;
        renderCollection();
      });
    }
  }

  function renderCollection() {
    const host = document.getElementById('ntBentoCollectionHost');
    const heading = document.getElementById('ntBentoCollectionHeading');
    if (!host) return;

    const titlesMap = {
      reading: 'Lectures en cours',
      favorites: 'Ma Liste',
      completed: 'Œuvres terminées',
      history: 'Historique de lecture'
    };
    if (heading) heading.textContent = titlesMap[state.tab] || 'Ma Bibliothèque';

    let list = [...(state.items[state.tab] || [])];

    // Sous-barre de listes personnalisées uniquement dans "Ma Liste"
    let customListsBarHtml = '';
    if (state.tab === 'favorites') {
      const validIds = new Set(list.map((i) => i.seriesId || i.id));
      customListsBarHtml = `
        <div class="nt-lib-custom-lists-bar" aria-label="Vos listes personnalisées">
          <button type="button" class="nt-lib-list-chip ${state.activeCustomListId === 'all' ? 'active' : ''}" data-custom-list="all">
            <span>Toutes (${list.length})</span>
          </button>
          ${state.customLists
            .map((cl) => {
              const cnt = cl.seriesIds.filter((id) => validIds.has(id)).length;
              return `
                <button type="button" class="nt-lib-list-chip ${state.activeCustomListId === cl.id ? 'active' : ''}" data-custom-list="${escapeHtml(cl.id)}">
                  <span>${escapeHtml(cl.name)} (${cnt})</span>
                  <span class="nt-lib-list-del" data-del-list="${escapeHtml(cl.id)}" title="Supprimer cette liste">&times;</span>
                </button>`;
            })
            .join('')}
          <button type="button" class="nt-lib-list-add-btn" id="ntLibAddCustomListBtn">
            <i class="fa-solid fa-plus"></i> <span>Nouvelle liste</span>
          </button>
        </div>
      `;

      if (state.activeCustomListId !== 'all') {
        const activeList = state.customLists.find((l) => l.id === state.activeCustomListId);
        if (activeList) {
          const idSet = new Set(activeList.seriesIds);
          list = list.filter((item) => idSet.has(item.seriesId || item.id));
        } else {
          state.activeCustomListId = 'all';
        }
      }
    }

    // Recherche locale
    const q = state.search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (item) =>
          String(item.title || '').toLowerCase().includes(q) ||
          String(item.author || '').toLowerCase().includes(q)
      );
    }

    // Tri
    if (state.sort === 'title') {
      list.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'fr'));
    } else if (state.sort === 'progress') {
      list.sort((a, b) => (b.progress || 0) - (a.progress || 0));
    } else {
      list.sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0));
    }

    if (list.length === 0) {
      const emptyMessages = {
        reading: {
          title: 'Aucune lecture en cours',
          desc: 'Ouvrez un roman du catalogue pour reprendre exactement où vous vous êtes arrêté.'
        },
        favorites: {
          title: state.activeCustomListId !== 'all' ? 'Cette liste est vide' : 'Votre liste est vide',
          desc:
            state.activeCustomListId !== 'all'
              ? 'Cliquez sur l’icône dossier d’une œuvre dans « Toutes » pour la ranger dans cette liste.'
              : 'Cliquez sur « Ajouter à ma bibliothèque » sur n’importe quelle fiche série pour construire votre liste.'
        },
        completed: {
          title: 'Aucune œuvre terminée pour le moment',
          desc: 'Les tomes et romans que vous terminez apparaîtront automatiquement ici.'
        },
        history: {
          title: 'Aucun historique de lecture',
          desc: 'Vos dernières lectures seront enregistrées automatiquement ici.'
        }
      };
      const msg = emptyMessages[state.tab] || emptyMessages.reading;

      host.innerHTML = `
        ${customListsBarHtml}
        <div class="nt-lib-empty">
          <div class="nt-lib-empty-icon"><i class="fa-solid fa-book-open"></i></div>
          <h3>${escapeHtml(msg.title)}</h3>
          <p>${escapeHtml(msg.desc)}</p>
          <button type="button" class="nt-lib-btn-primary" id="ntLibExploreEmptyBtn">
            <i class="fa-solid fa-compass"></i> <span>Explorer le catalogue</span>
          </button>
        </div>
      `;
      bindCollectionEvents(host, list);
      return;
    }

    const isMyListTab = state.tab === 'favorites';

    host.innerHTML = `
      ${customListsBarHtml}
      <div class="nt-lib-grid">
        ${list
          .map((item, idx) => {
            const sId = item.seriesId || item.id;
            return `
              <article class="nt-lib-card" data-card-idx="${idx}">
                <div class="nt-lib-card-poster">
                  <img ${buildCoverImgAttrs(item.rawCover || item.cover, item.title)} alt="${escapeHtml(item.title)}" loading="lazy" decoding="async">
                  <span class="nt-lib-card-badge">${escapeHtml(item.volLabel)}${item.progress > 0 ? ` • ${item.progress}%` : ''}</span>
                  ${
                    isMyListTab
                      ? `<div class="nt-lib-card-actions">
                          <button type="button" class="nt-lib-card-icon-btn" data-assign-id="${escapeHtml(sId)}" data-assign-title="${escapeHtml(item.title)}" title="Ranger dans une liste perso">
                            <i class="fa-solid fa-folder-plus"></i>
                          </button>
                          <button type="button" class="nt-lib-card-icon-btn danger" data-remove-id="${escapeHtml(sId)}" data-remove-title="${escapeHtml(item.title)}" title="Retirer de Ma Liste">
                            <i class="fa-solid fa-xmark"></i>
                          </button>
                        </div>`
                      : ''
                  }
                  ${
                    item.progress > 0
                      ? `<div class="nt-lib-card-prog-bar"><span style="width:${Math.max(4, item.progress)}%"></span></div>`
                      : ''
                  }
                </div>
                <div class="nt-lib-card-info">
                  <h3 class="nt-lib-card-title" translate="no">${escapeHtml(item.title)}</h3>
                  <div class="nt-lib-card-meta">${escapeHtml(item.author || 'Light Novel')} • ${formatRelativeTime(item.lastReadDate)}</div>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;

    bindCollectionEvents(host, list);
  }

  function bindCollectionEvents(host, list) {
    host.querySelector('#ntLibExploreEmptyBtn')?.addEventListener('click', () => {
      document.getElementById('tabCatalogBtn')?.click();
    });

    host.querySelector('#ntLibAddCustomListBtn')?.addEventListener('click', () => {
      createCustomList();
    });

    host.querySelectorAll('[data-custom-list]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (e.target && e.target.dataset && e.target.dataset.delList) {
          e.stopPropagation();
          deleteCustomList(e.target.dataset.delList);
          return;
        }
        state.activeCustomListId = btn.dataset.customList;
        renderCollection();
      });
    });

    host.querySelectorAll('[data-assign-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        assignSeriesToList(btn.dataset.assignId, btn.dataset.assignTitle || 'ce roman');
      });
    });

    host.querySelectorAll('[data-remove-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFromMyList(btn.dataset.removeId, btn.dataset.removeTitle || 'ce roman');
      });
    });

    host.querySelectorAll('.nt-lib-card').forEach((card) => {
      card.addEventListener('click', () => {
        const idx = parseInt(card.dataset.cardIdx, 10);
        const item = list[idx];
        if (item) openItem(item, state.tab === 'favorites');
      });
    });
  }

  function bindGlobalOnce() {
    if (state.bound) return;
    state.bound = true;

    const searchInp = document.getElementById('ntBentoSearchInput');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        state.search = searchInp.value || '';
        renderCollection();
      });
    }

    document.addEventListener('click', () => {
      document.getElementById('ntLibCalPop')?.classList.remove('open');
    });
  }

  async function refreshHub() {
    bindGlobalOnce();
    await collectUserActivity();
    renderHeaderAndTabs();
    renderCollection();
  }

  // API globale utilisée par app.js & series_logic.js
  window.refreshLibraryHub = refreshHub;
  window.initLibrary = function () {
    return refreshHub();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (window.location.hash.startsWith('#library')) refreshHub();
    });
  } else if (window.location.hash.startsWith('#library')) {
    refreshHub();
  }

  window.addEventListener('hashchange', () => {
    if (window.location.hash.startsWith('#library')) refreshHub();
  });
})();
