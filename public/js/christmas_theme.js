/**
 * NovelTrad — Ambiance Noël Discrète (Neige Canvas 60fps + Navbar Givrée)
 * - Auto-pause dès qu'une liseuse s'ouvre ou que l'onglet est inactif
 * - Bouton ❄ discret dans la navbar pour activer/désactiver la neige
 * - Respecte prefers-reduced-motion
 */
(function () {
  'use strict';

  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const snowEnabled = !prefersReduced;

  let canvas = null;
  let ctx = null;
  let flakes = [];
  let rafId = null;
  let pausedByReader = false;

  function isReaderOpen() {
    const pdf = document.getElementById('readerOverlay');
    const wn = document.getElementById('webnovelReaderOverlay');
    const pdfOpen = pdf && getComputedStyle(pdf).display !== 'none';
    const wnOpen = wn && getComputedStyle(wn).display !== 'none';
    return Boolean(pdfOpen || wnOpen);
  }

  function decorateNavbar() {
    const nav = document.getElementById('mainHeader') || document.querySelector('.topnav');
    if (!nav) return;

    // 1. Fine ligne givrée + points lumineux discrets en bas de la navbar
    if (!nav.querySelector('.nt-xmas-garland')) {
      const garland = document.createElement('div');
      garland.className = 'nt-xmas-garland';
      garland.setAttribute('aria-hidden', 'true');
      const colors = ['ice', 'gold', 'ruby', 'ice', 'gold', 'ice', 'ruby', 'gold', 'ice'];
      garland.innerHTML = colors.map((c) => `<span class="nt-xmas-dot ${c}"></span>`).join('');
      nav.appendChild(garland);
    }

    // 2. Petit bonnet de Noël discret sur l'icône du logo
    const logoIcon = nav.querySelector('.topnav-logo .logo-icon');
    if (logoIcon && !logoIcon.querySelector('.nt-logo-santa-hat')) {
      const hat = document.createElement('span');
      hat.className = 'nt-logo-santa-hat';
      hat.setAttribute('aria-hidden', 'true');
      hat.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4 16C5.5 9.5 10.5 5 16.5 5.5C18.5 5.7 20 7.2 20.5 9.5L17.5 10.5C15.5 9.5 12 11 10.5 16H4Z" fill="#ef4444"/>
          <rect x="2.5" y="15" width="12.5" height="3.2" rx="1.6" fill="#f8fafc"/>
          <circle cx="20.2" cy="9.8" r="2.2" fill="#f8fafc"/>
        </svg>
      `;
      logoIcon.appendChild(hat);
    }
  }

  function createFlakes(w, h) {
    const count = w < 768 ? 26 : 52;
    const arr = [];
    for (let i = 0; i < count; i++) {
      const far = i % 2 === 0;
      arr.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: far ? 1 + Math.random() * 1.1 : 1.8 + Math.random() * 1.6,
        vy: far ? 0.35 + Math.random() * 0.35 : 0.65 + Math.random() * 0.55,
        vx: (Math.random() - 0.5) * 0.35,
        phase: Math.random() * Math.PI * 2,
        alpha: far ? 0.22 + Math.random() * 0.2 : 0.4 + Math.random() * 0.32
      });
    }
    return arr;
  }

  function resizeCanvas() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    flakes = createFlakes(w, h);
  }

  function tick() {
    if (!ctx || !canvas || !snowEnabled || pausedByReader || document.hidden) {
      rafId = null;
      return;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    const isLight = document.documentElement.classList.contains('theme-light');
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.phase += 0.012;
      f.y += f.vy;
      f.x += f.vx + Math.sin(f.phase) * 0.28;

      if (f.y > h + 6) {
        f.y = -6;
        f.x = Math.random() * w;
      }
      if (f.x > w + 6) f.x = -6;
      if (f.x < -6) f.x = w + 6;

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = isLight
        ? `rgba(148, 163, 184, ${f.alpha * 0.85})`
        : `rgba(226, 238, 255, ${f.alpha})`;
      ctx.fill();
    }

    rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (rafId || !snowEnabled || pausedByReader || document.hidden) return;
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (ctx && canvas) {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  function watchReaders() {
    const sync = () => {
      pausedByReader = isReaderOpen();
      if (pausedByReader) stopLoop();
      else if (snowEnabled) startLoop();
    };

    [
      document.getElementById('readerOverlay'),
      document.getElementById('webnovelReaderOverlay')
    ]
      .filter(Boolean)
      .forEach((el) => {
        new MutationObserver(sync).observe(el, {
          attributes: true,
          attributeFilter: ['style', 'class']
        });
      });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else if (snowEnabled && !pausedByReader) startLoop();
    });
  }

  function init() {
    decorateNavbar();

    canvas = document.createElement('canvas');
    canvas.id = 'ntSnowCanvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');

    if (!snowEnabled) document.body.classList.add('nt-snow-off');

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas, { passive: true });
    watchReaders();
    if (snowEnabled && !isReaderOpen()) startLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
