'use strict';

/**
 * Ball simulator: drives the always-live `demo` match.
 * Emits at least one ball every SIMULATOR_INTERVAL_MS (<= 3000 ms), forever.
 */
function createSimulator({ matchService, store, config }) {
  const BATSMEN = ['Rohit', 'Gill', 'Kohli', 'Surya', 'Pant', 'Hardik', 'Jadeja'];
  const BOWLERS = ['Starc', 'Cummins', 'Hazlewood', 'Zampa', 'Maxwell', 'Green'];
  let timer = null;
  let running = false;
  let index = 0;

  function pickBatsman(n) {
    return BATSMEN[n % BATSMEN.length];
  }
  function pickBowler(over) {
    return BOWLERS[Math.floor(over / 2) % BOWLERS.length];
  }

  /** Deterministic-ish pseudo random from seq so tests are reproducible. */
  function rand(seq, salt) {
    const x = Math.sin(seq * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function generate(seq) {
    const r = rand(seq, 1);
    const wicketChance = seq < 6 ? 0.04 : 0.07;
    // Weighted outcomes
    if (r < wicketChance) {
      return { runs: 0, extras: 0, extraType: null, wicket: true, wicketType: rand(seq, 2) < 0.5 ? 'caught' : 'bowled' };
    }
    if (r < wicketChance + 0.03) {
      return { runs: 0, extras: 1, extraType: 'wide', wicket: false };
    }
    if (r < wicketChance + 0.05) {
      return { runs: 0, extras: 1, extraType: 'noball', wicket: false };
    }
    const a = rand(seq, 3);
    if (a < 0.42) return { runs: 0, extras: 0, extraType: null, wicket: false };
    if (a < 0.72) return { runs: 1, extras: 0, extraType: null, wicket: false };
    if (a < 0.83) return { runs: 2, extras: 0, extraType: null, wicket: false };
    if (a < 0.89) return { runs: 3, extras: 0, extraType: null, wicket: false };
    if (a < 0.95) return { runs: 4, extras: 0, extraType: null, wicket: false };
    return { runs: 6, extras: 0, extraType: null, wicket: false };
  }

  async function tick(count = 1) {
    const matchId = config.simulatorMatchId;
    const match = store.getMatch(matchId);
    if (!match) return [];
    const results = [];
    for (let i = 0; i < count; i++) {
      const seq = store.getMatch(matchId).last_seq + 1;
      const slot = matchService.nextSlot(store.getMatch(matchId));
      const outcome = generate(seq);
      const over = slot.over;
      const res = await matchService.appendBall(matchId, {
        batsman: pickBatsman(seq),
        bowler: pickBowler(over),
        ...outcome,
        ...slot,
      });
      results.push(res);
    }
    index += count;
    return results;
  }

  function start() {
    if (running || !config.simulatorEnabled) return;
    running = true;
    timer = setInterval(() => {
      tick(1).catch((err) => console.error('[simulator]', err.message));
    }, config.simulatorIntervalMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    running = false;
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, tick, isRunning: () => running };
}

module.exports = { createSimulator };
