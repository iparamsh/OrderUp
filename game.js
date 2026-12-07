/* ==========================================================================
   Friday Night Rush — OrderUp prototype
   Top-down walk-around restaurant simulator. WASD/arrows move the server
   around the floor; E interacts with whatever's nearby. You carry one plate
   at a time from the expo counter to the matching table — no clicking menus,
   just movement and timing. Food-safety scenarios from the 11/17 thread
   interrupt physically, where they'd actually happen, and can recur
   (subject to SCENARIO_COOLDOWN) rather than firing just once per shift:
     - Temperature call fires when a ticket finishes cooking at the expo
     - Handwashing call fires when you grab a ticket off the expo
     - Allergy call fires when you walk up to take an order
   Customers decide their own order on arrival — the server doesn't pick.
   ========================================================================== */

const CANVAS_W = 800, CANVAS_H = 480;
const PLAYER_SIZE = 28;
const SPEED = 190; // px/sec
const SPRINT_MULTIPLIER = 1.6; // held Shift
const STAMINA_MAX = 100;
const STAMINA_DRAIN_PER_SEC = 70;    // empties in ~1.4s of sprinting
const STAMINA_RECOVER_PER_SEC = 28;  // refills in ~3.6s at rest
const STAMINA_RESUME_THRESHOLD = 35; // must recover to here before sprinting again

const SHIFT_DURATION = 120;   // seconds per shift
const SPAWN_MIN = 5, SPAWN_MAX = 10;    // seconds an empty table waits before a new party sits
const COOK_MIN = 5, COOK_MAX = 9;       // seconds a ticket takes to cook
const EAT_MIN = 8, EAT_MAX = 14;        // seconds a party spends eating
const GRACE = 9;              // seconds before a neglected table/ticket starts costing satisfaction
const MAX_WAIT = 30;          // seconds before a neglected table/ticket forces a bad outcome
const DECAY_PER_SEC = 0.6;    // satisfaction lost per second while neglected past GRACE
const INTERACT_MARGIN = 20;   // how close you need to stand to interact

const FOOD_OPTIONS = [
  { emoji: '🍔', name: 'Burger' },
  { emoji: '🥗', name: 'Salad' },
  { emoji: '🍝', name: 'Pasta' }
];

const SCENARIO_SECONDS = 25;      // time to decide, up from the 15s playtesters found too tight
const SCENARIO_COOLDOWN = 20000;  // ms — same category can fire again after this instead of only once per shift

const SCENARIOS = {
  temperature: {
    tag: "Time & Temperature",
    variants: [
      { situation: "A ticket's done, but it's been sitting under the heat lamp a while — probe reads 128°F.",
        choices: [
          { text: "Send it out — it hasn't been sitting that long.", correct: false,
            feedback: "Time isn't the only factor — hot-held food must stay ≥135°F. At 128°F it's already in the danger zone.",
            effects: { satisfaction: +3, errors: 0, safety: 1 } },
          { text: "Have the kitchen rapid-reheat it past 165°F first.", correct: true,
            feedback: "Correct — below 135°F, it gets reheated past 165°F or tossed, never served as-is.",
            effects: { satisfaction: -3, errors: 0, safety: 0 } }
        ] },
      { situation: "Another plate's been sitting since the rush started — probe reads 119°F this time.",
        choices: [
          { text: "It's only a few degrees off — plate it up.", correct: false,
            feedback: "A few degrees still matters — hot-held food has to stay at 135°F or above, no exceptions for \"close enough.\"",
            effects: { satisfaction: +3, errors: 0, safety: 1 } },
          { text: "Send it back to get reheated above 165°F.", correct: true,
            feedback: "Correct — once it drops below 135°F, it needs to clear 165°F again before it goes out.",
            effects: { satisfaction: -3, errors: 0, safety: 0 } }
        ] }
    ]
  },
  allergy: {
    tag: "Allergy Flag",
    variants: [
      { situation: "Mid-order, the guest mentions a tree-nut allergy — tonight's special shares prep space with pine-nut pesto.",
        choices: [
          { text: "Mention it to the cook verbally on your way past.", correct: false,
            feedback: "Verbal, in-passing warnings get lost in a loud kitchen — allergies belong on the ticket, not just spoken once.",
            effects: { satisfaction: +1, errors: 1, safety: 1 } },
          { text: "Write it on the ticket and confirm cross-contact with the chef.", correct: true,
            feedback: "Correct — documenting it on the ticket creates a record and gets a second set of eyes on it.",
            effects: { satisfaction: -1, errors: 0, safety: 0 } }
        ] },
      { situation: "A different table flags a shellfish allergy while ordering — tonight's special is finished with a shrimp stock reduction.",
        choices: [
          { text: "Tell the guest it should be fine and put the order in as normal.", correct: false,
            feedback: "\"Should be fine\" isn't a food-safety answer — an allergy needs to be documented and checked, not assumed away.",
            effects: { satisfaction: +1, errors: 1, safety: 1 } },
          { text: "Write it on the ticket and flag it with the chef before it's cooked.", correct: true,
            feedback: "Correct — same rule every time: it goes on the ticket and gets a second set of eyes before it hits the pan.",
            effects: { satisfaction: -1, errors: 0, safety: 0 } }
        ] }
    ]
  },
  handwash: {
    tag: "Handwashing Check",
    variants: [
      { situation: "You reach for the ticket — a note's taped over the sink: water heater's dead, cold water only.",
        choices: [
          { text: "Use hand sanitizer at the station instead.", correct: false,
            feedback: "Sanitizer supplements handwashing, it doesn't replace it — looks responsible, isn't correct protocol.",
            effects: { satisfaction: +1, errors: 0, safety: 1 } },
          { text: "Flag your manager, use the bar sink first.", correct: true,
            feedback: "Correct — no usable handwash station means you stop and find another approved one, and the manager needs to know.",
            effects: { satisfaction: -4, errors: 0, safety: 0 } }
        ] },
      { situation: "You come back to the sink mid-rush and someone's splashed raw chicken juice across the handle and faucet.",
        choices: [
          { text: "Wipe it down with a towel and wash up as usual.", correct: false,
            feedback: "A towel wipe doesn't sanitize raw-poultry contact on a handwash station — it needs a proper clean before it's used.",
            effects: { satisfaction: +1, errors: 0, safety: 1 } },
          { text: "Use the other approved sink and flag this one for a proper clean.", correct: true,
            feedback: "Correct — switch to a clean, approved station and get the contaminated one sanitized before anyone else touches it.",
            effects: { satisfaction: -2, errors: 0, safety: 0 } }
        ] }
    ]
  }
};

function randomFood() { return FOOD_OPTIONS[Math.floor(Math.random() * FOOD_OPTIONS.length)]; }

function shuffledChoices(choices) {
  const arr = choices.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickScenario(key) {
  const def = SCENARIOS[key];
  const variant = def.variants[Math.floor(Math.random() * def.variants.length)];
  return { tag: def.tag, timerSeconds: SCENARIO_SECONDS, situation: variant.situation, choices: shuffledChoices(variant.choices) };
}

/* ---------------------------------------------------------------------- */
/* World objects                                                          */
/* ---------------------------------------------------------------------- */

const SINK = { x: 40, y: 40, w: 90, h: 60, label: '🚰' };
const EXPO = { x: 650, y: 40, w: 110, h: 70, label: '🍽️' };

const PARTY_COLORS = [
  { skin: '#e8b98c', shirt: '#4caf79' },
  { skin: '#c68642', shirt: '#5b8def' },
  { skin: '#f1c27d', shirt: '#c76bcb' },
  { skin: '#8d5524', shirt: '#e0b03c' },
  { skin: '#ffdbac', shirt: '#d9534f' }
];

const STARS = Array.from({ length: 40 }, () => ({
  x: Math.random(), y: Math.random(), r: Math.random() * 1.3 + 0.4, twinkleOffset: Math.random() * Math.PI * 2
}));

let partySeedCounter = 0;
function nextPartySeed() { return partySeedCounter++; }

function createTables() {
  const now = Date.now();
  return [
    { id: 0, name: 'Table 1', x: 120, y: 170, w: 130, h: 100, state: 'seated', sinceAt: now, partySeed: nextPartySeed(),
      pendingOrder: randomFood() },
    { id: 1, name: 'Table 2', x: 420, y: 170, w: 130, h: 100, state: 'waiting', sinceAt: now, partySeed: nextPartySeed(),
      orderEmoji: '🍔', orderName: 'Burger', orderPlacedAt: now - 2000, cookReadyAt: now + 6000, ticketCreated: false },
    { id: 2, name: 'Table 3', x: 120, y: 330, w: 130, h: 100, state: 'seated', sinceAt: now, partySeed: nextPartySeed(),
      pendingOrder: randomFood() },
    { id: 3, name: 'Table 4', x: 420, y: 330, w: 130, h: 100, state: 'empty', sinceAt: now,
      spawnAt: now + randBetween(SPAWN_MIN, SPAWN_MAX) * 1000 }
  ];
}

/* ---------------------------------------------------------------------- */
/* State                                                                  */
/* ---------------------------------------------------------------------- */

const state = {
  satisfaction: 100, errors: 0, safety: 0, tablesServed: 0,
  ticketTimes: [], shiftEndTime: 0, paused: false, pauseStart: 0,
  running: false, lastLog: ''
};

let tables = [];
let ticketQueue = [];
let player = { x: 370, y: 420, carrying: null, stamina: STAMINA_MAX, exhausted: false };
let lastScenarioAt = { temperature: -Infinity, allergy: -Infinity, handwash: -Infinity };
let canvasEl = null, ctx = null;
let lastFrame = performance.now();
const keysDown = new Set();

const screenEl = document.getElementById('screen');
const hudEl = document.getElementById('hud');

/* ---------------------------------------------------------------------- */
/* Helpers                                                                 */
/* ---------------------------------------------------------------------- */

function render(html) { screenEl.innerHTML = html; }
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
function randBetween(min, max) { return min + Math.random() * (max - min); }
function formatTime(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function expand(rect, m) { return { x: rect.x - m, y: rect.y - m, w: rect.w + m * 2, h: rect.h + m * 2 }; }
function playerRect() { return { x: player.x, y: player.y, w: PLAYER_SIZE, h: PLAYER_SIZE }; }
function logEvent(msg) { state.lastLog = msg; }

function canTriggerScenario(key) { return Date.now() - lastScenarioAt[key] > SCENARIO_COOLDOWN; }
function markScenarioTriggered(key) { lastScenarioAt[key] = Date.now(); }

function showToast(message) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), 2700);
}

function ensureOverlayRoot() {
  if (!document.getElementById('overlay-root')) {
    const el = document.createElement('div');
    el.id = 'overlay-root';
    document.body.appendChild(el);
  }
}
function clearOverlay() { const el = document.getElementById('overlay-root'); if (el) el.innerHTML = ''; }

function updateHud() {
  hudEl.classList.remove('hidden');
  const remaining = state.running ? (state.shiftEndTime - Date.now()) / 1000 : 0;
  document.getElementById('stat-clock').textContent = formatTime(remaining);
  document.getElementById('stat-satisfaction').textContent = `${clamp(Math.round(state.satisfaction), 0, 100)}%`;
  document.getElementById('stat-served').textContent = state.tablesServed;
  document.getElementById('stat-errors').textContent = state.errors;
  document.getElementById('stat-safety').textContent = state.safety;

  const fill = document.getElementById('meter-satisfaction');
  const pct = clamp(state.satisfaction, 0, 100);
  fill.style.width = `${pct}%`;
  fill.className = 'meter-fill ' + (pct >= 70 ? 'good' : pct >= 40 ? 'warn' : 'bad');
}

/* ---------------------------------------------------------------------- */
/* Intro                                                                   */
/* ---------------------------------------------------------------------- */

function screenIntro() {
  state.running = false;
  hudEl.classList.add('hidden');
  render(`
    <div class="card">
      <span class="tag">Prototype</span>
      <h1>Friday Night Rush</h1>
      <p class="dim">You're a new server at Maple &amp; Main for one dinner shift.</p>
      <p>Pre-shift, the owner warns the staff: one failed inspection is already on file this year. Another one this week
      and the restaurant could lose its permit.</p>

      <div class="tutorial-box">
        <h2 style="margin-top:0">How a Table Works</h2>
        <ol class="tutorial-list">
          <li>Walk up to a seated table (💭) and press <strong>E</strong> to take their order.</li>
          <li>When a plate's ready, a pop-up will tell you — head to the expo counter (🔔) and press <strong>E</strong> to grab it.</li>
          <li>Carry it to the matching table and press <strong>E</strong> to deliver. You can only carry one plate at a time.</li>
          <li>Once they're done eating (🧾), press <strong>E</strong> again to bring the check and turn the table.</li>
        </ol>
        <p class="dim" style="margin-bottom:0">Food-safety check-ins can interrupt at any of those moments — answer before
        the timer runs out. They can come back more than once a shift, so don't expect to clear them for good.</p>
      </div>

      <p>Walk the floor with <strong>WASD</strong> or the arrow keys — hold <strong>Shift</strong> to sprint.</p>
      <button class="btn btn-primary" id="start-btn">Start Shift</button>
    </div>
  `);
  document.getElementById('start-btn').onclick = startShift;
}

/* ---------------------------------------------------------------------- */
/* Shift setup                                                            */
/* ---------------------------------------------------------------------- */

function startShift() {
  Object.assign(state, {
    satisfaction: 100, errors: 0, safety: 0, tablesServed: 0,
    ticketTimes: [], shiftEndTime: Date.now() + SHIFT_DURATION * 1000,
    paused: false, running: true, lastLog: "Service has started."
  });
  lastScenarioAt = { temperature: -Infinity, allergy: -Infinity, handwash: -Infinity };
  partySeedCounter = 0;
  tables = createTables();
  ticketQueue = [];
  player = { x: 370, y: 420, carrying: null, stamina: STAMINA_MAX, exhausted: false };

  ensureOverlayRoot();
  render(`
    <div class="game-wrap">
      <div class="controls-hint">WASD / Arrows to move &middot; Shift to sprint &middot; E to interact</div>
      <div class="game-log" id="game-log"></div>
      <div class="canvas-stage">
        <canvas id="game-canvas" width="${CANVAS_W}" height="${CANVAS_H}"></canvas>
        <div id="toast-root" class="toast-root"></div>
      </div>
    </div>
  `);
  canvasEl = document.getElementById('game-canvas');
  ctx = canvasEl.getContext('2d');
  lastFrame = performance.now();
  updateHud();
}

/* ---------------------------------------------------------------------- */
/* Pause / resume (scenario modals & order picker stop the world fairly)  */
/* ---------------------------------------------------------------------- */

function pauseWorld() {
  state.paused = true;
  state.pauseStart = Date.now();
}
function resumeWorld() {
  const pausedMs = Date.now() - state.pauseStart;
  state.shiftEndTime += pausedMs;
  tables.forEach(t => {
    t.sinceAt += pausedMs;
    ['cookReadyAt', 'eatReadyAt', 'spawnAt', 'orderPlacedAt'].forEach(k => {
      if (t[k]) t[k] += pausedMs;
    });
  });
  ticketQueue.forEach(tk => { tk.readyAt += pausedMs; });
  state.paused = false;
}

/* ---------------------------------------------------------------------- */
/* Input                                                                   */
/* ---------------------------------------------------------------------- */

const MOVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (MOVE_KEYS.includes(k)) { keysDown.add(k); e.preventDefault(); }
  if (k === 'shift') keysDown.add('shift');
  if (k === 'e') {
    if (!keysDown.has('e')) tryInteract();
    keysDown.add('e');
  }
});
window.addEventListener('keyup', (e) => { keysDown.delete(e.key.toLowerCase()); });

function tryInteract() {
  if (!state.running || state.paused) return;
  const target = nearestInteractable();
  if (!target) return;
  if (target.type === 'sink') onSinkInteract();
  else if (target.type === 'expo') onExpoInteract();
  else if (target.type === 'table') onTableInteract(target.table);
}

function nearestInteractable() {
  const pr = playerRect();
  if (rectsOverlap(pr, expand(SINK, INTERACT_MARGIN))) return { type: 'sink' };
  if (rectsOverlap(pr, expand(EXPO, INTERACT_MARGIN))) return { type: 'expo' };
  for (const t of tables) {
    if (rectsOverlap(pr, expand(t, INTERACT_MARGIN))) return { type: 'table', table: t };
  }
  return null;
}

/* ---------------------------------------------------------------------- */
/* Interactions                                                           */
/* ---------------------------------------------------------------------- */

function onSinkInteract() {
  logEvent("You wash your hands. 🧼");
}

function onExpoInteract() {
  if (player.carrying) { logEvent("Hands are full — deliver what you're carrying first."); return; }
  if (ticketQueue.length === 0) { logEvent("Nothing's ready to grab yet."); return; }
  if (canTriggerScenario('handwash')) {
    markScenarioTriggered('handwash');
    openScenario('handwash', 'Expo Station', grabTicket);
  } else {
    grabTicket();
  }
}

function grabTicket() {
  const ticket = ticketQueue.shift();
  if (!ticket) return;
  player.carrying = ticket;
  logEvent(`Grabbed the plate for ${ticket.tableName}.`);
}

function onTableInteract(table) {
  if (table.state === 'seated') {
    openOrderFlow(table);
  } else if (table.state === 'waiting') {
    if (player.carrying && player.carrying.tableId === table.id) deliverToTable(table);
    else logEvent(`${table.name} is still waiting on their food.`);
  } else if (table.state === 'eating') {
    logEvent(`${table.name} is still eating.`);
  } else if (table.state === 'check') {
    settleCheck(table);
  }
}

function openOrderFlow(table) {
  if (canTriggerScenario('allergy')) {
    markScenarioTriggered('allergy');
    openScenario('allergy', table.name, () => finalizeOrder(table, table.pendingOrder));
  } else {
    finalizeOrder(table, table.pendingOrder);
  }
}

function finalizeOrder(table, food) {
  const now = Date.now();
  table.state = 'waiting';
  table.sinceAt = now;
  table.orderEmoji = food.emoji;
  table.orderName = food.name;
  table.orderPlacedAt = now;
  table.cookReadyAt = now + randBetween(COOK_MIN, COOK_MAX) * 1000;
  table.ticketCreated = false;
}

function createTicketFor(table) {
  table.ticketCreated = true;
  ticketQueue.push({
    tableId: table.id, tableName: table.name,
    emoji: table.orderEmoji, name: table.orderName, readyAt: Date.now()
  });
  logEvent(`${table.name}'s order is up at the expo!`);
  showToast(`🔔 Order up! ${table.name} — ${table.orderName} ready at the expo.`);
}

function deliverToTable(table) {
  const ticketSeconds = (Date.now() - table.orderPlacedAt) / 1000;
  state.ticketTimes.push(ticketSeconds);
  table.state = 'eating';
  table.sinceAt = Date.now();
  table.eatReadyAt = Date.now() + randBetween(EAT_MIN, EAT_MAX) * 1000;
  player.carrying = null;
  logEvent(`Delivered to ${table.name}.`);
}

function settleCheck(table) {
  state.tablesServed += 1;
  state.satisfaction = clamp(state.satisfaction + 2, 0, 100);
  table.state = 'empty';
  table.sinceAt = Date.now();
  table.spawnAt = Date.now() + randBetween(SPAWN_MIN, SPAWN_MAX) * 1000;
  logEvent(`${table.name} settled up. Table turned.`);
}

/* ---------------------------------------------------------------------- */
/* Scenario modal                                                         */
/* ---------------------------------------------------------------------- */

let scenarioTimerHandle = null;

function openScenario(key, label, onResolve) {
  pauseWorld();
  renderScenarioModal(pickScenario(key), label, onResolve);
}

function renderScenarioModal(scenario, label, onResolve) {
  let secondsLeft = scenario.timerSeconds;
  const root = document.getElementById('overlay-root');
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="card modal-card">
        <span class="tag">${label} &middot; ${scenario.tag}</span>
        <h2>${scenario.tag}</h2>
        <p>${scenario.situation}</p>
        <div class="timer-wrap"><div class="timer-bar" id="sc-timer-bar"></div></div>
        <div class="timer-label"><span id="sc-timer-text">${secondsLeft}s</span> to decide</div>
        <div id="sc-choices">
          ${scenario.choices.map((c, i) => `<button class="btn" data-i="${i}">${c.text}</button>`).join('')}
        </div>
        <div id="sc-feedback-slot"></div>
      </div>
    </div>
  `;

  const bar = document.getElementById('sc-timer-bar');
  const timerText = document.getElementById('sc-timer-text');
  let answered = false;
  const buttons = Array.from(document.querySelectorAll('#sc-choices .btn'));

  buttons.forEach(btn => {
    btn.onclick = () => {
      if (answered) return;
      answered = true;
      clearInterval(scenarioTimerHandle);
      resolveScenarioChoice(scenario, scenario.choices[Number(btn.dataset.i)], buttons, onResolve);
    };
  });

  scenarioTimerHandle = setInterval(() => {
    secondsLeft -= 1;
    const pct = clamp((secondsLeft / scenario.timerSeconds) * 100, 0, 100);
    bar.style.width = `${pct}%`;
    bar.style.background = pct > 50 ? 'var(--warn)' : pct > 20 ? '#e08a3c' : 'var(--bad)';
    timerText.textContent = `${Math.max(0, secondsLeft)}s`;
    if (secondsLeft <= 0 && !answered) {
      answered = true;
      clearInterval(scenarioTimerHandle);
      const hesitation = {
        text: "(no decision made)",
        correct: false,
        feedback: "Freezing under pressure is still a choice — the moment passed and the risk went out the door with the food.",
        effects: { satisfaction: -5, errors: 1, safety: 1 }
      };
      resolveScenarioChoice(scenario, hesitation, buttons, onResolve);
    }
  }, 1000);
}

function resolveScenarioChoice(scenario, choice, buttons, onResolve) {
  buttons.forEach(b => {
    b.disabled = true;
    const i = Number(b.dataset.i);
    if (scenario.choices[i] === choice) b.classList.add(choice.correct ? 'correct' : 'incorrect');
    else if (scenario.choices[i].correct) b.classList.add('correct');
  });

  state.satisfaction = clamp(state.satisfaction + (choice.effects.satisfaction || 0), 0, 100);
  state.errors += choice.effects.errors || 0;
  state.safety += choice.effects.safety || 0;

  const slot = document.getElementById('sc-feedback-slot');
  slot.innerHTML = `
    <div class="feedback ${choice.correct ? '' : 'bad'}">
      <span class="verdict">${choice.correct ? '✓ Correct call' : '✗ Not the safe call'}</span>
      <p style="margin:0">${choice.feedback}</p>
    </div>
    <button class="btn btn-primary" id="sc-continue" style="margin-top:14px">Back to the Floor</button>
  `;
  document.getElementById('sc-continue').onclick = () => {
    resumeWorld();
    clearOverlay();
    onResolve();
  };
}

/* ---------------------------------------------------------------------- */
/* World update                                                           */
/* ---------------------------------------------------------------------- */

function movePlayer(dt) {
  let dx = 0, dy = 0;
  if (keysDown.has('w') || keysDown.has('arrowup')) dy -= 1;
  if (keysDown.has('s') || keysDown.has('arrowdown')) dy += 1;
  if (keysDown.has('a') || keysDown.has('arrowleft')) dx -= 1;
  if (keysDown.has('d') || keysDown.has('arrowright')) dx += 1;
  if (dx || dy) {
    const len = Math.hypot(dx, dy);
    dx /= len; dy /= len;
  }
  const solids = [SINK, EXPO, ...tables];
  const isMoving = dx !== 0 || dy !== 0;
  const sprinting = isMoving && keysDown.has('shift') && !player.exhausted && player.stamina > 0;
  const speed = sprinting ? SPEED * SPRINT_MULTIPLIER : SPEED;

  if (sprinting) {
    player.stamina = clamp(player.stamina - STAMINA_DRAIN_PER_SEC * dt, 0, STAMINA_MAX);
    if (player.stamina <= 0) player.exhausted = true;
  } else {
    player.stamina = clamp(player.stamina + STAMINA_RECOVER_PER_SEC * dt, 0, STAMINA_MAX);
    if (player.exhausted && player.stamina >= STAMINA_RESUME_THRESHOLD) player.exhausted = false;
  }

  let next = { x: player.x + dx * speed * dt, y: player.y, w: PLAYER_SIZE, h: PLAYER_SIZE };
  if (!solids.some(s => rectsOverlap(next, s))) player.x = next.x;

  next = { x: player.x, y: player.y + dy * speed * dt, w: PLAYER_SIZE, h: PLAYER_SIZE };
  if (!solids.some(s => rectsOverlap(next, s))) player.y = next.y;

  player.x = clamp(player.x, 0, CANVAS_W - PLAYER_SIZE);
  player.y = clamp(player.y, 0, CANVAS_H - PLAYER_SIZE);
}

function applyNeglect(elapsed, dt, onExpire) {
  if (elapsed > GRACE) state.satisfaction = clamp(state.satisfaction - DECAY_PER_SEC * dt, 0, 100);
  if (elapsed > MAX_WAIT) onExpire();
}

function updateWorld(dt) {
  const now = Date.now();

  for (const table of tables) {
    if (state.paused) break;
    const elapsed = (now - table.sinceAt) / 1000;
    if (table.state === 'empty') {
      if (now >= table.spawnAt) {
        table.state = 'seated'; table.sinceAt = now; table.partySeed = nextPartySeed();
        table.pendingOrder = randomFood();
      }
    } else if (table.state === 'seated') {
      applyNeglect(elapsed, dt, () => {
        state.satisfaction = clamp(state.satisfaction - 10, 0, 100);
        state.errors += 1;
        logEvent(`${table.name} walked out — nobody took their order in time.`);
        table.state = 'empty'; table.sinceAt = now; table.spawnAt = now + randBetween(SPAWN_MIN, SPAWN_MAX) * 1000;
      });
    } else if (table.state === 'waiting') {
      if (!table.ticketCreated && now >= table.cookReadyAt) {
        if (canTriggerScenario('temperature')) {
          markScenarioTriggered('temperature');
          openScenario('temperature', table.name, () => createTicketFor(table));
        } else {
          createTicketFor(table);
        }
      }
    } else if (table.state === 'eating') {
      if (now >= table.eatReadyAt) { table.state = 'check'; table.sinceAt = now; }
    } else if (table.state === 'check') {
      applyNeglect(elapsed, dt, () => {
        state.satisfaction = clamp(state.satisfaction - 4, 0, 100);
        logEvent(`${table.name} left annoyed — nobody came back with the check.`);
        table.state = 'empty'; table.sinceAt = now; table.spawnAt = now + randBetween(SPAWN_MIN, SPAWN_MAX) * 1000;
      });
    }
  }

  if (state.paused) return;

  ticketQueue = ticketQueue.filter(ticket => {
    const elapsed = (now - ticket.readyAt) / 1000;
    if (elapsed > GRACE) state.satisfaction = clamp(state.satisfaction - DECAY_PER_SEC * dt, 0, 100);
    if (elapsed > MAX_WAIT) {
      state.satisfaction = clamp(state.satisfaction - 6, 0, 100);
      state.errors += 1;
      logEvent(`${ticket.tableName}'s food went cold on the pass and had to be tossed.`);
      const table = tables.find(t => t.id === ticket.tableId);
      if (table) { table.state = 'empty'; table.sinceAt = now; table.spawnAt = now + randBetween(SPAWN_MIN, SPAWN_MAX) * 1000; }
      return false;
    }
    return true;
  });

  if (now >= state.shiftEndTime) endShift();
}

/* ---------------------------------------------------------------------- */
/* Rendering                                                              */
/* ---------------------------------------------------------------------- */

function drawRoundedRect(c, x, y, w, h, r, fill, stroke) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = 2; c.stroke(); }
}

function drawFloor(c) {
  c.fillStyle = '#2a1f18';
  c.fillRect(0, 0, CANVAS_W, CANVAS_H);
  for (let y = 140; y < CANVAS_H; y += 34) {
    c.fillStyle = (Math.floor((y - 140) / 34) % 2 === 0) ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.05)';
    c.fillRect(0, y, CANVAS_W, 34);
  }
  c.strokeStyle = 'rgba(0,0,0,0.15)';
  for (let y = 140; y < CANVAS_H; y += 34) { c.beginPath(); c.moveTo(0, y); c.lineTo(CANVAS_W, y); c.stroke(); }
}

function drawNightWindow(c, now) {
  const wx = 150, wy = 4, ww = 480, wh = 32;
  drawRoundedRect(c, wx - 5, wy - 5, ww + 10, wh + 10, 6, '#1b140f', '#5a4536');
  const sky = c.createLinearGradient(wx, wy, wx, wy + wh);
  sky.addColorStop(0, '#0d1a2e');
  sky.addColorStop(1, '#223457');
  c.fillStyle = sky;
  c.fillRect(wx, wy, ww, wh);

  STARS.forEach(s => {
    const alpha = 0.35 + 0.55 * Math.abs(Math.sin(now / 900 + s.twinkleOffset));
    c.globalAlpha = alpha;
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(wx + s.x * ww, wy + s.y * wh, s.r, 0, Math.PI * 2); c.fill();
  });
  c.globalAlpha = 1;

  c.beginPath(); c.fillStyle = '#f3e9df'; c.arc(wx + ww - 46, wy + wh / 2, 9, 0, Math.PI * 2); c.fill();

  c.strokeStyle = '#1b140f'; c.lineWidth = 3;
  for (let i = 1; i < 4; i++) {
    const mx = wx + (ww * i) / 4;
    c.beginPath(); c.moveTo(mx, wy); c.lineTo(mx, wy + wh); c.stroke();
  }
  c.font = '11px sans-serif'; c.textAlign = 'center'; c.fillStyle = '#c9b8a8';
  c.fillText('Maple & Main', wx + ww / 2, wy + wh + 16);
}

function drawStringLights(c, now) {
  const y0 = 118, startX = 60, endX = 740, sagCount = 4, bulbsPerSag = 4;
  const segW = (endX - startX) / sagCount;
  c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 2;
  for (let i = 0; i < sagCount; i++) {
    const x1 = startX + i * segW, x2 = x1 + segW, midX = (x1 + x2) / 2, midY = y0 + 16;
    c.beginPath(); c.moveTo(x1, y0); c.quadraticCurveTo(midX, midY, x2, y0); c.stroke();
    for (let b = 0; b < bulbsPerSag; b++) {
      const t = (b + 1) / (bulbsPerSag + 1);
      const bx = (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * midX + t * t * x2;
      const by = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * midY + t * t * y0;
      const glow = 0.5 + 0.5 * Math.sin(now / 500 + i * 2 + b);
      const grad = c.createRadialGradient(bx, by, 0, bx, by, 9);
      grad.addColorStop(0, `rgba(255,200,120,${0.75 * glow + 0.2})`);
      grad.addColorStop(1, 'rgba(255,200,120,0)');
      c.fillStyle = grad;
      c.beginPath(); c.arc(bx, by, 9, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#ffdca0';
      c.beginPath(); c.arc(bx, by, 2.2, 0, Math.PI * 2); c.fill();
    }
  }
}

function drawPlant(c, x, y) {
  drawRoundedRect(c, x, y + 26, 22, 16, 4, '#5a4536', null);
  c.fillStyle = '#3f6b4a';
  [[0, -4], [8, -10], [-8, -10], [0, -16]].forEach(([dx, dy]) => {
    c.beginPath(); c.arc(x + 11 + dx, y + 20 + dy, 9, 0, Math.PI * 2); c.fill();
  });
}

function drawSinkStation(c) {
  drawRoundedRect(c, SINK.x, SINK.y, SINK.w, SINK.h, 8, '#4a372a', '#2a1f18');
  c.fillStyle = '#1b140f';
  c.beginPath(); c.ellipse(SINK.x + SINK.w / 2, SINK.y + SINK.h / 2 + 8, SINK.w / 2 - 12, 9, 0, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#c9b8a8'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(SINK.x + SINK.w / 2, SINK.y + 6); c.lineTo(SINK.x + SINK.w / 2, SINK.y + 18); c.stroke();
  c.beginPath(); c.arc(SINK.x + SINK.w / 2, SINK.y + 6, 3, 0, Math.PI * 2); c.fillStyle = '#c9b8a8'; c.fill();
  const mirror = c.createLinearGradient(SINK.x, SINK.y - 14, SINK.x, SINK.y);
  mirror.addColorStop(0, 'rgba(180,210,255,0)'); mirror.addColorStop(1, 'rgba(180,210,255,0.14)');
  c.fillStyle = mirror; c.fillRect(SINK.x + 6, SINK.y - 14, SINK.w - 12, 14);
  c.font = '11px sans-serif'; c.textAlign = 'center'; c.fillStyle = '#c9b8a8';
  c.fillText('Handwash Sink', SINK.x + SINK.w / 2, SINK.y + SINK.h + 14);
}

function drawExpoStation(c, now) {
  const pulse = 0.85 + 0.15 * Math.sin(now / 600);
  const glow = c.createRadialGradient(EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h / 2, 4, EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h / 2, 70);
  glow.addColorStop(0, `rgba(255,150,60,${0.35 * pulse})`);
  glow.addColorStop(1, 'rgba(255,150,60,0)');
  c.fillStyle = glow; c.fillRect(EXPO.x - 30, EXPO.y - 30, EXPO.w + 60, EXPO.h + 60);

  drawRoundedRect(c, EXPO.x, EXPO.y, EXPO.w, EXPO.h, 8, '#4a372a', '#e2772e');
  c.font = '26px sans-serif'; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
  c.fillText('🔔', EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h / 2 + 8);
  c.font = '11px sans-serif'; c.fillStyle = '#c9b8a8';
  c.fillText('Expo Counter', EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h + 14);
  if (ticketQueue.length) {
    c.font = '10px sans-serif'; c.fillStyle = '#f4a65a';
    c.fillText(`${ticketQueue.length} ready: ${ticketQueue.map(t => t.tableName.replace('Table ', 'T')).join(', ')}`, EXPO.x + EXPO.w / 2, EXPO.y - 10);
  }
}

const CHAIR_OFFSETS = [{ dx: 0, dy: -1 }, { dx: 0, dy: 1 }];

function drawTable(c, table, now) {
  const cx = table.x + table.w / 2, cy = table.y + table.h / 2;
  const urgent = (table.state === 'seated' || table.state === 'check') && (Date.now() - table.sinceAt) / 1000 > GRACE;
  const chairSpots = CHAIR_OFFSETS.map(o => ({ dx: o.dx * (table.w / 2 - 4), dy: o.dy * (table.h / 2 + 12) }));

  c.fillStyle = '#4a372a';
  chairSpots.forEach(p => drawRoundedRect(c, cx + p.dx - 10, cy + p.dy - 10, 20, 20, 5, '#4a372a', '#2a1f18'));

  c.beginPath();
  c.ellipse(cx, cy, table.w / 2 - 6, table.h / 2 - 14, 0, 0, Math.PI * 2);
  c.fillStyle = '#5a4536'; c.fill();
  c.strokeStyle = urgent ? '#d9534f' : '#2a1f18'; c.lineWidth = urgent ? 3 : 2; c.stroke();

  c.beginPath();
  c.ellipse(cx, cy, table.w / 2 - 16, table.h / 2 - 22, 0, 0, Math.PI * 2);
  c.fillStyle = '#e8d9c5'; c.fill();

  if (table.state !== 'empty') {
    const flicker = 0.75 + 0.25 * Math.sin(now / 180 + table.id * 10);
    const candleGlow = c.createRadialGradient(cx, cy, 0, cx, cy, 22);
    candleGlow.addColorStop(0, `rgba(255,190,90,${0.55 * flicker})`);
    candleGlow.addColorStop(1, 'rgba(255,190,90,0)');
    c.fillStyle = candleGlow; c.beginPath(); c.arc(cx, cy, 22, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffdca0'; c.beginPath(); c.arc(cx, cy - 2, 3 * flicker, 0, Math.PI * 2); c.fill();

    drawCustomers(c, table, chairSpots, cx, cy, now);
  }

  drawStatusBubble(c, table, cx, table.y - 16, now);

  c.font = 'bold 11px sans-serif'; c.fillStyle = '#f4a65a'; c.textAlign = 'center';
  c.fillText(table.name, cx, table.y - (table.state === 'empty' ? 8 : 32));
}

function drawCustomers(c, table, chairSpots, cx, cy, now) {
  const palette = PARTY_COLORS[(table.partySeed || 0) % PARTY_COLORS.length];
  chairSpots.forEach((p, i) => {
    const bob = Math.sin(now / 700 + table.id * 3 + i) * 1.5;
    const hx = cx + p.dx, hy = cy + p.dy + bob;
    drawRoundedRect(c, hx - 9, hy - 6, 18, 16, 6, palette.shirt, null);
    c.beginPath(); c.fillStyle = palette.skin; c.arc(hx, hy - 10, 7, 0, Math.PI * 2); c.fill();
  });
}

function drawStatusBubble(c, table, bx, by, now) {
  let icon;
  switch (table.state) {
    case 'seated': icon = '💭'; break;
    case 'waiting': icon = table.ticketCreated ? '⏳' : '🍳'; break;
    case 'eating': icon = table.orderEmoji || '😋'; break;
    case 'check': icon = '🧾'; break;
    default: return;
  }
  const bounce = Math.sin(now / 300) * 1.5;
  c.font = '16px sans-serif'; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
  c.fillText(icon, bx, by + bounce);
}

function drawPlayer(c, now) {
  const px = player.x, py = player.y;
  const moving = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].some(k => keysDown.has(k));
  const bob = moving ? Math.sin(now / 90) * 2 : 0;

  c.beginPath(); c.fillStyle = 'rgba(0,0,0,0.35)';
  c.ellipse(px + PLAYER_SIZE / 2, py + PLAYER_SIZE + 2, PLAYER_SIZE / 2 - 2, 5, 0, 0, Math.PI * 2); c.fill();

  drawRoundedRect(c, px, py + bob, PLAYER_SIZE, PLAYER_SIZE, 8, '#3a2c22', '#1b140f');
  drawRoundedRect(c, px + 5, py + bob + 10, PLAYER_SIZE - 10, PLAYER_SIZE - 12, 4, '#f3e9df', null);
  c.beginPath(); c.fillStyle = '#e8b98c'; c.arc(px + PLAYER_SIZE / 2, py + bob + 2, 8, 0, Math.PI * 2); c.fill();

  if (player.carrying) {
    c.font = '18px sans-serif'; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
    c.fillText(player.carrying.emoji, px + PLAYER_SIZE / 2, py + bob - 10);
    c.font = '10px sans-serif'; c.fillStyle = '#f4a65a';
    c.fillText(player.carrying.tableName.replace('Table ', 'T'), px + PLAYER_SIZE / 2, py + bob - 24);
  }

  if (player.stamina < STAMINA_MAX - 0.5) {
    const barW = 26, barH = 4;
    const barX = px + PLAYER_SIZE / 2 - barW / 2;
    const barY = py + bob - (player.carrying ? 40 : 18);
    const pct = clamp(player.stamina / STAMINA_MAX, 0, 1);
    drawRoundedRect(c, barX, barY, barW, barH, 2, 'rgba(0,0,0,0.5)', null);
    const fillColor = player.exhausted ? '#d9534f' : (pct > 0.5 ? '#4caf79' : pct > 0.25 ? '#e0b03c' : '#d9534f');
    drawRoundedRect(c, barX, barY, barW * pct, barH, 2, fillColor, null);
  }
}

function drawVignette(c) {
  const grad = c.createRadialGradient(CANVAS_W / 2, CANVAS_H / 2, CANVAS_H / 3, CANVAS_W / 2, CANVAS_H / 2, CANVAS_W / 1.3);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.5)');
  c.fillStyle = grad; c.fillRect(0, 0, CANVAS_W, CANVAS_H);
}

function render2DGame(now) {
  if (!ctx) return;
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  drawFloor(ctx);
  drawNightWindow(ctx, now);
  drawStringLights(ctx, now);
  drawPlant(ctx, 6, CANVAS_H - 70);
  drawPlant(ctx, CANVAS_W - 32, CANVAS_H - 70);
  drawSinkStation(ctx);
  drawExpoStation(ctx, now);
  tables.forEach(table => drawTable(ctx, table, now));
  drawPlayer(ctx, now);

  const target = nearestInteractable();
  if (target && !state.paused) {
    const prompt = getPromptText(target);
    if (prompt) {
      ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
      const tw = ctx.measureText(prompt).width + 16;
      const px2 = player.x + PLAYER_SIZE / 2;
      const py2 = player.y - (player.carrying ? 34 : 14);
      drawRoundedRect(ctx, px2 - tw / 2, py2 - 20, tw, 20, 6, 'rgba(226,119,46,0.92)', null);
      ctx.fillStyle = '#1b1410';
      ctx.fillText(prompt, px2, py2 - 6);
    }
  }
  ctx.textAlign = 'left';

  drawVignette(ctx);
}

function getPromptText(target) {
  if (target.type === 'sink') return '[E] Wash Hands';
  if (target.type === 'expo') {
    if (player.carrying) return null;
    return ticketQueue.length ? '[E] Grab Plate' : null;
  }
  if (target.type === 'table') {
    const t = target.table;
    if (t.state === 'seated') return '[E] Take Order';
    if (t.state === 'waiting') return (player.carrying && player.carrying.tableId === t.id) ? '[E] Deliver Food' : null;
    if (t.state === 'check') return '[E] Bring Check';
  }
  return null;
}

/* ---------------------------------------------------------------------- */
/* Main loop                                                              */
/* ---------------------------------------------------------------------- */

function loop(now) {
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (state.running && !state.paused) {
    movePlayer(dt);
    updateWorld(dt);
  }
  if (state.running) {
    render2DGame(now);
    updateHud();
    const logEl = document.getElementById('game-log');
    if (logEl) logEl.textContent = state.lastLog;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/* ---------------------------------------------------------------------- */
/* Summary                                                                 */
/* ---------------------------------------------------------------------- */

function endShift() {
  state.running = false;
  hudEl.classList.add('hidden');

  let inspectorResult;
  if (state.safety === 0) {
    inspectorResult = "No inspector drama tonight — every safety call held up. Maple & Main stays clean on paper.";
  } else if (state.safety === 1) {
    inspectorResult = "An inspector happens to stop by this week. One violation gets flagged and corrected on the spot — a warning, not a shutdown.";
  } else {
    inspectorResult = "The inspector shows up Friday night, finds multiple violations, and the restaurant is written up — exactly what the owner warned about pre-shift.";
  }

  const avgTicket = state.ticketTimes.length
    ? `${(state.ticketTimes.reduce((a, b) => a + b, 0) / state.ticketTimes.length).toFixed(1)}s`
    : '—';

  const score = state.satisfaction + state.tablesServed * 3 - state.errors * 8 - state.safety * 15;
  let grade, gradeColor;
  if (score >= 95) { grade = "A"; gradeColor = 'var(--good)'; }
  else if (score >= 70) { grade = "B"; gradeColor = 'var(--good)'; }
  else if (score >= 45) { grade = "C"; gradeColor = 'var(--warn)'; }
  else { grade = "D"; gradeColor = 'var(--bad)'; }

  render(`
    <div class="card">
      <span class="tag">Shift Summary</span>
      <h1>Service is done.</h1>
      <div class="grade" style="color:${gradeColor}">${grade}</div>
      <div class="summary-row"><span>Customer Satisfaction</span><strong>${clamp(Math.round(state.satisfaction), 0, 100)}%</strong></div>
      <div class="summary-row"><span>Tables Served</span><strong>${state.tablesServed}</strong></div>
      <div class="summary-row"><span>Average Ticket Time</span><strong>${avgTicket}</strong></div>
      <div class="summary-row"><span>Service Errors</span><strong>${state.errors}</strong></div>
      <div class="summary-row"><span>Food Safety Violations</span><strong>${state.safety}</strong></div>
      <div class="feedback ${state.safety > 0 ? 'bad' : ''}" style="margin-top:18px">
        <span class="verdict">Health Inspector Outcome</span>
        <p style="margin:0">${inspectorResult}</p>
      </div>
      <footer class="center">
        <button class="btn btn-primary" id="restart-btn">Run the Shift Again</button>
      </footer>
    </div>
  `);
  document.getElementById('restart-btn').onclick = screenIntro;
}

/* ---------------------------------------------------------------------- */
screenIntro();
