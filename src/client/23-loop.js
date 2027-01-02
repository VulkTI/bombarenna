  // =========================================================================
  // Loop de animação
  // =========================================================================
  let lastFrame = performance.now();
  // v1.10/v1.11 (consumo): o loop principal só roda na tela de jogo (menu e
  // lobby ficam sem rAF) e o loop INTEIRO tem cap de 60 Hz — não só o desenho
  // da arena. Em telas de 75/90/120/144/165 Hz os rAFs extras voltam na hora,
  // sem rodar lógica local, UI, áudio, MapFx nem medições de layout; a
  // simulação e as partículas continuam em dt real. O primeiro tick após
  // entrar/retomar é imediato.
  const FRAME_MIN_MS = 1000 / 60;
  const FRAME_TOL_MS = 1.5;
  const CD_UI_MIN_MS = 1000 / 20; // v1.9.1: UI de recarga (bomba/habilidade) em 20 fps fixos
  let rafId = 0;
  let loopOn = false;
  let nextTickAt = 0; // instante ideal do próximo tick (lógica + desenho)
  let cdUiAt = 0; // instante ideal da próxima atualização da UI de CD
  let arenaFrozen = false; // desenho congelado (overlay de fim de rodada/partida ou modal na frente)
  let frameBlocked = false;
  let arenaVisible = true, arenaVisibleAt = 0; // isOnScreen(canvas) com throttle

  function loopWanted() {
    // Só a tela de jogo liga o loop (menu/lobby ficam sem rAF). Não olha
    // document.hidden: o próprio navegador pausa/retoma o rAF quando a aba
    // fica oculta, e alt+tab (perder o foco da janela) não pode congelar o jogo.
    return S.screen === 'game';
  }
  function ensureLoop() {
    if (loopOn || !loopWanted()) return;
    loopOn = true;
    lastFrame = performance.now();
    nextTickAt = 0; // garante um tick/desenho imediato ao entrar/retomar
    cdUiAt = 0; // garante UI de CD imediata ao entrar/retomar
    arenaVisibleAt = 0;
    rafId = window.requestAnimationFrame(frame);
  }
  function stopLoop() {
    loopOn = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }
  // Overlay de fim de rodada/partida na frente da arena: congela o desenho e a
  // simulação visual até sair (o MapFx e o ambiente já fazem o mesmo).
  // v1.12: modal aberto durante a partida (ajuda, áudio etc.) NÃO entra aqui —
  // o jogo continua rodando; só o overlay bloqueia.
  function arenaBlocked() {
    // flags em cache (uiCover); fallback síncrono se o observer ainda não foi
    // inicializado (ex.: chamadas fora do init).
    if (!uiCover.ready) uiCoverRefresh();
    return !uiCover.overlayHidden;
  }

  // Desenho da arena: com o overlay/modal na frente desenha um último quadro
  // (quando aplicável) e congela; retoma no primeiro tick após sair. Modal
  // (v1.13) suspende SÓ o desenho da arena — rede, simulação, input, timers,
  // updateFx, MapFx e áudio seguem normais. O cap de 60 Hz é do loop (frame).
  function draw(now, dtMs) {
    if (frameBlocked || uiCover.modal) {
      if (!arenaFrozen) {
        arenaFrozen = true;
        drawArena(now, dtMs);
      }
      return;
    }
    arenaFrozen = false;
    drawArena(now, dtMs);
  }

  function frame(now) {
    rafId = 0;
    perfStats.raf += 1;
    if (!loopWanted()) {
      loopOn = false;
      return;
    }
    // Cap de 60 Hz no loop inteiro: deadline acumulado (em 75 Hz pula 1 a cada
    // 5 quadros; em 90/120/144 Hz pula os excedentes) com tolerância de 1,5 ms.
    // O rAF continua agendado para retomar no vsync seguinte.
    if (nextTickAt > 0 && now + FRAME_TOL_MS < nextTickAt) {
      rafId = window.requestAnimationFrame(frame);
      return;
    }
    if (nextTickAt <= 0 || now - nextTickAt > 250) nextTickAt = now + FRAME_MIN_MS;
    else nextTickAt += FRAME_MIN_MS;
    if (nextTickAt <= now) nextTickAt = now + FRAME_MIN_MS;
    perfStats.ticks += 1;
    const dtMs = Math.min(60, Math.max(1, now - lastFrame));
    lastFrame = now;
    frameBlocked = arenaBlocked();
    updateOverlayCountdown();
    if (S.screen === 'game' && S.snap && S.snap.map) {
      // Arena fora da viewport: a simulação/entrada continua, mas partículas,
      // efeitos e o desenho do canvas ficam parados até ela voltar à tela.
      // A checagem força layout, então é refeita só a cada 400 ms (a arena
      // não se move durante a partida; showScreen/resize zeram o cache).
      if (arenaVisibleAt <= 0 || now - arenaVisibleAt >= 400) {
        arenaVisible = isOnScreen(canvas);
        arenaVisibleAt = now;
      }
      syncAimState(now);
      if (S.snap.phase === 'playing') {
        updateLocalMovement(dtMs, S.snap, now);
        sendLocalMove(false);
      }
      updateEventBadge(now);
      updateRoundClock(now);
      // v1.9: ventania da Rajada de Vento — o ganho do loop segue o nível lido
      // do snapshot (0 quando inativa/fora da partida/aba oculta) e para no fade.
      Sound.setGust(gustAudioTarget(now));
      // Nevasca no Laboratório: leito contínuo de vento/granizo (nevasca_loop.ogg)
      // seguindo o estado do evento (0 fora da janela/da partida/aba oculta).
      Sound.setBlizzard(blizzardAudioTarget(now));
      if (arenaVisible) {
        updateFx(dtMs / 1000);
        draw(now, dtMs);
      }
    }
    MapFx.frame(now);
    updateNukeHold(now);
    // v1.9.1: a UI de recarga (botão de bomba e de habilidade: anel --p,
    // segundos e estados de CD) atualiza em 20 fps fixos (a cada 50 ms), com
    // deadline acumulado e tolerância; o resto do loop segue limitado a 60 Hz.
    if (cdUiAt <= 0 || now + FRAME_TOL_MS >= cdUiAt) {
      if (cdUiAt <= 0 || now - cdUiAt > 250) cdUiAt = now + CD_UI_MIN_MS;
      else cdUiAt += CD_UI_MIN_MS;
      if (cdUiAt <= now) cdUiAt = now + CD_UI_MIN_MS;
      updateBombUi(now);
      updateAbilityUi(now);
    }
    rafId = window.requestAnimationFrame(frame);
  }

