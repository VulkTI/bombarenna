  // =========================================================================
  // v1.9: Lançador — mira e arremesso (cliente)
  // O alvo é sempre resolvido com as MESMAS regras do servidor (v1.9.1: mira
  // livre dentro de um raio circular de 3 casas em qualquer direção, distância
  // euclidiana, sem bloqueio no caminho; pouso em casa T_EMPTY sem bomba no
  // chão, ou na casa válida mais próxima do cursor dentro do círculo; fora do
  // raio/arena segue a direção até a casa válida mais distante no círculo).
  // =========================================================================
  const Aim = {
    active: false,
    req: 0,
    pending: false,
    pendingAt: 0,
    lastActionAt: 0,
    lastAbilityAt: 0,
    mouseX: W / 2,
    mouseY: H / 2,
    hasMouse: false,
    lastMouseMoveAt: 0,
    touch: null, // joystick de mira do celular: { pointerId, dragging, dirX, dirY, distCells, ... }
    uiAiming: null,
    ignoreClickUntil: 0,
    target: null,
    keyAimArmed: false, // tecla de direção pressionada DEPOIS de começar a mirar
  };
  function isLocalAiming() {
    const me = localMe();
    return !!(me && S.screen === 'game' && !S.spectator && charInfo(me.char).id === 'lancador' &&
      me.alive && me.inRound && me.aimBombId);
  }

  // v1.9: a mira parte da casa autoritativa do snapshot (me.cx/me.cy) — a
  // mesma que o servidor usa (nearestCell) ao resolver o arremesso. Usar a
  // posição prevista local (S.local) fazia a prévia e o alvo enviado saírem
  // de uma casa diferente da do servidor quando o jogador ainda estava
  // terminando de andar ao apertar E, e a bomba pousava em outro lugar.
  function localCellForAim(me) {
    if (me && Number.isFinite(me.cx) && Number.isFinite(me.cy)) return [me.cx | 0, me.cy | 0];
    const L = S.local;
    if (L.active) return [Math.floor(L.x / TILE), Math.floor(L.y / TILE)];
    const x = me && Number.isFinite(me.x) ? me.x : ((me && me.cx ? me.cx : 0) + 0.5) * TILE;
    const y = me && Number.isFinite(me.y) ? me.y : ((me && me.cy ? me.cy : 0) + 0.5) * TILE;
    return [Math.floor(x / TILE), Math.floor(y / TILE)];
  }

  function throwLineCells(px, py, tx, ty) {
    const cells = [];
    if (tx === px && ty === py) return cells;
    let x = px;
    let y = py;
    const dx = Math.abs(tx - px);
    const dy = Math.abs(ty - py);
    const sx = px < tx ? 1 : -1;
    const sy = py < ty ? 1 : -1;
    let err = dx - dy;
    for (let guard = 0; guard < 64; guard++) {
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
      cells.push([x, y]);
      if (x === tx && y === ty) break;
    }
    return cells;
  }

  // v1.9.1: mira livre dentro do raio circular de 3 casas (distância
  // euclidiana), com a MESMA regra do servidor (resolveThrowTarget): qualquer
  // casa T_EMPTY sem bomba no chão pode receber a bomba — o arco passa por cima
  // de tijolo, bomba, jogador, power-up e parede. Cursor dentro do mapa/raio
  // numa casa válida pousa exatamente nela; em casa inválida
  // (parede/tijolo/bomba) usa a casa válida mais próxima dentro do raio; fora
  // do raio/mapa usa a casa válida mais distante na direção apontada.
  function resolveClientThrowTarget(snap, px, py, wantX, wantY) {
    if (!snap || !snap.map) return null;
    const tx = Number(wantX);
    const ty = Number(wantY);
    if (!Number.isInteger(tx) || !Number.isInteger(ty)) return null;
    if (tx === px && ty === py) return null;
    const valid = (x, y) => {
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
      if (x === px && y === py) return false;
      const tile = snap.map.charCodeAt(y * COLS + x) - 48;
      if (tile !== 0) return false;
      return !bombAtLocal(snap, x, y);
    };
    const inMap = tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS;
    const inRange = (tx - px) * (tx - px) + (ty - py) * (ty - py) <= LANCADOR_RANGE * LANCADOR_RANGE;
    if (!inMap || !inRange) {
      const line = throwLineCells(px, py, tx, ty);
      let farthest = null;
      for (let i = 0; i < line.length; i++) {
        const x = line[i][0];
        const y = line[i][1];
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const ddx = x - px;
        const ddy = y - py;
        if (ddx * ddx + ddy * ddy > LANCADOR_RANGE * LANCADOR_RANGE) break;
        if (valid(x, y)) farthest = { x, y };
      }
      return farthest;
    }
    if (valid(tx, ty)) return { x: tx, y: ty };
    let best = null;
    let bestDg = Infinity;
    let bestDo = Infinity;
    const y0 = Math.max(0, py - LANCADOR_RANGE);
    const y1 = Math.min(ROWS - 1, py + LANCADOR_RANGE);
    const x0 = Math.max(0, px - LANCADOR_RANGE);
    const x1 = Math.min(COLS - 1, px + LANCADOR_RANGE);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!valid(x, y)) continue;
        const ddx = x - px;
        const ddy = y - py;
        if (ddx * ddx + ddy * ddy > LANCADOR_RANGE * LANCADOR_RANGE) continue; // fora do raio circular
        const dg = (x - tx) * (x - tx) + (y - ty) * (y - ty);
        const dorig = (x - px) * (x - px) + (y - py) * (y - py);
        if (dg < bestDg || (dg === bestDg && dorig < bestDo) ||
            (dg === bestDg && dorig === bestDo && (!best || y < best.y || (y === best.y && x < best.x)))) {
          best = { x, y };
          bestDg = dg;
          bestDo = dorig;
        }
      }
    }
    return best;
  }

  function keyboardAimDir() {
    let x = 0;
    let y = 0;
    for (let i = 0; i < S.keys.length; i++) {
      const v = KEY_VEC[S.keys[i]];
      if (!v) continue;
      x += v[0];
      y += v[1];
    }
    if (!x && !y) return null;
    return { x: Math.sign(x), y: Math.sign(y) };
  }

  function computeAimTarget(now) {
    const snap = S.snap;
    if (!snap || !snap.map) return null;
    const me = localMe();
    if (!me || charInfo(me.char).id !== 'lancador' || !me.aimBombId) return null;
    const [px, py] = localCellForAim(me);
    // Joystick de mira do celular (arraste ativo): direção/distância definidas pelo dedo.
    const t = Aim.touch;
    if (t && t.dragging && t.distCells > 0) {
      // v1.9.1: joystick aponta qualquer casa dentro do raio circular de 3
      // casas: dirX/dirY é o vetor unitário (direção livre) e distCells
      // (1 a 3) a distância em casas, arredondando para a casa sob o dedo.
      const wantX = Math.round(px + t.dirX * (t.distCells || 1));
      const wantY = Math.round(py + t.dirY * (t.distCells || 1));
      return resolveClientThrowTarget(snap, px, py, wantX, wantY);
    }
    const nowMs = now != null ? now : performance.now();
    const keys = keyboardAimDir();
    const mouseFresh = Aim.hasMouse && nowMs - Aim.lastMouseMoveAt < LANCADOR_MOUSE_IDLE_MS;
    let wantX;
    let wantY;
    if (mouseFresh) {
      // A casa sob o cursor pode estar fora do raio ou até fora da arena
      // (coordenadas cruas do ponteiro): o resolvedor usa a maior distância
      // válida possível (dentro do raio circular de 3 casas) naquela direção.
      wantX = Math.floor(Aim.mouseX / TILE);
      wantY = Math.floor(Aim.mouseY / TILE);
    } else if (keys && (Aim.keyAimArmed || !Aim.hasMouse)) {
      // Teclado: só a direção (8 direções); a distância vai até o máximo válido
      // dentro do raio circular de 3 casas. Teclas de movimento seguradas desde
      // antes da mira não sequestram a mira do mouse: é preciso pressionar uma
      // direção já mirando.
      wantX = px + keys.x * LANCADOR_RANGE;
      wantY = py + keys.y * LANCADOR_RANGE;
    } else if (Aim.hasMouse) {
      wantX = Math.floor(Aim.mouseX / TILE);
      wantY = Math.floor(Aim.mouseY / TILE);
    } else {
      const dir = me.dir >= 1 && me.dir <= 4 ? me.dir : 2;
      const dx = dir === 3 ? -1 : dir === 4 ? 1 : 0;
      const dy = dir === 1 ? -1 : dir === 2 ? 1 : 0;
      wantX = px + dx * LANCADOR_RANGE;
      wantY = py + dy * LANCADOR_RANGE;
      if (wantX === px && wantY === py) {
        wantX = px;
        wantY = py + LANCADOR_RANGE;
      }
    }
    return resolveClientThrowTarget(snap, px, py, wantX, wantY);
  }

  function throwBlastCells(snap, tx, ty, range) {
    const out = [[tx, ty]];
    if (!snap || !snap.map) return out;
    const r = Math.max(1, Math.min(9, Number(range) || 1));
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let d = 0; d < dirs.length; d++) {
      const dx = dirs[d][0];
      const dy = dirs[d][1];
      for (let i = 1; i <= r; i++) {
        const x = tx + dx * i;
        const y = ty + dy * i;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const tile = snap.map.charCodeAt(y * COLS + x) - 48;
        if (tile === T_WALL) break;
        out.push([x, y]);
        if (tile === T_BRICK) break; // o tijolo entra na área e para as chamas
      }
    }
    return out;
  }

  function arenaPointFromClient(clientX, clientY) {
    if (!canvas || !canvas.getBoundingClientRect) return null;
    const r = canvas.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return null;
    return {
      x: ((clientX - r.left) * W) / r.width,
      y: ((clientY - r.top) * H) / r.height,
    };
  }

  function confirmThrowAim(targetOverride) {
    if (!isLocalAiming()) return false;
    const now = performance.now();
    if (Aim.pending && now - Aim.pendingAt < 600) return false;
    if (localStunned(now)) {
      Sound.synth('deny');
      return false;
    }
    if (!S.snap || S.snap.phase !== 'playing' || !Net.ws || Net.ws.readyState !== 1) return false;
    if (!$('overlay').classList.contains('hidden')) return false;
    const target = targetOverride !== undefined ? targetOverride : computeAimTarget(now);
    if (!target) {
      Sound.synth('deny');
      toast('Não há casa livre para a bomba cair.', 1900);
      return false;
    }
    Aim.req += 1;
    Aim.pending = true;
    Aim.pendingAt = now;
    Aim.lastActionAt = now;
    S.local.moving = false;
    sendMsg({ t: 'throw', x: target.x, y: target.y, req: Aim.req });
    return true;
  }

  function resetAimState() {
    Aim.active = false;
    Aim.pending = false;
    Aim.pendingAt = 0;
    Aim.touch = null;
    Aim.target = null;
    syncAimUi(false);
    resetAimStickVisual();
  }

  function syncAimUi(aiming) {
    const on = !!aiming;
    if (Aim.uiAiming === on) return;
    Aim.uiAiming = on;
    const wrap = $('touchAbilityWrap');
    if (wrap) wrap.classList.toggle('aiming', on);
    const hint = $('bombHint');
    if (hint) {
      hint.innerHTML = on
        ? '<kbd>Espaço</kbd>/<kbd>clique</kbd> lançar · <kbd>E</kbd> cancelar'
        : '<kbd>Espaço</kbd> plantar bomba';
    }
  }

  function resetAimStickVisual() {
    const wrap = $('touchAbilityWrap');
    if (wrap) wrap.classList.remove('dragging');
    const base = $('aimStickBase');
    if (base) base.classList.remove('active', 'dir-up', 'dir-down', 'dir-left', 'dir-right');
    const knob = $('aimStickKnob');
    if (knob) {
      knob.style.setProperty('--ax', '0px');
      knob.style.setProperty('--ay', '0px');
      knob.style.setProperty('--aim-mag', '0');
    }
    const hint = $('aimStickHint');
    if (hint) hint.textContent = 'Arraste · toque cancela';
  }

  function resetTouchAim() {
    const t = Aim.touch;
    // Zera antes de soltar a captura: o lostpointercapture disparado pelo
    // release não pode reentrar no reset (e não deve cancelar um lançamento).
    Aim.touch = null;
    if (t && t.pointerId != null) {
      try {
        const wrap = $('touchAbilityWrap');
        if (wrap && wrap.hasPointerCapture && wrap.hasPointerCapture(t.pointerId)) wrap.releasePointerCapture(t.pointerId);
      } catch (_) { /* ignora */ }
    }
    resetAimStickVisual();
  }

  function syncAimState(now) {
    const aiming = isLocalAiming();
    const was = Aim.active;
    const me = localMe();
    if (aiming && !was) {
      // Entrou na mira: solta qualquer botão de bomba/NUKE que estivesse sendo
      // segurado (sem plantar) e impede movimento local imediato. As teclas de
      // direção continuam em S.keys para retomar o movimento ao sair da mira.
      Aim.keyAimArmed = false;
      bombCancelAll();
      resetTouchAim();
      S.local.moving = false;
      S.local.lastVecX = 0;
      S.local.lastVecY = 0;
      S.local.tapX = 0;
      S.local.tapY = 0;
      S.local.tapUntil = 0;
      Aim.pending = false;
    } else if (!aiming && was) {
      resetTouchAim();
      Aim.pending = false;
      bombCancelAll();
    }
    if (!aiming) Aim.pending = false;
    if (aiming) {
      if (Aim.pending && now - Aim.pendingAt > 600) Aim.pending = false;
    }
    Aim.active = aiming;
    syncAimUi(aiming);
  }

  // Vetor de movimento normalizado: combina teclas (diagonal = soma dos eixos,
  // com o mesmo comprimento) ou o joystick analógico (até 8 direções).
  function heldVector() {
    const joy = S.touchPointers.get('joy');
    if (joy) return joy;
    let x = 0;
    let y = 0;
    for (let i = 0; i < S.keys.length; i++) {
      const v = KEY_VEC[S.keys[i]];
      if (!v) continue;
      x += v[0];
      y += v[1];
    }
    if (!x && !y) return null;
    const len = Math.hypot(x, y);
    return { x: x / len, y: y / len };
  }

  function facingFromVec(v) {
    if (Math.abs(v.x) >= Math.abs(v.y)) return v.x >= 0 ? 4 : 3;
    return v.y >= 0 ? 2 : 1;
  }

  // Toque curto (tecla/botão pressionado e solto entre dois quadros): garante um passo.
  function rememberTap(v) {
    if (!v || (!v.x && !v.y)) return;
    S.local.tapX = v.x;
    S.local.tapY = v.y;
    S.local.tapUntil = performance.now() + TAP_GRACE_MS;
  }

  // Botão de bomba (teclado, mouse e toque): afunda ao pressionar e SÓ planta
  // a bomba ao soltar. Segurar não planta, e um pointercancel/blur cancela sem
  // plantar. O mapa guarda cada fonte pressionada (tecla ou ponteiro).
  // v1.5 (NUKE): com carga armada, segurar por 0,45 s lança o NUKE na casa onde
  // o jogador estava ao COMEÇAR a segurar; o anel de carga enche no sentido
  // horário e some ao lançar/cancelar. Soltar antes cancela a carga e planta a
  // bomba normalmente.
  const BombInput = { held: new Set(), nuke: null };
  function bombBtnEls() {
    const out = [];
    for (const id of ['bombBtn', 'touchBomb']) {
      const el = $(id);
      if (el) out.push(el);
    }
    return out;
  }
  function syncBombPressedVisual() {
    const on = BombInput.held.size > 0;
    for (const el of bombBtnEls()) el.classList.toggle('pressed', on);
  }
  function clearNukeCharge() {
    BombInput.nuke = null;
    for (const el of bombBtnEls()) {
      el.classList.remove('charging');
      el.style.setProperty('--charge', '0');
    }
  }
  function localMe() {
    if (!S.you || S.spectator || !S.snap) return null;
    return S.snap.players.find((p) => p.id === S.you.id) || null;
  }

  // v1.8: efeitos do Raio (Supercharged/Shock/Atordoamento) — previsão local
  // a partir do snapshot + relógio local, com a MESMA fórmula do servidor:
  // base × (1 + 1,5·p) × (1 − shockSlow) × (1 − dazeSlow).
  function boltRule(name, fallback) {
    return RULES && Number.isFinite(RULES[name]) ? RULES[name] : fallback;
  }
  function superchargedActive(me, now) {
    if (!me || !me.supercharged) return null;
    const left = Math.max(0, (me.supercharged.left || 0) - Math.max(0, now - S.snapAt));
    if (left <= 0) return null;
    return { left, total: me.supercharged.total || 0, potency: me.supercharged.potency || 0 };
  }
  function localStunned(now) {
    const me = localMe();
    return !!me && me.stunLeft > 0 && now - S.snapAt < me.stunLeft;
  }
  // O snapshot traz `step` já com os multiplicadores do instante; desfazemos
  // os que estavam ativos no snapshot para reaplicar os do instante local
  // (assim o passo muda suave quando um efeito começa ou expira entre snaps).
  function localStepMs(me, now) {
    const elapsed = Math.max(0, now - S.snapAt);
    let mSnap = 1;
    if (me.supercharged) mSnap *= 1 + boltRule('BOLT_SPEED_BONUS', 1.5) * (me.supercharged.potency || 0);
    if (me.shockLeft > 0) mSnap *= 1 - (me.shockSlow || 0);
    if (me.dazeLeft > 0) mSnap *= 1 - (me.dazeSlow || 0);
    const base = Math.max(1, Math.round((me.step || STEP_BASE) * mSnap));
    let m = 1;
    const sc = superchargedActive(me, now);
    if (sc) m *= 1 + boltRule('BOLT_SPEED_BONUS', 1.5) * sc.potency;
    if (me.shockLeft > 0 && elapsed < me.shockLeft) m *= 1 - (me.shockSlow || 0);
    if (me.dazeLeft > 0 && elapsed < me.dazeLeft) m *= 1 - (me.dazeSlow || 0);
    return m === 1 ? base : Math.max(1, Math.round(base / m));
  }
  // Pavio previsto da bomba comum: Robô Supercharged planta com
  // 2200 ms × (1 − 0,3·p); o Nuke nunca é afetado.
  function localBombFuseMs(me, kind, now) {
    if (kind === 'nuke' || !me) return FUSE_MS;
    const sc = superchargedActive(me, now);
    if (!sc || (me.char || 'robo') !== 'robo') return FUSE_MS;
    return FUSE_MS * (1 - boltRule('BOLT_CD_REDUCTION', 0.3) * sc.potency);
  }
  function startNukeCharge(source) {
    if (BombInput.nuke) return;
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (!$('overlay').classList.contains('hidden')) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || !S.local.active) return;
    if ((me.nuke || 0) <= 0) return;
    // v1.9: Lançador não planta (nem carrega NUKE) enquanto mira.
    if (me.aimBombId) return;
    const now = performance.now();
    if (localStunned(now)) return; // v1.8: stun do Shock bloqueia ações
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.defaultReady <= 0 || (st.pendingNuke || 0) >= (me.nuke || 0)) return;
    // Centro exato (px) do jogador no instante em que o botão começou a ser
    // segurado: vira o centro da explosão. A carga congela o jogador
    // (updateLocalMovement), então o ponto capturado aqui é o mesmo do hold.
    const ex = S.local.x;
    const ey = S.local.y;
    const tx = Math.floor(ex / TILE);
    const ty = Math.floor(ey / TILE);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
    if (S.snap.map && S.snap.map.charCodeAt(ty * COLS + tx) !== 48) return; // '0' = casa livre
    if (bombAtLocal(S.snap, tx, ty)) return;
    BombInput.nuke = { source, startedAt: now, ex, ey, x: tx, y: ty };
    for (const el of bombBtnEls()) {
      el.classList.add('charging');
      el.style.setProperty('--charge', '0');
    }
  }
  function updateNukeHold(now) {
    const n = BombInput.nuke;
    if (!n) return;
    let ok = false;
    if (
      S.screen === 'game' && S.snap && S.snap.phase === 'playing' && !S.spectator &&
      S.you && Net.ws && Net.ws.readyState === 1 && $('overlay').classList.contains('hidden')
    ) {
      const me = localMe();
      ok = !!me && me.alive && me.inRound && (me.nuke || 0) > 0 && BombInput.held.has(n.source) && !localStunned(now);
    }
    if (!ok) {
      clearNukeCharge();
      return;
    }
    const t = Math.min(1, Math.max(0, (now - n.startedAt) / NUKE_HOLD_MS));
    for (const el of bombBtnEls()) {
      if (!el.classList.contains('charging')) el.classList.add('charging');
      el.style.setProperty('--charge', t.toFixed(3));
    }
    if (t >= 1) {
      BombInput.held.delete(n.source);
      syncBombPressedVisual();
      clearNukeCharge();
      sendNukeAt(n.ex, n.ey);
    }
  }
  function bombPress(source) {
    if (S.screen !== 'game') return false;
    // v1.9: durante a mira do Lançador o botão de bomba não afunda nem planta.
    if (isLocalAiming()) return false;
    if (BombInput.held.has(source)) return false;
    BombInput.held.add(source);
    syncBombPressedVisual();
    startNukeCharge(source);
    return true;
  }
  function bombRelease(source, plant) {
    if (!BombInput.held.has(source)) return;
    BombInput.held.delete(source);
    const mineCharge = !!BombInput.nuke && BombInput.nuke.source === source;
    if (mineCharge) clearNukeCharge();
    syncBombPressedVisual();
    // Enquanto outra fonte ainda segura a carga do NUKE, não planta bomba.
    if (BombInput.nuke) return;
    if (plant) sendBomb();
  }
  function bombCancelAll() {
    clearNukeCharge();
    BombInput.held.clear();
    syncBombPressedVisual();
  }

  // Habilidade ativa do personagem (tecla E, botão ao lado da bomba ou toque).
  // A direção enviada é a do movimento/olhar atual (usada pelo Salto Arcano e
  // pelo empurrão do Boneco de Neve); o servidor valida tudo.
  function sendAbility() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = S.snap.players.find((p) => p.id === S.you.id);
    if (!me || !me.alive || !me.inRound) return;
    if (!$('overlay').classList.contains('hidden')) return;
    if (localStunned(performance.now())) return; // v1.8: stun do Shock bloqueia ações
    const v = heldVector();
    const dir = v ? facingFromVec(v) : (S.local.active && S.local.dir ? S.local.dir : (me.dir || 2));
    const isLancador = charInfo(me.char).id === 'lancador';
    if (isLancador && S.local.active) sendLocalMove(true); // alinha a casa do servidor antes de pegar/soltar
    // v1.9: o Lançador tem sons próprios nos fx de pegar/soltar/cancelar (throwGrab/throwCancel).
    if (!isLancador) Sound.synth('cast');
    sendMsg({ t: 'ability', dir });
  }

  function sendBomb() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you || !S.local.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = S.snap.players.find((p) => p.id === S.you.id);
    if (!me || !me.alive || !me.inRound) return;
    const now = performance.now();
    if (localStunned(now)) return; // v1.8: stun do Shock bloqueia ações
    // v1.9: Lançador não planta enquanto mira (Espaço/clique confirmam o arremesso).
    if (me.aimBombId) {
      Sound.synth('deny');
      return;
    }
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.ready <= 0) return; // nenhuma bomba pronta (contando as previstas)
    // A bomba padrão tem prioridade; com ela em campo, a próxima usa o estoque
    // extra (+bomba), que não recarrega. O NUKE só é lançado ao segurar o
    // botão por 0,45 s (sendNukeAt); o toque rápido planta sempre bomba comum
    // (o servidor faz a mesma escolha em placeBomb).
    const kind = st.defaultReady > 0 ? 'default' : 'extra';
    const L = S.local;
    // Mesma casa que o servidor usa: o chão sob o centro do jogador.
    const cx = Math.floor(L.x / TILE);
    const cy = Math.floor(L.y / TILE);
    if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return;
    if (S.snap.map.charCodeAt(cy * COLS + cx) !== 48) return; // '0' = casa livre
    if (bombAtLocal(S.snap, cx, cy)) return;
    L.bombReq += 1;
    const req = L.bombReq;
    const range = kind === 'nuke' ? nukeRadiusForPlayer(me) : (me.range || 1);
    // v1.8: Robô Supercharged planta com pavio reduzido (−30%·p); Nuke fora.
    const fuseMs = localBombFuseMs(me, kind, now);
    L.bombs.push({
      req,
      x: cx,
      y: cy,
      range,
      kind,
      char: me.char || 'robo',
      placedAt: now,
      fuseMs,
      explodeAt: now + fuseMs,
      state: 'pending',
    });
    // Previsão local imediata (bomba desenhada, som e cooldown contando já).
    // O servidor valida e manda explodir; se recusar, bombDenied desfaz.
    if (kind === 'nuke') Sound.synth('blink');
    Sound.drop();
    S.rings.push({
      x: (cx + 0.5) * TILE, y: (cy + 0.5) * TILE + 10,
      r: kind === 'nuke' ? 9 : 6, maxR: kind === 'nuke' ? 30 : 20,
      life: 0, maxLife: kind === 'nuke' ? 0.3 : 0.22,
      color: kind === 'nuke' ? '255, 170, 70' : '200, 210, 235',
      width: kind === 'nuke' ? 3 : 2.5,
    });
    bombUi.lastSig = '';
    updateBombUi(now);
    sendLocalMove(true); // o servidor decide a casa da bomba com a posição mais recente
    sendMsg({ t: 'bomb', req });
  }

  // v2: lança o NUKE no ponto exato (ex, ey em px) capturado quando o botão
  // começou a ser segurado (0,45 s). O cliente prevê localmente (mesmo pavio
  // da bomba padrão, raio 2 + 0,25 por carga de +alcance, cai no pixel exato);
  // o servidor valida e confirma no snapshot. A casa ocupada é
  // (floor(ex/TILE), floor(ey/TILE)) e a distância máx. é a mesma do servidor.
  function sendNukeAt(ex, ey) {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you || !S.local.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    if (!$('overlay').classList.contains('hidden')) return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || (me.nuke || 0) <= 0) return;
    // v1.9: durante a mira do Lançador não dá para carregar/lançar NUKE.
    if (me.aimBombId) { Sound.synth('deny'); return; }
    if (!Number.isFinite(ex) || !Number.isFinite(ey) || ex < 0 || ey < 0 || ex > W || ey > H) return;
    const tx = Math.floor(ex / TILE);
    const ty = Math.floor(ey / TILE);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
    const now = performance.now();
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.defaultReady <= 0 || (st.pendingNuke || 0) >= (me.nuke || 0)) return;
    if (S.snap.map && S.snap.map.charCodeAt(ty * COLS + tx) !== 48) {
      Sound.synth('deny');
      return;
    }
    if (bombAtLocal(S.snap, tx, ty)) {
      Sound.synth('deny');
      return;
    }
    const pcx = Math.floor(S.local.x / TILE);
    const pcy = Math.floor(S.local.y / TILE);
    if (Math.abs(tx - pcx) + Math.abs(ty - pcy) > NUKE_TARGET_MAX_DIST) {
      Sound.synth('deny');
      return;
    }
    const L = S.local;
    L.bombReq += 1;
    const req = L.bombReq;
    L.bombs.push({
      req,
      x: tx,
      y: ty,
      ex,
      ey,
      range: nukeRadiusForPlayer(me),
      kind: 'nuke',
      char: me.char || 'robo',
      placedAt: now,
      fuseMs: FUSE_MS,
      explodeAt: now + FUSE_MS,
      state: 'pending',
    });
    Sound.synth('blink');
    S.rings.push({
      x: ex, y: ey + 10, r: 9, maxR: 30,
      life: 0, maxLife: 0.32, color: '255, 170, 70', width: 3,
    });
    bombUi.lastSig = '';
    updateBombUi(now);
    sendMsg({ t: 'nuke', ex, ey, req });
  }

  function joyReset() {
    const base = $('joyBase');
    const knob = $('joyKnob');
    const wasActive = S.joy.pointerId != null;
    S.joy.pointerId = null;
    S.touchPointers.delete('joy');
    if (base) {
      base.style.transform = '';
      base.classList.remove('active', 'dir-up', 'dir-down', 'dir-left', 'dir-right');
    }
    if (knob) {
      knob.style.setProperty('--jx', '0px');
      knob.style.setProperty('--jy', '0px');
      knob.style.setProperty('--joy-mag', '0');
    }
    // Soltar o joystick para na hora (não herda o passo do toque do teclado).
    if (wasActive) {
      S.local.tapX = 0;
      S.local.tapY = 0;
      S.local.tapUntil = 0;
    }
  }

  function releaseAllInputs() {
    S.keys.length = 0;
    S.touchPointers.clear();
    resetTouchAim();
    joyReset();
    S.local.tapX = 0;
    S.local.tapY = 0;
    S.local.tapUntil = 0;
    bombCancelAll();
  }

  // Joystick analógico de verdade (v1.4.2): a bolinha segue o dedo (limitada
  // ao raio útil) e o movimento usa a DIREÇÃO CONTÍNUA (qualquer ângulo, sem
  // setores de 8 direções) com INTENSIDADE DINÂMICA: perto do centro anda
  // devagar, no fim do curso anda na velocidade máxima. Uma pequena zona morta
  // evita tremor do dedo e uma curva suave deixa o começo do toque mais dócil.
  function setupJoystick() {
    const base = $('joyBase');
    const knob = $('joyKnob');
    if (!base || !knob) return;
    // Joystick flutuante: se o dedo começa fora do meio da base, a base
    // desliza para ficar com o centro exatamente no ponto do toque inicial.
    // O toque nasce no centro (raio zero, sem solavanco) e o arraste passa a
    // ser medido desse ponto; ao soltar, a base volta ao lugar de origem.
    const centerBaseAt = (e) => {
      base.style.transform = '';
      const r = base.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        base.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      }
    };
    const update = (e) => {
      const r = base.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const maxR = r.width * 0.31;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const rawDist = Math.hypot(dx, dy);
      if (rawDist > maxR) {
        dx = (dx / rawDist) * maxR;
        dy = (dy / rawDist) * maxR;
      }
      knob.style.setProperty('--jx', dx.toFixed(1) + 'px');
      knob.style.setProperty('--jy', dy.toFixed(1) + 'px');
      const dead = maxR * JOY_DEAD;
      let vx = 0;
      let vy = 0;
      let mag = 0;
      let ux = 0;
      let uy = 0;
      const knobDist = Math.hypot(dx, dy);
      if (knobDist > 0.0001) {
        ux = dx / knobDist;
        uy = dy / knobDist;
      }
      if (rawDist > dead) {
        const t = Math.min(1, (rawDist - dead) / (maxR - dead));
        // Curva suave: começa bem devagar e chega à velocidade máxima no limite.
        mag = t * (0.35 + 0.65 * t);
        vx = ux * mag;
        vy = uy * mag;
      }
      knob.style.setProperty('--joy-mag', mag.toFixed(3));
      if (mag > 0) S.touchPointers.set('joy', { x: vx, y: vy, mag });
      else S.touchPointers.delete('joy');
      // Setas da base acendem conforme os componentes da direção (diagonal
      // acende as duas) — só um indicador visual da direção atual.
      base.classList.toggle('dir-up', uy < -0.25 && mag > 0);
      base.classList.toggle('dir-down', uy > 0.25 && mag > 0);
      base.classList.toggle('dir-left', ux < -0.25 && mag > 0);
      base.classList.toggle('dir-right', ux > 0.25 && mag > 0);
    };
    const release = (e) => {
      if (S.joy.pointerId == null) return;
      if (e && e.pointerId != null && e.pointerId !== S.joy.pointerId) return;
      joyReset();
    };
    base.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      soundUnlock();
      if (S.joy.pointerId != null && S.joy.pointerId !== e.pointerId) return;
      S.joy.pointerId = e.pointerId;
      centerBaseAt(e);
      try {
        base.setPointerCapture(e.pointerId);
      } catch (_) {
        /* ignora */
      }
      base.classList.add('active');
      update(e);
    });
    base.addEventListener('pointermove', (e) => {
      if (S.joy.pointerId !== e.pointerId) return;
      e.preventDefault();
      update(e);
    });
    base.addEventListener('pointerup', release);
    base.addEventListener('pointercancel', release);
    base.addEventListener('lostpointercapture', release);
    base.addEventListener('contextmenu', (e) => e.preventDefault());
  }

