  // =========================================================================
  // Som (WebAudio) — integração com a partida e desbloqueio
  // soundUnlock, syncMatchAudio e helpers de áudio da partida.
  // =========================================================================
  function soundUnlock() {
    Sound.unlock();
  }

  // Mantém a trilha de acordo com a fase da partida: música só durante a
  // partida (jogando ou entre rodadas) e para quando alguém vence; no fim do
  // jogo o campeão ouve jogo_vitoria uma única vez (sem loop).
  function syncMatchAudio(snap) {
    if (!snap) {
      Sound.stopAll(0);
      return;
    }
    const inGame = S.screen === 'game';
    if (inGame && (snap.phase === 'playing' || snap.phase === 'roundEnd')) {
      // Nova partida (inclusive quando o anfitrião reinicia logo após o
      // fim de jogo): corta vitória/derrota e começa a trilha do zero.
      Sound.stopVictory(0);
      Sound.stopDefeat(0);
      Sound.startMusic();
    } else {
      Sound.stopMusic();
      if (!(inGame && snap.phase === 'matchEnd')) Sound.stopDefeat();
    }
    if (inGame && snap.phase === 'matchEnd') {
      const won = !!(S.you && snap.championId && snap.championId === S.you.id);
      if (won) Sound.startVictory();
      else Sound.stopVictory();
    } else {
      Sound.stopVictory();
    }
  }
