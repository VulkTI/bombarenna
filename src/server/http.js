'use strict';

const { APP_VERSION, LOCKED_CHAR_IDS, LOCKED_MAP_IDS, MAX_EXTRAS, MAX_NUKE_STACKS, MAX_RANGE, MAX_RANGE_STACKS, MAX_SPEED, RANGE_BUFF_MS, REAL_RENDER_SERVER, SPEED_BUFF_MS, THIEF_TEST_AT_MS, THIEF_TEST_BUTTERFLY, THIEF_TEST_VISIT_AT_MS, THIEF_TEST_VISIT_MS, getFuseMs } = require('./config.js');
const { NUKE_BLAST_CENTERED, NUKE_HOLD_MS, NUKE_RADIUS, NUKE_RADIUS_MAX, NUKE_RADIUS_STEP, NUKE_TARGET_MAX_DIST } = require('./nuke.js');
const { CHARS } = require('./characters.js');
const { rooms } = require('./state.js');
const { BOT_CHAR_SWAP_CHANCE, BOT_LEVELS, BOT_PRECISION_OVERRIDE } = require('./bots/traits.js');
const { roomsApiPayload } = require('./rooms.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');


// ---------------------------------------------------------------------------
// HTTP: arquivos estáticos + healthcheck
// ---------------------------------------------------------------------------
// src/server/http.js fica dois níveis abaixo da raiz do projeto.
const ROOT_DIR = path.join(__dirname, '..', '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
// Regras e registro de mapas compartilhados com o navegador (/shared/*.js).
const SHARED_DIR = path.join(ROOT_DIR, 'shared');
// Comentário legado: os OGGs ficam em public/assets/audio (ver /sons abaixo).
const SOUNDS_DIR = path.join(PUBLIC_DIR, 'assets', 'audio');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
};

// v1.13 (consumo): compressão HTTP para texto/JSON/SVG (o JS/CSS/HTML somam
// ~1,2 MB sem compressão). O resultado é cacheado em memória por arquivo +
// tamanho + mtime + codificação, então cada variante é comprimida uma vez só.
const COMPRESSIBLE_EXT = new Set(['.html', '.css', '.js', '.json', '.webmanifest', '.svg', '.txt']);
const compressedCache = new Map();
function compressedBody(file, st, data, encoding) {
  const key = file + '|' + st.size + '|' + Math.floor(st.mtimeMs) + '|' + encoding;
  const hit = compressedCache.get(key);
  if (hit) return hit;
  const body = encoding === 'br'
    ? zlib.brotliCompressSync(data, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      },
    })
    : zlib.gzipSync(data, { level: 6 });
  if (compressedCache.size >= 256) compressedCache.clear();
  compressedCache.set(key, body);
  return body;
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  if (url.pathname === '/healthz') {
    let players = 0;
    let spectators = 0;
    for (const r of rooms.values()) {
      players += r.players.size;
      spectators += r.spectators.size;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      rooms: rooms.size,
      players,
      spectators,
      version: APP_VERSION,
      // Ajuda a confirmar qual commit está publicado no Render (env automática RENDER_GIT_COMMIT).
      commit: process.env.RENDER_GIT_COMMIT || null,
      clientMove: true,
      pixelMove: true,
      // v1.4.0: personagens, habilidades ativas, power-ups temporários e +bomba extra
      chars: Object.keys(CHARS),
      rangeBuffMs: RANGE_BUFF_MS,
      speedBuffMs: SPEED_BUFF_MS,
      freezeMs: CHARS.neve.freezeMs,
      pushMs: CHARS.neve.pushMs,
      // v1.9: Lançador (alcance em casas, CD, pavio mínimo e velocidade do voo)
      lancadorRange: CHARS.lancador.range,
      lancadorCooldownMs: CHARS.lancador.cooldownMs,
      lancadorMinFuseMs: CHARS.lancador.minFuseMs,
      lancadorFlightSpeed: CHARS.lancador.flightSpeed,
      // v2.1.1: Revenante (alcance padrão em casas, CD e velocidade base do tiro)
      revenanteRange: CHARS.revenante.range,
      revenanteCooldownMs: CHARS.revenante.cooldownMs,
      revenanteSpeed: CHARS.revenante.speed,
      shieldExplosions: 1,
      botSwapChance: BOT_CHAR_SWAP_CHANCE,
      // Precisão efetiva de cada nível (0..1): fonte única da dificuldade dos
      // bots. ARENA_BOT_PRECISION (teste/dev) sobrescreve os três de uma vez.
      botPrecision: {
        easy: BOT_LEVELS.easy.precision,
        medium: BOT_LEVELS.medium.precision,
        hard: BOT_LEVELS.hard.precision,
      },
      botPrecisionOverride: BOT_PRECISION_OVERRIDE,
      // Tempo limite da rodada e eventos da arena (fonte: shared/rules.js)
      timeLimitOptionsSec: RULES.TIME_LIMIT_OPTIONS_SEC,
      defaultTimeLimitSec: RULES.DEFAULT_TIME_LIMIT_SEC,
      // Dificuldade da sala: 'normal' (padrão) | 'hard'
      difficulties: RULES.DIFFICULTY_OPTIONS,
      defaultDifficulty: 'normal',
      mapIds: MAP_REGISTRY.listMaps().map((m) => m.id),
      defaultMapId: MAP_REGISTRY.DEFAULT_MAP_ID,
      // v1.7: mapa bloqueado no servidor real do Render (cadeado/em breve).
      lockedMapIds: LOCKED_MAP_IDS,
      // Bloqueio/ofuscação dos modais de seleção no Render (mapas/personagens "Em breve").
      renderHost: REAL_RENDER_SERVER,
      lockedCharIds: LOCKED_CHAR_IDS,
      // v1.8: Raio da Arena Voltaica (fonte: shared/rules.js)
      boltWarnMs: RULES.BOLT_WARN_MS,
      boltBaseIntervalMs: RULES.BOLT_BASE_INTERVAL_MS,
      boltMinIntervalMs: RULES.BOLT_MIN_INTERVAL_MS,
      boltIntervalDecay: RULES.BOLT_INTERVAL_DECAY,
      boltEndGuardMs: RULES.BOLT_END_GUARD_MS,
      boltBaseSuperchargedMs: RULES.BOLT_BASE_SUPERCHARGED_MS,
      boltRobotCdMs: RULES.BOLT_ROBOT_CD_MS,
      boltSpeedBonus: RULES.BOLT_SPEED_BONUS,
      boltCdReduction: RULES.BOLT_CD_REDUCTION,
      boltStunMs: RULES.BOLT_STUN_MS,
      boltShockMs: RULES.BOLT_SHOCK_MS,
      boltShockSlow: RULES.BOLT_SHOCK_SLOW,
      boltHardStunMs: RULES.BOLT_HARD_STUN_MS,
      boltHardShockMs: RULES.BOLT_HARD_SHOCK_MS,
      boltHardIntervalDecay: RULES.BOLT_HARD_INTERVAL_DECAY,
      boltHardFirstFrac: RULES.BOLT_HARD_FIRST_FRAC,
      nukeDazeMs: RULES.NUKE_DAZE_MS,
      nukeDazeMin: RULES.NUKE_DAZE_MIN,
      nukeDazeMax: RULES.NUKE_DAZE_MAX,
      // v1.9: Rajada de Vento de Campos Gramados (fonte: shared/rules.js)
      gustDir: RULES.GUST_DIR,
      gustFirstFrac: RULES.GUST_FIRST_FRAC,
      gustFirstMinMs: RULES.GUST_FIRST_MIN_MS,
      gustMinGapMs: RULES.GUST_MIN_GAP_MS,
      gustMaxGapMs: RULES.GUST_MAX_GAP_MS,
      gustMinDurationMs: RULES.GUST_MIN_DURATION_MS,
      gustMaxDurationMs: RULES.GUST_MAX_DURATION_MS,
      gustEndGuardMs: RULES.GUST_END_GUARD_MS,
      gustSpeedMin: RULES.GUST_SPEED_MIN,
      gustSpeedMax: RULES.GUST_SPEED_MAX,
      gustEnvelopeMs: RULES.GUST_ENVELOPE_MS,
      gustSceneLeadMs: RULES.GUST_SCENE_LEAD_MS,
      gustSceneReleaseMs: RULES.GUST_SCENE_RELEASE_MS,
      gustScenePeak: RULES.GUST_SCENE_PEAK,
      // Borboleta Ladra de Bombas (fonte: shared/rules.js)
      thiefSpeed: RULES.THIEF_SPEED,
      thiefStrikeSpeed: RULES.THIEF_STRIKE_SPEED,
      thiefFleeSpeed: RULES.THIEF_FLEE_SPEED,
      thiefJoinMs: RULES.THIEF_JOIN_MS,
      thiefDropSafetyMs: RULES.THIEF_DROP_SAFETY_MS,
      thiefOrbitR: RULES.THIEF_ORBIT_R,
      thiefOrbitW: RULES.THIEF_ORBIT_W,
      thiefHoverMs: RULES.THIEF_HOVER_MS,
      thiefSafetyMs: RULES.THIEF_SAFETY_MS,
      thiefCarryMinMs: RULES.THIEF_CARRY_MIN_MS,
      thiefCarryMaxMs: RULES.THIEF_CARRY_MAX_MS,
      thiefRoundEndMarginMs: RULES.THIEF_ROUND_END_MARGIN_MS,
      thiefMinCarryMs: RULES.THIEF_MIN_CARRY_MS,
      thiefFirstMinMs: RULES.THIEF_FIRST_MIN_MS,
      thiefFirstMinFrac: RULES.THIEF_FIRST_MIN_FRAC,
      thiefFirstMaxFrac: RULES.THIEF_FIRST_MAX_FRAC,
      thiefGapMinMs: RULES.THIEF_GAP_MIN_MS,
      thiefGapMaxMs: RULES.THIEF_GAP_MAX_MS,
      thiefEndGuardMs: RULES.THIEF_END_GUARD_MS,
      thiefNoneFrac: RULES.THIEF_NONE_FRAC,
      thiefOneFrac: RULES.THIEF_ONE_FRAC,
      thiefTwoFrac: RULES.THIEF_TWO_FRAC,
      thiefMaxAttempts: RULES.THIEF_MAX_ATTEMPTS,
      thiefInvMax: RULES.THIEF_INV_MAX,
      thiefButterflies: RULES.THIEF_BUTTERFLIES,
      thiefVisitMinMs: RULES.THIEF_VISIT_MIN_MS,
      thiefVisitMaxMs: RULES.THIEF_VISIT_MAX_MS,
      thiefVisitGapMinMs: RULES.THIEF_VISIT_GAP_MIN_MS,
      thiefVisitGapMaxMs: RULES.THIEF_VISIT_GAP_MAX_MS,
      thiefVisitMax: RULES.THIEF_VISIT_MAX,
      thiefHardCoverScore: RULES.THIEF_HARD_COVER_SCORE,
      thiefHardTargetBonus: RULES.THIEF_HARD_TARGET_BONUS,
      thiefHardExitScore: RULES.THIEF_HARD_EXIT_SCORE,
      thiefTrapIdleMs: RULES.THIEF_TRAP_IDLE_MS,
      thiefTrapIdleBonus: RULES.THIEF_TRAP_IDLE_BONUS,
      thiefTrapKillBonus: RULES.THIEF_TRAP_KILL_BONUS,
      thiefTrapReactMs: RULES.THIEF_TRAP_REACT_MS,
      thiefTrapWindowMs: RULES.THIEF_TRAP_WINDOW_MS,
      thiefHardMaxAttempts: RULES.THIEF_HARD_MAX_ATTEMPTS,
      thiefHardFirstMinMs: RULES.THIEF_HARD_FIRST_MIN_MS,
      thiefHardGapMinMs: RULES.THIEF_HARD_GAP_MIN_MS,
      thiefHardGapMaxMs: RULES.THIEF_HARD_GAP_MAX_MS,
      thiefTestAtMs: THIEF_TEST_AT_MS,
      thiefTestButterfly: THIEF_TEST_BUTTERFLY,
      thiefTestVisitAtMs: THIEF_TEST_VISIT_AT_MS,
      thiefTestVisitMs: THIEF_TEST_VISIT_MS,
      fuseMs: getFuseMs(),
      // v1.5: tetos de acúmulo (3x; +bomba inalterado) e regras do NUKE
      maxSpeedStacks: MAX_SPEED,
      maxRangeStacks: MAX_RANGE_STACKS,
      maxRange: MAX_RANGE,
      maxExtraBombs: MAX_EXTRAS,
      maxNukeStacks: MAX_NUKE_STACKS,
      nukeRadius: NUKE_RADIUS,
      nukeRadiusStep: NUKE_RADIUS_STEP,
      nukeRadiusMax: NUKE_RADIUS_MAX,
      nukeHoldMs: NUKE_HOLD_MS,
      nukeTargetMaxDist: NUKE_TARGET_MAX_DIST,
      // Cobertura com o NUKE centralizado no meio de uma casa (raio base 2).
      nukeBlastCells: NUKE_BLAST_CENTERED.length,
    }));
    return;
  }

  if (url.pathname === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(roomsApiPayload()));
    return;
  }

  if (url.pathname === '/api/maps') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, defaultMapId: MAP_REGISTRY.DEFAULT_MAP_ID, lockedMapIds: LOCKED_MAP_IDS, renderHost: REAL_RENDER_SERVER, lockedCharIds: LOCKED_CHAR_IDS, maps: MAP_REGISTRY.listMaps() }));
    return;
  }

  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch (_) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  // /sons/<arquivo>.ogg é um alias legado de /assets/audio/<arquivo>.ogg;
  // /shared/<arquivo>.js vem de shared/; o restante vem de public/.
  let baseDir = PUBLIC_DIR;
  if (rel === '/sons' || rel.startsWith('/sons/')) {
    baseDir = SOUNDS_DIR;
    rel = rel.slice('/sons'.length) || '/';
  } else if (rel === '/shared' || rel.startsWith('/shared/')) {
    baseDir = SHARED_DIR;
    rel = rel.slice('/shared'.length) || '/';
  }
  if (baseDir === PUBLIC_DIR && rel === '/') rel = '/index.html';

  const file = path.normalize(path.join(baseDir, rel));
  if (file !== baseDir && !file.startsWith(baseDir + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(file, (statErr, st) => {
    if (statErr || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Não encontrado');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const compressible = COMPRESSIBLE_EXT.has(ext);
    const ae = String(req.headers['accept-encoding'] || '').toLowerCase();
    let encoding = '';
    if (compressible) {
      if (/\bbr\b/.test(ae)) encoding = 'br';
      else if (/\bgzip\b/.test(ae)) encoding = 'gzip';
    }
    // Assets com ?v= (game.js, style.css, shared/*.js...) podem ficar em cache
    // longo; HTML e arquivos sem versão seguem com revalidação (ETag/304).
    const versioned = url.searchParams.has('v') && ext !== '.html';
    const cacheControl = ext === '.ogg'
      ? 'public, max-age=86400'
      : versioned
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';
    const baseEtag = st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36);
    let etag = '"' + baseEtag + (encoding ? '-' + encoding : '') + '"';
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl,
      'ETag': etag,
    };
    if (compressible) headers['Vary'] = 'Accept-Encoding';
    const inm = req.headers['if-none-match'];
    if (inm && String(inm).split(',').some((tag) => tag.trim() === etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Não encontrado');
        return;
      }
      let body = data;
      if (encoding) {
        try {
          body = compressedBody(file, st, data, encoding);
        } catch (_) {
          encoding = '';
          etag = '"' + baseEtag + '"';
          headers['ETag'] = etag;
        }
      }
      if (encoding) headers['Content-Encoding'] = encoding;
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    });
  });
});

module.exports = {
  PUBLIC_DIR,
  SHARED_DIR,
  SOUNDS_DIR,
  MIME,
  server,
};
