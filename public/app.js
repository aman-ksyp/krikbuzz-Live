const state = {
  matchId: 'demo',
  token: localStorage.getItem('kb_token') || null,
  user: JSON.parse(localStorage.getItem('kb_user') || 'null'),
  lastSeq: 0,
  seen: new Set(),
  balls: [],
  score: null,
  ws: null,
  reconnectDelay: 500,
  fullHistoryPending: false,
  pred: null,
  chatCount: 0,
  chatSeen: new Set(),
  match: null,
  summary: null,
};

const $ = (id) => document.getElementById(id);

/* ---------- API ---------- */
async function api(path, { method = 'GET', body, auth = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth && state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- Auth UI ---------- */
function renderAuth() {
  const btn = $('auth-btn');
  if (state.user) {
    btn.textContent = `${state.user.name} · Sign out`;
  } else {
    btn.textContent = 'Sign in';
  }
}

function persistAuth() {
  if (state.token) localStorage.setItem('kb_token', state.token);
  else localStorage.removeItem('kb_token');
  if (state.user) localStorage.setItem('kb_user', JSON.stringify(state.user));
  else localStorage.removeItem('kb_user');
  renderAuth();
}

let authMode = 'login';
function openAuth(mode = 'login') {
  authMode = mode;
  $('auth-title').textContent = mode === 'login' ? 'Sign in' : 'Create account';
  $('field-name').hidden = mode === 'login';
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-signup').classList.toggle('active', mode === 'signup');
  $('tab-login').setAttribute('aria-selected', String(mode === 'login'));
  $('tab-signup').setAttribute('aria-selected', String(mode === 'signup'));
  $('auth-error').textContent = '';
  $('auth-dialog').showModal();
  $('auth-email').focus();
}

$('auth-btn').addEventListener('click', () => {
  if (state.user) {
    state.token = null;
    state.user = null;
    persistAuth();
    updatePredictionUI();
  } else {
    openAuth('login');
  }
});
$('auth-cancel').addEventListener('click', () => $('auth-dialog').close());
$('tab-login').addEventListener('click', () => openAuth('login'));
$('tab-signup').addEventListener('click', () => openAuth('signup'));

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('auth-error').textContent = '';
  const email = $('auth-email').value.trim();
  const password = $('auth-password').value;
  const name = $('auth-name').value.trim();
  try {
    const path = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    const body = authMode === 'login' ? { email, password } : { email, password, name };
    const data = await api(path, { method: 'POST', body });
    state.token = data.token;
    state.user = data.user;
    persistAuth();
    $('auth-dialog').close();
    $('auth-password').value = '';
    await loadPredictionState();
  } catch (err) {
    $('auth-error').textContent = err.message;
  }
});

/* ---------- Scoreboard / feed ---------- */
function ballLabel(b) {
  if (b.wicket) return { text: 'W', cls: 'w' };
  if (b.extraType === 'wide') return { text: `wd${b.extras > 1 ? b.extras : ''}`, cls: 'ex' };
  if (b.extraType === 'noball') return { text: `nb${b.runs + b.extras}`, cls: 'ex' };
  if (b.runs === 4) return { text: '4', cls: 'r4' };
  if (b.runs === 6) return { text: '6', cls: 'r6' };
  return { text: String(b.runs), cls: '' };
}

function describeBall(b) {
  if (b.wicket) return `WICKET! ${b.batsman} out${b.wicketType ? ` (${b.wicketType})` : ''} — ${b.bowler}`;
  if (b.extraType === 'wide') return `Wide, ${b.extras} run${b.extras === 1 ? '' : 's'} — ${b.bowler}`;
  if (b.extraType === 'noball') return `No ball, ${b.runs + b.extras} off the bat — ${b.batsman}`;
  if (b.runs === 6) return `SIX! ${b.batsman} off ${b.bowler}`;
  if (b.runs === 4) return `FOUR! ${b.batsman} off ${b.bowler}`;
  if (b.runs === 0) return `Dot ball — ${b.batsman} vs ${b.bowler}`;
  return `${b.batsman} ${b.runs} run${b.runs === 1 ? '' : 's'} off ${b.bowler}`;
}

function renderScore() {
  if (!state.score) return;
  const s = state.score;
  $('score-loading').hidden = true;
  $('score-body').hidden = false;
  $('score-runs').textContent = `${s.runs}/${s.wickets}`;
  $('score-overs').textContent = `${s.overText} ov`;
  $('score-rr').textContent = `Run rate ${s.runRate}`;
  const last = state.balls[state.balls.length - 1];
  $('score-last').textContent = last ? `Last: ${describeBall(last)}` : '';

  const strip = $('ball-strip');
  strip.innerHTML = '';
  for (const b of state.balls.slice(-12)) {
    const { text, cls } = ballLabel(b);
    const pill = document.createElement('span');
    pill.className = `ball-pill ${cls}`;
    pill.textContent = text;
    pill.title = `seq ${b.seq}: ${describeBall(b)}`;
    strip.appendChild(pill);
  }
}

function renderFeed() {
  $('feed-count').textContent = `${state.balls.length} ball${state.balls.length === 1 ? '' : 's'}`;
  $('feed-empty').hidden = state.balls.length > 0;
  const list = $('feed-list');
  if (!state.balls.length) {
    list.innerHTML = '';
    return;
  }
  // Render newest first.
  const frag = document.createDocumentFragment();
  for (const b of [...state.balls].reverse().slice(0, 60)) {
    const li = document.createElement('li');
    li.className = 'feed-item';
    if (b.seq === state.lastSeq) li.classList.add('new');
    const seq = document.createElement('span');
    seq.className = 'feed-seq';
    seq.textContent = `#${b.seq}`;
    const body = document.createElement('div');
    const text = document.createElement('div');
    text.className = 'feed-text';
    text.textContent = b.commentary || describeBall(b);
    const meta = document.createElement('div');
    meta.className = 'feed-meta';
    meta.textContent = `Over ${b.over + 1}.${b.ballInOver} · ${b.batsman} vs ${b.bowler}`;
    body.append(text, meta);
    li.append(seq, body);
    frag.appendChild(li);
  }
  list.innerHTML = '';
  list.appendChild(frag);
}

function addBall(ball, score) {
  if (!ball || typeof ball.seq !== 'number') return;
  if (state.seen.has(ball.seq)) return;
  state.seen.add(ball.seq);
  state.balls.push(ball);
  state.balls.sort((a, b) => a.seq - b.seq);
  if (ball.seq > state.lastSeq) state.lastSeq = ball.seq;
  if (score) state.score = score;
  else restoreScoreFromBalls();
  renderScore();
  renderFeed();
  if (ball.legal && ball.ballInOver >= 6) loadLeaderboard();
  // The open prediction target advances on the next over's first ball, so refresh
  // the prediction panel on every delivery instead of only at over boundaries.
  loadPredictionState();
}

/* Local scoreboard fallback if the server didn't attach one (replay path). */
function restoreScoreFromBalls() {
  let runs = 0, wickets = 0, legalBalls = 0, fours = 0, sixes = 0, extras = 0;
  let latestInnings = 1;
  for (const b of state.balls) {
    const inn = b.innings || 1;
    if (inn > latestInnings) latestInnings = inn;
  }
  for (const b of state.balls) {
    if ((b.innings || 1) !== latestInnings) continue;
    runs += (b.runs || 0) + (b.extras || 0);
    extras += b.extras || 0;
    if (b.wicket) wickets += 1;
    if (b.runs === 4) fours += 1;
    if (b.runs === 6) sixes += 1;
    if (b.legal) legalBalls += 1;
  }
  state.score = {
    runs,
    wickets,
    legalBalls,
    fours,
    sixes,
    extras,
    overs: Math.floor(legalBalls / 6),
    overText: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls > 0 ? +(runs / (legalBalls / 6)).toFixed(2) : 0,
  };
}

/* ---------- AI innings summary ---------- */
function renderSummary() {
  const card = $('innings-summary-card');
  const list = $('summary-highlights');
  const meta = $('summary-meta');
  if (!card || !list || !meta) return;
  const s = state.summary;
  if (!s || !Array.isArray(s.highlights) || !s.highlights.length) {
    card.hidden = true;
    list.innerHTML = '';
    meta.textContent = '';
    return;
  }
  const score = s.score || {};
  meta.textContent = `Innings ${s.innings} · ${score.runs ?? 0}/${score.wickets ?? 0} in ${score.overText ?? '0.0'} ov`;
  list.innerHTML = '';
  for (const h of s.highlights.slice(0, 3)) {
    const li = document.createElement('li');
    li.textContent = h;
    list.appendChild(li);
  }
  card.hidden = false;
}

/* ---------- WebSocket ---------- */
function setConn(stateName, label) {
  const dot = $('conn-dot');
  dot.className = `conn-dot ${stateName}`;
  dot.textContent = '●';
  dot.title = label;
}

function connectWs() {
  if (state.ws && (state.ws.readyState === 0 || state.ws.readyState === 1)) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/ws?matchId=${encodeURIComponent(state.matchId)}&since=${state.lastSeq}`;
  setConn('', 'Connecting…');
  const ws = new WebSocket(url);
  state.ws = ws;
  let updatesDuringRefresh;
  function refresh(full) {
    if (full) state.fullHistoryPending = true;
    const updates = new Map();
    updatesDuringRefresh = updates;
    refreshHistory(ws, full, updates).finally(() => {
      if (updatesDuringRefresh === updates) updatesDuringRefresh = null;
    });
  }

  ws.onopen = () => {
    state.reconnectDelay = 500;
    setConn('online', 'Live');
    loadChat();
  };
  ws.onmessage = (ev) => {
    if (state.ws !== ws) return;
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === 'ball') {
      addBall(msg.ball, msg.score);
    } else if (msg.type === 'commentary_update') {
      if (typeof msg.commentary !== 'string' || !msg.commentary.trim()) return;
      updatesDuringRefresh?.set(msg.seq, msg.commentary);
      const ball = state.balls.find((b) => b.seq === msg.seq);
      if (ball) {
        ball.commentary = msg.commentary;
        renderFeed();
      }
    } else if (msg.type === 'connected') {
      setConn('online', `Live · ${msg.connections} watching`);
      if (state.fullHistoryPending || state.balls.length) refresh(state.fullHistoryPending);
    } else if (msg.type === 'replay_truncated') {
      state.fullHistoryPending = true;
    } else if (msg.type === 'match_reset') {
      // A fresh innings cycle started: drop stale local balls and resume from the reset seq.
      state.balls = [];
      state.seen.clear();
      state.lastSeq = typeof msg.seq === 'number' ? msg.seq : 0;
      restoreScoreFromBalls();
      renderScore();
      state.summary = null;
      renderSummary();
      renderFeed();
      refresh(true);
      refreshCyclePanels();
    } else if (msg.type === 'innings_end') {
      // Next innings started; ignore the over-end half we already synced via ball replay.
      loadPredictionState();
    } else if (msg.type === 'innings_summary') {
      state.summary = msg;
      renderSummary();
    } else if (msg.type === 'chat') {
      appendChatItem(msg.message);
    } else if (msg.type === 'match_end') {
      loadPredictionState();
      loadLeaderboard();
    }
  };
  ws.onclose = () => {
    if (state.ws !== ws) return;
    setConn('offline', 'Reconnecting…');
    state.ws = null;
    const delay = state.reconnectDelay;
    state.reconnectDelay = Math.min(delay * 2, 8000);
    setTimeout(connectWs, delay);
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch { /* ignore */ }
  };
}

async function refreshHistory(ws, full, updates) {
  const balls = state.balls;
  try {
    const data = await api(`/api/matches/${state.matchId}/balls?since=0&limit=5000`);
    if (state.ws !== ws || state.balls !== balls) return;
    // Ascending since=0 history is limited at the tail, unlike WebSocket replay.
    const list = data?.balls;
    if (!Array.isArray(list) || !list.length || list.some((b, i) =>
      !Number.isSafeInteger(b?.seq) || b.seq <= 0 || (i && b.seq <= list[i - 1].seq))) return;
    const cycleStart = list[0].seq;
    const newerCycle = balls.some((b) => b.seq < cycleStart);
    // Replay skips already seen sequences. Live text wins over an older HTTP snapshot.
    const history = new Map(list.map((b) => [b.seq, b]));
    if (full || newerCycle) {
      for (const b of balls) {
        if (b.seq >= cycleStart && !history.has(b.seq)) history.set(b.seq, b);
      }
      state.balls = [...history.values()].sort((a, b) => a.seq - b.seq);
      state.seen = new Set(state.balls.map((b) => b.seq));
      const latest = state.balls.at(-1).seq;
      if (!state.score || latest > state.lastSeq || (newerCycle && state.lastSeq < cycleStart)) {
        restoreScoreFromBalls();
      }
      state.lastSeq = Math.max(state.lastSeq, latest);
      renderScore();
    }
    if (newerCycle) {
      if (state.summary && (typeof state.summary.seq !== 'number' || state.summary.seq < cycleStart)) {
        state.summary = null;
        renderSummary();
      }
      refreshCyclePanels();
    }
    for (const b of state.balls) {
      const text = updates.get(b.seq) || history.get(b.seq)?.commentary;
      if (text) b.commentary = text;
    }
    renderFeed();
    // A capped history page can still leave a gap before the replayed tail.
    if (full && state.balls.every((b, i) => b.seq === cycleStart + i)) {
      state.fullHistoryPending = false;
    }
  } catch {
    /* Required full merges remain pending until a later connection succeeds. */
  }
}

function refreshCyclePanels() {
  state.pred = null;
  $('pred-over').textContent = '';
  $('pred-status').textContent = 'Refreshing predictions…';
  $('pred-msg').textContent = '';
  document.querySelectorAll('.bucket').forEach((button) => {
    button.disabled = true;
    button.classList.remove('selected');
  });
  $('lb-list').innerHTML = '';
  $('lb-empty').hidden = false;
  loadPredictionState();
  loadLeaderboard();
}

/* ---------- Predictions ---------- */
let predictionRequest = 0;
async function loadPredictionState() {
  const request = ++predictionRequest;
  try {
    const data = await api(`/api/matches/${state.matchId}/predictions/current`, { auth: !!state.token });
    if (request !== predictionRequest) return;
    state.pred = data;
    updatePredictionUI();
  } catch {
    /* non-fatal */
  }
}

function updatePredictionUI() {
  const pred = state.pred;
  const buttons = [...document.querySelectorAll('.bucket')];
  const msg = $('pred-msg');
  if (!pred) return;
  $('pred-over').textContent = `Over ${pred.over + 1} · innings ${pred.innings}`;
  const mine = pred.myPrediction;
  if (!state.user) {
    $('pred-status').textContent = 'Sign in to predict the next over.';
    buttons.forEach((b) => {
      b.disabled = true;
      b.classList.remove('selected');
    });
    msg.textContent = '';
    return;
  }
  if (mine) {
    $('pred-status').textContent = `You picked ${mine.bucket} for this over.`;
    buttons.forEach((b) => {
      b.disabled = true;
      b.classList.toggle('selected', b.dataset.bucket === mine.bucket);
    });
    msg.textContent = mine.scored ? `Scored: ${mine.points} pts` : 'Locked in. Good luck!';
    return;
  }
  if (!pred.open) {
    $('pred-status').textContent = 'Predictions are locked — this over has started.';
    buttons.forEach((b) => {
      b.disabled = true;
      b.classList.remove('selected');
    });
    msg.textContent = 'Wait for the next over to open.';
    return;
  }
  $('pred-status').textContent = 'How many runs will the next over produce?';
  buttons.forEach((b) => {
    b.disabled = false;
    b.classList.remove('selected');
  });
  msg.textContent = '';
}

document.querySelectorAll('.bucket').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (!state.token) {
      openAuth('login');
      return;
    }
    const pred = state.pred;
    if (!pred) return;
    const msg = $('pred-msg');
    msg.textContent = '';
    try {
      await api(`/api/matches/${state.matchId}/predictions`, {
        method: 'POST',
        auth: true,
        body: { innings: pred.innings, over: pred.over, bucket: btn.dataset.bucket },
      });
      msg.textContent = `Prediction saved: ${btn.dataset.bucket}`;
      await loadPredictionState();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
});

/* ---------- Leaderboard ---------- */
let leaderboardRequest = 0;
async function loadLeaderboard() {
  const request = ++leaderboardRequest;
  try {
    const data = await api(`/api/matches/${state.matchId}/leaderboard`);
    if (request !== leaderboardRequest) return;
    const list = $('lb-list');
    const items = data.leaderboard || [];
    $('lb-empty').hidden = items.length > 0;
    list.innerHTML = '';
    items.slice(0, 10).forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'lb-item';
      const rank = document.createElement('span');
      rank.className = 'lb-rank';
      rank.textContent = `#${i + 1}`;
      const name = document.createElement('span');
      name.textContent = row.name;
      const pts = document.createElement('span');
      pts.className = 'lb-pts';
      pts.textContent = `${row.points} pts`;
      li.append(rank, name, pts);
      list.appendChild(li);
    });
  } catch {
    /* non-fatal */
  }
}

/* ---------- Chat ---------- */
let chatDuringLoad;
async function loadChat() {
  const ws = state.ws;
  const pending = new Map();
  chatDuringLoad = pending;
  try {
    const data = await api(`/api/matches/${state.matchId}/chat?limit=50`);
    if (ws !== state.ws || chatDuringLoad !== pending || !Array.isArray(data?.messages)) return;
    // The history snapshot can predate a WebSocket delivery or the sender's POST response.
    for (const m of data.messages) pending.set(m.id, m);
    chatDuringLoad = null;
    $('chat-list').innerHTML = '';
    state.chatSeen.clear();
    $('chat-empty').hidden = pending.size > 0;
    for (const m of [...pending.values()].sort((a, b) => a.id - b.id)) appendChatItem(m);
  } catch {
    /* Keep the current chat if history is unavailable. */
  } finally {
    if (chatDuringLoad === pending) chatDuringLoad = null;
  }
}

function appendChatItem(m) {
  if (!m || (m.id != null && state.chatSeen.has(m.id))) return;
  if (m.id != null) {
    state.chatSeen.add(m.id);
    chatDuringLoad?.set(m.id, m);
  }
  const list = $('chat-list');
  $('chat-empty').hidden = true;
  const li = document.createElement('li');
  li.className = 'chat-item';
  const user = document.createElement('span');
  user.className = 'chat-user';
  user.textContent = m.userName;
  const text = document.createElement('span');
  text.textContent = m.text;
  li.append(user, text);
  list.appendChild(li);
  list.scrollTop = list.scrollHeight;
}

$('chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('chat-input');
  const errEl = $('chat-error');
  errEl.textContent = '';
  const text = input.value.trim();
  if (!text) return;
  if (!state.token) {
    openAuth('login');
    return;
  }
  const btn = e.currentTarget.querySelector('button');
  btn.disabled = true;
  try {
    const data = await api(`/api/matches/${state.matchId}/chat`, {
      method: 'POST',
      auth: true,
      body: { text },
    });
    input.value = '';
    appendChatItem(data.message);
  } catch (err) {
    if (err.status === 422) errEl.textContent = 'Blocked by moderation: keep it friendly.';
    else if (err.status === 429) errEl.textContent = 'Slow down — max 5 messages per 10 seconds.';
    else errEl.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

/* ---------- Ask the match ---------- */
async function ask(question) {
  const q = question.trim();
  if (!q) return;
  $('ask-loading').hidden = false;
  $('ask-answer').textContent = '';
  $('ask-answer').classList.remove('refused');
  try {
    const data = await api(`/api/matches/${state.matchId}/ask`, {
      method: 'POST',
      auth: !!state.token,
      body: { question: q },
    });
    $('ask-answer').textContent = data.answer;
    if (!data.grounded) $('ask-answer').classList.add('refused');
  } catch (err) {
    $('ask-answer').textContent = err.message;
  } finally {
    $('ask-loading').hidden = true;
  }
}

$('ask-form').addEventListener('submit', (e) => {
  e.preventDefault();
  ask($('ask-input').value);
  $('ask-input').value = '';
});
document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => ask(chip.dataset.q));
});

/* ---------- Boot ---------- */
async function boot() {
  renderAuth();
  try {
    const data = await api('/api/matches');
    const match = data.matches.find((m) => m.id === state.matchId) || data.matches[0];
    if (match) {
      state.matchId = match.id;
      state.match = match;
      $('match-title').textContent = match.title;
      state.score = match.scoreboard;
      renderScore();
    }
  } catch (err) {
    $('score-loading').hidden = true;
    const errEl = $('score-error');
    errEl.hidden = false;
    errEl.textContent = `Could not load match: ${err.message}`;
  }

  // Initial history, then live socket (reconnect replays only what we missed).
  try {
    const data = await api(`/api/matches/${state.matchId}/balls?since=0&limit=2000`);
    state.balls = data.balls;
    state.seen = new Set(state.balls.map((b) => b.seq));
    state.lastSeq = state.balls.length ? state.balls[state.balls.length - 1].seq : 0;
    restoreScoreFromBalls();
    renderScore();
    renderFeed();
  } catch {
    $('feed-empty').textContent = 'Could not load balls. Retrying on reconnect…';
  }

  await Promise.all([loadChat(), loadLeaderboard(), loadPredictionState()]);
  connectWs();

  // Poll leaderboard lightly as a fallback to WS events.
  setInterval(loadLeaderboard, 15000);
}

boot();

// Expose a tiny hook for manual QA / tests.
window.__krikbuzz = { state, api };
