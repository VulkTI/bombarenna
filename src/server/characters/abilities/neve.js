'use strict';

// Boneco de Neve — Toque Congelante (congela uma bomba próxima) e o empurrão
// manual da bomba congelada ao andar contra ela.
const { CHARS, cleanChar } = require('../../characters.js');

module.exports = {
  id: 'freeze',
  use(api, { room, p, msg, now, dir, cfg }) {
    const { nearbyBomb, adjacentNuke } = api;
    // v1.4.2: a habilidade só congela — o empurrão é manual (andando contra a
    // bomba congelada). Enquanto a bomba congelada não explodiu, não dá para
    // congelar outra: a recarga de 5 s só começa no instante em que ela explode.
    if (p.frozenBombId) {
      const cur = room.bombs.find((b) => b.id === p.frozenBombId && !b.exploding);
      if (cur) return { ok: false, code: 'COOLDOWN', msg: 'Aguarde a bomba congelada explodir.' };
      p.frozenBombId = 0;
    }
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    // A bomba NUKE é imune ao Toque Congelante (humanos e bots): não pode ser
    // congelada por nenhuma via, não altera pavio/posição, não gasta a
    // habilidade, não trava frozenBombId e não entra em recarga.
    let target = null;
    const wantId = msg && Number.isInteger(msg.bombId) ? msg.bombId : null;
    if (wantId != null) {
      // Alvo explícito (usado pela IA dos bots para escolher a bomba exata):
      // precisa estar ao alcance (Chebyshev <= 1), vivo, não congelado e não ser
      // NUKE. É ESTRITO: se o alvo pedido não vale, não troca por outra bomba.
      const want = room.bombs.find((b) => b.id === wantId);
      if (want && want.kind === 'nuke') {
        return { ok: false, code: 'NUKE_IMMUNE', msg: 'Não dá para congelar a bomba nuclear.' };
      }
      if (want && !want.exploding && !want.heldBy && !want.flying && !(want.frozenUntil > now) &&
          Math.max(Math.abs(want.x - p.cx), Math.abs(want.y - p.cy)) <= 1) {
        target = want;
      } else {
        return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba para congelá-la.' };
      }
    } else {
      target = nearbyBomb(room, p, dir, false, now);
      if (!target) {
        if (adjacentNuke(room, p)) {
          return { ok: false, code: 'NUKE_IMMUNE', msg: 'Não dá para congelar a bomba nuclear.' };
        }
        return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba para congelá-la.' };
      }
    }
    target.frozenUntil = now + cfg.freezeMs;
    target.explodeAt = now + cfg.freezeMs; // após o prazo congelada, explode na hora
    target.frozenBy = p.id;
    target.nextPushAt = 0; // o primeiro empurrão (andando contra ela) sai na hora
    p.frozenBombId = target.id;
    p.dir = dir;
    room.fx.push({ k: 'freeze', x: target.x, y: target.y, id: target.id, owner: p.id, char: 'neve', ms: cfg.freezeMs });
    return { ok: true, changed: true };
  },

  // Empurrão da bomba congelada (antes em movement.js): desliza 1 casa na
  // direção do movimento; em quina, escolhe o lado perpendicular livre.
  pushFrozenBomb(api, room, p, dir, now, cfg) {
    const { frozenBombAhead, frozenPushTargetFree, CORNER_SIDE_EPS, dirDelta, traceBot, TILE } = api;
    if (dir < 1 || dir > 4) return { ok: false, quiet: true };
    const [dx, dy] = dirDelta(dir);
    const bomb = frozenBombAhead(room, p.x, p.y, dir, now);
    if (!bomb) return { ok: false, quiet: true };
    const bx = bomb.x;
    const by = bomb.y;
    if (now < (bomb.nextPushAt || 0)) return { ok: false, quiet: true };
    let pdx = dx;
    let pdy = dy;
    if (!frozenPushTargetFree(room, bx + pdx, by + pdy)) {
      // Quina: escolhe o lado perpendicular oposto ao deslocamento lateral do
      // Boneco de Neve em relação ao centro da bomba (esquerda → direita etc.).
      if (dx === 0) {
        const off = p.x - (bx + 0.5) * TILE;
        if (off < -CORNER_SIDE_EPS) { pdx = 1; pdy = 0; }
        else if (off > CORNER_SIDE_EPS) { pdx = -1; pdy = 0; }
        else return { ok: false, quiet: true };
      } else {
        const off = p.y - (by + 0.5) * TILE;
        if (off < -CORNER_SIDE_EPS) { pdx = 0; pdy = 1; }
        else if (off > CORNER_SIDE_EPS) { pdx = 0; pdy = -1; }
        else return { ok: false, quiet: true };
      }
      if (!frozenPushTargetFree(room, bx + pdx, by + pdy)) return { ok: false, quiet: true };
    }
    const tx = bx + pdx;
    const ty = by + pdy;
    bomb.x = tx;
    bomb.y = ty;
    // Centraliza de novo no px: o centro visual (ex/ey) acompanha a casa nova.
    bomb.ex = (tx + 0.5) * TILE;
    bomb.ey = (ty + 0.5) * TILE;
    bomb.nextPushAt = now + cfg.pushMs;
    p.dir = pdx > 0 ? 4 : pdx < 0 ? 3 : pdy > 0 ? 2 : 1;
    room.fx.push({ k: 'push', x: bx, y: by, tx, ty, id: bomb.id, owner: p.id, char: 'neve' });
    traceBot(room, { t: 'push', id: p.id, bomb: bomb.id, from: [bx, by], to: [tx, ty], at: now });
    return { ok: true, changed: true };
  },

  // A recarga do Toque Congelante só começa quando a bomba congelada explode.
  onOwnBombExploded(room, p, bomb, now) {
    const cfg = CHARS[cleanChar(p.char)] || CHARS.neve;
    p.frozenBombId = 0;
    p.abilityReadyAt = now + cfg.cooldownMs;
  },

  // v2.1.1: atingido pelo Tiro Desintegrador do Revenante — solta o vínculo
  // com a bomba congelada (o Toque Congelante entra em recarga cheia pelo
  // próprio tiro; a explosão posterior não reinicia a recarga).
  onDisrupt(room, p) {
    p.frozenBombId = 0;
  },
};
