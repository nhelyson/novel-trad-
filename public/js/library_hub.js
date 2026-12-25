/**
 * NovelTrad — Ma Bibliothèque (Éditorial Japonais à Découpes Courbées)
 * Architecture Bento Cutout inspirée de la maquette, 100% charte NovelTrad.
 * Aspire automatiquement toute l'activité du lecteur (lectures, favoris, terminés,
 * historique, calendrier de lecture & streak, nouveautés).
 */
(function () {
  'use strict';

  const READING_DAYS_KEY = 'nt_reader_activity_days';

  const state = {
    tab: 'reading', // reading | favorites | completed | history
    search: '',
    catalog: [],
    catalogMap: new Map(),
    items: {
      reading: [],
      favorites: [],
      completed: [],
      history: []
    },
    readingDays: new Set(),
    initializedTab: false
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toDayKey(ts) {
    const d = new Date(ts || Date.now());
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function loadStoredDays() {
    try {
      const arr = JSON.parse(localStorage.getItem(READING_DAYS_KEY) || '[]');
      if (Array.isArray(arr)) arr.forEach((d) => state.readingDays.add(d));
    } catch (_) {}
  }

  function recordReadingDay(ts) {
    const key = toDayKey(ts || Date.now());
    if (!key) return;
    state.readingDays.add(key);
    try {
      localStorage.setItem(READING_DAYS_KEY, JSON.stringify([...state.readingDays].slice(-120)));
    } catch (_) {}
  }

  function computeStreak() {
    let streak = 0;
    const cursor = new Date();
    for (let i = 0; i < 60; i++) {
      const k = toDayKey(cursor.getTime());
      if (state.readingDays.has(k)) {
        streak++;
        cursor.setDate(cursor.getDate() - 1);
      } else if (i === 0) {
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  function getUserDisplayName() {
    try {
      const auth = window.authManager || window.supabaseAuthManager;
      const user = auth && (auth.currentUser || (auth.currentSession && auth.currentSession.user));
      if (user) {
        const meta = user.user_metadata || {};
        if (meta.username || meta.display_name || meta.full_name) {
          return meta.username || meta.display_name || meta.full_name;
        }
        if (user.email) return user.email.split('@')[0];
      }
      const pill = document.getElementById('navUserEmail');
      if (pill && pill.textContent && pill.textContent.trim()) {
        return pill.textContent.trim().split('@')[0];
      }
    } catch (_) {}
    return 'Lecteur';
  }

  function extractRawCover(obj, fallbackObj) {
    const pick = (o) => {
      if (!o || typeof o !== 'object') return '';
      const candidate = (
        o.cover ||
        o.cover_url ||
        o.coverUrl ||
        o.coverImage ||
        (o.metadata && (o.metadata.cover || o.metadata.cover_url)) ||
        (Array.isArray(o.volumes) && o.volumes[0] && (o.volumes[0].cover || o.volumes[0].cover_url)) ||
        o.banner ||
        ''
      );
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
      // Ne jamais proxifier notre propre origine, localhost ou les placeholders SVG (placehold.co)
      if (
        str.startsWith(window.location.origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(str) ||
        /^https?:\/\/placehold\.co\//i.test(str)
      ) {
        return str;
      }
      return `/api/cover-proxy?url=${encodeURIComponent(str)}&w=640`;
    }
    return str.startsWith('/') ? str : '/' + str;
  }

  function buildCoverImgAttrs(rawCover, title) {
    const resolved = resolveCoverUrl(rawCover);
    const directFallback =
      rawCover && /^https?:\/\//i.test(String(rawCover)) ? String(rawCover).replace(/"/g, '&quot;') : '';
    const placeholder = `https://placehold.co/400x600/111625/818cf8?text=${encodeURIComponent((title || 'NovelTrad').slice(0, 24))}`;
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
      const res = await fetch('/api/catalog/explore?sort=latest&limit=100');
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
    await loadCatalog();

    let books = [];
    let history = [];
    let localLib = [];

    try {
      if (window.libraryDB) {
        if (typeof window.libraryDB.getAllBooks === 'function') {
          books = (await window.libraryDB.getAllBooks()) || [];
        }
        if (typeof window.libraryDB.getAllHistory === 'function') {
          history = (await window.libraryDB.getAllHistory()) || [];
        }
        if (typeof window.libraryDB.getLocalLibrary === 'function') {
          localLib = (await window.libraryDB.getLocalLibrary()) || [];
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
      const cover = resolveCoverUrl(rawCover);
      const banner = resolveCoverUrl(rawBanner);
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
        cover,
        banner,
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

    const favMap = new Map();
    localLib.forEach((item) => {
      const series = matchSeries(item) || item;
      const sId = series.id || item.seriesId || item.id;
      if (!sId || favMap.has(sId)) return;
      const readingMatch = bySeriesReading.get(sId);
      const fullSeries = state.catalogMap.get(sId) || series;
      const rawCover = extractRawCover(fullSeries, item);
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
        volLabel:
          series.unit_type === 'chapters'
            ? `${series.chapter_count || series.volume_count || 1} Ch.`
            : `${series.volume_count || (series.volumes && series.volumes.length) || 1} Vol.`,
        lastReadDate: readingMatch ? readingMatch.lastReadDate : item.addedAt || Date.now(),
        rawBook: readingMatch ? readingMatch.rawBook : null
      });
    });

    books
      .filter((b) => b.isFavorite || b.favorite)
      .forEach((b) => {
        const series = matchSeries(b);
        const sId = (series && series.id) || b.seriesId || b.id;
        if (!sId || favMap.has(sId)) return;
        const rawCover = extractRawCover(series, b);
        favMap.set(sId, {
          id: sId,
          seriesId: sId,
          series,
          title: (series && series.title) || b.title || 'Série',
          author: (series && series.author) || b.author || '',
          rawCover,
          cover: resolveCoverUrl(rawCover),
          banner: resolveCoverUrl((series && series.banner) || rawCover),
          progress: Math.round(Number(b.progress || 0)),
          volLabel: b.volumeNumber ? `Tome ${b.volumeNumber}` : 'Favori',
          lastReadDate: b.lastReadDate || Date.now(),
          rawBook: b
        });
      });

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
        <span class="nt-cal-month">${monthName}</span>
        <span class="nt-cal-sub"><i class="fa-solid fa-fire"></i> ${streak} j</span>
      </div>
      <div class="nt-cal-weekdays"><span>Lu</span><span>Ma</span><span>Me</span><span>Je</span><span>Ve</span><span>Sa</span><span>Di</span></div>
      <div class="nt-cal-days">${cells}</div>
    `;
  }

  function renderBentoFrame() {
    const frameHost = document.getElementById('ntBentoFrameHost');
    if (!frameHost) return;

    const latestRead = state.items.reading[0] || state.items.favorites[0] || null;
    const fallbackSeries = state.catalog[0] || null;
    const spotlight = latestRead || (fallbackSeries && {
      seriesId: fallbackSeries.id,
      title: fallbackSeries.title,
      author: fallbackSeries.author || '',
      rawCover: extractRawCover(fallbackSeries),
      cover: resolveCoverUrl(extractRawCover(fallbackSeries)),
      banner: resolveCoverUrl(fallbackSeries.banner || extractRawCover(fallbackSeries)),
      volLabel: fallbackSeries.unit_type === 'chapters' ? `${fallbackSeries.chapter_count || 1} Ch.` : `${fallbackSeries.volume_count || 1} Vol.`,
      progress: 0,
      lastReadDate: Date.now(),
      isFallback: true
    });

    const userName = getUserDisplayName();
    const streak = computeStreak();

    const tabs = [
      { id: 'reading', label: 'En cours', count: state.items.reading.length },
      { id: 'favorites', label: 'Ma Liste', count: state.items.favorites.length },
      { id: 'completed', label: 'Terminés', count: state.items.completed.length },
      { id: 'history', label: 'Historique', count: state.items.history.length }
    ];

    // 3 lignes épurées pour ACTIVITÉ & SORTIES (style NEWS de la maquette)
    const followedIds = new Set(state.items.favorites.map((f) => f.seriesId));
    const newsPool = [
      ...state.items.history.slice(0, 2).map((h) => ({
        seriesId: h.seriesId,
        rawBook: h.rawBook,
        rawCover: h.rawCover || h.cover,
        cover: h.cover,
        title: h.title,
        desc: `Lu ${formatRelativeTime(h.lastReadDate)} • ${h.volLabel}${h.progress > 0 ? ` (${h.progress}%)` : ''}`
      })),
      ...state.catalog.slice(0, 4).map((s) => ({
        seriesId: s.id,
        rawCover: extractRawCover(s),
        cover: resolveCoverUrl(extractRawCover(s)),
        title: s.title,
        desc: `${followedIds.has(s.id) ? 'Dans votre liste • ' : 'Nouveauté catalogue • '}${s.unit_type === 'chapters' ? `${s.chapter_count || s.volume_count || 1} Ch.` : `${s.volume_count || 1} Vol.`}`
      }))
    ];
    const dedupNews = [];
    const seenNews = new Set();
    for (const n of newsPool) {
      const k = n.seriesId || n.title;
      if (!seenNews.has(k)) {
        seenNews.add(k);
        dedupNews.push(n);
      }
      if (dedupNews.length >= 3) break;
    }

    const bgUrl = spotlight ? (spotlight.banner || spotlight.cover).replace(/'/g, "\\'") : '';

    frameHost.innerHTML = `
      <section class="nt-bento-frame">
        <!-- GRANDE SCÈNE VISUELLE AVEC DÉCOUPES COURBÉES -->
        <div class="nt-bento-canvas">
          <!-- Encoche Haut-Gauche : Onglets pilules -->
          <div class="nt-bento-top-left">
            <div class="nt-bento-avatar-chip" title="${escapeHtml(userName)}"><i class="fa-solid fa-book-open"></i></div>
            <div class="nt-bento-nav-pill" role="tablist">
              ${tabs
                .map(
                  (t) => `
                <button type="button" class="nt-bento-tab ${state.tab === t.id ? 'active' : ''}" data-bento-tab="${t.id}" role="tab">
                  <span>${t.label}</span>
                  <span class="nt-bento-tab-cnt">${t.count}</span>
                </button>`
                )
                .join('')}
            </div>
          </div>

          <div class="nt-bento-visual-box">
            <div class="nt-bento-canvas-bg" style="${bgUrl ? `background-image:url('${bgUrl}')` : ''}"></div>
            <div class="nt-bento-canvas-vignette"></div>

            <!-- Encoche Sculptée Haut-Droite : Pseudo + Streak/Calendrier -->
            <div class="nt-bento-top-right">
              <button type="button" class="nt-bento-streak-trigger" id="ntBentoStreakBtn">
                <i class="fa-solid fa-fire"></i>
                <span>${streak} jour${streak > 1 ? 's' : ''}</span>
                <i class="fa-solid fa-calendar-days" style="color:#818cf8;font-size:12px;"></i>
              </button>
              <span class="nt-bento-streak-sub">Espace de ${escapeHtml(userName)}</span>
              <div class="nt-bento-cal-popover" id="ntBentoCalPop">${buildCalendarHtml()}</div>
            </div>

            <!-- Grand titre éditorial sur l'image (bas-droite) -->
            ${
              spotlight
                ? `<div class="nt-bento-artwork-caption">
                    <div class="nt-bento-artwork-sub">${spotlight.isFallback ? 'À découvrir sur NovelTrad' : `${spotlight.volLabel}${spotlight.progress > 0 ? ` • ${spotlight.progress}% lu` : ''}`}</div>
                    <h1 class="nt-bento-artwork-title">${escapeHtml(spotlight.title)}</h1>
                  </div>`
                : ''
            }

            <!-- Encoche Sculptée Bas-Gauche -->
            <div class="nt-bento-cutout-bl">
              <h2 class="nt-bento-section-kicker">Ma<br>Bibliothèque</h2>
            </div>
          </div>
        </div>

        <!-- PARTIE BASSE DU CADRE : REPRENDRE (GAUCHE) + ACTIVITÉ & SORTIES (DROITE) -->
        <div class="nt-bento-lower">
          <div class="nt-bento-left-col">
            <p class="nt-bento-lead">
              Retrouvez automatiquement toutes vos lectures en cours, vos œuvres préférées et votre progression synchronisée sur tous vos appareils.
            </p>
            ${
              spotlight
                ? `<div class="nt-bento-feature-row">
                    <img ${buildCoverImgAttrs(spotlight.rawCover || spotlight.cover, spotlight.title)} alt="${spotlight.title}" class="nt-bento-feature-cover" id="ntBentoFeatureCover">
                    <div class="nt-bento-feature-copy">
                      <h3 class="nt-bento-feature-title">${spotlight.isFallback ? 'Nouvelle lecture' : 'Reprendre<br>maintenant'}</h3>
                      ${
                        spotlight.progress > 0
                          ? `<div class="nt-bento-feature-prog">
                              <div class="nt-bento-feature-prog-meta"><span>${spotlight.volLabel}</span><strong>${spotlight.progress}%</strong></div>
                              <div class="nt-bento-prog-track"><div class="nt-bento-prog-fill" style="width:${Math.max(4, spotlight.progress)}%"></div></div>
                            </div>`
                          : `<span style="font-size:12.5px;color:var(--bt-muted);">${escapeHtml(spotlight.author || 'Light Novel VF')}</span>`
                      }
                      <button type="button" class="nt-bento-pill-cta" id="ntBentoPrimaryCta">
                        <i class="fa-solid fa-play"></i>
                        <span>${spotlight.isFallback ? 'Découvrir ce titre' : 'Reprendre la lecture'}</span>
                      </button>
                    </div>
                  </div>`
                : ''
            }
          </div>

          <div class="nt-bento-right-col">
            <h2 class="nt-bento-section-kicker">Activité & Sorties</h2>
            <div class="nt-bento-news-list">
              ${dedupNews
                .map(
                  (n, idx) => `
                <div class="nt-bento-news-row" data-news-idx="${idx}">
                  <img ${buildCoverImgAttrs(n.rawCover || n.cover, n.title)} alt="${n.title}" class="nt-bento-news-thumb" loading="lazy">
                  <div class="nt-bento-news-copy">
                    <div class="nt-bento-news-title">${escapeHtml(n.title)}</div>
                    <div class="nt-bento-news-desc">${escapeHtml(n.desc)}</div>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </section>
    `;

    // Wire events
    frameHost.querySelectorAll('[data-bento-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-bento-tab')));
    });

    const streakBtn = frameHost.querySelector('#ntBentoStreakBtn');
    const calPop = frameHost.querySelector('#ntBentoCalPop');
    if (streakBtn && calPop) {
      streakBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        calPop.classList.toggle('open');
      });
    }

    if (spotlight) {
      const openSpotlight = () => openItem(spotlight, Boolean(spotlight.isFallback));
      frameHost.querySelector('#ntBentoPrimaryCta')?.addEventListener('click', openSpotlight);
      frameHost.querySelector('#ntBentoFeatureCover')?.addEventListener('click', openSpotlight);
    }

    frameHost.querySelectorAll('[data-news-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        const n = dedupNews[Number(row.getAttribute('data-news-idx'))];
        if (n) openItem(n, !n.rawBook);
      });
    });
  }

  function renderCollection() {
    const host = document.getElementById('ntBentoCollectionHost');
    const headingEl = document.getElementById('ntBentoCollectionHeading');
    if (!host) return;

    const labels = {
      reading: 'Lectures en cours',
      favorites: 'Ma Liste & Œuvres préférées',
      completed: 'Tomes & Séries terminés',
      history: 'Historique de lecture'
    };
    if (headingEl) headingEl.textContent = labels[state.tab] || 'Ma Bibliothèque';

    const q = state.search.trim().toLowerCase();
    const list = (state.items[state.tab] || []).filter(
      (i) =>
        !q ||
        String(i.title || '').toLowerCase().includes(q) ||
        String(i.author || '').toLowerCase().includes(q)
    );

    if (!list.length) {
      host.innerHTML = `
        <div class="nt-bento-empty">
          <h3>${labels[state.tab]} vide</h3>
          <p>Explorez le catalogue : vos lectures et favoris s'affichent ici automatiquement.</p>
          <button type="button" class="nt-bento-pill-cta" id="ntBentoExploreBtn">
            <i class="fa-solid fa-compass"></i> Voir le catalogue
          </button>
        </div>
      `;
      host.querySelector('#ntBentoExploreBtn')?.addEventListener('click', () => {
        document.getElementById('tabCatalogBtn')?.click();
      });
      return;
    }

    host.innerHTML = `
      <div class="nt-bento-grid">
        ${list
          .map(
            (item, idx) => `
          <article class="nt-bento-card" data-col-idx="${idx}">
            <div class="nt-bento-card-poster">
              <img ${buildCoverImgAttrs(item.rawCover || item.cover, item.title)} alt="${item.title}" loading="lazy">
              <span class="nt-bento-card-pill">${item.volLabel}</span>
              ${
                item.progress > 0
                  ? `<div class="nt-bento-card-prog"><span style="width:${item.progress}%"></span></div>`
                  : ''
              }
            </div>
            <div class="nt-bento-card-title">${escapeHtml(item.title)}</div>
            <div class="nt-bento-card-sub">${item.progress > 0 ? `${item.progress}% • ` : ''}${escapeHtml(item.author || 'Light Novel')}</div>
          </article>
        `
          )
          .join('')}
      </div>
    `;

    host.querySelectorAll('[data-col-idx]').forEach((card) => {
      card.addEventListener('click', () => {
        openItem(list[Number(card.getAttribute('data-col-idx'))], state.tab === 'favorites');
      });
    });
  }

  function switchTab(nextTab) {
    state.tab = nextTab;
    renderBentoFrame();
    renderCollection();
  }

  async function refreshHub() {
    await collectUserActivity();
    renderBentoFrame();
    renderCollection();
  }

  function init() {
    const hub = document.getElementById('ntLibHub');
    const libModule = document.getElementById('libraryModule');
    if (!hub || !libModule) return;

    const searchInput = document.getElementById('ntBentoSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.search = e.target.value || '';
        renderCollection();
      });
    }

    document.addEventListener('click', (e) => {
      const pop = document.getElementById('ntBentoCalPop');
      if (pop && pop.classList.contains('open') && !e.target.closest('.nt-bento-top-right')) {
        pop.classList.remove('open');
      }
    });

    new MutationObserver(() => {
      if (!libModule.classList.contains('hidden')) {
        refreshHub();
      }
    }).observe(libModule, { attributes: true, attributeFilter: ['class', 'style'] });

    const readerOverlay = document.getElementById('readerOverlay');
    if (readerOverlay) {
      new MutationObserver(() => {
        if (getComputedStyle(readerOverlay).display !== 'none') {
          recordReadingDay(Date.now());
        }
      }).observe(readerOverlay, { attributes: true, attributeFilter: ['style', 'class'] });
    }

    document.getElementById('btnNavContinue')?.addEventListener('click', () => setTimeout(() => switchTab('reading'), 120));
    document.getElementById('btnNavFavorites')?.addEventListener('click', () => setTimeout(() => switchTab('favorites'), 120));
    document.getElementById('btnNavHistory')?.addEventListener('click', () => setTimeout(() => switchTab('history'), 120));
    document.getElementById('btnNavLibrary')?.addEventListener('click', () => setTimeout(() => switchTab('reading'), 120));

    if (!libModule.classList.contains('hidden')) {
      refreshHub();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.NovelTradLibraryHub = {
    refresh: refreshHub,
    switchView: switchTab
  };
})();
