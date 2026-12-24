'use strict';

const { WebSocketServer } = require('ws');
const config = require('./config');
const { deriveScoreboard } = require('./scoring');

/**
 * WebSocket hub.
 * - One room per match: room = Map<socket, { lastSeq }>
 * - On connect with ?since=N, replays every ball with seq > N in order to that socket,
 *   then attaches it to live broadcasts.
 */
function createHub({ store }) {
  const rooms = new Map(); // matchId -> Set<WebSocket>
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
      if (ws.readyState === 1) ws.send(payload);
    }
  }

  function connections(matchId) {
    const set = rooms.get(matchId);
    return set ? set.size : 0;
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

        // Replay missed balls BEFORE registering for live broadcasts.
        if (since !== null && Number.isFinite(since) && since >= 0) {
          const all = store.getBallsSince(matchId, since, config.replayLimit + 1);
          const truncated = all.length > config.replayLimit;
          const missed = truncated ? all.slice(-config.replayLimit) : all;
          if (truncated && missed.length) {
            send(ws, { type: 'replay_truncated', from: missed[0].seq });
          }
          const allBalls = store.getBalls(matchId);
          for (const ball of missed) {
            const score = deriveScoreboard(
              allBalls.filter((b) => b.innings === ball.innings && b.seq <= ball.seq)
            );
            send(ws, { type: 'ball', seq: ball.seq, ball, score });
          }
        }

        room(matchId).add(ws);
        send(ws, { type: 'connected', matchId, connections: connections(matchId) });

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
