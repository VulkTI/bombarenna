  // =========================================================================
  // Tela cheia (celular e computador)
  // - Botão ⛶ na topbar (aparece quando o navegador suporta Fullscreen API).
  // - No celular, ao criar/entrar numa sala (gesto do usuário) o jogo tenta
  //   abrir em tela cheia uma vez por carregamento; se a pessoa sair, respeita.
  // - iPhone/iPad Safari não tem Fullscreen API para sites: lá o caminho é
  //   "Adicionar à Tela de Início" (o manifest abre em display: fullscreen).
  // =========================================================================
  const FS = { autoTried: false };

  function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
  }
  function fsApi() {
    const el = document.documentElement;
    return el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen || null;
  }
  function fsSupported() {
    return !!fsApi();
  }
  function fsUpdateBtn() {
    const btn = $('btnFullscreen');
    if (!btn) return;
    const active = !!fsElement();
    // v1.4.2: os ícones ⛶ / 🗗 são SVGs inline (o glifo 🗗 não existe em
    // muitas fontes de celular e o botão ficava vazio ao entrar em tela cheia).
    // O CSS mostra o SVG de "sair" quando .is-fullscreen está ativo.
    btn.classList.toggle('is-fullscreen', active);
    btn.title = active ? 'Sair da tela cheia' : 'Tela cheia';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  function fsEnter() {
    if (fsElement()) return Promise.resolve(true);
    const fn = fsApi();
    if (!fn) return Promise.resolve(false);
    const el = document.documentElement;
    const done = () => { fsUpdateBtn(); return true; };
    // Se o navegador recusar as opções, tenta de novo sem elas.
    const fallback = () => {
      try {
        const r = fn.call(el);
        if (r && typeof r.then === 'function') return r.then(done, () => false);
        return Promise.resolve(done());
      } catch (_) {
        return Promise.resolve(false);
      }
    };
    // No Android o navigationUI:'hide' esconde a barra de navegação. A chamada
    // é síncrona para aproveitar o gesto do usuário (ativação transitória).
    try {
      const r = fn.call(el, { navigationUI: 'hide' });
      if (r && typeof r.then === 'function') return r.then(done, fallback);
      return Promise.resolve(done());
    } catch (_) {
      return fallback();
    }
  }
  function fsExit() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (!fn) return;
    try {
      const r = fn.call(document);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (_) { /* ignora */ }
  }
  function fsToggle() {
    if (fsElement()) fsExit();
    else fsEnter();
  }
  // Chamado dentro do clique/toque que entra numa sala: aproveita o gesto do
  // usuário (a Fullscreen API exige ativação do usuário) e só age no toque.
  function fsAutoEnter() {
    if (FS.autoTried) return;
    if (!document.body.classList.contains('touch')) return;
    FS.autoTried = true;
    if (!fsSupported() || fsElement()) return;
    fsEnter();
  }
  function fsSetup() {
    const btn = $('btnFullscreen');
    if (!btn) return;
    if (!fsSupported() && !fsElement()) {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.remove('hidden');
    btn.addEventListener('click', () => {
      soundUnlock();
      fsToggle();
    });
    const onChange = () => {
      fsUpdateBtn();
      if (S.screen === 'game') {
        arenaChrome = '';
        fitArena();
      }
      // Em tela cheia no celular a barra do navegador some/muda: mantém a
      // página travada no topo e o layout ajustado à nova área útil.
      window.scrollTo(0, 0);
      requestAnimationFrame(fitLayout);
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    document.addEventListener('MSFullscreenChange', onChange);
    fsUpdateBtn();
  }

