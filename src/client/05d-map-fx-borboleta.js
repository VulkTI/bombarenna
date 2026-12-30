  // =========================================================================
  // FX do mapa — Borboleta Ladra de Bombas
  // Estado, trajetória, cache de quadro e desenho das borboletas do evento.
  // =========================================================================
  // -----------------------------------------------------------------------
  // Borboleta Ladra de Bombas (evento próprio `borboleta-ladra`, Campos
  // Gramados) — versão multi-borboleta: com mais jogadores o servidor pode
  // manter 1..4 borboletas ladras ativas ao mesmo tempo, cada uma em um
  // índice 0..4 distinto do cenário. O servidor manda tudo em
  // `S.snap.event.thief` (slot primário, mesmo formato de sempre) e em
  // `S.snap.event.thieves` (um snapshot por borboleta/slot, cada item no
  // formato do `thief`: índice da borboleta do cenário, fase — roubo ou
  // visita casual —, posição/rotação/trajeto em px do tabuleiro
  // (0..720 × 0..624), bomba carregada, inventário e estado da visita).
  // O cliente só desenha:
  //  - cada borboleta ativa é a MESMA borboleta ambiente do seu índice:
  //    mesmo sprite, mesmo matiz (`b.filter`), mesmo tamanho
  //    (`b.size × altura do cenário`) e mesma batida de asa
  //    (13 + idx%3×2 fps) da lista do viewport atual (larga ou retrato),
  //    então a proporção em relação à arena/personagem é idêntica nos 3
  //    viewports;
  //  - CADA índice ativo sai do bando ambiente (drawButterflies) enquanto
  //    estiver ativo e, ao terminar, o desenho volta ao bando só depois de
  //    pousar de volta na posição ambiente atual (saída suave, sem pop-in);
  //    cada slot/índice tem a própria transição de entrada/saída (mapa
  //    `thiefVis.slots[idx]`), então várias borboletas podem entrar, sair
  //    e voltar ao bando ao mesmo tempo sem interferir umas nas outras;
  //  - ao ficar ativo, cada slot parte da posição ambiente atual (ou da
  //    última posição desenhada, se estava em saída pelo mesmo índice) e
  //    converge em THIEF_JOIN_MS para o trajeto do servidor (extrapolado
  //    até 90 ms);
  //  - `S.snap.fx` (thiefSteal/thiefDrop/thiefDie) vira um pulso curto de
  //    brilho no ponto do roubo/largada/morte (os pulsos vivem só neste
  //    closure);
  //  - o tamanho puramente posicional (36 px do mapa dentro da arena,
  //    ambiente no prado, lerp de 40 px na borda) e o ícone da bomba
  //    (THIEF_CHAR_RGB, um por borboleta que estiver carregando) continuam
  //    iguais e são calculados por borboleta.
  // Desenhada no caminho aéreo do prado (withAirCtx: #mapFx fora da arena +
  // #arenaFront sobre o tabuleiro), então atravessa a borda sem duplicar.
  // -----------------------------------------------------------------------
  const THIEF_MAP_W = 720;
  const THIEF_MAP_H = 624;
  const THIEF_TILE = 48;
  // Tamanho da borboleta DENTRO da arena (em fração de 1 casa = 48 px do
  // mapa): ~36 px do tabuleiro (48 × 0,75), um pouco maior que o personagem
  // (Robô: corpo 28×32 px, ~34 px com os pés, ~41 px com a antena) — o
  // porte ambiente continua valendo no prado e nunca é ultrapassado.
  const THIEF_ARENA_SCALE = 0.75;
  // Largura (px do mapa) da transição suave de tamanho ao cruzar a borda da
  // arena: 0 no prado/borda, 1 quando está ≥ 40 px dentro do tabuleiro.
  const THIEF_SIZE_BLEND_PX = 40;
  const THIEF_JOIN_MS = RULES && Number.isFinite(RULES.THIEF_JOIN_MS) ? RULES.THIEF_JOIN_MS : 2600;
  const THIEF_EXIT_MS = Math.round(THIEF_JOIN_MS * 0.8);
  const THIEF_SPEED_CRUISE = RULES && Number.isFinite(RULES.THIEF_SPEED) ? RULES.THIEF_SPEED : 0.085;
  const THIEF_SPEED_STRIKE = RULES && Number.isFinite(RULES.THIEF_STRIKE_SPEED) ? RULES.THIEF_STRIKE_SPEED : 0.18;
  const THIEF_SPEED_FLEE = RULES && Number.isFinite(RULES.THIEF_FLEE_SPEED) ? RULES.THIEF_FLEE_SPEED : 0.145;
  const THIEF_CHAR_RGB = { robo: '124, 200, 255', neve: '223, 244, 255', maga: '201, 160, 255' };
  let thiefFxSnap = null;
  const thiefPulses = [];
  // Estado do desenho das borboletas ativas/saindo (transições suaves).
  // `frame` é o cache do quadro compartilhado por drawButterflies e
  // drawThiefButterfly; `slots` guarda uma entrada por índice do cenário
  // (0..4) com a transição própria de cada borboleta (entrada, saída e
  // última posição desenhada para direção/inclinação).
  const thiefVis = {
    frameT: -1,
    frameReady: false,
    frame: null,
    roundKey: '',
    clockT: -1,
    clockMs: 0,
    slots: Object.create(null),
  };
  // Snapshot de cada borboleta ativa no instante atual: usa `event.thieves`
  // (multi-borboleta) com fallback para o formato antigo (`event.thief`
  // único). Só vale com a partida em andamento (snap.phase === 'playing').
  // Cada slot ativo precisa de `active === true` e de um `idx` distinto.
  function thiefStates() {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    if (!ev) return [];
    const raw = Array.isArray(ev.thieves) && ev.thieves.length ? ev.thieves : (ev.thief ? [ev.thief] : []);
    const out = [];
    const seen = {};
    for (let i = 0; i < raw.length; i++) {
      const th = raw[i];
      if (!th || th.active !== true) continue;
      const idx = th.idx | 0;
      if (idx < 0 || seen[idx]) continue;
      seen[idx] = true;
      out.push(th);
    }
    return out;
  }
  // Posição/tamanho/matiz da borboleta ambiente `i` no instante `t` do
  // cenário: mesma matemática de drawButterflies (fração da arte coberta
  // pelo fundo; `size` em fração da altura da arte). Voo contínuo em curva
  // fechada (todos os termos são harmônicos do período): alpha sempre 1,
  // sem nascer/sumir. `drift` é o balanço amplo na direção do vento (seno
  // do mesmo período), preservando a personalidade de cada borboleta.
  function ambientButterflyAt(i, t, list, rc) {
    const b = list && list[i];
    if (!b) return null;
    const dir = meadowDir();
    const period = Number.isFinite(b.period) ? b.period : 22;
    const phase = Number.isFinite(b.phase) ? b.phase : i * 0.23;
    const seed = i * 2.399;
    const bx = Number.isFinite(b.x) ? b.x : 0.5;
    const by = Number.isFinite(b.y) ? b.y : 0.7;
    const rx = Number.isFinite(b.rx) ? b.rx : 0.03;
    const ry = Number.isFinite(b.ry) ? b.ry : 0.04;
    const drift = Number.isFinite(b.drift) ? b.drift : 0.06;
    const u = t / period + phase;
    const pos = (uu) => {
      const a = uu * Math.PI * 2;
      return {
        x: bx + dir * drift * 0.5 * Math.sin(a + seed * 0.5) + rx * Math.cos(a * 2 + seed) + rx * 0.45 * Math.cos(a + seed * 1.7),
        y: by + ry * Math.sin(a * 3 + seed) + ry * 0.5 * Math.sin(a * 2 + seed * 0.7),
      };
    };
    const p = pos(u), q = pos(u - 0.012);
    const tilt = Math.max(-0.5, Math.min(0.5, Math.atan2((q.y - p.y) * (rc.h / rc.w), Math.abs(q.x - p.x) + 1e-5)));
    return {
      def: b,
      px: rc.x + p.x * rc.w,
      py: rc.y + p.y * rc.h,
      sz: (Number.isFinite(b.size) ? b.size : 0.05) * rc.h,
      fade: 1,
      tilt,
      flip: q.x < p.x,
      seed,
    };
  }
  // Presença das borboletas do evento no cenário/arena (multi-borboleta):
  // decide, uma vez por quadro (cache por `t`, compartilhado por
  // drawButterflies e drawThiefButterfly), quais índices saem do bando
  // ambiente e onde/qual tamanho, inclinação e alpha de cada borboleta
  // desenhada por drawThiefButterfly. Devolve `{ states, hidden }`:
  //  - `states`: um estado de desenho por idx ativo ou em saída suave
  //    (`mode: 'active' | 'exit'`, `thief` = snapshot do slot para o ícone
  //    da bomba);
  //  - `hidden`: índices do bando ambiente que devem ser pulados enquanto a
  //    borboleta está ativa OU em saída (o bando só volta a desenhá-la
  //    quando a saída termina).
  // Alpha é sempre 1: a borboleta ambiente nunca some (voo contínuo) e cada
  // ativa sai/volta do bando deslizando da/para a posição ambiente atual.
  // Cada slot/índice do cenário tem a própria transição em `thiefVis.slots`,
  // então 1..4 borboletas podem estar ativas/saindo ao mesmo tempo.
  function thiefFrame(t, rect) {
    if (thiefVis.frameT === t && thiefVis.frameReady && thiefVis.frame) {
      return thiefVis.frame;
    }
    thiefVis.frameT = t;
    thiefVis.frameReady = true;
    const md = fx && fx.meadow;
    const portrait = vh > vw;
    const list = md ? (portrait ? (md.butterfliesPortrait || md.butterflies) : md.butterflies) : null;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const snap = S.snap;
    // Relógio das transições: anda com sceneT (pausa junto com o cenário;
    // as duas passadas do quadro compartilham o mesmo t e não avançam duas vezes).
    const dtS = thiefVis.clockT >= 0 && t >= thiefVis.clockT ? Math.min(0.12, t - thiefVis.clockT) : 0;
    thiefVis.clockT = t;
    thiefVis.clockMs += dtS * 1000;
    const ms = thiefVis.clockMs;
    const slots = thiefVis.slots;
    // Nova rodada (ou saiu da partida): cada slot ativo/saindo volta
    // suavemente à posição ambiente atual (nunca some de repente).
    const rk = snap && snap.phase === 'playing' ? String(snap.round) : '';
    if (thiefVis.roundKey !== rk) {
      thiefVis.roundKey = rk;
      for (const key in slots) {
        const sl = slots[key];
        const prevR = sl.state;
        if (sl.active) sl.active = false;
        if (sl.idx >= 0 && prevR && prevR.idx === sl.idx && Number.isFinite(prevR.x) && Number.isFinite(prevR.y)) {
          sl.exiting = true;
          sl.exitStart = ms;
          sl.exitFrom = { x: prevR.x, y: prevR.y };
          sl.thief = null;
        } else if (!sl.exiting) {
          delete slots[key];
          continue;
        }
        sl.lastT = -1;
      }
    }
    const nowMs = lastNow > 0 ? lastNow : (typeof performance !== 'undefined' ? performance.now() : 0);
    const validRect = !!(rect && rect.width > 0 && rect.height > 0);
    const active = validRect && list ? thiefStates() : [];
    const act = {};
    for (let i = 0; i < active.length; i++) act[active[i].idx | 0] = active[i];
    // Slots que saíram do snapshot: começa a saída suave do último ponto
    // desenhado até a posição ambiente atual do mesmo índice.
    for (const key in slots) {
      const sl = slots[key];
      const idx = sl.idx;
      if (act[idx]) continue;
      if (sl.active) {
        const prev = sl.state;
        sl.active = false;
        sl.exiting = idx >= 0;
        sl.exitStart = ms;
        sl.thief = null;
        if (prev && prev.idx === idx && Number.isFinite(prev.x) && Number.isFinite(prev.y)) {
          sl.exitFrom = { x: prev.x, y: prev.y };
        } else {
          const a0 = ambientButterflyAt(idx, t, list, rc);
          sl.exitFrom = a0 ? { x: a0.px, y: a0.py } : null;
        }
      }
      if (!sl.exiting) delete slots[key];
    }
    // Slots ativos no snapshot atual: cria o slot na primeira vez e, ao
    // (re)ativar, parte da última posição desenhada se estava em saída pelo
    // mesmo idx; senão, da posição ambiente atual do índice.
    for (const key in act) {
      const idx = key | 0;
      const th = act[key];
      let sl = slots[idx];
      if (!sl) {
        sl = slots[idx] = {
          idx,
          active: false,
          exiting: false,
          thief: null,
          joinStart: 0,
          joinFrom: null,
          joinFade: 1,
          exitStart: 0,
          exitFrom: null,
          exitFade: 1,
          state: null,
          lastX: 0,
          lastY: 0,
          lastT: -1,
        };
      }
      if (!sl.active) {
        let from = null;
        const prevR = sl.state;
        if (sl.exiting && prevR && prevR.idx === idx && Number.isFinite(prevR.x) && Number.isFinite(prevR.y)) {
          from = { x: prevR.x, y: prevR.y };
        } else {
          const a0 = ambientButterflyAt(idx, t, list, rc);
          if (a0) from = { x: a0.px, y: a0.py };
        }
        sl.active = true;
        sl.exiting = false;
        sl.joinStart = ms;
        sl.joinFrom = from;
      }
      sl.thief = th;
    }
    const states = [];
    const hidden = [];
    for (const key in slots) {
      const sl = slots[key];
      const idx = sl.idx;
      if (idx < 0) { delete slots[key]; continue; }
      let st = null;
      if (sl.active) {
        const th = sl.thief;
        if (th) {
          const lag = Math.max(0, Math.min(90, nowMs - (Number(S.snapAt) || nowMs)));
          const spd = th.phase === 'strike' ? THIEF_SPEED_STRIKE : th.phase === 'flee' ? THIEF_SPEED_FLEE : THIEF_SPEED_CRUISE;
          const gx = (Number(th.x) || 0) + (Number(th.vx) || 0) * spd * lag;
          const gy = (Number(th.y) || 0) + (Number(th.vy) || 0) * spd * lag;
          const tx = rect.left + (gx / THIEF_MAP_W) * rect.width;
          const ty = rect.top + (gy / THIEF_MAP_H) * rect.height;
          const jk = Math.max(0, Math.min(1, (ms - sl.joinStart) / Math.max(1, THIEF_JOIN_MS)));
          const je = jk * jk * (3 - 2 * jk);
          const from = sl.joinFrom || { x: tx, y: ty };
          st = {
            mode: 'active', idx,
            x: from.x + (tx - from.x) * je,
            y: from.y + (ty - from.y) * je,
            alpha: 1,
            joining: jk < 1,
            hover: Math.abs(Number(th.vx) || 0) + Math.abs(Number(th.vy) || 0) < 0.05,
            thief: th,
          };
        }
      } else if (sl.exiting) {
        const a = ambientButterflyAt(idx, t, list, rc);
        const ek = Math.max(0, Math.min(1, (ms - sl.exitStart) / Math.max(1, THIEF_EXIT_MS)));
        const ee = ek * ek * (3 - 2 * ek);
        const from = sl.exitFrom || (a ? { x: a.px, y: a.py } : { x: 0, y: 0 });
        if (ek >= 1) {
          // Saída concluída: o índice volta para o bando ambiente.
          sl.exiting = false;
          sl.state = null;
          delete slots[key];
          continue;
        }
        st = {
          mode: 'exit', idx,
          x: from.x + ((a ? a.px : from.x) - from.x) * ee,
          y: from.y + ((a ? a.py : from.y) - from.y) * ee,
          alpha: 1,
          joining: false,
          hover: false,
          thief: null,
        };
      }
      if (!st) {
        sl.state = null;
        if (!sl.active && !sl.exiting) delete slots[key];
        continue;
      }
      const a = ambientButterflyAt(st.idx, t, list, rc);
      st.def = a ? a.def : null;
      const ambSz = a ? a.sz : 0.05 * rc.h;
      // Tamanho: no prado é o porte ambiente; dentro do tabuleiro cai para
      // ~0,75 casa (≈36 px do mapa — um pouco maior que o personagem) e
      // nunca ultrapassa o porte ambiente. A mistura usa a distância até a
      // borda do tabuleiro em px do mapa (lerp suave em THIEF_SIZE_BLEND_PX).
      const arenaSz = Math.min(ambSz, (rect.width / THIEF_MAP_W) * THIEF_TILE * THIEF_ARENA_SCALE);
      let mk = 0;
      if (rect && rect.width > 0 && rect.height > 0) {
        const mx = ((st.x - rect.left) / rect.width) * THIEF_MAP_W;
        const my = ((st.y - rect.top) / rect.height) * THIEF_MAP_H;
        const inside = Math.min(mx, my, THIEF_MAP_W - mx, THIEF_MAP_H - my);
        mk = Math.max(0, Math.min(1, inside / THIEF_SIZE_BLEND_PX));
      }
      const me = mk * mk * (3 - 2 * mk);
      st.sz = ambSz + (arenaSz - ambSz) * me;
      // Direção/inclinação suave a partir do deslocamento real no quadro
      // (mesma pose das ambientes: espelha quando vai para a esquerda e
      // inclina proporcionalmente ao movimento vertical; pairando, só um
      // leve balanço). Cada slot guarda a própria última posição desenhada.
      let dx = 0, dy = 0;
      const hadPrev = sl.lastT >= 0 && sl.lastT !== t;
      if (hadPrev) { dx = st.x - sl.lastX; dy = st.y - sl.lastY; }
      const moving = hadPrev && (Math.abs(dx) + Math.abs(dy) > 0.05);
      if (moving) {
        st.tilt = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, Math.abs(dx) + 0.6)));
        st.flip = dx < 0;
      } else {
        st.tilt = a ? a.tilt : 0;
        st.flip = a ? a.flip : false;
      }
      st.seed = a ? a.seed : st.idx * 2.399;
      // balanço/bob suave (pairando ou voando), em px de tela
      st.bob = Math.sin(t * 2.6 + st.idx * 1.7) * st.sz * (st.hover ? 0.07 : 0.035);
      st.sway = Math.sin(t * 1.9 + st.idx * 0.9) * st.sz * 0.025;
      if (sl.lastT !== t) {
        sl.lastX = st.x;
        sl.lastY = st.y;
        sl.lastT = t;
      }
      sl.state = st;
      states.push(st);
      hidden.push(idx);
    }
    thiefVis.frame = { states, hidden };
    return thiefVis.frame;
  }
  function drawThiefButterfly(t, rect) {
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
    const nowMs = lastNow > 0 ? lastNow : (typeof performance !== 'undefined' ? performance.now() : 0);
    const snap = S.snap;
    const toScr = (px, py) => [rect.left + (px / THIEF_MAP_W) * rect.width, rect.top + (py / THIEF_MAP_H) * rect.height];
    // Novos fx da borboleta (o array `fx` do snapshot é trocado a cada estado).
    if (thiefFxSnap !== snap) {
      thiefFxSnap = snap;
      const list = snap && Array.isArray(snap.fx) ? snap.fx : [];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (!f || (f.k !== 'thiefSteal' && f.k !== 'thiefDrop' && f.k !== 'thiefDie')) continue;
        let px = Number(f.bx);
        let py = Number(f.by);
        if (f.k !== 'thiefDie') {
          px = Number.isFinite(f.ex) ? f.ex : (Number(f.x) + 0.5) * THIEF_TILE;
          py = Number.isFinite(f.ey) ? f.ey : (Number(f.y) + 0.5) * THIEF_TILE;
        }
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        thiefPulses.push({
          k: f.k, px, py, at: nowMs,
          dur: f.k === 'thiefDie' ? 680 : f.k === 'thiefDrop' ? 560 : 440,
          salt: (thiefPulses.length * 1.37) % 6.28,
        });
        if (thiefPulses.length > 24) thiefPulses.shift();
      }
    }
    const u = Math.max(0.55, Math.min(1.5, rect.width / 680));
    // Pulsos de roubo/largada/morte (independem do estado ativo: a morte
    // acontece quando a borboleta já voltou a idle).
    for (let i = thiefPulses.length - 1; i >= 0; i--) {
      const p = thiefPulses[i];
      const age = nowMs - p.at;
      if (age < 0 || age >= p.dur) {
        if (age >= p.dur) thiefPulses.splice(i, 1);
        continue;
      }
      const k = age / p.dur;
      const e = 1 - (1 - k) * (1 - k);
      const [x, y] = toScr(p.px, p.py);
      c.save();
      if (p.k === 'thiefDie') {
        c.globalAlpha = 0.7 * (1 - k);
        c.fillStyle = 'rgba(236, 236, 228, 0.9)';
        for (let j = 0; j < 5; j++) {
          const a = p.salt + j * 1.257;
          const d = (10 + 26 * e) * u;
          c.beginPath();
          c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d - 6 * k * u, (5 + 4 * (j % 2)) * u * (1 - 0.4 * k), 0, Math.PI * 2);
          c.fill();
        }
      } else {
        const gold = p.k === 'thiefDrop' ? '255, 244, 200' : '255, 214, 102';
        c.globalAlpha = 0.85 * (1 - k);
        c.strokeStyle = 'rgba(' + gold + ', 1)';
        c.lineWidth = (2.4 - 1.2 * k) * u;
        c.beginPath();
        c.arc(x, y, (8 + 30 * e) * u, 0, Math.PI * 2);
        c.stroke();
        for (let j = 0; j < 4; j++) {
          const a = p.salt + j * 1.571 + k * 1.8;
          const d = (6 + 22 * e) * u;
          c.fillStyle = 'rgba(' + gold + ', 0.9)';
          c.beginPath();
          c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, (2.6 - 1.4 * k) * u, 0, Math.PI * 2);
          c.fill();
        }
      }
      c.restore();
    }
    // Todas as borboletas do evento neste quadro (1..4 ativas + as que
    // ainda estão em saída suave): cada uma desenha a si mesma e o próprio
    // ícone da bomba, se estiver carregando.
    const states = thiefFrame(t, rect).states || [];
    if (!states.length) return;
    const sheet = spr('butterfly');
    const frames = 6;
    for (let n = 0; n < states.length; n++) {
      const st = states[n];
      if (!st || !(st.idx >= 0) || !Number.isFinite(st.x) || !Number.isFinite(st.y)) continue;
      const sz = st.sz;
      const idx = st.idx;
      const alpha = Math.max(0, Math.min(1, st.alpha));
      if (alpha > 0.01) {
        const px = st.x + st.sway;
        const py = st.y + st.bob;
        if (px > -sz && px < vw + sz && py > -sz && py < vh + sz) {
          // Mesma pose das borboletas ambientes: inclina pelo voo, espelha
          // quando vai para a esquerda e bate as asas no mesmo ritmo.
          const tilt = st.tilt + Math.sin(t * 0.9 + st.seed) * 0.1;
          c.save();
          c.globalAlpha = alpha;
          c.translate(px, py);
          c.rotate(tilt);
          if (st.flip) c.scale(-1, 1);
          if (sheet) {
            const art = tintedSheet(sheet, st.def && st.def.filter);
            const fw = sheet.width / frames;
            const fps = 13 + (idx % 3) * 2;
            const fi = ((Math.floor(t * fps + idx * 2) % frames) + frames) % frames;
            c.drawImage(art, fi * fw, 0, fw, sheet.height, -sz / 2, -sz / 2, sz, sz);
          } else {
            const flap = Math.abs(Math.sin(t * (9 + (idx % 3) * 1.5) + idx));
            const s = sz * 0.18;
            c.fillStyle = idx % 3 === 0 ? 'rgba(255, 209, 102, 0.9)' : idx % 3 === 1 ? 'rgba(140, 214, 255, 0.9)' : 'rgba(214, 178, 255, 0.9)';
            c.beginPath();
            c.ellipse(-s * 0.55, 0, s * (0.35 + 0.5 * flap), s * 0.62, -0.5, 0, Math.PI * 2);
            c.fill();
            c.beginPath();
            c.ellipse(s * 0.55, 0, s * (0.35 + 0.5 * flap), s * 0.62, 0.5, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = 'rgba(40, 34, 28, 0.75)';
            c.fillRect(-0.8, -s * 0.5, 1.6, s);
          }
          c.restore();
        }
      }
      // Ícone da bomba roubada (só enquanto ativa e carregando): pendurado
      // abaixo do corpo, proporcional ao tamanho da borboleta em qualquer
      // viewport, com a cor do personagem dono e o pavio pausado aceso.
      // É o snapshot do próprio slot (`st.thief`), então cada borboleta
      // carregando tem o seu ícone (duas carregando = dois ícones).
      const th = st.thief;
      if (st.mode === 'active' && th && th.carrying && th.bomb) {
        const ch = typeof th.bomb.char === 'string' ? th.bomb.char : 'robo';
        const rgb = THIEF_CHAR_RGB[ch] || THIEF_CHAR_RGB.robo;
        const r = Math.max(3.2, sz * 0.36);
        const bx = st.x + st.sway + Math.sin(t * 7 + idx) * sz * 0.06;
        const by = st.y + st.bob + sz * 0.52 + Math.cos(t * 9 + idx) * sz * 0.05;
        c.save();
        c.globalAlpha = 0.95;
        c.fillStyle = 'rgba(22, 26, 40, 0.96)';
        c.beginPath();
        c.arc(bx, by, r, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = 'rgba(' + rgb + ', 0.95)';
        c.lineWidth = Math.max(1.2, r * 0.22);
        c.stroke();
        c.fillStyle = 'rgba(255, 255, 255, 0.55)';
        c.beginPath();
        c.ellipse(bx - r * 0.32, by - r * 0.36, r * 0.28, r * 0.17, -0.6, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = 'rgba(' + rgb + ', 0.95)';
        c.lineWidth = Math.max(1.2, r * 0.24);
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(bx + r * 0.22, by - r * 0.9);
        c.quadraticCurveTo(bx + r * 0.6, by - r * 1.45, bx + r * 0.95, by - r * 1.05);
        c.stroke();
        const spark = 0.6 + 0.4 * Math.sin(t * 14 + idx);
        c.fillStyle = 'rgba(255, 224, 130, ' + (0.65 + 0.35 * spark).toFixed(3) + ')';
        c.beginPath();
        c.arc(bx + r * 0.95, by - r * 1.05, r * (0.2 + 0.12 * spark), 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    }
  }
