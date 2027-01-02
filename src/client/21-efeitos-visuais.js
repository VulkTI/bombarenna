  // =========================================================================
  // Efeitos visuais (partículas, anéis, textos flutuantes)
  // =========================================================================
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [255, 255, 255];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function addParticles(n, x, y, colors, o) {
    const spread = o.spread != null ? o.spread : Math.PI * 2;
    const speedMin = o.speedMin != null ? o.speedMin : 40;
    const speedMax = o.speedMax != null ? o.speedMax : 160;
    const lifeMin = o.lifeMin != null ? o.lifeMin : 0.35;
    const lifeMax = o.lifeMax != null ? o.lifeMax : 0.7;
    const sizeMin = o.sizeMin != null ? o.sizeMin : 3;
    const sizeMax = o.sizeMax != null ? o.sizeMax : 6;
    const jitter = o.jitter != null ? o.jitter : 8;
    for (let i = 0; i < n; i++) {
      const a = o.angle != null ? o.angle + (Math.random() - 0.5) * spread : Math.random() * Math.PI * 2;
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      S.particles.push({
        x: x + (Math.random() - 0.5) * jitter,
        y: y + (Math.random() - 0.5) * jitter,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (o.up || 0),
        g: o.gravity != null ? o.gravity : 520,
        life: 0,
        maxLife: lifeMin + Math.random() * (lifeMax - lifeMin),
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: o.shape || 'rect',
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 14,
      });
    }
  }

  // Perfis de explosão por personagem (anel, faíscas e partículas extras).
  // `default` cobre o Robô e qualquer personagem novo sem perfil próprio.
  const BOOM_FX_PROFILE = {
    default: {
      ring: '255, 196, 92',
      sparks: ['rgb(255, 226, 150)', 'rgb(255, 165, 60)', 'rgb(255, 110, 40)'],
      extra: [],
    },
    neve: {
      ring: '150, 224, 255',
      sparks: ['rgb(235, 252, 255)', 'rgb(160, 226, 255)', 'rgb(92, 170, 255)'],
      extra: [{
        n: 8, colors: ['#ffffff', '#c9efff', '#7cc8ff'],
        opts: { shape: 'rect', speedMin: 80, speedMax: 230, gravity: 420, lifeMin: 0.3, lifeMax: 0.65, sizeMin: 3, sizeMax: 7, jitter: 14 },
      }],
    },
    maga: {
      ring: '208, 128, 255',
      sparks: ['rgb(255, 220, 255)', 'rgb(218, 130, 255)', 'rgb(142, 74, 255)'],
      extra: [{
        n: 7, colors: ['#f5d0ff', '#c77dff', '#8e4aff'],
        opts: { shape: 'circle', speedMin: 25, speedMax: 150, up: 60, gravity: -70, lifeMin: 0.35, lifeMax: 0.75, sizeMin: 2.5, sizeMax: 5, jitter: 8 },
      }],
    },
    lancador: {
      ring: '255, 214, 72',
      sparks: ['rgb(255, 242, 165)', 'rgb(255, 184, 52)', 'rgb(156, 208, 92)'],
      extra: [
        // Estilhaços/brasas verdes e amarelas + fumaça da granada.
        {
          n: 8, colors: ['#ffe27a', '#ffb23f', '#9ccc65', '#4f7a34'],
          opts: { shape: 'spark', speedMin: 150, speedMax: 380, gravity: 240, lifeMin: 0.22, lifeMax: 0.55, sizeMin: 3, sizeMax: 5.5 },
        },
        {
          n: 5, colors: ['rgba(92, 116, 68, 0.8)', 'rgba(60, 76, 48, 0.7)', 'rgba(214, 200, 146, 0.6)'],
          opts: { shape: 'circle', speedMin: 20, speedMax: 110, up: 55, gravity: -60, lifeMin: 0.4, lifeMax: 0.85, sizeMin: 4, sizeMax: 9, jitter: 12 },
        },
      ],
    },
    revenante: {
      ring: '34, 216, 255',
      sparks: ['rgb(255, 255, 255)', 'rgb(196, 253, 255)', 'rgb(95, 243, 255)', 'rgb(25, 199, 240)'],
      extra: [{
        n: 8, colors: ['#eaffff', '#8ff8ff', '#22d8ff', '#0a6b8c'],
        opts: { shape: 'spark', speedMin: 90, speedMax: 260, gravity: 180, lifeMin: 0.24, lifeMax: 0.55, sizeMin: 2.5, sizeMax: 5.5 },
      }],
    },
  };

  function processFx(snap, now) {
    const fx = snap.fx;
    if (!fx || !fx.length) return;
    let booms = 0;
    let bricks = 0;
    for (const f of fx) {
      const cellCx = (f.x + 0.5) * TILE;
      const cellCy = (f.y + 0.5) * TILE;
      // v2: estouro e queda do NUKE usam o centro exato em px (ex, ey) enviado
      // pelo servidor; os demais efeitos ficam no centro da casa.
      const pxCenter = (f.k === 'boom' || f.k === 'drop') && Number.isFinite(f.ex) && Number.isFinite(f.ey);
      const cx = pxCenter ? f.ex : cellCx;
      const cy = pxCenter ? f.ey : cellCy;
      if (f.k === 'boom') {
        if (booms++ < 3) Sound.boom();
        if (f.kind === 'nuke') {
          // v2: explosão do NUKE — círculo do raio da bomba (2 + 0,25 por
          // carga de +alcance; o servidor manda as casas em chamas) centrado
          // no pixel exato (ex, ey), tremor maior, ondas de choque e destroços.
          const nr = Number(f.range) > 0 ? Number(f.range) : NUKE_RADIUS;
          S.shake = Math.max(S.shake, 17);
          S.rings.push({ x: cx, y: cy, r: 12, maxR: TILE * (nr + 0.55), life: 0, maxLife: 0.62, color: '255, 160, 70', width: 11 });
          S.rings.push({ x: cx, y: cy, r: 6, maxR: TILE * (nr + 0.05), life: 0, maxLife: 0.4, color: '255, 246, 214', width: 7 });
          S.rings.push({ x: cx, y: cy, r: 4, maxR: TILE * (nr + 1.1), life: 0, maxLife: 0.85, color: '255, 96, 52', width: 4.5 });
          addParticles(44, cx, cy, ['#fff8dc', '#ffd23f', '#ff9a2e', '#ff5a2e', '#6f3a24'], {
            shape: 'spark', speedMin: 180, speedMax: 540, gravity: 200, lifeMin: 0.28, lifeMax: 0.8, sizeMin: 3, sizeMax: 6.5,
          });
          addParticles(18, cx, cy, ['rgba(255, 232, 160, 0.85)', 'rgba(255, 160, 70, 0.75)', 'rgba(120, 108, 100, 0.6)'], {
            shape: 'circle', speedMin: 30, speedMax: 170, up: 70, gravity: -80, lifeMin: 0.55, lifeMax: 1.15, sizeMin: 7, sizeMax: 16, jitter: 30,
          });
          S.floaters.push({ x: cx, y: cy - 34, text: 'NUKED!', color: 'rgb(255, 210, 96)', life: 0, maxLife: 1.2 });
        } else {
          S.shake = Math.max(S.shake, 7);
          // Cada personagem tem seu perfil de explosão (anel, faíscas e
          // partículas extras); sem perfil próprio cai no laranja padrão.
          const prof = BOOM_FX_PROFILE[charInfo(f.char).id] || BOOM_FX_PROFILE.default;
          S.rings.push({
            x: cx, y: cy, r: 10, maxR: TILE * (1.35 + (f.range || 1) * 0.5),
            life: 0, maxLife: 0.34, color: prof.ring, width: 7,
          });
          addParticles(14, cx, cy, prof.sparks, {
            shape: 'spark', speedMin: 140, speedMax: 340, gravity: 180, lifeMin: 0.2, lifeMax: 0.45, sizeMin: 3, sizeMax: 5,
          });
          for (const ex of prof.extra || []) addParticles(ex.n, cx, cy, ex.colors, ex.opts);
        }
      } else if (f.k === 'freeze') {
        Sound.synth('freeze');
        S.rings.push({ x: cx, y: cy, r: 8, maxR: TILE * 1.05, life: 0, maxLife: 0.36, color: '150, 224, 255', width: 4 });
        S.floaters.push({ x: cx, y: cy - 16, text: 'CONGELADA!', color: 'rgb(160, 228, 255)', life: 0, maxLife: 0.9 });
        addParticles(14, cx, cy, ['#ffffff', '#c9efff', '#7cc8ff', '#4aa8ff'], {
          shape: 'rect', speedMin: 35, speedMax: 150, up: 50, gravity: -60, lifeMin: 0.3, lifeMax: 0.65, sizeMin: 2.5, sizeMax: 5, jitter: 10,
        });
      } else if (f.k === 'push') {
        Sound.synth('push');
        const tx = ((f.tx != null ? f.tx : f.x) + 0.5) * TILE;
        const ty = ((f.ty != null ? f.ty : f.y) + 0.5) * TILE;
        S.rings.push({ x: cx, y: cy, r: 8, maxR: 24, life: 0, maxLife: 0.26, color: '170, 232, 255', width: 3.5 });
        S.rings.push({ x: tx, y: ty, r: 6, maxR: 20, life: 0, maxLife: 0.28, color: '220, 246, 255', width: 3 });
        addParticles(8, tx, ty, ['#ffffff', '#b9e7ff', '#6fc0ff'], {
          shape: 'spark', speedMin: 30, speedMax: 120, up: 30, gravity: 220, lifeMin: 0.22, lifeMax: 0.42, sizeMin: 2, sizeMax: 4,
        });
      } else if (f.k === 'ability') {
        Sound.synth(f.ability || 'shield');
        const ax = Number.isFinite(f.px) ? f.px : cx;
        const ay = Number.isFinite(f.py) ? f.py : cy;
        S.rings.push({ x: ax, y: ay, r: 10, maxR: TILE * 1.15, life: 0, maxLife: 0.42, color: '120, 226, 255', width: 4 });
        S.rings.push({ x: ax, y: ay, r: 6, maxR: TILE * 0.8, life: 0, maxLife: 0.32, color: '255, 255, 255', width: 2 });
        S.floaters.push({ x: ax, y: ay - 22, text: 'ESCUDO!', color: 'rgb(140, 235, 255)', life: 0, maxLife: 0.8 });
        addParticles(12, ax, ay, ['#d9fbff', '#7fe0ff', '#3fa9ff'], {
          shape: 'circle', speedMin: 30, speedMax: 120, up: 50, gravity: -90, lifeMin: 0.3, lifeMax: 0.65, sizeMin: 2.5, sizeMax: 5,
        });
      } else if (f.k === 'shieldBreak') {
        // v1.4.1: VFX de escudo estilhaçando + som de janela quebrando.
        Sound.shieldBreak();
        const bx = Number.isFinite(f.px) ? f.px : cx;
        const by = Number.isFinite(f.py) ? f.py : cy;
        S.shake = Math.max(S.shake, 4.2);
        S.rings.push({ x: bx, y: by, r: 8, maxR: TILE * 1.3, life: 0, maxLife: 0.34, color: '190, 246, 255', width: 5 });
        S.rings.push({ x: bx, y: by, r: 4, maxR: TILE * 0.9, life: 0, maxLife: 0.26, color: '255, 255, 255', width: 2.5 });
        S.floaters.push({ x: bx, y: by - 26, text: 'ESCUDO ESTILHAÇOU!', color: 'rgb(178, 240, 255)', life: 0, maxLife: 0.95 });
        // Estilhaços de vidro/energia voando para todos os lados (com gravidade).
        addParticles(26, bx, by, ['#f4fdff', '#bdefff', '#7fd8ff', '#4aa8ff', '#d7c4ff'], {
          shape: 'shard', speedMin: 130, speedMax: 380, up: 70, gravity: 560, lifeMin: 0.5, lifeMax: 0.95, sizeMin: 5, sizeMax: 11, jitter: 16, spread: Math.PI * 2,
        });
        addParticles(14, bx, by, ['#ffffff', '#d9fbff', '#8ee4ff'], {
          shape: 'spark', speedMin: 90, speedMax: 300, gravity: 160, lifeMin: 0.22, lifeMax: 0.5, sizeMin: 2.5, sizeMax: 4.5,
        });
      } else if (f.k === 'shieldEnd') {
        // v1.4.1: o Campo de Força esgotou o tempo limite (sumiu sem estilhaçar).
        Sound.shieldEnd();
        const ex = Number.isFinite(f.px) ? f.px : cx;
        const ey = Number.isFinite(f.py) ? f.py : cy;
        S.rings.push({ x: ex, y: ey, r: 26, maxR: 8, life: 0, maxLife: 0.42, color: '140, 226, 255', width: 3.2 });
        S.floaters.push({ x: ex, y: ey - 26, text: 'ESCUDO ACABOU', color: 'rgb(150, 214, 240)', life: 0, maxLife: 0.85 });
        addParticles(10, ex, ey, ['#d9fbff', '#7fe0ff', '#5fb8ee'], {
          shape: 'circle', speedMin: 12, speedMax: 60, up: 34, gravity: -30, lifeMin: 0.35, lifeMax: 0.7, sizeMin: 2, sizeMax: 4, jitter: 22,
        });
      } else if (f.k === 'blink') {
        Sound.synth('blink');
        const fx0 = f.fx != null ? f.fx : cx;
        const fy0 = f.fy != null ? f.fy : cy;
        const bx = Number.isFinite(f.x) ? f.x : cx;
        const by = Number.isFinite(f.y) ? f.y : cy;
        const bdir = f.dir >= 1 && f.dir <= 4 ? f.dir : 2;
        // v1.4.1: VFX do vulto da Maga — silhuetas espectrais ficam para trás
        // no ponto de partida (e pelo caminho) enquanto ela some na chegada.
        for (let gi = 0; gi < 3; gi++) {
          const gt = gi / 3;
          S.blinkGhosts.push({
            x: fx0 + (bx - fx0) * gt, y: fy0 + (by - fy0) * gt, dir: bdir,
            life: 0, maxLife: 0.52 - gi * 0.06, delay: gi * 0.045,
          });
        }
        S.rings.push({ x: fx0, y: fy0, r: 10, maxR: 32, life: 0, maxLife: 0.34, color: '205, 130, 255', width: 4 });
        S.rings.push({ x: bx, y: by, r: 8, maxR: 34, life: 0, maxLife: 0.38, color: '235, 180, 255', width: 4 });
        addParticles(14, fx0, fy0, ['#e9c8ff', '#bd7dff', '#7a45e0'], {
          shape: 'circle', speedMin: 20, speedMax: 130, up: 40, gravity: -60, lifeMin: 0.3, lifeMax: 0.6, sizeMin: 2.5, sizeMax: 5,
        });
        addParticles(14, bx, by, ['#ffffff', '#e9c8ff', '#a76bff'], {
          shape: 'spark', speedMin: 50, speedMax: 190, up: 20, gravity: 60, lifeMin: 0.25, lifeMax: 0.5, sizeMin: 2.5, sizeMax: 4.5,
        });
        // Salto Arcano: posição autoritativa do servidor vale na hora.
        if (f.id && S.you && f.id === S.you.id) {
          if (S.local.active) {
            S.local.tp = f.tp != null ? f.tp : S.local.tp;
            snapLocalTo(bx, by, bdir);
          }
        } else if (f.id && S.remote.has(f.id)) {
          const rr = S.remote.get(f.id);
          rr.x = bx;
          rr.y = by;
        }
      } else if (f.k === 'brick') {
        if (bricks++ < 5) Sound.brick();
        addParticles(10, cx, cy, ['#d67a48', '#b65a2f', '#8f3f1d', '#f0a36b'], {
          speedMin: 60, speedMax: 210, up: 120, gravity: 900, lifeMin: 0.4, lifeMax: 0.8, sizeMin: 4, sizeMax: 8, jitter: 22,
        });
      } else if (f.k === 'pickup') {
        Sound.pickup(f.kind);
        const big = f.kind === 'n';
        const rgb = f.kind === 'f' ? '255, 150, 80' : f.kind === 'b' ? '255, 209, 102' : f.kind === 'n' ? '255, 160, 70' : '96, 190, 255';
        S.rings.push({ x: cx, y: cy, r: 10, maxR: TILE * (big ? 1.25 : 0.95), life: 0, maxLife: big ? 0.52 : 0.42, color: rgb, width: big ? 5 : 4 });
        const label = f.kind === 'f' ? '+ ALCANCE' : f.kind === 'b' ? '+ BOMBA' : f.kind === 'n' ? '+ NUKE' : '+ VELOCIDADE';
        S.floaters.push({ x: cx, y: cy - 12, text: label, color: `rgb(${rgb})`, life: 0, maxLife: 0.95 });
        addParticles(big ? 14 : 8, cx, cy, [`rgb(${rgb})`, '#ffffff'], {
          shape: 'circle', speedMin: 30, speedMax: big ? 170 : 110, gravity: -60, lifeMin: 0.3, lifeMax: 0.6, sizeMin: 2.5, sizeMax: big ? 6 : 5,
        });
      } else if (f.k === 'die') {
        Sound.die();
        const rgb = hexToRgb(f.color || '#ffffff').join(', ');
        const dieCols =
          f.cause === 'wall'
            ? ['#9bb4d8', '#6f86aa', '#d6e2f5', `rgb(${rgb})`]
            : f.cause === 'bolt'
              ? ['#ffffff', '#eef1f6', '#c9d0dc', `rgb(${rgb})`]
              : [`rgb(${rgb})`, `rgba(${rgb}, 0.8)`, '#ffffff'];
        addParticles(24, cx, cy, dieCols, {
          speedMin: 50, speedMax: 240, up: 90, gravity: 520, lifeMin: 0.45, lifeMax: 0.9, sizeMin: 3, sizeMax: 6, jitter: 12,
        });
        S.rings.push({ x: cx, y: cy, r: 10, maxR: TILE * 1.15, life: 0, maxLife: 0.45, color: rgb, width: 5 });
        S.shake = Math.max(S.shake, 4.5);
      } else if (f.k === 'boltStrike') {
        // v1.8: Raio da Arena Voltaica — impacto 100% branco/prateado: o
        // desenho (chegada em 3 quadros + explosão de raios na cruz) roda em
        // drawBoltFx, acima do tabuleiro; aqui ficam som, tremor e faíscas.
        // Nada é destruído; a casa alvo é letal para não-Robôs e para o Robô
        // durante o CD para receber raio. O raio é sempre em cruz (não há mais
        // raio fraco; `f.weak` é ignorado).
        // Som: estalo seco do raio na hora, trovão ~100 ms depois e a gema
        // (arquivos em public/assets/audio; ver Sound.boltStrike).
        Sound.boltStrike();
        S.shake = Math.max(S.shake, 7.5);
        if (typeof MapFx !== 'undefined' && MapFx.strike) MapFx.strike(now);
        const cells = Array.isArray(f.cells) && f.cells.length ? f.cells : [{ x: f.x, y: f.y }];
        S.boltFx.push({
          x: f.x, y: f.y, cells,
          robotHit: !!f.robotHit, weak: false,
          potency: Number.isFinite(f.potency) ? f.potency : 0,
          at: now,
        });
        const tx = cx;
        const ty = cy;
        // Clarão/anel branco no alvo (a cruz inteira ganha faíscas no impacto).
        S.rings.push({ x: tx, y: ty, r: 6, maxR: TILE * 1.55, life: 0, maxLife: 0.42, color: '255, 255, 255', width: 5 });
        S.rings.push({ x: tx, y: ty, r: 4, maxR: TILE * 1.05, life: 0, maxLife: 0.3, color: '214, 220, 230', width: 2.2 });
        addParticles(22, tx, ty, ['#ffffff', '#f2f4f8', '#d6dbe4', '#b9c1cd'], {
          shape: 'spark', speedMin: 60, speedMax: 320, up: 40, gravity: 190, lifeMin: 0.24, lifeMax: 0.6, sizeMin: 2, sizeMax: 4.6, jitter: 10,
        });
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          if (c.x === f.x && c.y === f.y) continue;
          const sx = (c.x + 0.5) * TILE;
          const sy = (c.y + 0.5) * TILE;
          S.rings.push({ x: sx, y: sy, r: 5, maxR: TILE * 0.7, life: 0, maxLife: 0.34, color: '235, 238, 244', width: 2.4 });
          addParticles(6, sx, sy, ['#ffffff', '#e4e8ef', '#c6ccd6'], {
            shape: 'spark', speedMin: 40, speedMax: 170, up: 30, gravity: 180, lifeMin: 0.2, lifeMax: 0.46, sizeMin: 1.8, sizeMax: 4, jitter: 12,
          });
        }
      } else if (f.k === 'gustStart') {
        // Rajada de Vento (Campos Gramados): assoprão sintetizado no início de
        // cada rajada; o empurrão/visual do cenário já roda no MapFx e no
        // localGust — aqui a rajada e a borboleta ladra convivem sem depender
        // de `event.kind` (cada fx é tratado pelo seu `k`).
        Sound.synth('gust');
      } else if (f.k === 'labArrive') {
        // Nevasca chegando (2 s antes do evento): rajada de vento subindo,
        // emenda no leito contínuo (o nível sobe por blizzardAudioTarget) e
        // leve tremor de aproximação.
        Sound.labArrive();
        S.shake = Math.max(S.shake, 1.1);
      } else if (f.k === 'labStart') {
        // Nevasca no Laboratório: porta blindada leste fechando (o leito da
        // nevasca sobe pelo blizzardAudioTarget) + leve tremor.
        Sound.labDoor();
        S.shake = Math.max(S.shake, 2.4);
      } else if (f.k === 'labPowerDown') {
        // Apagão total do laboratório (zumbido descendente + relés).
        Sound.labPowerDown();
        S.shake = Math.max(S.shake, 1.4);
      } else if (f.k === 'labPowerRestore') {
        // Energia voltando e porta reabrindo.
        Sound.labPowerRestore();
      } else if (f.k === 'labEnd') {
        // Fim do evento: o estado contínuo já voltou ao normal (sem som extra).
      } else if (f.k === 'thiefSteal') {
        Sound.synth('thiefSteal');
      } else if (f.k === 'thiefDrop') {
        Sound.synth('thiefDrop');
      } else if (f.k === 'thiefDie') {
        Sound.synth('thiefDie');
      } else if (f.k === 'shrink') {
        Sound.seal();
        S.shake = Math.max(S.shake, 3);
        const cells = f.cells || [];
        for (let i = 0; i < cells.length; i++) {
          const sx = (cells[i][0] + 0.5) * TILE;
          const sy = (cells[i][1] + 0.5) * TILE;
          addParticles(4, sx, sy, ['#8ea6cc', '#5f7396', '#d7e2f5'], {
            speedMin: 25, speedMax: 120, up: 60, gravity: 700, lifeMin: 0.35, lifeMax: 0.65, sizeMin: 3, sizeMax: 6, jitter: 30,
          });
        }
      } else if (f.k === 'burn') {
        Sound.burn();
        addParticles(6, cx, cy, ['rgba(130, 140, 160, 0.8)', 'rgba(85, 95, 115, 0.7)'], {
          shape: 'circle', speedMin: 15, speedMax: 50, up: 40, gravity: -70, lifeMin: 0.35, lifeMax: 0.6, sizeMin: 4, sizeMax: 8,
        });
      } else if (f.k === 'drop') {
        // A própria bomba prevista já tocou o som/anel no instante do toque.
        const minePredicted = f.req != null && S.local.active && S.local.bombs.some((b) => b.req === f.req);
        if (!minePredicted) {
          if (f.kind === 'nuke') Sound.synth('blink');
          Sound.drop();
          S.rings.push({
            x: cx, y: cy + 10, r: 6, maxR: f.kind === 'nuke' ? 28 : 20, life: 0, maxLife: 0.22,
            color: f.kind === 'nuke' ? '255, 170, 70' : '200, 210, 235', width: f.kind === 'nuke' ? 3 : 2.5,
          });
        }
      } else if (f.k === 'throwGrab') {
        // v1.9: Lançador pega a bomba do chão.
        Sound.synth('throwGrab');
        S.rings.push({ x: cx, y: cy, r: 10, maxR: 30, life: 0, maxLife: 0.3, color: '255, 206, 92', width: 3.5 });
        addParticles(8, cx, cy, ['#ffd166', '#ff9a2e', '#ffe9b0'], {
          shape: 'spark', speedMin: 40, speedMax: 150, up: 40, gravity: 220, lifeMin: 0.2, lifeMax: 0.4, sizeMin: 2, sizeMax: 4,
        });
      } else if (f.k === 'throw') {
        // v1.9: arremesso confirmado — whoosh e riscos na origem; o corpo em voo
        // é desenhado pelo próprio snapshot (bomb.flying).
        Sound.synth('throwFly');
        const ox = Number.isFinite(f.fx) ? f.fx : cx;
        const oy = Number.isFinite(f.fy) ? f.fy : cy;
        S.rings.push({ x: ox, y: oy, r: 8, maxR: 34, life: 0, maxLife: 0.26, color: '255, 190, 80', width: 3.2 });
        S.rings.push({ x: cx, y: cy, r: 6, maxR: 26, life: 0, maxLife: 0.3, color: '255, 96, 70', width: 2.6 });
        addParticles(10, ox, oy, ['#ffe29a', '#ffb347', '#ff7a45'], {
          shape: 'spark', speedMin: 50, speedMax: 180, up: 30, gravity: 120, lifeMin: 0.18, lifeMax: 0.38, sizeMin: 2, sizeMax: 4,
        });
      } else if (f.k === 'throwLand') {
        // v1.9: bomba arremessada pousa e vira bomba comum no chão.
        Sound.synth('throwLand');
        const lx = Number.isFinite(f.ex) ? f.ex : cx;
        const ly = Number.isFinite(f.ey) ? f.ey : cy;
        S.rings.push({ x: lx, y: ly + 8, r: 8, maxR: 28, life: 0, maxLife: 0.26, color: '210, 214, 226', width: 3 });
        addParticles(8, lx, ly + 10, ['#e6e9f2', '#b9bfce', '#8f96aa'], {
          shape: 'circle', speedMin: 20, speedMax: 90, up: 30, gravity: 380, lifeMin: 0.25, lifeMax: 0.5, sizeMin: 2.5, sizeMax: 5,
        });
      } else if (f.k === 'throwCancel') {
        // v1.9: Lançador cancela a mira e solta a bomba na casa atual.
        Sound.synth('throwCancel');
        S.rings.push({ x: cx, y: cy, r: 8, maxR: 24, life: 0, maxLife: 0.24, color: '255, 214, 140', width: 2.6 });
      } else if (f.k === 'revShoot') {
        // Revenante — clarão do disparo na âncora do cano + arma "atirando".
        Sound.revShoot();
        const sdir = f.dir >= 1 && f.dir <= 4 ? f.dir : 4;
        const sx0 = Number.isFinite(f.x) ? f.x : cx;
        const sy0 = Number.isFinite(f.y) ? f.y : cy;
        const m = revMuzzleAnchor(sx0, sy0, sdir, BOT_ART_FIT.revenante);
        S.revMuzzles.push({ x: m.capX, y: m.capY, rot: m.rot, at: now });
        if (f.id != null) S.revFire.set(f.id, now + 160);
      } else if (f.k === 'revHit') {
        // Revenante — impacto (em todos os alvos, inclusive parede/borda/alcance).
        Sound.revHit();
        const hx = Number.isFinite(f.x) ? f.x : cx;
        const hy = Number.isFinite(f.y) ? f.y : cy;
        S.revImpacts.push({ x: hx, y: hy, at: now, target: f.target || 'wall' });
        if (Array.isArray(S.revProjs)) S.revProjs = S.revProjs.filter((pr) => pr.id !== f.pid);
        addParticles(6, hx, hy, ['#eaffff', '#8ff8ff', '#22d8ff', '#19c7f0'], {
          shape: 'spark', speedMin: 60, speedMax: 210, gravity: 120, lifeMin: 0.16, lifeMax: 0.32, sizeMin: 2, sizeMax: 4, jitter: 6,
        });
      } else if (f.k === 'revDisintegrate') {
        // Revenante — alvo atingido entra em desintegração (contorno + fade).
        Sound.revDisintegrate();
        const target = f.target || 'brick';
        let gx = Number.isFinite(f.x) ? f.x : cx;
        let gy = Number.isFinite(f.y) ? f.y : cy;
        let gcx = Number.isFinite(f.cx) ? f.cx : cx;
        let gcy = Number.isFinite(f.cy) ? f.cy : cy;
        if (target === 'char') {
          gx = Number.isFinite(f.x) ? f.x : cx;
          gy = Number.isFinite(f.y) ? f.y : cy;
          gcx = gx; gcy = gy;
        }
        S.revDisints.push({
          target, x: f.x, y: f.y, cx: gcx, cy: gcy, gx, gy,
          id: f.id, pid: f.pid, dir: f.dir, char: f.char || 'robo',
          bot: !!f.bot, botLevel: f.botLevel, frozen: !!f.frozen, at: now,
        });
        addParticles(10, gcx, gcy, ['#ffffff', '#c4fdff', '#5ff3ff', '#22d8ff'], {
          shape: 'spark', speedMin: 20, speedMax: 140, up: 70, gravity: -90, lifeMin: 0.3, lifeMax: 0.62, sizeMin: 2, sizeMax: 4, jitter: 10,
        });
      } else if (f.k === 'revCharge') {
        // Revenante — recarga de 9 s iniciada (som de carregamento para todos).
        Sound.revCharge();
      } else if (f.k === 'roundEnd') {
        if (snap.phase === 'matchEnd') {
          // jogo_vitoria uma vez para o campeão; os demais ouvem jogo_derrota.
          if (f.winnerId && S.you && f.winnerId === S.you.id) Sound.startVictory();
          else if (S.you) Sound.loseGame();
        } else if (f.winnerId && S.you && f.winnerId === S.you.id) Sound.roundWin();
        else Sound.roundLose();
      }
    }
  }

  function updateFx(dt) {
    // v1.10: overlay de fim de rodada/partida congela partículas, anéis,
    // textos e tremor (o drawArena faz o último quadro). Modal aberto durante
    // a partida NÃO pausa o jogo: a arena e os efeitos continuam rodando.
    if (frameBlocked) return;
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        S.particles.splice(i, 1);
        continue;
      }
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    for (let i = S.rings.length - 1; i >= 0; i--) {
      S.rings[i].life += dt;
      if (S.rings[i].life >= S.rings[i].maxLife) S.rings.splice(i, 1);
    }
    for (let i = S.floaters.length - 1; i >= 0; i--) {
      S.floaters[i].life += dt;
      if (S.floaters[i].life >= S.floaters[i].maxLife) S.floaters.splice(i, 1);
    }
    for (let i = S.blinkGhosts.length - 1; i >= 0; i--) {
      const g = S.blinkGhosts[i];
      if (g.delay > 0) { g.delay -= dt; continue; }
      g.life += dt;
      if (g.life >= g.maxLife) S.blinkGhosts.splice(i, 1);
    }
    // Revenante: expira os efeitos curtos pelo relógio local (rAF).
    const nowFx = performance.now();
    for (let i = S.revMuzzles.length - 1; i >= 0; i--) {
      if (nowFx - S.revMuzzles[i].at >= 160) S.revMuzzles.splice(i, 1);
    }
    for (let i = S.revImpacts.length - 1; i >= 0; i--) {
      if (nowFx - S.revImpacts[i].at >= 400) S.revImpacts.splice(i, 1);
    }
    for (let i = S.revDisints.length - 1; i >= 0; i--) {
      if (nowFx - S.revDisints[i].at >= 680) S.revDisints.splice(i, 1);
    }
    if (S.revFire && S.revFire.size) {
      for (const [id, until] of S.revFire) {
        if (nowFx >= until + 400) S.revFire.delete(id);
      }
    }
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 28);
  }

