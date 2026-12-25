/**
 * NovelTrad — Auth UX Controller
 * - Bouton œil (👁) afficher/masquer sur tous les champs mot de passe
 * - Indicateur de force du mot de passe + vérification de correspondance en direct
 * - Flux complet « Mot de passe oublié ? » via Supabase resetPasswordForEmail
 * - Synchronisation dynamique du titre éditorial selon l'onglet actif
 */
(function () {
  'use strict';

  function computePasswordStrength(pwd) {
    if (!pwd) return { level: 0, label: 'Au moins 6 caractères' };
    let score = 0;
    if (pwd.length >= 6) score++;
    if (pwd.length >= 10) score++;
    if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++;
    if (/\d/.test(pwd) || /[^A-Za-z0-9]/.test(pwd)) score++;
    const level = Math.min(4, Math.max(1, score));
    const labels = ['', 'Faible', 'Correct', 'Bon', 'Excellent'];
    return { level, label: `Sécurité : ${labels[level]}` };
  }

  function showAuthFeedback(msg, type) {
    const fb = document.getElementById('authFeedback');
    if (!fb) return;
    fb.textContent = msg;
    fb.className = `auth-feedback ${type === 'success' ? 'success' : 'error'}`;
    fb.classList.remove('hidden');
  }

  function hideAuthFeedback() {
    const fb = document.getElementById('authFeedback');
    if (fb) fb.classList.add('hidden');
  }

  function updateHeading(mode) {
    const titleEl = document.getElementById('ntAuthFormTitle');
    const subEl = document.getElementById('ntAuthFormSub');
    if (!titleEl || !subEl) return;
    if (mode === 'register') {
      titleEl.textContent = 'Créer un compte';
      subEl.textContent = 'Rejoignez la communauté et synchronisez vos lectures.';
    } else if (mode === 'forgot') {
      titleEl.textContent = 'Mot de passe oublié';
      subEl.textContent = 'Entrez votre email pour recevoir un lien de réinitialisation.';
    } else {
      titleEl.textContent = 'Bon retour';
      subEl.textContent = 'Connectez-vous pour retrouver votre bibliothèque.';
    }
  }

  function init() {
    const modal = document.getElementById('authModal');
    if (!modal) return;

    const loginForm = document.getElementById('authLoginForm');
    const regForm = document.getElementById('authRegisterForm');
    const forgotForm = document.getElementById('authForgotForm');
    const tabsBar = modal.querySelector('.auth-tabs');
    const tabLogin = document.getElementById('authTabLogin');
    const tabRegister = document.getElementById('authTabRegister');

    // 1. Boutons Œil Afficher/Masquer le mot de passe
    modal.querySelectorAll('.nt-pwd-eye-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-pwd-target');
        const input = targetId ? document.getElementById(targetId) : null;
        if (!input) return;
        const isPwd = input.type === 'password';
        input.type = isPwd ? 'text' : 'password';
        btn.innerHTML = isPwd
          ? '<i class="fa-regular fa-eye-slash"></i>'
          : '<i class="fa-regular fa-eye"></i>';
        btn.setAttribute('aria-label', isPwd ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      });
    });

    // 2. Indicateur de force + correspondance en direct à l'inscription
    const regPwd = document.getElementById('regPassword');
    const regConfirm = document.getElementById('regConfirmPassword');
    const strengthBox = document.getElementById('ntPwdStrength');
    const strengthHint = document.getElementById('ntPwdStrengthHint');
    const matchMsg = document.getElementById('ntPwdMatchMsg');

    const updateMatch = () => {
      if (!matchMsg || !regPwd || !regConfirm) return;
      if (!regConfirm.value) {
        matchMsg.textContent = '';
        matchMsg.className = 'nt-pwd-match-msg';
        return;
      }
      if (regPwd.value === regConfirm.value) {
        matchMsg.textContent = '✓ Les mots de passe correspondent';
        matchMsg.className = 'nt-pwd-match-msg ok';
      } else {
        matchMsg.textContent = 'Les mots de passe ne correspondent pas';
        matchMsg.className = 'nt-pwd-match-msg bad';
      }
    };

    if (regPwd && strengthBox && strengthHint) {
      regPwd.addEventListener('input', () => {
        const { level, label } = computePasswordStrength(regPwd.value);
        strengthBox.setAttribute('data-level', String(level));
        strengthHint.textContent = label;
        updateMatch();
      });
    }
    if (regConfirm) {
      regConfirm.addEventListener('input', updateMatch);
    }

    // 3. Synchronisation des titres selon l'onglet actif
    const showForgotMode = () => {
      hideAuthFeedback();
      loginForm?.classList.add('hidden');
      regForm?.classList.add('hidden');
      tabsBar?.classList.add('hidden');
      forgotForm?.classList.remove('hidden');
      const loginEmailVal = document.getElementById('loginEmail')?.value || '';
      const forgotEmailInput = document.getElementById('forgotEmail');
      if (forgotEmailInput && loginEmailVal && !forgotEmailInput.value) {
        forgotEmailInput.value = loginEmailVal;
      }
      updateHeading('forgot');
    };

    const exitForgotMode = (mode) => {
      hideAuthFeedback();
      forgotForm?.classList.add('hidden');
      tabsBar?.classList.remove('hidden');
      if (mode === 'register') {
        tabRegister?.click();
        updateHeading('register');
      } else {
        tabLogin?.click();
        updateHeading('login');
      }
    };

    document.getElementById('ntBtnForgotPwd')?.addEventListener('click', (e) => {
      e.preventDefault();
      showForgotMode();
    });

    document.getElementById('ntBtnBackToLogin')?.addEventListener('click', (e) => {
      e.preventDefault();
      exitForgotMode('login');
    });

    tabLogin?.addEventListener('click', () => {
      forgotForm?.classList.add('hidden');
      tabsBar?.classList.remove('hidden');
      updateHeading('login');
    });

    tabRegister?.addEventListener('click', () => {
      forgotForm?.classList.add('hidden');
      tabsBar?.classList.remove('hidden');
      updateHeading('register');
    });

    document.getElementById('switchRegisterLink')?.addEventListener('click', () => updateHeading('register'));
    document.getElementById('switchLoginLink')?.addEventListener('click', () => updateHeading('login'));

    // 4. Soumission Mot de passe oublié via Supabase
    if (forgotForm) {
      forgotForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = (document.getElementById('forgotEmail')?.value || '').trim();
        const submitBtn = document.getElementById('btnForgotSubmit');
        if (!email) return;

        const client =
          (window.authManager && window.authManager.client) ||
          (window.supabaseAuthManager && window.supabaseAuthManager.client);

        if (!client || !client.auth || typeof client.auth.resetPasswordForEmail !== 'function') {
          showAuthFeedback('Service de réinitialisation indisponible pour le moment.', 'error');
          return;
        }

        const origHtml = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Envoi en cours...';
        }

        try {
          const { error } = await client.auth.resetPasswordForEmail(email, {
            redirectTo: window.location.origin + '/index.html'
          });
          if (error) throw error;
          showAuthFeedback(
            'Un email de réinitialisation vient d’être envoyé ! Vérifiez votre boîte de réception (et vos spams).',
            'success'
          );
        } catch (err) {
          showAuthFeedback(err.message || "Impossible d'envoyer l'email de réinitialisation.", 'error');
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = origHtml;
          }
        }
      });
    }

    // 5. Compatibilité bouton fermer sur index.html & series.html + touche Échap
    const closeAuth = () => {
      modal.classList.add('hidden');
      modal.style.display = '';
      exitForgotMode('login');
    };
    modal.querySelector('.nt-auth-close')?.addEventListener('click', closeAuth);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        closeAuth();
      }
    });

    // 6. Fiabilisation du bouton Connexion sur Mobile / PWA (sans dépendre d'un bouton desktop caché)
    const openAuthReliable = (mode = 'login') => {
      const drawer = document.getElementById('navMobileDrawer');
      if (drawer) drawer.classList.remove('open', 'active');
      document.body.style.overflow = '';

      if (typeof window.openAuthModal === 'function') {
        window.openAuthModal(mode);
      } else {
        exitForgotMode(mode);
      }
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
    };

    const handleLoginClick = (e) => {
      const auth = window.authManager || window.supabaseAuthManager;
      const isLoggedIn = Boolean(auth && (auth.currentUser || (auth.currentSession && auth.currentSession.user)));
      if (isLoggedIn) {
        // Si déjà connecté sur mobile, ouvrir Mon Compte / Profil
        const openAccountBtn = document.getElementById('btnNavOpenAccount') || document.getElementById('tabAccountBtn');
        if (openAccountBtn) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const drawer = document.getElementById('navMobileDrawer');
          if (drawer) drawer.classList.remove('open', 'active');
          openAccountBtn.click();
        }
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      openAuthReliable('login');
    };

    const mobileLoginBtn = document.getElementById('mobileLoginBtn');
    if (mobileLoginBtn) {
      mobileLoginBtn.addEventListener('click', handleLoginClick, true);
    }
    const navLoginBtn = document.getElementById('navLoginBtn');
    if (navLoginBtn) {
      navLoginBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openAuthReliable('login');
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
