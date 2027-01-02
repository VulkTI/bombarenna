'use strict';

// Projeção somente-leitura do estado dos eventos da arena para o snapshot, a
// física do empurrão (gustSpeedAt) e os bots. Não altera nada e não depende de
// movimento/efeitos, então fica abaixo de snapshot/movement na pilha de
// módulos (sem ciclos).

const RULES = require('../../shared/rules.js');
const { peekNextShrink } = require('./arena/shrink.js');

// Lane de um item de ev.thiefPlan (item sem `lane` pertence à lane 0).
function thiefItemLane(item) {
  const l = Number(item && item.lane);
  return Number.isInteger(l) && l > 0 ? l : 0;
}

// Rajada ativa no instante `now` (0 quando não há): usada para liberar o
// crédito de movimento extra do cliente durante o empurrão. Já inclui o
// envelope suave (a velocidade instantânea, não o pico nominal).
function gustSpeedAt(room, now) {
  const ev = room && room.events;
  const g = ev && ev.gust;
  if (!g || now < g.startAt || now >= g.endAt) return 0;
  return g.speed * RULES.gustEnvelope(now - g.startAt, g.endAt - g.startAt);
}

function gustSnapshot(ev, now) {
  if (!ev || !ev.hasGust) return null;
  const plan = Array.isArray(ev.plan) ? ev.plan : [];
  const cur = ev.gust;
  const active = !!(cur && now >= cur.startAt && now < cur.endAt);
  const nextAt = ev.idx < plan.length ? ev.startedAt + plan[ev.idx].startAt : null;
  return {
    active,
    dir: RULES.GUST_DIR,
    speed: active ? cur.speed : 0,
    power: active ? cur.power : 0,
    left: active ? Math.max(0, cur.endAt - now) : 0,
    durationMs: active ? Math.max(1, cur.endAt - cur.startAt) : 0,
    in: nextAt != null ? Math.max(0, nextAt - now) : null,
    count: ev.idx || 0,
    total: plan.length,
  };
}

// Estado de um slot da Borboleta Ladra no snapshot: mesmo formato para todos
// os slots, com `total`/`unlocked`/`nextIn`/`inv.maxSteals` calculados pela
// lane do slot. Só o slot primário (`ev.thief`) faz visitas casuais; nos
// demais o bloco `visit` fica sempre inativo.
function thiefSlotSnapshot(ev, th, now) {
  const plan = Array.isArray(ev.thiefPlan) ? ev.thiefPlan : [];
  const lane = th && Number.isInteger(th.lane) && th.lane > 0 ? th.lane : 0;
  const primary = !!(ev && th === ev.thief);
  let total = 0, unlocked = 0, nextAt = null;
  for (let i = 0; i < plan.length; i++) {
    const it = plan[i];
    if (!it || thiefItemLane(it) !== lane) continue;
    total += 1;
    const atAbs = ev.startedAt + it.at;
    if (now >= atAbs) unlocked += 1;
    else if (nextAt == null) nextAt = atAbs;
  }
  const phase = th.phase || 'idle';
  const active = phase !== 'idle';
  // `visitHome` = subindo de volta ao poleiro para então descer na visita
  // casual (fase 'home' no estado da visita; ainda suprime o índice no bando).
  const visitActive = primary && (phase === 'visitHome' || phase === 'visitIn' || phase === 'visit' || phase === 'visitOut');
  const visitPhase = phase === 'visitHome' ? 'home' : phase === 'visitIn' ? 'in' : phase === 'visit' ? 'wander' : phase === 'visitOut' ? 'out' : null;
  const visits = Array.isArray(ev.thiefVisits) ? ev.thiefVisits : [];
  const vIdx = Number.isInteger(ev.thiefVisitIdx) ? ev.thiefVisitIdx : 0;
  const nextVisitAt = primary && vIdx < visits.length ? ev.startedAt + visits[vIdx].at : null;
  const item = th.bomb || null;
  const bomb = item ? {
    id: item.bombId,
    kind: item.kind,
    char: item.char,
    owner: item.ownerId != null ? item.ownerId : null,
    fuseLeft: Math.round(item.fuseLeft),
    fuseMs: Math.round(item.fuseMs || 0),
    carryMs: Math.round(item.carryMs),
  } : null;
  const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const idx = Number.isInteger(th.idx) ? th.idx : 0;
  const pathSnap = active && Array.isArray(th.path)
    ? th.path.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])
    : [];
  const rotSnap = active ? Math.round((Number(th.rot) || 0) * 1000) / 1000 : 0;
  return {
    active,
    phase,
    idx,
    lane,
    x: active ? r2(th.x) : null,
    y: active ? r2(th.y) : null,
    rot: rotSnap,
    vx: active ? Math.round((Number(th.vx) || 0) * 1000) / 1000 : 0,
    vy: active ? Math.round((Number(th.vy) || 0) * 1000) / 1000 : 0,
    path: pathSnap,
    targetId: active && !visitActive && th.targetId != null ? th.targetId : null,
    strikeId: active && !visitActive && th.strikeId != null ? th.strikeId : null,
    flee: active && phase === 'flee' ? (th.fleeReason || 'threat') : null,
    carrying: !!(active && bomb),
    bomb,
    inv: {
      used: bomb ? 1 : 0,
      max: RULES.THIEF_INV_MAX,
      steals: th.steals || 0,
      drops: th.drops || 0,
      botes: th.botes || 0,
      sessions: th.sessions || 0,
      visits: th.visits || 0,
      maxSteals: total,
      maxAttempts: RULES.THIEF_MAX_ATTEMPTS,
    },
    carryLeft: bomb ? Math.max(0, Math.round(item.dropAt - now)) : null,
    carryMs: bomb ? Math.round(item.carryMs) : null,
    nextIn: nextAt != null ? Math.max(0, nextAt - now) : null,
    total,
    unlocked,
    // Visita casual (mesma borboleta do cenário): ativa/fase/posição/rota/
    // rotação/tempo restante, independente das tentativas de roubo.
    visit: primary ? {
      active: visitActive,
      phase: visitPhase,
      idx,
      x: visitActive ? r2(th.x) : null,
      y: visitActive ? r2(th.y) : null,
      rot: visitActive ? rotSnap : 0,
      path: visitActive ? pathSnap : [],
      left: !visitActive ? 0 : phase === 'visitHome'
        ? Math.max(0, Math.round(th.visitNextMs || 0))
        : Math.max(0, Math.round(th.visitUntil - now)),
      count: th.visits || 0,
      total: visits.length,
      nextIn: nextVisitAt != null ? Math.max(0, Math.round(nextVisitAt - now)) : null,
    } : {
      active: false,
      phase: null,
      idx,
      x: null,
      y: null,
      rot: 0,
      path: [],
      left: 0,
      count: th.visits || 0,
      total: 0,
      nextIn: null,
    },
  };
}

// Estado da Borboleta Ladra primária (lane 0) no snapshot (null quando o
// mapa não declara o evento): índice da borboleta, fase, posição/rotação/
// trajeto no tabuleiro, alvo, bomba roubada (ícone), inventário e visita.
function thiefSnapshot(ev, now) {
  if (!ev || !ev.thief) return null;
  return thiefSlotSnapshot(ev, ev.thief, now);
}

// Snapshot de todos os slots (uma borboleta por lane; slot 0 primeiro).
function thiefSnapshots(ev, now) {
  if (!ev) return [];
  const list = Array.isArray(ev.thieves) && ev.thieves.length
    ? ev.thieves
    : (ev.thief ? [ev.thief] : []);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i]) out.push(thiefSlotSnapshot(ev, list[i], now));
  }
  return out;
}

// Cópia serializável do cronograma da nevasca (objeto simples; normal tem
// um evento em `events[]`, difícil tem a lista aleatória inteira).
function labPlanCopy(s) {
  const copyEvent = (e) => ({
    arriveAt: Number(e.arriveAt) || 0, startAt: Number(e.startAt) || 0, darkAt: Number(e.darkAt) || 0,
    restoreAt: Number(e.restoreAt) || 0, endAt: Number(e.endAt) || 0,
    doorMs: Number(e.doorMs) || 0, blackoutMs: Number(e.blackoutMs) || 0, restoreMs: Number(e.restoreMs) || 0,
  });
  const list = Array.isArray(s.events) && s.events.length ? s.events : [s];
  const out = copyEvent(s);
  out.hard = !!s.hard;
  out.events = list.map(copyEvent);
  return out;
}

// Nevasca no Laboratório (`lab-blizzard`): estado contínuo do evento no
// instante `now` (null nos mapas sem o evento). `plan` repete o cronograma
// para o cliente acompanhar as rampas entre snapshots com RULES.labStateAt;
// `arriveIn`/`startsIn`/`darkIn`/`restoreIn`/`endIn` são contagens locais do
// evento atual/próximo (0 depois de passar ou quando o evento acabou).
function labSnapshot(ev, now) {
  if (!ev || ev.kind !== 'lab-blizzard') return null;
  const s = ev.plan;
  if (!s || typeof s !== 'object' || !Number.isFinite(s.startAt)) return null;
  const t = Math.max(0, now - ev.startedAt);
  const st = RULES.labStateAt(s, t);
  const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
  const done = st.phase === 'done';
  const rem = (at) => (!done && t < at ? Math.max(0, Math.round(at - t)) : 0);
  return {
    phase: st.phase,
    darkness: r3(st.darkness),
    doorOpen: r3(st.doorOpen),
    blizzard: r3(st.blizzard),
    arriving: r3(st.arriving || 0),
    visibilityTiles: RULES.LAB_VISIBILITY_TILES,
    hard: !!s.hard,
    eventIndex: st.eventIndex || 0,
    eventCount: st.eventCount || 1,
    arriveIn: rem(Number(st.arriveAt) || 0),
    startsIn: rem(Number(st.startAt) || 0),
    darkIn: rem(Number(st.darkAt) || 0),
    restoreIn: rem(Number(st.restoreAt) || 0),
    endIn: rem(Number(st.endAt) || 0),
    plan: labPlanCopy(s),
  };
}

function arenaEventInfo(room, now) {
  const ev = room.events;
  if (!ev) return null;
  const sched = ev.schedule;
  const b = ev.bounds;
  const spec = ev.spec || {};
  const preview = !ev.shrinkDone ? peekNextShrink(room) : null;
  // `strikes` é só do Raio (voltaic-gem): nos mapas sem o Raio (inclusive
  // Campos Gramados, cujo ev.plan guarda as rajadas da Rajada de Vento)
  // fica zerado.
  const bolt = ev.kind === 'voltaic-gem';
  const pending = Array.isArray(ev.pending) ? ev.pending : [];
  const warnMs = bolt ? RULES.BOLT_WARN_MS : 0;
  const pendingInfo = bolt ? pending.map((s) => ({
    x: s.x,
    y: s.y,
    in: Math.max(0, s.at - now),
    potency: s.potency,
    warnMs,
  })) : [];
  const plan = bolt && Array.isArray(ev.plan) ? ev.plan : [];
  const nextAt = !bolt
    ? null
    : pending.length
      ? pending[0].at
      : ev.idx < plan.length
        ? ev.startedAt + plan[ev.idx].at
        : null;
  return {
    // Evento primário (compatibilidade) + lista de eventos do mapa; cada
    // estado (gust/thief) é independente e pode estar ativo ao mesmo tempo.
    kind: ev.kind || null,
    name: spec.name || null,
    difficulty: ev.difficulty || 'normal',
    kinds: Array.isArray(ev.kinds) ? ev.kinds.slice() : [],
    events: Array.isArray(ev.specs) ? ev.specs.map((s) => ({ kind: s.kind, name: s.name })) : [],
    shrinking: !!ev.shrinking,
    done: !!ev.shrinkDone,
    shrinkIn: !ev.shrinkDone && ev.nextShrinkAt != null ? Math.max(0, ev.nextShrinkAt - now) : null,
    ringIndex: ev.shrinkIdx,
    ringCount: sched.shrinkTimes.length,
    w: Math.max(0, b.r - b.l + 1),
    h: Math.max(0, b.b - b.t + 1),
    targetW: RULES.SHRINK_W,
    targetH: RULES.SHRINK_H,
    bounds: { l: b.l, r: b.r, t: b.t, b: b.b },
    nextSides: preview ? preview.sides : null,
    shrinkPreviewMs: sched.shrinkPreviewMs,
    blinkMs: sched.shrinkBlinkMs,
    limitMs: sched.limitMs,
    limitIn: Math.max(0, ev.limitAt - now),
    elapsedMs: Math.max(0, now - ev.startedAt),
    strikes: {
      placed: bolt ? (ev.placed || 0) : 0,
      total: bolt ? plan.length : 0,
      pending: pendingInfo,
      nextIn: bolt && nextAt != null ? Math.max(0, nextAt - now) : null,
      marking: pendingInfo.length > 0,
      warnMs,
    },
    // Rajada de Vento (null quando o mapa não declara `meadow-gust`): rajada
    // ativa, próxima rajada, força/direção e contagem (para HUD e MapFx).
    gust: gustSnapshot(ev, now),
    // Borboleta Ladra (null quando o mapa não declara `borboleta-ladra`):
    // borboleta ativa, fase, posição/rotação/trajeto, alvo, bomba roubada e
    // inventário. Em Campos Gramados `gust` e `thief` vêm ambos preenchidos.
    // `thieves` traz o snapshot de todos os slots (uma borboleta por lane).
    thief: thiefSnapshot(ev, now),
    thieves: thiefSnapshots(ev, now),
    // Nevasca no Laboratório (null quando o mapa não declara `lab-blizzard`):
    // fase, escuridão/porta/nevasca (0..1), raio de visão em casas e contagens.
    lab: labSnapshot(ev, now),
  };
}

module.exports = {
  thiefItemLane,
  gustSpeedAt,
  gustSnapshot,
  thiefSlotSnapshot,
  thiefSnapshot,
  thiefSnapshots,
  labSnapshot,
  arenaEventInfo,
};
