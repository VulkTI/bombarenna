  // =========================================================================
  // Movimento local — atualização por quadro e envio ao servidor
  // updateLocalMovement e sendLocalMove.
  // =========================================================================
  // Avança a simulação local um quadro (dtMs em milissegundos).
  function updateLocalMovement(dtMs, snap, now) {
    const L = S.local;
    if (!L.active || S.screen !== 'game' || !snap || snap.phase !== 'playing') return;
    // Rajada de Vento: empurra o jogador local para a esquerda mesmo parado,
    // paralisado ou segurando o NUKE (o servidor também empurra todos os vivos).
    applyLocalGust(snap, dtMs, now);
    // v1.8: durante o stun do Shock o movimento local para (o servidor ignora
    // as entradas até o stun acabar); depois volta com a lentidão prevista.
    const me = localMe();
    if (localStunned(now)) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    if (me) {
      // Previsão local de velocidade: base × Supercharged × (1 − Shock) × (1 − Atordoamento).
      L.stepMs = localStepMs(me, now);
    }
    // v1.9: jogador mirando um arremesso (aimBombId) fica imóvel (servidor também ignora o movimento).
    // As teclas/joystick segurados continuam em S.keys/S.touchPointers para o
    // movimento retomar no instante em que a mira terminar (sem soltar/reapertar).
    if (me && me.aimBombId) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    // v1.5.2.2: ao segurar o botão para plantar o NUKE, o personagem fica parado.
    if (BombInput.nuke) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    const held = heldVector();
    if (held) {
      // Segurando: movimento contínuo; o buffer de toque não é necessário.
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
    const tap = L.tapUntil && now <= L.tapUntil && (L.tapX || L.tapY) ? { x: L.tapX, y: L.tapY } : null;
    const raw = held || tap;
    if (!raw) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      if (L.tapUntil && now > L.tapUntil) {
        L.tapX = 0;
        L.tapY = 0;
        L.tapUntil = 0;
      }
      return;
    }
    const rawLen = Math.hypot(raw.x, raw.y);
    if (rawLen < 0.0001) {
      L.moving = false;
      return;
    }
    // Intensidade dinâmica: teclado = 1 (velocidade máxima); joystick varia de
    // quase 0 (perto do centro) até 1 (fim do curso) conforme o deslocamento.
    const mag = Math.min(1, raw.mag != null ? raw.mag : rawLen);
    const ux = raw.x / rawLen;
    const uy = raw.y / rawLen;
    const v = TILE / (L.stepMs || STEP_BASE); // px por ms na velocidade máxima
    const dist = v * mag * Math.min(dtMs, 60);
    // Mudou de direção (tecla/joystick): avisa onde a curva começa antes de
    // seguir, para o servidor validar retas. O limiar evita rajadas com o
    // tremor natural do dedo no joystick analógico.
    if (L.lastVecX || L.lastVecY) {
      if (Math.hypot(ux - L.lastVecX, uy - L.lastVecY) > 0.12) flushMoveBend(L);
    }
    L.lastVecX = ux;
    L.lastVecY = uy;
    const moved = stepLocal(snap, L, ux, uy, dist);
    if (moved > 0.02) {
      L.dir = facingFromVec({ x: ux, y: uy });
      L.moving = true;
      L.walk += moved;
      return;
    }
    L.moving = false;
    // Personagem de congelamento: bloqueado por uma bomba congelada e
    // empurrando contra ela → pede o empurrão ao servidor (ele cobra a
    // cadência e desvia para o lado livre quando a bomba está travada numa quina).
    if (isFreezeChar(L.char)) {
      const bdir = frozenBombBlocking(snap, L, ux, uy);
      if (bdir) {
        L.dir = bdir;
        if (now - (L.lastBumpAt || 0) >= BUMP_SEND_MS) {
          L.lastBumpAt = now;
          sendLocalMove(true, true);
        }
        return;
      }
    }
    if (!held) {
      // Toque rápido bloqueado (parede/bomba): consome para não repetir.
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
  }

  // Envia a posição local ao servidor (no máximo a cada ~50 ms; imediato quando
  // forçado, ex.: ao plantar bomba ou pedir o empurrão de uma bomba congelada).
  // Guarda o histórico por seq para reconciliar.
  function sendLocalMove(force, bump) {
    const L = S.local;
    if (!L.active || S.spectator) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const now = performance.now();
    const changed = !L.sentValid || Math.abs(L.x - L.sentX) > 0.01 || Math.abs(L.y - L.sentY) > 0.01;
    if (!force && !bump && !changed) return;
    if (!force && !bump && now - L.lastSendAt < MOVE_SEND_MS) return;
    L.seq += 1;
    L.lastSendAt = now;
    L.sentValid = true;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.push({ seq: L.seq, x: L.x, y: L.y });
    if (L.history.length > 80) L.history.shift();
    const msg = {
      t: 'move',
      seq: L.seq,
      x: Math.round(L.x * 100) / 100,
      y: Math.round(L.y * 100) / 100,
      dir: L.dir,
    };
    if (bump) msg.bump = 1;
    sendMsg(msg);
  }
