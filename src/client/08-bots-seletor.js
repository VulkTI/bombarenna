  // =========================================================================
  // Bots: escolher a vaga livre e a dificuldade (Fácil / Médio / Difícil)
  // =========================================================================
  const BotPick = { slot: null, botId: null };

  function firstFreeSlot(room) {
    if (!room) return -1;
    const used = new Set((room.players || []).map((p) => p.slot));
    for (let s = 0; s < 4; s++) if (!used.has(s)) return s;
    return -1;
  }

  // v1.4.2.6: o modal serve para colocar um bot numa vaga livre e também para
  // trocar a dificuldade de um bot existente clicando no ícone dele no card.
  function setBotModalMode(editing, currentLevel) {
    document.querySelectorAll('#botPicks .bot-pick').forEach((btn) => {
      const lv = btn.getAttribute('data-bot-level');
      const isCurrent = editing && lv === currentLevel;
      btn.classList.toggle('active', isCurrent);
      btn.setAttribute('aria-pressed', editing ? (isCurrent ? 'true' : 'false') : 'false');
      const cta = btn.querySelector('.bot-pick-cta');
      if (cta) cta.textContent = editing ? (isCurrent ? 'Dificuldade atual' : 'Trocar para esta') : 'Colocar na vaga';
    });
  }

  function openBotModal(slot) {
    const room = S.room;
    if (!room || room.phase !== 'lobby' || !S.you || room.hostId !== S.you.id) return;
    const wanted = Number.isInteger(slot) ? slot : firstFreeSlot(room);
    if (wanted < 0 || wanted > 3) return;
    if ((room.players || []).some((p) => p.slot === wanted)) return;
    BotPick.slot = wanted;
    BotPick.botId = null;
    if ($('botEyebrow')) $('botEyebrow').textContent = `VAGA ${wanted + 1} DE 4 · VAGA LIVRE`;
    if ($('botTitle')) $('botTitle').textContent = 'Escolha o bot';
    setBotModalMode(false, null);
    const modal = $('botModal');
    if (modal) modal.classList.remove('hidden');
  }

  function openBotEditModal(id) {
    const room = S.room;
    if (!room || room.phase !== 'lobby' || !S.you || S.spectator) return;
    const bot = (room.players || []).find((p) => p.id === String(id) && p.isBot);
    if (!bot) return;
    const cur = BOT_LEVELS[bot.botLevel] ? bot.botLevel : 'medium';
    BotPick.slot = null;
    BotPick.botId = bot.id;
    if ($('botEyebrow')) $('botEyebrow').textContent = `VAGA ${bot.slot + 1} DE 4 · BOT ${botLevelInfo(cur).label.toUpperCase()}`;
    if ($('botTitle')) $('botTitle').textContent = `Dificuldade de ${bot.name}`;
    setBotModalMode(true, cur);
    const modal = $('botModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeBotModal() {
    BotPick.slot = null;
    BotPick.botId = null;
    if ($('botModal')) $('botModal').classList.add('hidden');
  }

  function pickBotLevel(level) {
    const lv = BOT_LEVELS[level] ? level : 'medium';
    const slot = BotPick.slot;
    const botId = BotPick.botId;
    soundUnlock();
    Sound.selBot(lv);
    closeBotModal();
    if (botId) {
      sendMsg({ t: 'setBotLevel', id: botId, difficulty: lv });
      return;
    }
    if (slot == null) return;
    sendMsg({ t: 'addBot', slot, difficulty: lv });
  }

