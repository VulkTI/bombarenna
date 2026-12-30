/*
 * BOMBARENA — registro de personagens (fonte única de dados para servidor,
 * cliente e scripts de validação).
 *
 * Cada personagem declara TODAS as peças que o jogo usa:
 *  - identidade e textos (nome, ícone, nome/ícone/descrição curta/longa da habilidade);
 *  - arte de card/lobby (`art`) e arte de canvas (`canvasArt`, quando o humano
 *    usa sprite em vez do desenho procedural);
 *  - sprites direcionais (`dirArts`: up/down/left/right) — o Lançador tem
 *    variantes próprias; Robô, Boneco de Neve e Maga usam um único sprite
 *    reutilizado nas 4 direções (reuso declarado em `reuse.dirs`);
 *  - bomba e explosão (`bomb`): arte própria + spritesheet da explosão ou, nos
 *    três primeiros, reuso declarado da bomba padrão (`reuse.bomb`);
 *  - parâmetros da habilidade (`params`), com sobrescritas de ambiente do
 *    servidor (`env`: nome da variável ARENA_* e piso de clamp) e a ordem dos
 *    campos exportados em CHARS (`serverFields`);
 *  - arte de bot por dificuldade (`bot.icons` e `bot.arts`, 3 níveis) e o id da
 *    estratégia de bot (`bot.strategy`, registrada em
 *    src/server/characters/strategies/).
 *
 * Personagem NOVO não pode usar `legacy: true` nem reuso: as 4 direções,
 * bomba/explosão, ícone e as 6 artes de bot precisam ser próprias (arquivos
 * distintos), além de ganhar handler de habilidade em
 * src/server/characters/abilities/<id>.js e estratégia de bot própria.
 * Os 4 personagens atuais são `legacy: true` e declaram explicitamente o reuso.
 *
 * Os caminhos são relativos a public/ (ex.: 'chars/robo.svg').
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.Bombarena = root.Bombarena || {};
    root.Bombarena.characters = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_CHARACTER_ID = 'robo';
  const ART_DIRECTIONS = Object.freeze(['up', 'down', 'left', 'right']);
  const BOT_LEVELS = Object.freeze(['easy', 'medium', 'hard']);
  const BOMB_KINDS = Object.freeze(['default', 'custom']);

  const ROBOT_DIRS = {
    up: 'chars/robo.svg', down: 'chars/robo.svg', left: 'chars/robo.svg', right: 'chars/robo.svg',
  };
  const NEVE_DIRS = {
    up: 'chars/neve.svg', down: 'chars/neve.svg', left: 'chars/neve.svg', right: 'chars/neve.svg',
  };
  const MAGA_DIRS = {
    up: 'chars/maga.svg', down: 'chars/maga.svg', left: 'chars/maga.svg', right: 'chars/maga.svg',
  };

  const CHARACTERS = {
    robo: {
      id: 'robo', name: 'Robô', icon: '🤖',
      art: 'chars/robo.svg',
      canvasArt: null, // humano desenhado por código no canvas
      dirArts: ROBOT_DIRS,
      reuse: { dirs: 'single-sprite', bomb: 'default-bomb' },
      legacy: true,
      bomb: { kind: 'default', art: null, blastSheet: null, frames: 0, frameSize: 0, center: null, radius: 0, fuseTip: null },
      ability: {
        id: 'shield', name: 'Campo de Força', icon: '🛡',
        short: 'Absorve 1 explosão (ou dura 2,5 s).',
        desc: 'Ativa um campo de força que absorve 1 explosão e se estilhaça (ou expira em 2,5 s); não absorve NUKE (exceto com Supercharged, mantendo o efeito). Recarga: 5 s.',
      },
      params: { cooldownMs: 5000, activeMs: 2500, shieldMs: 2500 },
      env: {
        shieldMs: { name: 'ARENA_SHIELD_MS', min: 100 },
        cooldownMs: { name: 'ARENA_ROBO_CD_MS', min: 100 },
      },
      serverFields: ['shieldMs', 'cooldownMs'],
      bot: {
        strategy: 'robo',
        icons: { easy: 'bots/bot-facil.svg', medium: 'bots/bot-medio.svg', hard: 'bots/bot-dificil.svg' },
        arts: {
          easy: 'bots/arena/robo-facil.svg', medium: 'bots/arena/robo-medio.svg', hard: 'bots/arena/robo-dificil.svg',
        },
      },
    },
    neve: {
      id: 'neve', name: 'Boneco de Neve', icon: '⛄',
      art: 'chars/neve.svg',
      canvasArt: null,
      dirArts: NEVE_DIRS,
      reuse: { dirs: 'single-sprite', bomb: 'default-bomb' },
      legacy: true,
      bomb: { kind: 'default', art: null, blastSheet: null, frames: 0, frameSize: 0, center: null, radius: 0, fuseTip: null },
      ability: {
        id: 'freeze', name: 'Toque Congelante', icon: '❄',
        short: 'Congela uma bomba por 3 s; andando contra ela, empurra.',
        desc: 'Congela uma bomba próxima por 3 s (ela explode ao fim do prazo). Andando contra a bomba congelada, ela é empurrada 1 casa a cada 0,75 s (ficar parado ou só olhar não empurra); se a bomba estiver travada numa quina, o empurrão desliza para o lado livre conforme você encosta. A recarga de 5 s só começa quando ela explode.',
      },
      params: { cooldownMs: 5000, activeMs: 3000, freezeMs: 3000, pushMs: 750 },
      env: {
        freezeMs: { name: 'ARENA_FREEZE_MS', min: 200 },
        pushMs: { name: 'ARENA_PUSH_MS', min: 40 },
        cooldownMs: { name: 'ARENA_NEVE_CD_MS', min: 0 },
      },
      serverFields: ['freezeMs', 'pushMs', 'cooldownMs'],
      bot: {
        strategy: 'neve',
        icons: {
          easy: 'bots/icons/neve-facil.svg', medium: 'bots/icons/neve-medio.svg', hard: 'bots/icons/neve-dificil.svg',
        },
        arts: {
          easy: 'bots/arena/neve-facil.svg', medium: 'bots/arena/neve-medio.svg', hard: 'bots/arena/neve-dificil.svg',
        },
      },
    },
    maga: {
      id: 'maga', name: 'Maga', icon: '🧙',
      art: 'chars/maga.svg',
      canvasArt: null,
      dirArts: MAGA_DIRS,
      reuse: { dirs: 'single-sprite', bomb: 'default-bomb' },
      legacy: true,
      bomb: { kind: 'default', art: null, blastSheet: null, frames: 0, frameSize: 0, center: null, radius: 0, fuseTip: null },
      ability: {
        id: 'blink', name: 'Salto Arcano', icon: '✨',
        short: 'Teleporta até 3 casas pelo cenário.',
        desc: 'Teleporta até 3 casas na direção do olhar, atravessando paredes, tijolos e bombas. Recarga: 8 s.',
      },
      params: { cooldownMs: 8000, range: 3 },
      env: {
        cooldownMs: { name: 'ARENA_MAGA_CD_MS', min: 0 },
      },
      serverFields: ['range', 'cooldownMs'],
      bot: {
        strategy: 'maga',
        icons: {
          easy: 'bots/icons/maga-facil.svg', medium: 'bots/icons/maga-medio.svg', hard: 'bots/icons/maga-dificil.svg',
        },
        arts: {
          easy: 'bots/arena/maga-facil.svg', medium: 'bots/arena/maga-medio.svg', hard: 'bots/arena/maga-dificil.svg',
        },
      },
    },
    // v1.9: Lançador — pega uma bomba comum próxima, mira e arremessa.
    // v1.9.1: alcance em raio circular (distância euclidiana) de até 3 casas.
    lancador: {
      id: 'lancador', name: 'Lançador', icon: '🎯',
      params: { cooldownMs: 7000, range: 3, minFuseMs: 1000, flightSpeed: 0.25 },
      art: 'chars/lancador.svg',
      canvasArt: 'bots/arena/lancador-medio.svg',
      dirArts: {
        up: 'chars/lancador-cima.svg',
        down: 'bots/arena/lancador-medio.svg',
        left: 'chars/lancador-esquerda.svg',
        right: 'chars/lancador-direita.svg',
      },
      reuse: { dirs: 'front-art-shared-with-bot-arena-medium', bomb: null },
      legacy: true,
      bomb: {
        kind: 'custom',
        art: 'bombs/lancador-granada.svg',
        blastSheet: 'assets/fx/lancador-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'throw', name: 'Arremesso', icon: '🎯',
        short: 'Pega uma bomba próxima e arremessa até 3 casas em raio circular.',
        desc: 'Pega uma bomba comum (sua ou de qualquer dono) na sua casa ou numa vizinha e entra em mira: você fica parado e o pavio continua correndo. Mire com o mouse (ou setas/WASD após 0,3 s sem mexer o mouse; raio circular de até 3 casas) e confirme com Espaço; E cancela e solta a bomba na sua casa sem reiniciar o pavio e sem recarga. No celular, o botão vira joystick de mira (arraste direção/distância 1–3 casas; solte para lançar, toque sem arrastar cancela). A bomba voa em arco com velocidade fixa até a casa alvo (quanto mais longe, maior o tempo de voo) e mantém o dono original (crédito, alcance e visual). O pavio mínimo ao lançar é 1 s. Recarga: 7 s; depois de lançar, o CD de plantar fica apagado em 100% durante todo o voo da bomba e, quando ela cai no chão, começa a andar do 100% ao 0% no tempo normal (~2,2 s) — não dá para plantar nenhuma bomba até o CD zerar.',
      },
      env: {
        minFuseMs: { name: 'ARENA_LANCADOR_MIN_FUSE_MS', min: 0 },
        flightSpeed: { name: 'ARENA_LANCADOR_FLIGHT_SPEED', min: 0 },
        cooldownMs: { name: 'ARENA_LANCADOR_CD_MS', min: 0 },
      },
      serverFields: ['range', 'minFuseMs', 'flightSpeed', 'cooldownMs'],
      bot: {
        strategy: 'lancador',
        icons: {
          easy: 'bots/icons/lancador-facil.svg', medium: 'bots/icons/lancador-medio.svg', hard: 'bots/icons/lancador-dificil.svg',
        },
        arts: {
          easy: 'bots/arena/lancador-facil.svg', medium: 'bots/arena/lancador-medio.svg', hard: 'bots/arena/lancador-dificil.svg',
        },
      },
    },
  };

  function characterIds() {
    return Object.keys(CHARACTERS);
  }
  function isCharacterId(v) {
    return typeof v === 'string' && Object.prototype.hasOwnProperty.call(CHARACTERS, v);
  }
  function getCharacter(v) {
    return isCharacterId(v) ? CHARACTERS[v] : null;
  }
  function cleanCharacterId(v) {
    return isCharacterId(v) ? v : DEFAULT_CHARACTER_ID;
  }
  function listCharacters() {
    return characterIds().map((id) => CHARACTERS[id]);
  }
  // Mecânica compartilhável da habilidade (ex.: 'throw' = mira/arremesso).
  // `ability.id` continua único por personagem (nome/textos/recarga próprios);
  // dois personagens podem declarar o mesmo `ability.kind` para reutilizar a
  // mecânica genérica (cliente + servidor) com parâmetros próprios.
  function abilityKindOf(def) {
    if (!def || !def.ability) return null;
    return def.ability.kind || def.ability.id;
  }

  function isNonEmptyString(v) {
    return typeof v === 'string' && v.trim().length > 0;
  }
  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  /** Todas as URLs de asset (relativas a public/) declaradas por um personagem. */
  function assetPathsOf(def) {
    const out = [];
    const push = (v, what) => { if (isNonEmptyString(v)) out.push({ what, path: v }); };
    if (!def || typeof def !== 'object') return out;
    push(def.art, 'art');
    push(def.canvasArt, 'canvasArt');
    if (def.dirArts && typeof def.dirArts === 'object') {
      for (const dir of ART_DIRECTIONS) push(def.dirArts[dir], 'dirArts.' + dir);
    }
    if (def.bomb && typeof def.bomb === 'object') {
      push(def.bomb.art, 'bomb.art');
      push(def.bomb.blastSheet, 'bomb.blastSheet');
    }
    if (def.bot && typeof def.bot === 'object') {
      for (const lv of BOT_LEVELS) {
        if (def.bot.icons) push(def.bot.icons[lv], 'bot.icons.' + lv);
        if (def.bot.arts) push(def.bot.arts[lv], 'bot.arts.' + lv);
      }
    }
    return out;
  }

  /**
   * Valida um personagem do manifesto. Devolve lista de problemas (vazia = ok).
   * opts.strictNew = true exige todas as peças próprias (sem reuso/legado).
   */
  function validateCharacter(def, opts) {
    const strictNew = !!(opts && opts.strictNew);
    const errors = [];
    if (!def || typeof def !== 'object') return ['personagem inválido'];
    if (!isNonEmptyString(def.id)) errors.push('id ausente');
    if (!isNonEmptyString(def.name)) errors.push('name ausente');
    if (!isNonEmptyString(def.icon)) errors.push('icon ausente');
    if (!isNonEmptyString(def.art)) errors.push('art ausente');
    if (def.canvasArt != null && !isNonEmptyString(def.canvasArt)) errors.push('canvasArt inválido');
    if (!def.dirArts || typeof def.dirArts !== 'object') {
      errors.push('dirArts ausente');
    } else {
      for (const dir of ART_DIRECTIONS) {
        if (!isNonEmptyString(def.dirArts[dir])) errors.push(`dirArts.${dir} ausente`);
      }
    }
    const ab = def.ability;
    if (!ab || typeof ab !== 'object') {
      errors.push('ability ausente');
    } else {
      for (const k of ['id', 'name', 'icon', 'short', 'desc']) {
        if (!isNonEmptyString(ab[k])) errors.push(`ability.${k} ausente`);
      }
      if (ab.kind != null && !isNonEmptyString(ab.kind)) errors.push('ability.kind inválido');
    }
    if (!def.params || typeof def.params !== 'object') {
      errors.push('params ausente');
    } else if (!isFiniteNumber(def.params.cooldownMs) || def.params.cooldownMs < 0) {
      errors.push('params.cooldownMs inválido');
    }
    if (!Array.isArray(def.serverFields) || !def.serverFields.length) {
      errors.push('serverFields ausente');
    } else if (def.params && typeof def.params === 'object') {
      for (const f of def.serverFields) {
        if (!isFiniteNumber(def.params[f])) errors.push(`params.${f} (serverFields) inválido`);
        if (def.env && def.env[f] && (!isNonEmptyString(def.env[f].name) || !isFiniteNumber(def.env[f].min))) {
          errors.push(`env.${f} inválido`);
        }
      }
    }
    const bomb = def.bomb;
    const reuse = def.reuse && typeof def.reuse === 'object' ? def.reuse : {};
    if (!bomb || typeof bomb !== 'object') {
      errors.push('bomb ausente');
    } else if (!BOMB_KINDS.includes(bomb.kind)) {
      errors.push('bomb.kind inválido');
    } else if (bomb.kind === 'default') {
      if (reuse.bomb !== 'default-bomb') errors.push('bomba padrão exige reuse.bomb = default-bomb');
    } else {
      if (!isNonEmptyString(bomb.art)) errors.push('bomb.art ausente');
      if (!isNonEmptyString(bomb.blastSheet)) errors.push('bomb.blastSheet ausente');
      if (!Number.isInteger(bomb.frames) || bomb.frames <= 0) errors.push('bomb.frames inválido');
      if (!Number.isInteger(bomb.frameSize) || bomb.frameSize <= 0) errors.push('bomb.frameSize inválido');
      if (!Array.isArray(bomb.center) || bomb.center.length !== 2) errors.push('bomb.center inválido');
      if (!isFiniteNumber(bomb.radius) || bomb.radius <= 0) errors.push('bomb.radius inválido');
      if (!Array.isArray(bomb.fuseTip) || bomb.fuseTip.length !== 2) errors.push('bomb.fuseTip inválido');
    }
    const bot = def.bot;
    if (!bot || typeof bot !== 'object') {
      errors.push('bot ausente');
    } else {
      if (!isNonEmptyString(bot.strategy)) errors.push('bot.strategy ausente');
      for (const lv of BOT_LEVELS) {
        if (!bot.icons || !isNonEmptyString(bot.icons[lv])) errors.push(`bot.icons.${lv} ausente`);
        if (!bot.arts || !isNonEmptyString(bot.arts[lv])) errors.push(`bot.arts.${lv} ausente`);
      }
    }
    if (def.dirArts && typeof def.dirArts === 'object') {
      const dirVals = ART_DIRECTIONS.map((d) => def.dirArts[d]).filter(isNonEmptyString);
      const allSame = dirVals.length === 4 && new Set(dirVals).size === 1;
      if (allSame && reuse.dirs !== 'single-sprite') {
        errors.push('sprites direcionais iguais exigem reuse.dirs = single-sprite');
      }
    }
    if (strictNew) {
      if (def.legacy) errors.push('personagem novo não pode ser legacy');
      if (reuse.dirs) errors.push('personagem novo não pode reutilizar sprites direcionais');
      if (reuse.bomb) errors.push('personagem novo precisa de bomba/explosão própria');
      if (def.dirArts && new Set(ART_DIRECTIONS.map((d) => def.dirArts[d])).size !== 4) {
        errors.push('personagem novo precisa de 4 sprites direcionais distintos');
      }
      if (bomb && bomb.kind !== 'custom') errors.push('personagem novo precisa de bomb.kind = custom');
      if (bot && bot.icons && bot.arts) {
        const paths = [...BOT_LEVELS.map((l) => bot.icons[l]), ...BOT_LEVELS.map((l) => bot.arts[l])];
        if (new Set(paths).size !== paths.length || paths.some((p) => !isNonEmptyString(p))) {
          errors.push('personagem novo precisa de 6 artes de bot próprias e distintas (3 ícones + 3 arena)');
        }
      }
    }
    return errors;
  }

  /**
   * Valida o manifesto inteiro (todos os personagens + unicidade entre eles).
   * Devolve lista de problemas (vazia = ok).
   */
  function validateManifest(manifest) {
    const src = manifest && typeof manifest === 'object' ? manifest : CHARACTERS;
    const errors = [];
    const abilityOwners = new Map();
    const assetOwners = new Map();
    const ids = Object.keys(src);
    if (!ids.length) errors.push('manifesto vazio');
    for (const id of ids) {
      const def = src[id];
      const where = 'personagem "' + id + '"';
      if (!def || def.id !== id) errors.push(`${where}: id divergente`);
      const strictNew = !(def && def.legacy);
      for (const e of validateCharacter(def, { strictNew })) errors.push(`${where}: ${e}`);
      if (def && def.ability && isNonEmptyString(def.ability.id)) {
        if (abilityOwners.has(def.ability.id)) {
          errors.push(`${where}: habilidade "${def.ability.id}" repetida (também em ${abilityOwners.get(def.ability.id)})`);
        } else abilityOwners.set(def.ability.id, id);
      }
      for (const { what, path } of assetPathsOf(def)) {
        if (/^([a-z]+:)?\//i.test(path) || path.includes('..') || path.includes('\\')) {
          errors.push(`${where}: caminho de asset inválido em ${what}: ${path}`);
        }
        const key = path;
        const prev = assetOwners.get(key);
        if (prev && prev.id !== id) {
          errors.push(`${where}: asset ${path} (${what}) é compartilhado com o personagem ${prev.id}`);
        } else if (!prev) {
          assetOwners.set(key, { id, def });
        }
      }
      if (def && def.dirArts) {
        const local = ART_DIRECTIONS.map((d) => def.dirArts[d]).filter(isNonEmptyString);
        const same = local.length === 4 && new Set(local).size < 4;
        if (same && !(def.reuse && def.reuse.dirs)) {
          errors.push(`${where}: direções compartilhadas localmente exigem reuse.dirs`);
        }
      }
    }
    return errors;
  }

  return {
    CHARACTERS,
    DEFAULT_CHARACTER_ID,
    ART_DIRECTIONS,
    BOT_LEVELS,
    BOMB_KINDS,
    characterIds,
    isCharacterId,
    getCharacter,
    cleanCharacterId,
    listCharacters,
    abilityKindOf,
    assetPathsOf,
    validateCharacter,
    validateManifest,
  };
});
