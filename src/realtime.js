'use strict';

const { WebSocketServer } = require('ws');
const config = require('./config');
const { deriveScoreboard } = require('./scoring');

const MAX_PENDING_BYTES = 1024 * 1024;

function advanceScore(scores, ball) {
  const score = scores.get(ball.innings) || deriveScoreboard([]);
  const delta = deriveScoreboard([ball]);
  for (const key of ['runs', 'extras', 'wickets', 'legalBalls', 'fours', 'sixes']) score[key] += delta[key];
  score.overs = Math.floor(score.legalBalls / 6);
  score.overText = `${score.overs}.${score.legalBalls % 6}`;
  score.runRate = score.legalBalls ? +(score.runs / (score.legalBalls / 6)).toFixed(2) : 0;
  scores.set(ball.innings, score);
  return score;
}

function createHub({ store }) {
  const rooms = new Map(); // matchId -> Set<WebSocket>
  const replaying = new WeakMap();
  let wss = null;

  function room(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function send(ws, message) {
    if (ws.readyState === 1) ws.send(JSON.stringify(message));
  }

  function publish(matchId, message) {
    const set = rooms.get(matchId);
    if (!set) return;
    const payload = JSON.stringify(message);
    for (const ws of set) {
      if (ws.readyState !== 1) continue;
      const pending = replaying.get(ws);
      if (!pending) {
        if (ws.bufferedAmount > MAX_PENDING_BYTES) ws.terminate();
        else ws.send(payload);
        continue;
      }
      pending.bytes += Buffer.byteLength(payload);
      if (pending.bytes > MAX_PENDING_BYTES) {
        ws.terminate();
        continue;
      }
      if (message.type === 'match_reset') pending.reset = true;
      pending.events.push(payload);
    }
  }

  function connections(matchId) {
    const set = rooms.get(matchId);
    return set ? set.size : 0;
  }

  async function connect(ws, matchId, since) {
    room(matchId).add(ws);
    const pending = { events: [], bytes: 0, reset: false };
    if (Number.isFinite(since) && since >= 0) {
      replaying.set(ws, pending);
      const { boundary, through } = store.ballRange(matchId);
      if (boundary > 0 && since <= boundary) send(ws, { type: 'match_reset', seq: boundary });
      const cursor = Math.max(since, boundary);
      const scores = cursor > boundary && cursor < through ? store.scorePrefix(matchId, cursor) : new Map();
      try {
        for await (const page of store.ballPages(matchId, cursor, through, config.replayLimit)) {
          if (ws.readyState !== 1 || pending.reset) break;
          // Wait for the final frame to flush before loading another page.
          await new Promise((resolve, reject) => {
            const flushed = (err) => err ? reject(err) : resolve();
            for (const ball of page) {
              const score = advanceScore(scores, ball);
              const frame = JSON.stringify({ type: 'ball', seq: ball.seq, ball, score });
              ws.send(frame, ball === page.at(-1) ? flushed : undefined);
            }
          });
          if (ws.readyState !== 1 || pending.reset) break;
        }
      } catch (err) {
        if (!pending.reset) throw err;
      }
      replaying.delete(ws);
    }
    if (ws.readyState !== 1) return;
    send(ws, { type: 'connected', matchId, connections: connections(matchId) });
    for (const event of pending.events) ws.send(event);
  }

  function attach(server) {
    wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const matchId = url.searchParams.get('matchId') || 'demo';
      const sinceRaw = url.searchParams.get('since');
      const since = sinceRaw === null || sinceRaw === '' ? null : parseInt(sinceRaw, 10);

      wss.handleUpgrade(req, socket, head, (ws) => {
        if (!store.getMatch(matchId)) {
          send(ws, { type: 'error', message: 'Unknown match' });
          ws.close(1008, 'Unknown match');
          return;
        }

        connect(ws, matchId, since).catch(() => ws.terminate());

        ws.on('message', (data) => {
          try {
            const msg = JSON.parse(data.toString());
            if (msg.type === 'ping') send(ws, { type: 'pong' });
          } catch {
            /* ignore malformed */
          }
        });
        ws.on('close', () => {
          const set = rooms.get(matchId);
          if (set) {
            set.delete(ws);
            if (set.size === 0) rooms.delete(matchId);
          }
        });
        ws.on('error', () => {
          const set = rooms.get(matchId);
          if (set) set.delete(ws);
        });
      });
    });
    return wss;
  }

  function close() {
    if (wss) wss.close();
    for (const set of rooms.values()) for (const ws of set) ws.terminate();
    rooms.clear();
  }

  return { attach, publish, connections, close };
}

module.exports = { createHub };
