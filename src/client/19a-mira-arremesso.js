  // =========================================================================
  // Mira e arremesso (cliente) — reutilizável por qualquer personagem cujo
  // manifesto declare `ability.kind === 'throw'` (o alcance vem de params.range
  // do personagem; o servidor é a autoridade e só manda `aimBombId` para quem
  // tem a mecânica). O alvo é sempre resolvido com as MESMAS regras do
  // servidor (mira livre dentro de um raio circular em qualquer direção,
  // distância euclidiana, sem bloqueio no caminho; pouso em casa T_EMPTY sem
  // bomba no chão, ou na casa válida mais próxima do cursor dentro do círculo;
  // fora do raio/arena segue a direção até a casa válida mais distante).
  // =========================================================================
  const AIM_MOUSE_IDLE_MS = 300; // mouse parado por 0,3 s libera a mira por setas/WASD
  const DEFAULT_THROW_RANGE = 3; // fallback quando o personagem não declara params.range
  function aimRangeOf(me) {
    const r = Number(charInfo(me && me.char).range);
    return Number.isFinite(r) && r > 0 ? r : DEFAULT_THROW_RANGE;
  }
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
    return !!(me && S.screen === 'game' && !S.spectator && isThrowChar(me.char) &&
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

  // v1.9.1: mira livre dentro do raio circular do personagem (`range`,
  // distância euclidiana), com a MESMA regra do servidor (resolveThrowTarget):
  // qualquer casa T_EMPTY sem bomba no chão pode receber a bomba — o arco passa
  // por cima de tijolo, bomba, jogador, power-up e parede. Cursor dentro do
  // mapa/raio numa casa válida pousa exatamente nela; em casa inválida
  // (parede/tijolo/bomba) usa a casa válida mais próxima dentro do raio; fora
  // do raio/mapa usa a casa válida mais distante na direção apontada.
  function resolveClientThrowTarget(snap, px, py, wantX, wantY, range) {
    if (!snap || !snap.map) return null;
    const tx = Number(wantX);
    const ty = Number(wantY);
    if (!Number.isInteger(tx) || !Number.isInteger(ty)) return null;
    if (tx === px && ty === py) return null;
    const r = Number.isFinite(Number(range)) && Number(range) > 0 ? Number(range) : DEFAULT_THROW_RANGE;
    const valid = (x, y) => {
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
      if (x === px && y === py) return false;
      const tile = snap.map.charCodeAt(y * COLS + x) - 48;
      if (tile !== 0) return false;
      return !bombAtLocal(snap, x, y);
    };
    const inMap = tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS;
    const inRange = (tx - px) * (tx - px) + (ty - py) * (ty - py) <= r * r;
    if (!inMap || !inRange) {
      const line = throwLineCells(px, py, tx, ty);
      let farthest = null;
      for (let i = 0; i < line.length; i++) {
        const x = line[i][0];
        const y = line[i][1];
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const ddx = x - px;
        const ddy = y - py;
        if (ddx * ddx + ddy * ddy > r * r) break;
        if (valid(x, y)) farthest = { x, y };
      }
      return farthest;
    }
    if (valid(tx, ty)) return { x: tx, y: ty };
    let best = null;
    let bestDg = Infinity;
    let bestDo = Infinity;
    const y0 = Math.max(0, py - r);
    const y1 = Math.min(ROWS - 1, py + r);
    const x0 = Math.max(0, px - r);
    const x1 = Math.min(COLS - 1, px + r);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!valid(x, y)) continue;
        const ddx = x - px;
        const ddy = y - py;
        if (ddx * ddx + ddy * ddy > r * r) continue; // fora do raio circular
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
    if (!me || !isThrowChar(me.char) || !me.aimBombId) return null;
    const [px, py] = localCellForAim(me);
    const range = aimRangeOf(me);
    // Joystick de mira do celular (arraste ativo): direção/distância definidas pelo dedo.
    const t = Aim.touch;
    if (t && t.dragging && t.distCells > 0) {
      // v1.9.1: joystick aponta qualquer casa dentro do raio circular do
      // personagem: dirX/dirY é o vetor unitário (direção livre) e distCells
      // (1..range) a distância em casas, arredondando para a casa sob o dedo.
      const wantX = Math.round(px + t.dirX * (t.distCells || 1));
      const wantY = Math.round(py + t.dirY * (t.distCells || 1));
      return resolveClientThrowTarget(snap, px, py, wantX, wantY, range);
    }
    const nowMs = now != null ? now : performance.now();
    const keys = keyboardAimDir();
    const mouseFresh = Aim.hasMouse && nowMs - Aim.lastMouseMoveAt < AIM_MOUSE_IDLE_MS;
    let wantX;
    let wantY;
    if (mouseFresh) {
      // A casa sob o cursor pode estar fora do raio ou até fora da arena
      // (coordenadas cruas do ponteiro): o resolvedor usa a maior distância
      // válida possível (dentro do raio circular) naquela direção.
      wantX = Math.floor(Aim.mouseX / TILE);
      wantY = Math.floor(Aim.mouseY / TILE);
    } else if (keys && (Aim.keyAimArmed || !Aim.hasMouse)) {
      // Teclado: só a direção (8 direções); a distância vai até o máximo válido
      // dentro do raio circular do personagem. Teclas de movimento seguradas
      // desde antes da mira não sequestram a mira do mouse: é preciso pressionar
      // uma direção já mirando.
      wantX = px + keys.x * range;
      wantY = py + keys.y * range;
    } else if (Aim.hasMouse) {
      wantX = Math.floor(Aim.mouseX / TILE);
      wantY = Math.floor(Aim.mouseY / TILE);
    } else {
      const dir = me.dir >= 1 && me.dir <= 4 ? me.dir : 2;
      const dx = dir === 3 ? -1 : dir === 4 ? 1 : 0;
      const dy = dir === 1 ? -1 : dir === 2 ? 1 : 0;
      wantX = px + dx * range;
      wantY = py + dy * range;
      if (wantX === px && wantY === py) {
        wantX = px;
        wantY = py + range;
      }
    }
    return resolveClientThrowTarget(snap, px, py, wantX, wantY, range);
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
    if (wrap) {
      wrap.classList.toggle('aiming', on);
      if (on) wrap.classList.remove('arming');
    }
    const hint = $('bombHint');
    if (hint) {
      // v2: durante a mira o cancelar já aparece no botão da habilidade
      // ("Cancelar mira" + "E cancelar"); aqui fica só a ação de lançar.
      hint.innerHTML = on
        ? '<kbd>Espaço</kbd>/<kbd>clique</kbd> lançar'
        : '<kbd>Espaço</kbd> plantar bomba';
    }
  }

  function resetAimStickVisual() {
    const wrap = $('touchAbilityWrap');
    if (wrap) wrap.classList.remove('dragging');
    const base = $('aimStickBase');
    if (base) {
      base.style.transform = '';
      base.classList.remove('active', 'dir-up', 'dir-down', 'dir-left', 'dir-right');
    }
    const knob = $('aimStickKnob');
    if (knob) {
      knob.style.setProperty('--ax', '0px');
      knob.style.setProperty('--ay', '0px');
      knob.style.setProperty('--aim-mag', '0');
    }
    const hint = $('aimStickHint');
    if (hint) hint.textContent = 'Arraste · toque cancela';
  }

  // v1.9.3: joystick de mira flutuante, como o de movimento — a base desliza
  // para ficar com o centro exatamente no ponto em que o dedo começou a
  // segurar (o botão de habilidade ou a própria base); solta e volta ao lugar.
  function centerAimBaseAt(clientX, clientY) {
    const base = $('aimStickBase');
    if (!base) return;
    base.style.transform = '';
    const r = base.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      base.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    }
  }

  function resetTouchAim() {
    const t = Aim.touch;
    // Zera antes de soltar a captura: o lostpointercapture disparado pelo
    // release não pode reentrar no reset (e não deve cancelar um lançamento).
    Aim.touch = null;
    const wrap = $('touchAbilityWrap');
    if (wrap) wrap.classList.remove('arming');
    if (t && t.pointerId != null) {
      try {
        if (wrap && wrap.hasPointerCapture && wrap.hasPointerCapture(t.pointerId)) wrap.releasePointerCapture(t.pointerId);
      } catch (_) { /* ignora */ }
    }
    resetAimStickVisual();
  }

  // v1.9.2: no celular o toque que segura o botão de habilidade do Lançador
  // já vira o joystick de mira (grab=true) antes de o snapshot confirmar.
  function touchGrabPending() {
    const t = Aim.touch;
    return !!(t && t.grab && !isLocalAiming());
  }

  // Soltou o dedo antes de o snapshot confirmar a mira: quando a mira ativar,
  // lança se apontou para alguma casa ou larga a bomba na mesma casa.
  function finishTouchGrabIfReleased(now) {
    const t = Aim.touch;
    if (!t || !t.grab || t.down !== false || !isLocalAiming()) return;
    const drag = t.dragging && t.distCells > 0;
    const target = drag ? computeAimTarget(now) : null;
    resetTouchAim();
    Aim.ignoreClickUntil = now + 450;
    if (drag) confirmThrowAim(target);
    else sendAbility(); // soltou sem apontar: larga a bomba na mesma casa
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
      // No celular, o toque que segurou o botão de habilidade já é o joystick
      // (mantém dedo/captura); nos demais casos a mira começa zerada.
      if (!(Aim.touch && Aim.touch.grab)) resetTouchAim();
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
    if (aiming) finishTouchGrabIfReleased(now);
    else if (Aim.touch && Aim.touch.grab && now - (Aim.touch.startedAt || 0) > 1200) resetTouchAim();
  }