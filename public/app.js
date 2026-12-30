const MAX_FEED_BALLS = 200;
const MAX_SEEN_SEQS = MAX_FEED_BALLS * 2;
const MAX_CHAT_MESSAGES = 50;

const state = {
  matchId: 'demo',
  token: localStorage.getItem('kb_token') || null,
  user: JSON.parse(localStorage.getItem('kb_user') || 'null'),
  lastSeq: 0,
  seen: new Set(),
  seenOrder: [],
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
  reconnectTimer: null,
  connectionGeneration: 0,
  leaderboardTimer: null,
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
  if (!data) throw new Error('Incomplete server response');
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
  if (authMode !== mode) $('auth-form').reset();
  authMode = mode;
  const login = mode === 'login';
  $('demo-login').hidden = !login;
  $('auth-identifier').textContent = login ? 'Email or fan code' : 'Email';
  $('auth-email').type = login ? 'text' : 'email';
  $('auth-email').autocomplete = login ? 'username' : 'email';
  $('auth-password').autocomplete = login ? 'current-password' : 'new-password';
  $('auth-title').textContent = login ? 'Welcome back, fan.' : 'Join the fan club.';
  $('auth-kicker').textContent = login ? 'BACK IN THE STANDS' : 'YOUR DEBUT STARTS HERE';
  $('auth-description').textContent = login ? 'Your next great matchday starts here.' : 'A name, an account, a whole new matchday.';
  $('auth-submit-label').textContent = login ? "Let's play" : 'Create my fan account';
  $('auth-email').placeholder = login ? 'you@example.com or fan code' : 'you@example.com';
  $('auth-password').placeholder = login ? 'Your password' : 'Choose a password';
  $('auth-password-hint').hidden = login;
  $('auth-cancel').setAttribute('aria-label', login ? 'Close sign in' : 'Close sign up');
  $('field-name').hidden = mode === 'login';
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-signup').classList.toggle('active', mode === 'signup');
  $('tab-login').setAttribute('aria-pressed', String(login));
  $('tab-signup').setAttribute('aria-pressed', String(!login));
  $('auth-error').textContent = '';
  $('auth-dialog').showModal();
  $(login ? 'auth-email' : 'auth-name').focus();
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

$('fill-demo').addEventListener('click', () => {
  $('auth-email').value = $('demo-code').textContent;
  $('auth-password').value = $('demo-password').textContent;
  $('auth-error').textContent = '';
  $('auth-form').querySelector('[type="submit"]').focus();
});

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('auth-error').textContent = '';
  const identifier = $('auth-email').value.trim();
  const demo = authMode === 'login' && ['demo', 'test'].includes(identifier.toLowerCase());
  const email = demo ? 'test@krikbuzz.invalid' : identifier;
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
  $('score-error').hidden = true;
  $('score-retry').hidden = true;
  $('score-loading').hidden = true;
  $('score-body').hidden = false;
  $('score-runs').textContent = `${s.runs}/${s.wickets}`;
  $('score-overs').textContent = `${s.overText} ov`;
  $('score-rr').textContent = `Run rate ${s.runRate}`;
  const last = state.balls[state.balls.length - 1];
  $('score-last').textContent = last ? `Last: ${describeBall(last)}` : '';

  const strip = $('ball-strip');
  strip.innerHTML = '';
  const recent = state.balls.slice(-12).filter(b => b.innings === last.innings);
  const runs = recent.reduce((sum, b) => sum + deliveryRuns(b), 0);
  const wickets = recent.filter(b => b.wicket).length;
  $('recent-count').textContent = recent.length ? `Last ${recent.length} ${recent.length === 1 ? 'ball' : 'balls'}` : '';
  $('recent-total').textContent = recent.length
    ? `${runs} ${runs === 1 ? 'run' : 'runs'} · ${wickets} ${wickets === 1 ? 'wicket' : 'wickets'}`
    : 'Waiting for the first ball';
  for (const b of recent) {
    const { text, cls } = ballLabel(b);
    const pill = document.createElement('span');
    pill.className = `ball-pill ${cls} height-${Math.min(6, deliveryRuns(b))}`;
    pill.textContent = text;
    pill.title = `seq ${b.seq}: ${describeBall(b)}`;
    strip.appendChild(pill);
  }
}

function deliveryRuns(ball) {
  return (ball.runs || 0) + (ball.extras || 0);
}

let feedFilter = 'all';
const filters = document.querySelectorAll('[data-filter]');
for (const button of filters) {
  button.addEventListener('click', () => {
    feedFilter = button.dataset.filter;
    for (const option of filters) option.setAttribute('aria-pressed', String(option === button));
    if ($('feed-error').hidden && $('feed-loading').hidden) renderFeed();
    $('feed-list').scrollTop = 0;
  });
}

function filteredDeliveries(balls, filter) {
  if (filter === 'wickets') return balls.filter(b => b.wicket);
  if (filter === 'boundaries') return balls.filter(b => b.runs === 4 || b.runs === 6);
  return balls;
}

function renderFeed() {
  $('feed-error').hidden = true;
  $('feed-retry').hidden = true;
  const balls = filteredDeliveries(state.balls, feedFilter);
  $('feed-count').textContent = `${balls.length} ball${balls.length === 1 ? '' : 's'}`;
  $('feed-empty').hidden = balls.length > 0;
  $('feed-empty').textContent = state.balls.length ? `No ${feedFilter} in recent deliveries.` : 'No balls yet. Waiting for the first delivery…';
  const list = $('feed-list');
  if (!balls.length) {
    list.innerHTML = '';
    return;
  }
  // Render newest first.
  const frag = document.createDocumentFragment();
  for (const b of balls.slice(-60).reverse()) {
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
    const outcome = document.createElement('span');
    const label = ballLabel(b);
    outcome.className = `ball-pill ${label.cls}`;
    outcome.textContent = label.text;
    li.append(seq, outcome, body);
    frag.appendChild(li);
  }
  list.innerHTML = '';
  list.appendChild(frag);
}

function rememberSeq(seq) {
  if (state.seen.has(seq)) return;
  state.seen.add(seq);
  state.seenOrder.push(seq);
  while (state.seenOrder.length > MAX_SEEN_SEQS) state.seen.delete(state.seenOrder.shift());
}

function addBall(ball, score, replay = false) {
  if (!Number.isSafeInteger(ball?.seq) || ball.seq <= state.lastSeq) return;
  rememberSeq(ball.seq);
  const previous = state.balls.at(-1);
  state.balls.push(ball);
  if (state.balls.length > MAX_FEED_BALLS) state.balls.shift();
  state.lastSeq = ball.seq;
  if (score) state.score = score;
  else restoreScoreFromBalls([ball], previous && previous.innings === ball.innings ? state.score : null);
  if (replay) return;
  $('feed-empty').hidden = true;
  $('feed-error').hidden = true;
  $('feed-retry').hidden = true;
  renderScore();
  renderFeed();
  if (ball.legal && ball.ballInOver >= 6) loadLeaderboard();
  // The open prediction target advances on the next over's first ball, so refresh
  // the prediction panel on every delivery instead of only at over boundaries.
  loadPredictionState();
}

/* Local scoreboard fallback if the server didn't attach one (replay path). */
function scoreFromBalls(balls, prefix = null) {
  let { runs = 0, wickets = 0, legalBalls = 0, fours = 0, sixes = 0, extras = 0 } = prefix || {};
  const latestInnings = balls.at(-1)?.innings || 1;
  for (const b of balls) {
    if ((b.innings || 1) !== latestInnings) continue;
    runs += (b.runs || 0) + (b.extras || 0);
    extras += b.extras || 0;
    if (b.wicket) wickets += 1;
    if (b.runs === 4) fours += 1;
    if (b.runs === 6) sixes += 1;
    if (b.legal) legalBalls += 1;
  }
  return {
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

function restoreScoreFromBalls(balls = state.balls, prefix = null) {
  state.score = scoreFromBalls(balls, prefix);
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
  state.connectionGeneration += 1;
  let replaying = true;
  let replayed = false;
  let overEnded = false;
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
    if (state.ws !== ws) return;
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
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
      if (replaying) {
        replayed = true;
        if (msg.ball.legal && msg.ball.ballInOver >= 6) overEnded = true;
      }
      addBall(msg.ball, msg.score, replaying);
    } else if (msg.type === 'commentary_update') {
      if (typeof msg.commentary !== 'string' || !msg.commentary.trim()) return;
      updatesDuringRefresh?.set(msg.seq, msg.commentary);
      const ball = state.balls.find((b) => b.seq === msg.seq);
      if (ball) {
        ball.commentary = msg.commentary;
        renderFeed();
      }
    } else if (msg.type === 'connected') {
      replaying = false;
      if (replayed) {
        renderScore();
        renderFeed();
        loadPredictionState();
        if (overEnded) loadLeaderboard();
      }
      setConn('online', `Live · ${msg.connections} watching`);
      if (state.fullHistoryPending || state.balls.length) refresh(state.fullHistoryPending);
    } else if (msg.type === 'replay_truncated') {
      state.fullHistoryPending = true;
    } else if (msg.type === 'match_reset') {
      // A fresh innings cycle started: drop stale local balls and resume from the reset seq.
      state.balls = [];
      state.seen.clear();
      state.seenOrder = [];
      state.lastSeq = typeof msg.seq === 'number' ? msg.seq : 0;
      restoreScoreFromBalls();
      renderScore();
      state.summary = null;
      renderSummary();
      renderFeed();
      if (!replaying) refresh(true);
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
    if (replaying && replayed) { renderScore(); renderFeed(); }
    setConn('offline', 'Reconnecting…');
    state.ws = null;
    const delay = state.reconnectDelay;
    state.reconnectDelay = Math.min(delay * 2, 8000);
    const generation = state.connectionGeneration;
    state.reconnectTimer = setTimeout(() => {
      state.reconnectTimer = null;
      if (state.ws === null && state.connectionGeneration === generation) connectWs();
    }, delay);
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch { /* ignore */ }
  };
}

// Accumulate the innings across pages, retaining only the visible history window.
async function readHistory(isCurrent) {
  let cursor = 0, cycleStart, score, innings;
  let tail = [];
  let continuous = true;
  while (true) {
    const { balls } = await api(`/api/matches/${state.matchId}/balls?since=${cursor}&limit=5000`);
    if (!isCurrent()) return null;
    if (!Array.isArray(balls)) throw new Error('Missing ball history');
    for (const ball of balls) {
      if (!Number.isSafeInteger(ball?.seq) || ball.seq <= cursor) throw new Error('Invalid ball history');
      if (cursor && ball.seq !== cursor + 1) continuous = false;
      cycleStart ??= ball.seq;
      cursor = ball.seq;
    }
    if (balls.length) {
      const latest = balls.at(-1).innings;
      score = scoreFromBalls(balls, innings === latest ? score : null);
      innings = latest;
      tail = tail.concat(balls).slice(-MAX_FEED_BALLS);
    }
    if (balls.length < 5000) return { tail, cycleStart, score, continuous };
  }
}

async function refreshHistory(ws, full, updates) {
  const balls = state.balls;
  try {
    const current = () => state.ws === ws && state.balls === balls;
    const snapshot = await readHistory(current);
    if (!current() || !snapshot?.tail.length || !snapshot.continuous) return;
    const { tail: list, cycleStart } = snapshot;
    const newerCycle = balls.some((b) => b.seq < cycleStart);
    // Replay skips already seen sequences. Live text wins over an older HTTP snapshot.
    const history = new Map(list.map((b) => [b.seq, b]));
    if (full || newerCycle || list.at(-1).seq > state.lastSeq) {
      for (const b of balls) {
        if (b.seq > list.at(-1).seq) history.set(b.seq, b);
      }
      const merged = [...history.values()].sort((a, b) => a.seq - b.seq);
      if (full) state.fullHistoryPending = !merged.every((b, i) => b.seq === list[0].seq + i);
      state.balls = merged.slice(-MAX_FEED_BALLS);
      state.seen = new Set(state.balls.map((b) => b.seq));
      state.seenOrder = state.balls.map((b) => b.seq).slice(-MAX_SEEN_SEQS);
      const latest = state.balls.at(-1).seq;
      if (!state.score || latest > state.lastSeq || (newerCycle && state.lastSeq < cycleStart)) {
        state.score = snapshot.score;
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
    $('pred-retry').hidden = true;
    state.pred = data;
    updatePredictionUI();
  } catch (err) {
    if (request !== predictionRequest) return;
    state.pred = null;
    $('pred-status').textContent = 'Predictions are temporarily unavailable.';
    $('pred-msg').textContent = err.message;
    $('pred-retry').hidden = false;
    document.querySelectorAll('.bucket').forEach((button) => { button.disabled = true; });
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
      b.setAttribute('aria-pressed', 'false');
      b.classList.remove('selected');
    });
    msg.textContent = '';
    return;
  }
  if (mine) {
    $('pred-status').textContent = `You picked ${mine.bucket} for this over.`;
    buttons.forEach((b) => {
      b.disabled = true;
      const selected = b.dataset.bucket === mine.bucket;
      b.classList.toggle('selected', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    msg.textContent = mine.scored ? `Scored: ${mine.points} pts` : `Locked in. Leaderboard updates after over ${pred.over + 1}.`;
    return;
  }
  if (!pred.open) {
    $('pred-status').textContent = 'Predictions are locked — this over has started.';
    buttons.forEach((b) => {
      b.disabled = true;
      b.setAttribute('aria-pressed', 'false');
      b.classList.remove('selected');
    });
    msg.textContent = 'Wait for the next over to open.';
    return;
  }
  $('pred-status').textContent = 'How many runs will the next over produce?';
  buttons.forEach((b) => {
    b.disabled = false;
    b.setAttribute('aria-pressed', 'false');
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
    msg.textContent = 'Saving prediction…';
    btn.disabled = true;
    try {
      await api(`/api/matches/${state.matchId}/predictions`, {
        method: 'POST',
        auth: true,
        body: { innings: pred.innings, over: pred.over, bucket: btn.dataset.bucket },
      });
      msg.textContent = `Prediction saved: ${btn.dataset.bucket}`;
      await loadPredictionState();
    } catch (err) {
      await loadPredictionState();
      msg.textContent = `Could not save prediction: ${err.message}`;
    }
  });
});

$('pred-retry').addEventListener('click', () => {
  $('pred-retry').hidden = true;
  loadPredictionState();
});

/* ---------- Leaderboard ---------- */
let leaderboardRequest = 0;
async function loadLeaderboard() {
  const request = ++leaderboardRequest;
  $('lb-loading').hidden = false;
  $('lb-empty').hidden = true;
  try {
    const data = await api(`/api/matches/${state.matchId}/leaderboard`);
    if (request !== leaderboardRequest) return;
    const list = $('lb-list');
    $('lb-error').hidden = true;
    $('lb-retry').hidden = true;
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
  } catch (err) {
    if (request !== leaderboardRequest) return;
    $('lb-error').hidden = false;
    $('lb-error').textContent = `Could not load leaderboard: ${err.message}`;
    $('lb-retry').hidden = false;
  } finally {
    if (request === leaderboardRequest) $('lb-loading').hidden = true;
  }
}

$('lb-retry').addEventListener('click', () => {
  $('lb-retry').hidden = true;
  loadLeaderboard();
});

/* ---------- Chat ---------- */
let chatDuringLoad;
async function loadChat() {
  const ws = state.ws;
  const pending = new Map();
  chatDuringLoad = pending;
  $('chat-loading').hidden = false;
  $('chat-empty').hidden = true;
  try {
    const data = await api(`/api/matches/${state.matchId}/chat?limit=50`);
    if (ws !== state.ws || chatDuringLoad !== pending || !Array.isArray(data?.messages)) return;
    $('chat-error').textContent = '';
    $('chat-retry').hidden = true;
    // The history snapshot can predate a WebSocket delivery or the sender's POST response.
    for (const m of data.messages) pending.set(m.id, m);
    chatDuringLoad = null;
    $('chat-list').innerHTML = '';
    state.chatSeen.clear();
    $('chat-empty').hidden = pending.size > 0;
    for (const m of [...pending.values()].sort((a, b) => a.id - b.id)) appendChatItem(m);
  } catch (err) {
    if (ws !== state.ws || chatDuringLoad !== pending) return;
    $('chat-error').textContent = `Could not load chat: ${err.message}`;
    $('chat-retry').hidden = false;
  } finally {
    if (chatDuringLoad === pending) chatDuringLoad = null;
    if (!chatDuringLoad) $('chat-loading').hidden = true;
  }
}

function appendChatItem(m) {
  if (!m || (m.id != null && state.chatSeen.has(m.id))) return;
  if (m.id != null) {
    state.chatSeen.add(m.id);
    if (state.chatSeen.size > MAX_CHAT_MESSAGES) state.chatSeen.delete(state.chatSeen.values().next().value);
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
  while (list.children && list.children.length > MAX_CHAT_MESSAGES) list.removeChild(list.firstElementChild);
  state.chatCount = Math.min(state.chatCount + 1, MAX_CHAT_MESSAGES);
  list.scrollTop = list.scrollHeight;
}

$('chat-retry').addEventListener('click', () => {
  $('chat-retry').hidden = true;
  loadChat();
});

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
$('score-retry').addEventListener('click', () => boot());
$('feed-retry').addEventListener('click', () => boot());

let booting = false;
async function boot() {
  if (booting) return;
  booting = true;
  const previous = state.ws;
  state.ws = null;
  previous?.close();
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
  $('score-loading').hidden = false;
  $('feed-loading').hidden = false;
  $('feed-empty').hidden = true;
  renderAuth();
  try {
    const data = await api('/api/matches');
    const match = data.matches.find((m) => m.id === state.matchId) || data.matches[0];
    if (!match) throw new Error('No match available');
    state.matchId = match.id;
    state.match = match;
    $('match-title').textContent = match.title;
    state.score = match.scoreboard;
    renderScore();
  } catch (err) {
    $('score-loading').hidden = true;
    const errEl = $('score-error');
    errEl.hidden = false;
    $('match-title').textContent = state.match?.title || state.matchId;
    $('score-retry').hidden = false;
    errEl.textContent = `Could not load match: ${err.message}`;
  }

  // Initial history, then live socket (reconnect replays only what we missed).
  try {
    const snapshot = await readHistory(() => true);
    if (!snapshot.continuous) throw new Error('Match changed during recovery');
    state.balls = snapshot.tail;
    state.seen = new Set(state.balls.map((b) => b.seq));
    state.seenOrder = state.balls.map((b) => b.seq).slice(-MAX_SEEN_SEQS);
    state.lastSeq = state.balls.length ? state.balls[state.balls.length - 1].seq : 0;
    state.score = snapshot.score || scoreFromBalls([]);
    renderScore();
    renderFeed();
  } catch (err) {
    $('feed-empty').hidden = true;
    $('feed-error').hidden = false;
    $('feed-error').textContent = `Could not load balls: ${err.message}`;
    $('feed-retry').hidden = false;
  }

  $('feed-loading').hidden = true;
  booting = false;
  connectWs();
  loadChat();
  loadLeaderboard();
  loadPredictionState();

  // Poll leaderboard lightly as a fallback to WS events.
  if (!state.leaderboardTimer) state.leaderboardTimer = setInterval(loadLeaderboard, 15000);
}

boot();

// Expose a tiny hook for manual QA / tests.
window.__krikbuzz = { state, api };
