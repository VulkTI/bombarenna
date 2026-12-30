
  // =========================================================================
  // Joystick analógico de toque e liberação de entradas (cliente)
  // =========================================================================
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
