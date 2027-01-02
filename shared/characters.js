/*
 * BOMBARENA — registro de personagens (fonte única de dados para servidor,
 * cliente e scripts de validação).
 *
 * Norma única e estrita para TODO personagem (sem legado, sem reuso, sem
 * bomba padrão). Cada personagem declara TODAS as peças próprias, nos
 * caminhos canônicos:
 *  - identidade e textos (nome, ícone, nome/ícone/descrição curta/longa da
 *    habilidade);
 *  - card/lobby (`art`: chars/<id>.svg, 128×128 com fundo);
 *  - 4 sprites direcionais próprios e distintos (`dirArts`:
 *    chars/<id>-{cima,baixo,esquerda,direita}.svg, 128×128 transparentes);
 *  - 3 fundos de personagem (`backgrounds`: chars/bg/<id>-{selecao,lobby,
 *    jogador}.svg — fundos dos cards de seleção, do card "Seu personagem" do
 *    lobby e do card do jogador; ver docs/fundos-personagem.md);
 *  - bomba e explosão próprias (`bomb`: bombs/<id>-bomba.svg 128×128 +
 *    assets/fx/<id>-blast-sheet.svg 1024×128 com 8 quadros de 128×128, além
 *    da geometria center/radius/fuseTip);
 *  - parâmetros da habilidade (`params`), com sobrescritas de ambiente do
 *    servidor (`env`: nome da variável ARENA_* e piso de clamp) e a ordem dos
 *    campos exportados em CHARS (`serverFields`);
 *  - arte de bot por dificuldade (`bot.icons`: bots/icons/<id>-<nível>.svg
 *    64×64; `bot.arts`: bots/arena/<id>-<nível>.svg 128×128) e o id da
 *    estratégia de bot (`bot.strategy`, registrada em
 *    src/server/characters/strategies/).
 *
 * Personagem novo precisa de handler de habilidade em
 * src/server/characters/abilities/<id>.js e estratégia de bot própria (ou
 * mecânica compartilhada declarada em `ability.kind`/`bot.strategy`). Todas
 * as 16 peças de asset são obrigatórias e nenhum caminho pode ser
 * compartilhado entre personagens.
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
  const DIR_SLUGS = Object.freeze({ up: 'cima', down: 'baixo', left: 'esquerda', right: 'direita' });
  const LEVEL_SLUGS = Object.freeze({ easy: 'facil', medium: 'medio', hard: 'dificil' });
  const LEGACY_FIELDS = Object.freeze(['legacy', 'reuse', 'canvasArt']);
  // Fundos de personagem obrigatórios (um por superfície de UI).
  const BACKGROUND_SLOTS = Object.freeze(['selecao', 'lobby', 'jogador']);

  const CHARACTERS = {
    robo: {
      id: 'robo', name: 'Robô', icon: 'robo',
      art: 'chars/robo.svg',
      backgrounds: {
        selecao: 'chars/bg/robo-selecao.svg',
        lobby: 'chars/bg/robo-lobby.svg',
        jogador: 'chars/bg/robo-jogador.svg',
      },
      dirArts: {
        up: 'chars/robo-cima.svg',
        down: 'chars/robo-baixo.svg',
        left: 'chars/robo-esquerda.svg',
        right: 'chars/robo-direita.svg',
      },
      bomb: {
        art: 'bombs/robo-bomba.svg',
        blastSheet: 'assets/fx/robo-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'shield', name: 'Campo de Força', icon: 'shield',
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
        icons: {
          easy: 'bots/icons/robo-facil.svg', medium: 'bots/icons/robo-medio.svg', hard: 'bots/icons/robo-dificil.svg',
        },
        arts: {
          easy: 'bots/arena/robo-facil.svg', medium: 'bots/arena/robo-medio.svg', hard: 'bots/arena/robo-dificil.svg',
        },
      },
    },
    neve: {
      id: 'neve', name: 'Boneco de Neve', icon: 'neve',
      art: 'chars/neve.svg',
      backgrounds: {
        selecao: 'chars/bg/neve-selecao.svg',
        lobby: 'chars/bg/neve-lobby.svg',
        jogador: 'chars/bg/neve-jogador.svg',
      },
      dirArts: {
        up: 'chars/neve-cima.svg',
        down: 'chars/neve-baixo.svg',
        left: 'chars/neve-esquerda.svg',
        right: 'chars/neve-direita.svg',
      },
      bomb: {
        art: 'bombs/neve-bomba.svg',
        blastSheet: 'assets/fx/neve-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'freeze', name: 'Toque Congelante', icon: 'snow',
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
      id: 'maga', name: 'Maga', icon: 'maga',
      art: 'chars/maga.svg',
      backgrounds: {
        selecao: 'chars/bg/maga-selecao.svg',
        lobby: 'chars/bg/maga-lobby.svg',
        jogador: 'chars/bg/maga-jogador.svg',
      },
      dirArts: {
        up: 'chars/maga-cima.svg',
        down: 'chars/maga-baixo.svg',
        left: 'chars/maga-esquerda.svg',
        right: 'chars/maga-direita.svg',
      },
      bomb: {
        art: 'bombs/maga-bomba.svg',
        blastSheet: 'assets/fx/maga-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'blink', name: 'Salto Arcano', icon: 'sparkle',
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
      id: 'lancador', name: 'Lançador', icon: 'lancador',
      params: { cooldownMs: 7000, range: 3, minFuseMs: 1000, flightSpeed: 0.25 },
      art: 'chars/lancador.svg',
      backgrounds: {
        selecao: 'chars/bg/lancador-selecao.svg',
        lobby: 'chars/bg/lancador-lobby.svg',
        jogador: 'chars/bg/lancador-jogador.svg',
      },
      dirArts: {
        up: 'chars/lancador-cima.svg',
        down: 'chars/lancador-baixo.svg',
        left: 'chars/lancador-esquerda.svg',
        right: 'chars/lancador-direita.svg',
      },
      bomb: {
        art: 'bombs/lancador-bomba.svg',
        blastSheet: 'assets/fx/lancador-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'throw', name: 'Arremesso', icon: 'target',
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
    // Revenante — soldado de armadura preta; dispara um projétil ciano que
    // desintegra o primeiro alvo atingido (personagem atingido fica atordoado
    // por 1 s e é neutralizado: perde buffs/efeitos ativos, habilidade e bomba
    // entram em recarga, com a animação de desintegração sem fade-out).
    revenante: {
      id: 'revenante', name: 'Revenante', icon: 'revenante',
      art: 'chars/revenante.svg',
      backgrounds: {
        selecao: 'chars/bg/revenante-selecao.svg',
        lobby: 'chars/bg/revenante-lobby.svg',
        jogador: 'chars/bg/revenante-jogador.svg',
      },
      dirArts: {
        up: 'chars/revenante-cima.svg',
        down: 'chars/revenante-baixo.svg',
        left: 'chars/revenante-esquerda.svg',
        right: 'chars/revenante-direita.svg',
      },
      bomb: {
        art: 'bombs/revenante-bomba.svg',
        blastSheet: 'assets/fx/revenante-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'railshot', name: 'Tiro Desintegrador', icon: 'burst',
        short: 'Dispara um projétil ciano que desintegra tijolos e bombas, atordoa e neutraliza personagens por 1 s.',
        desc: 'Dispara um projétil de plasma ciano na direção apontada: desintegra o primeiro alvo que atingir (tijolo, bomba comum ou bomba congelada); personagem atingido fica atordoado por 1 s, com a animação de desintegração, perde o Supercharged e o Campo de Força ativo, tem a habilidade especial e a bomba (em recarga) bloqueadas e solta a bomba se estiver mirando com o Lançador; a NUKE não tem caixa de colisão (personagens passam por cima e o projétil a atravessa sem impacto); bombas extras são imunes (só recebem impacto), assim como paredes e bordas. Alcance: 5 casas; cada +alcance soma +1 casa. Cada +velocidade deixa o projétil 20% mais rápido. Recarga: 9 s.',
      },
      // v2.1.1 (balanceamento): alcance padrão de 5 casas (era 9); +alcance
      // soma +1 casa por carga (p.range 1..4) e +velocidade acelera o projétil
      // em +20% por nível (p.speed 0..3). Personagem atingido é neutralizado.
      params: { cooldownMs: 9000, range: 5, speed: 0.25844 },
      env: {
        cooldownMs: { name: 'ARENA_REVENANTE_CD_MS', min: 0 },
      },
      serverFields: ['range', 'speed', 'cooldownMs'],
      bot: {
        strategy: 'revenante',
        icons: {
          easy: 'bots/icons/revenante-facil.svg', medium: 'bots/icons/revenante-medio.svg', hard: 'bots/icons/revenante-dificil.svg',
        },
        arts: {
          easy: 'bots/arena/revenante-facil.svg', medium: 'bots/arena/revenante-medio.svg', hard: 'bots/arena/revenante-dificil.svg',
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
  function isPair(v) {
    return Array.isArray(v) && v.length === 2 && v.every(isFiniteNumber);
  }

  /** Caminhos canônicos das 16 peças de asset de um personagem (relativos a public/). */
  function canonicalAssetsOf(id) {
    const dirArts = {};
    for (const dir of ART_DIRECTIONS) dirArts[dir] = `chars/${id}-${DIR_SLUGS[dir]}.svg`;
    const backgrounds = {};
    for (const slot of BACKGROUND_SLOTS) backgrounds[slot] = `chars/bg/${id}-${slot}.svg`;
    const icons = {};
    const arts = {};
    for (const lv of BOT_LEVELS) {
      icons[lv] = `bots/icons/${id}-${LEVEL_SLUGS[lv]}.svg`;
      arts[lv] = `bots/arena/${id}-${LEVEL_SLUGS[lv]}.svg`;
    }
    return {
      art: `chars/${id}.svg`,
      dirArts,
      backgrounds,
      bombArt: `bombs/${id}-bomba.svg`,
      blastSheet: `assets/fx/${id}-blast-sheet.svg`,
      botIcons: icons,
      botArts: arts,
    };
  }

  /** Todas as URLs de asset (relativas a public/) declaradas por um personagem. */
  function assetPathsOf(def) {
    const out = [];
    const push = (v, what) => { if (isNonEmptyString(v)) out.push({ what, path: v }); };
    if (!def || typeof def !== 'object') return out;
    push(def.art, 'art');
    if (def.dirArts && typeof def.dirArts === 'object') {
      for (const dir of ART_DIRECTIONS) push(def.dirArts[dir], 'dirArts.' + dir);
    }
    if (def.backgrounds && typeof def.backgrounds === 'object') {
      for (const slot of BACKGROUND_SLOTS) push(def.backgrounds[slot], 'backgrounds.' + slot);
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
   * A norma é única e estrita: todas as 16 peças próprias nos caminhos
   * canônicos, 4 direções distintas, 3 fundos de personagem próprios
   * (seleção/lobby/jogador), bomba/explosão próprias e 6 artes de bot
   * próprias; campos legados (`legacy`, `reuse`, `canvasArt`, `bomb.kind`) são
   * proibidos.
   */
  function validateCharacter(def) {
    const errors = [];
    if (!def || typeof def !== 'object') return ['personagem inválido'];
    for (const field of LEGACY_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(def, field)) errors.push(`campo legado proibido: ${field}`);
    }
    const hasId = isNonEmptyString(def.id);
    const id = hasId ? def.id : null;
    const canon = id ? canonicalAssetsOf(id) : null;
    if (!hasId) errors.push('id ausente');
    if (!isNonEmptyString(def.name)) errors.push('name ausente');
    if (!isNonEmptyString(def.icon)) errors.push('icon ausente');
    if (!isNonEmptyString(def.art)) errors.push('art ausente');
    else if (canon && def.art !== canon.art) errors.push(`art deve ser ${canon.art}`);
    if (!def.dirArts || typeof def.dirArts !== 'object') {
      errors.push('dirArts ausente');
    } else {
      for (const dir of ART_DIRECTIONS) {
        const value = def.dirArts[dir];
        if (!isNonEmptyString(value)) errors.push(`dirArts.${dir} ausente`);
        else if (canon && value !== canon.dirArts[dir]) errors.push(`dirArts.${dir} deve ser ${canon.dirArts[dir]}`);
      }
      const vals = ART_DIRECTIONS.map((d) => def.dirArts[d]);
      if (vals.every(isNonEmptyString) && new Set(vals).size !== ART_DIRECTIONS.length) {
        errors.push('dirArts precisa de 4 sprites direcionais próprios e distintos');
      }
    }
    if (!def.backgrounds || typeof def.backgrounds !== 'object') {
      errors.push('backgrounds ausente');
    } else {
      for (const slot of BACKGROUND_SLOTS) {
        const value = def.backgrounds[slot];
        if (!isNonEmptyString(value)) errors.push(`backgrounds.${slot} ausente`);
        else if (canon && value !== canon.backgrounds[slot]) errors.push(`backgrounds.${slot} deve ser ${canon.backgrounds[slot]}`);
      }
      const bvals = BACKGROUND_SLOTS.map((s) => def.backgrounds[s]);
      if (bvals.every(isNonEmptyString) && new Set(bvals).size !== BACKGROUND_SLOTS.length) {
        errors.push('backgrounds precisa de 3 fundos próprios e distintos (selecao, lobby, jogador)');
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
    if (!bomb || typeof bomb !== 'object') {
      errors.push('bomb ausente');
    } else {
      if (Object.prototype.hasOwnProperty.call(bomb, 'kind')) errors.push('campo legado proibido: bomb.kind');
      if (!isNonEmptyString(bomb.art)) errors.push('bomb.art ausente');
      else if (canon && bomb.art !== canon.bombArt) errors.push(`bomb.art deve ser ${canon.bombArt}`);
      if (!isNonEmptyString(bomb.blastSheet)) errors.push('bomb.blastSheet ausente');
      else if (canon && bomb.blastSheet !== canon.blastSheet) errors.push(`bomb.blastSheet deve ser ${canon.blastSheet}`);
      if (bomb.frames !== 8) errors.push('bomb.frames deve ser 8');
      if (bomb.frameSize !== 128) errors.push('bomb.frameSize deve ser 128');
      if (!isPair(bomb.center)) errors.push('bomb.center inválido');
      if (!isFiniteNumber(bomb.radius) || bomb.radius <= 0) errors.push('bomb.radius inválido');
      if (!isPair(bomb.fuseTip)) errors.push('bomb.fuseTip inválido');
    }
    const bot = def.bot;
    if (!bot || typeof bot !== 'object') {
      errors.push('bot ausente');
    } else {
      if (!isNonEmptyString(bot.strategy)) errors.push('bot.strategy ausente');
      for (const lv of BOT_LEVELS) {
        const icon = bot.icons && bot.icons[lv];
        const art = bot.arts && bot.arts[lv];
        if (!isNonEmptyString(icon)) errors.push(`bot.icons.${lv} ausente`);
        else if (canon && icon !== canon.botIcons[lv]) errors.push(`bot.icons.${lv} deve ser ${canon.botIcons[lv]}`);
        if (!isNonEmptyString(art)) errors.push(`bot.arts.${lv} ausente`);
        else if (canon && art !== canon.botArts[lv]) errors.push(`bot.arts.${lv} deve ser ${canon.botArts[lv]}`);
      }
      if (bot.icons && bot.arts) {
        const paths = [...BOT_LEVELS.map((l) => bot.icons[l]), ...BOT_LEVELS.map((l) => bot.arts[l])];
        if (paths.every(isNonEmptyString) && new Set(paths).size !== paths.length) {
          errors.push('bot precisa de 6 artes próprias e distintas (3 ícones + 3 arena)');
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
      for (const e of validateCharacter(def)) errors.push(`${where}: ${e}`);
      if (def && def.ability && isNonEmptyString(def.ability.id)) {
        if (abilityOwners.has(def.ability.id)) {
          errors.push(`${where}: habilidade "${def.ability.id}" repetida (também em ${abilityOwners.get(def.ability.id)})`);
        } else abilityOwners.set(def.ability.id, id);
      }
      for (const { what, path } of assetPathsOf(def)) {
        if (/^([a-z]+:)?\//i.test(path) || path.includes('..') || path.includes('\\')) {
          errors.push(`${where}: caminho de asset inválido em ${what}: ${path}`);
        }
        const prev = assetOwners.get(path);
        if (prev && prev.id !== id) {
          errors.push(`${where}: asset ${path} (${what}) é compartilhado com o personagem ${prev.id}`);
        } else if (!prev) {
          assetOwners.set(path, { id, def });
        }
      }
    }
    return errors;
  }

  return {
    CHARACTERS,
    DEFAULT_CHARACTER_ID,
    ART_DIRECTIONS,
    BACKGROUND_SLOTS,
    BOT_LEVELS,
    characterIds,
    isCharacterId,
    getCharacter,
    cleanCharacterId,
    listCharacters,
    abilityKindOf,
    canonicalAssetsOf,
    assetPathsOf,
    validateCharacter,
    validateManifest,
  };
});
