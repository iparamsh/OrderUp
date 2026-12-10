/* ==========================================================================
   Order Up! — "Friday Night Rush"
   Top-down walk-around restaurant simulator. WASD/arrows/E are optional
   desktop shortcuts; tap/click drives everything else, including movement.
   You carry one plate at a time from the expo counter to the matching
   table. Scripted story beats (see story.js) replace the old random
   food-safety pop-ups — each one fires once, hooked into the existing
   interactions (openOrderFlow, onExpoInteract, onSinkInteract,
   deliverToTable, settleCheck). The safety score stays hidden until the
   Inspector's Report at the end of the shift.
   ========================================================================== */

const CANVAS_W = 800, CANVAS_H = 480;
const PLAYER_SIZE = 28;
const SPEED = 190; // px/sec
const SPRINT_MULTIPLIER = 1.6; // held Shift (keyboard only — no sprint on touch)
const STAMINA_MAX = 100;
const STAMINA_DRAIN_PER_SEC = 70;
const STAMINA_RECOVER_PER_SEC = 28;
const STAMINA_RESUME_THRESHOLD = 35;

const SPAWN_MIN = 4, SPAWN_MAX = 7;     // seconds an empty table waits before a new party sits (shrinks over the shift)
const COOK_MIN = 4, COOK_MAX = 6;       // seconds a ticket takes to cook
const EAT_MIN = 5, EAT_MAX = 9;         // seconds a party spends eating
const GRACE = 7;               // seconds before a neglected table/ticket starts costing tip/safety
const MAX_WAIT = 20;           // seconds before a neglected table/ticket forces a bad outcome
const INTERACT_MARGIN = 20;   // how close you need to stand to interact
const MOVE_ARRIVE_DIST = 6;   // px — close enough to a tap target to stop

const FOOD_OPTIONS = [
  { emoji: '🍔', name: 'Burger' },
  { emoji: '🥗', name: 'Salad' },
  { emoji: '🍝', name: 'Pasta' },
  { emoji: '🥪', name: 'Chicken Sandwich' }
];

function randomFood() { return FOOD_OPTIONS[Math.floor(Math.random() * FOOD_OPTIONS.length)]; }

/* ---------------------------------------------------------------------- */
/* Story clock — FRI 4:45 PM (pre-shift) to FRI 8:10 PM (report)         */
/* ---------------------------------------------------------------------- */

const STORY_START_MIN = 16 * 60 + 45;  // 4:45 PM
const FLOOR_OPEN_MIN = 17 * 60;        // 5:00 PM
const REPORT_MIN = 20 * 60 + 10;       // 8:10 PM
const STORY_MINUTES_PER_REAL_SECOND = 1.0; // floor (5:00->~7:50 PM, 170 story-min) runs in ~170 real seconds

function parseStoryTime(str) {
  const m = str && str.match(/(\d+):(\d+)\s*(AM|PM)/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const ap = m[3].toUpperCase();
  if (ap === 'PM' && h !== 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  return h * 60 + mm;
}

function jumpClockTo(minutes) {
  if (minutes == null) return;
  state.storyClockMin = Math.max(state.storyClockMin, minutes);
}

function formatStoryClock(minutes) {
  const h24 = Math.floor(minutes / 60);
  const mm = Math.floor(minutes % 60);
  const h12 = ((h24 % 12) || 12);
  const ap = h24 >= 12 ? 'PM' : 'AM';
  return `FRI ${h12}:${String(mm).padStart(2, '0')} ${ap}`;
}

/* ---------------------------------------------------------------------- */
/* World objects                                                          */
/* ---------------------------------------------------------------------- */

const SINK = { x: 16, y: 34, w: 76, h: 58, label: '🚰' };
const THREE_COMP = { x: 104, y: 34, w: 76, h: 58, label: '🧽' };
const SHELF = { x: 192, y: 34, w: 66, h: 58, label: '🧴' };
const EXPO = { x: 650, y: 34, w: 110, h: 70, label: '🍽️' };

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

const TABLE_DEFS = [
  { id: 0, name: 'Table 1', x: 150, y: 150, w: 150, h: 90 },
  { id: 1, name: 'Table 2', x: 500, y: 150, w: 150, h: 90 },
  { id: 2, name: 'Table 3', x: 50, y: 300, w: 150, h: 90 },
  { id: 3, name: 'Table 4', x: 600, y: 300, w: 150, h: 90 },
  { id: 4, name: 'Table 12', x: 325, y: 300, w: 150, h: 90 }
];

function createTables() {
  const now = Date.now();
  return TABLE_DEFS.map(def => {
    const locked = def.name === 'Table 12'; // only Beat 4 seats this one
    const t = { ...def, locked, maxNeglect: 0 };
    if (locked) {
      t.state = 'locked'; t.sinceAt = now; t.spawnAt = Infinity;
    } else {
      t.state = 'empty'; t.sinceAt = now; t.spawnAt = now + randBetween(SPAWN_MIN, SPAWN_MAX) * 1000;
    }
    return t;
  });
}

/* ---------------------------------------------------------------------- */
/* State                                                                  */
/* ---------------------------------------------------------------------- */

/* GDD scoring: hidden safety score starts at 100. Minor −5, serious −15,
   critical ends the shift (handled by the caller). Never shown during play. */
const SAFETY_START = 100;
const SAFETY_PENALTY = { minor: 5, serious: 15, critical: 0 };

const state = {};

function resetRunState() {
  Object.assign(state, {
    running: false, paused: false, pauseStart: 0, lastLog: '',
    lastScene: 'dining', reportShown: false,
    safety: SAFETY_START, criticalFailure: false, mistakes: [], overcautious: [], hiddenReveals: [],
    tips: 0, tipsFrozen: false, tablesServed: 0, ticketTimes: [],
    storyClockMin: STORY_START_MIN, servicePaused: false, restaurantClosed: false,
    cookTimeMultiplier: 1, handsNeedWashing: false,
    beat3m1Done: false, beat3m2Done: false, beat3m3Done: false,
    beat3m4Pending: false, beat3m4Done: false,
    beat4Seated: false, beat4Done: false, beat4PassDone: false, beat4ReactionDone: false,
    beat6Done: false, beat6WrongPathPending: false,
    pendingPassEvent: null,
    choiceLog: [], miniGameLog: [],
    preTestAnswers: null, preTestScore: null, preTestSkipped: false, userPaused: false, endedEarly: false, shiftStarted: false, inPostTest: false, resultsShown: false, postTestAnswers: null, postTestScore: null,
    runId: 'run_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
  });
}
resetRunState();

let tables = [];
let table12 = null;
let ticketQueue = [];
let player = { x: 370, y: 420, carrying: null, stamina: STAMINA_MAX, exhausted: false, moveTarget: null, moveQueue: [] };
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
function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function expand(rect, m) { return { x: rect.x - m, y: rect.y - m, w: rect.w + m * 2, h: rect.h + m * 2 }; }

// Tables draw as an inset ellipse (see drawTable), not their full x/y/w/h
// bounding box — collision uses this tighter rect so the solid area matches
// what's actually visible, instead of blocking the open-looking corners.
function tableSolidRect(t) { return { x: t.x + 6, y: t.y + 14, w: t.w - 12, h: t.h - 28 }; }
function playerRect() { return { x: player.x, y: player.y, w: PLAYER_SIZE, h: PLAYER_SIZE }; }
function logEvent(msg) { state.lastLog = msg; }

function addMistake(beat, what, rule, severity = 'serious') {
  state.mistakes.push({ beat, what, rule, severity });
  state.safety -= SAFETY_PENALTY[severity] || 0;
  if (severity === 'critical') state.criticalFailure = true;
}
function addOvercautious(beat, what, rule) { state.overcautious.push({ beat, what, rule }); }
function addHiddenReveal(text) { if (!state.hiddenReveals.includes(text)) state.hiddenReveals.push(text); }
function logChoice(beat, panel, pickIndex, extra) {
  state.choiceLog.push(Object.assign({
    runId: state.runId, beat, panel,
    pick: pickIndex == null ? null : LETTERS[pickIndex],
    storyTime: state.storyClockMin, realTimestamp: Date.now()
  }, extra || {}));
}
function logMiniGame(beat, panel, result) {
  state.miniGameLog.push({ runId: state.runId, beat, panel, result, storyTime: state.storyClockMin, realTimestamp: Date.now() });
}

function ticketsWaiting() {
  if (state.servicePaused) return 0;
  return tables.filter(t => !t.locked && (t.state === 'seated' || t.state === 'waiting')).length;
}

function addTip(amount) {
  if (state.tipsFrozen) return;
  state.tips = Math.max(0, state.tips + amount);
}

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

/* Phase label shown at the left of the HUD (artist frames). Boundaries follow
   the beat windows in story.js. */
function phaseLabel() {
  if (state.reportShown) return 'END OF SHIFT';
  const m = state.storyClockMin;
  if (m < FLOOR_OPEN_MIN) return 'PHASE 1 · PRE-SHIFT';
  if (m < 17 * 60 + 30) return 'PHASE 2 · DOORS OPEN';
  if (m < 18 * 60 + 30) return 'PHASE 3 · THE BURGER TABLE';
  if (m < 19 * 60 + 10) return 'PHASE 4 · TABLE 12';
  if (m < 19 * 60 + 45) return 'PHASE 5 · THE RUSH';
  return 'PHASE 6 · THE CLIMAX';
}

function updateHud() {
  hudEl.classList.remove('hidden');
  document.getElementById('hud-phase').textContent = phaseLabel();
  document.getElementById('stat-clock').textContent = formatStoryClock(state.storyClockMin);
  document.getElementById('stat-tips').textContent = `$${Math.round(state.tips)}${state.tipsFrozen ? ' (frozen)' : ''}`;
  document.getElementById('stat-tickets').textContent = state.reportShown ? '0' : String(ticketsWaiting());
}

/* ---------------------------------------------------------------------- */
/* Generic story-panel engine (reuses the overlay modal)                  */
/* ---------------------------------------------------------------------- */

/* Artist sprites (assets/, cut from the artist's frames). Characters without
   a drawing yet fall back to a plain neutral figure. */
const CHARACTER_SPRITES = {
  YOU: 'assets/char-you.png',
  Jess: 'assets/char-jess.png',
  Marco: 'assets/char-marco.png',
  Daniel: 'assets/char-daniel.png',
  Friend: 'assets/char-friend.png',
  Inspector: 'assets/char-inspector.png'
};
const STAFF_ROLES = ['Owner', 'Manager', 'Coworker'];

function renderFiguresHTML(figures) {
  if (!figures || !figures.length) return '';
  return `<div class="figure-row count-${Math.min(figures.length, 4)}">${figures.map(f => {
    const sprite = CHARACTER_SPRITES[f.name];
    const role = f.name === 'Chef' ? 'chef' : STAFF_ROLES.includes(f.name) ? 'staff' : 'guest';
    const body = sprite
      ? `<img class="figure-sprite" src="${sprite}" alt="${f.name}" draggable="false">`
      : `<div class="figure-generic ${role}"><div class="fg-head"></div><div class="fg-body"></div><div class="fg-legs"></div></div>`;
    return `<div class="figure${f.small ? ' small' : ''}">${body}<div class="figure-name">${f.name}</div></div>`;
  }).join('')}</div>`;
}

/* Which background a panel sits on: dining room by default, the kitchen pass
   whenever the chef is in the scene, the handwash-sink wall for sink moments.
   Panels with no people or objects keep the previous scene. */
const SCENE_CLASSES = { dining: 'scene-dining', pass: 'scene-pass', sink: 'scene-sink' };
function sceneFor(panel) {
  if (panel.scene) return panel.scene;
  const names = (panel.figures || []).map(f => f.name);
  const speaker = panel.speech ? panel.speech.speaker : '';
  if (names.includes('Chef') || /CHEF/.test(speaker)) return 'pass';
  if ((panel.dashed || []).some(d => /SINK|SANITIZER/.test(d.label))) return 'sink';
  if (!names.length && !(panel.dashed || []).length && !speaker) return state.lastScene || 'dining';
  return 'dining';
}

function renderSpeechHTML(speech) {
  if (!speech) return '';
  return `<div class="speech-bubble"><span class="speaker-name">${speech.speaker}</span><p>${speech.text}</p></div>`;
}

function renderDashedBoxesHTML(dashed) {
  if (!dashed || !dashed.length) return '';
  return `<div class="dashed-row">${dashed.map((d, i) => `
    <div class="dashed-box">
      <div class="dashed-label">${d.label}</div>
      <div class="dashed-caption">${d.caption || ''}${d.note ? ` <button class="reveal-btn" data-reveal="${i}" type="button">*</button>` : ''}</div>
      ${d.hidden ? `<div class="dashed-hidden" id="dashed-hidden-${i}" style="display:none">${d.hidden}</div>` : ''}
    </div>`).join('')}</div>`;
}

/**
 * panel: { time?, figures?, speech?, dashed?, prompt?, choices?: string[] }
 * onAdvance(choiceIndexOrNull)
 */
function showPanel(panel, onAdvance) {
  if (panel.time) jumpClockTo(parseStoryTime(panel.time));
  updateHud();
  ensureOverlayRoot();
  const root = document.getElementById('overlay-root');
  const hasChoices = !!(panel.choices && panel.choices.length);
  const scene = sceneFor(panel);
  state.lastScene = scene;
  // Layout follows the artist frames: scene background, characters standing
  // bottom-left, speech bubble and choice card stacked on the right.
  root.innerHTML = `
    <div class="modal-overlay scene ${SCENE_CLASSES[scene]}" id="story-overlay">
      <div class="scene-figures">${renderFiguresHTML(panel.figures)}</div>
      <div class="scene-panels">
        ${renderSpeechHTML(panel.speech)}
        ${renderDashedBoxesHTML(panel.dashed)}
        ${(panel.prompt || hasChoices) ? `
          <div class="scene-card">
            ${panel.prompt ? `<p class="story-prompt">${panel.prompt}</p>` : ''}
            ${hasChoices ? `<div class="choice-list">${panel.choices.map((c, i) => `
              <button class="choice-btn" data-i="${i}" type="button"><span class="choice-letter">${LETTERS[i]}</span><span>${c}</span></button>`).join('')}</div>` : ''}
          </div>` : ''}
        ${hasChoices ? '' : `<div class="tap-hint">Tap to continue &#9656;</div>`}
      </div>
    </div>`;

  root.querySelectorAll('.reveal-btn').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const el = document.getElementById('dashed-hidden-' + btn.dataset.reveal);
      if (el) el.style.display = 'block';
    };
  });

  if (hasChoices) {
    root.querySelectorAll('.choice-btn').forEach(btn => {
      btn.onclick = (e) => { e.stopPropagation(); clearOverlay(); onAdvance(Number(btn.dataset.i)); };
    });
  } else {
    document.getElementById('story-overlay').onclick = () => { clearOverlay(); onAdvance(null); };
  }
}

/* ---------------------------------------------------------------------- */
/* Intro                                                                   */
/* ---------------------------------------------------------------------- */

function screenIntro() {
  resetRunState();
  updateGameControls();
  state.running = false;
  hudEl.classList.add('hidden');
  render(`
    <div class="card">
      <div class="intro-logo-plate"><img class="intro-logo" src="assets/orderuplogo.png" alt="Order Up! Serve fast, serve safe."></div>
      <p><strong>Friday Night Rush</strong> — you're a server at Maple &amp; Main, a sit-down restaurant in
      King County, Washington. It's Friday, and the dinner rush runs roughly 5–8 PM. The restaurant already
      has one bad health inspection on record, and an inspector could walk in any night this week.</p>

      <div class="tutorial-box">
        <h2 style="margin-top:0">How a Table Works</h2>
        <ol class="tutorial-list">
          <li>Tap a seated table (💭) to take their order — or walk up and press <strong>E</strong>.</li>
          <li>When a plate's ready, tap the expo counter (🔔) to grab it.</li>
          <li>Carry it to the matching table and tap to deliver. You can only carry one plate at a time.</li>
          <li>Once they're done eating (🧾), tap the table again to bring the check and turn it.</li>
        </ol>
        <p class="dim" style="margin-bottom:0">A few moments tonight will interrupt with a choice. Take your
        time — the floor pauses while you decide.</p>
      </div>

      <p>Tap where you want to go, or walk with <strong>WASD</strong> / the arrow keys and hold
      <strong>Shift</strong> to sprint on desktop.</p>
      <button class="btn btn-primary" id="start-btn">Start Shift</button>
    </div>
  `);
  document.getElementById('start-btn').onclick = () => {
    screenTest('pre', (answers) => {
      state.preTestAnswers = answers;
      state.preTestScore = answers.filter((a, i) => a === TEST_QUESTIONS[i].correct).length;
      runBeat1(openFloor);
    }, () => {
      // Skipped: no pre-test answers are recorded (scores stay null).
      state.preTestSkipped = true;
      runBeat1(openFloor);
    });
  };
}

/* ---------------------------------------------------------------------- */
/* Pre/post test                                                          */
/* ---------------------------------------------------------------------- */

// onSkip (optional): shows a Skip button that jumps straight past the quiz.
function screenTest(mode, onDone, onSkip) {
  let idx = 0;
  const answers = [];
  function showQ() {
    if (idx >= TEST_QUESTIONS.length) { onDone(answers); return; }
    const q = TEST_QUESTIONS[idx];
    render(`
      <div class="card">
        <span class="tag">${mode === 'pre' ? 'Pre-Shift Quiz' : 'Post-Shift Quiz'} &middot; ${idx + 1}/${TEST_QUESTIONS.length}</span>
        <h1 style="font-size:1.3rem">${q.q}</h1>
        <div class="choice-list">
          ${q.choices.map((c, i) => `<button class="btn choice-btn" data-i="${i}" type="button">${LETTERS[i]}. ${c}</button>`).join('')}
        </div>
        ${onSkip ? '<footer class="center"><button class="btn" id="skip-test-btn" type="button">Skip quiz</button></footer>' : ''}
      </div>
    `);
    if (onSkip) document.getElementById('skip-test-btn').onclick = () => onSkip();
    screenEl.querySelectorAll('.choice-btn').forEach(btn => {
      btn.onclick = () => { answers.push(Number(btn.dataset.i)); idx += 1; showQ(); };
    });
  }
  showQ();
}

/* ---------------------------------------------------------------------- */
/* Beat 1 — Pre-shift: Sick Coworkers (4:45–4:52 PM)                      */
/* ---------------------------------------------------------------------- */

function runBeat1(onComplete) {
  state.shiftStarted = true;
  updateGameControls();
  render(''); // the pre-shift dialogue plays on a clear base layer, not the last quiz question
  ensureOverlayRoot();
  showPanel(BEAT1.p1, () => {
    showPanel(BEAT1.p2, () => {
      showPanel(BEAT1.p3, (pick) => {
        logChoice('beat1', 'p3', pick, { correct: pick === BEAT1.p3.correctIndex });
        if (pick === BEAT1.p3.correctIndex) {
          showPanel(BEAT1.p4_manager, () => {
            beat1Marco(onComplete);
          });
        } else {
          showPanel(BEAT1.p5_nothing, () => {
            const m = (pick === 1) ? BEAT1.mistakeB : BEAT1.mistakeAC;
            addMistake('beat1', m.what, m.rule, m.severity);
            addHiddenReveal(BEAT1.hiddenReveal);
            beat1Marco(onComplete);
          });
        }
      });
    });
  });
}

function beat1Marco(onComplete) {
  showPanel(BEAT1.p6, () => {
    showPanel(BEAT1.p7, (pick) => {
      logChoice('beat1', 'p7', pick, { correct: pick === BEAT1.p7.correctIndex });
      if (pick === BEAT1.p7.correctIndex) {
        onComplete();
      } else {
        showPanel(BEAT1.p8_manager, () => {
          state.cookTimeMultiplier = 1.3;
          addOvercautious('beat1', BEAT1.overcautiousMarco.what, BEAT1.overcautiousMarco.rule);
          onComplete();
        });
      }
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Beat 2 — PLACEHOLDER. Not storyboarded yet — do not invent content.    */
/* Would sit between Beat 1 (pre-shift, ends ~5:00 PM) and Beat 3 (starts  */
/* ~5:25 PM). When storyboarded: add its dialogue/choices to story.js as  */
/* BEAT2, add a runBeat2(table) driver here following the same shape as   */
/* runBeat3Moment1, and hook it into whichever interaction its storyboard */
/* specifies (openOrderFlow / onExpoInteract / onSinkInteract / etc.),    */
/* gated on a `FRI h:mm PM` story-clock window like the other beats.      */
/* ---------------------------------------------------------------------- */

/* ---------------------------------------------------------------------- */
/* Shift setup                                                            */
/* ---------------------------------------------------------------------- */

function openFloor() {
  jumpClockTo(FLOOR_OPEN_MIN);
  state.running = true;
  state.paused = false;
  state.lastLog = 'Service has started.';
  partySeedCounter = 0;
  tables = createTables();
  table12 = tables.find(t => t.name === 'Table 12');
  ticketQueue = [];
  player = { x: 370, y: 420, carrying: null, stamina: STAMINA_MAX, exhausted: false, moveTarget: null, moveQueue: [] };

  ensureOverlayRoot();
  render(`
    <div class="game-wrap">
      <div class="controls-hint">Tap where you want to go &middot; Tap a table, the expo or the sink to use it
        &middot; Keyboard: WASD/Arrows, Shift to sprint, E to interact</div>
      <div class="game-log" id="game-log"></div>
      <div class="canvas-stage">
        <canvas id="game-canvas" width="${CANVAS_W}" height="${CANVAS_H}"></canvas>
        <div id="toast-root" class="toast-root"></div>
      </div>
    </div>
  `);
  canvasEl = document.getElementById('game-canvas');
  ctx = canvasEl.getContext('2d');
  wireCanvasPointer();
  lastFrame = performance.now();
  updateHud();
}

/* ---------------------------------------------------------------------- */
/* Pause / resume                                                         */
/* ---------------------------------------------------------------------- */

function pauseWorld() {
  if (state.paused) return;
  state.paused = true;
  state.pauseStart = Date.now();
}
function resumeWorld() {
  if (!state.paused) return;
  const pausedMs = Date.now() - state.pauseStart;
  tables.forEach(t => {
    t.sinceAt += pausedMs;
    ['cookReadyAt', 'eatReadyAt', 'spawnAt', 'orderPlacedAt'].forEach(k => {
      if (t[k] && t[k] !== Infinity) t[k] += pausedMs;
    });
  });
  ticketQueue.forEach(tk => { tk.readyAt += pausedMs; });
  if (state.pendingPassEvent) state.pendingPassEvent.deadline += pausedMs;
  state.paused = false;
}

/* ---------------------------------------------------------------------- */
/* Pause game / End game buttons (bottom right)                           */
/* ---------------------------------------------------------------------- */

const controlsEl = document.getElementById('game-controls');
const pauseBtn = document.getElementById('pause-btn');
const endBtn = document.getElementById('end-btn');
const pauseScreenEl = document.getElementById('pause-screen');

// The buttons stay on screen everywhere (title, quiz, story scenes, floor,
// report). The player's pause sits on top of everything: it freezes the floor
// if the floor is running, and the sesame countdown checks it too. A story
// pause underneath is left alone, so resuming never skips a scene.
let worldPausedByPlayer = false;

function setPlayerPause(on) {
  if (on === state.userPaused) return;
  state.userPaused = on;
  if (on) {
    worldPausedByPlayer = state.running && !state.paused;
    if (worldPausedByPlayer) pauseWorld();
  } else {
    if (worldPausedByPlayer) resumeWorld();
    worldPausedByPlayer = false;
  }
  updateGameControls();
}

function updateGameControls() {
  pauseScreenEl.classList.toggle('hidden', !state.userPaused);
  pauseBtn.textContent = state.userPaused ? 'Resume game' : 'Pause game';
  // End game only means something once the shift has started and before the
  // report is up (title, pre-test, report, post-test and results: disabled).
  endBtn.disabled = !state.shiftStarted || state.reportShown || state.userPaused;
}

pauseBtn.onclick = () => setPlayerPause(!state.userPaused);

// Ends the shift where it is and shows the inspector's report, which offers
// the post-test and Quit. Open story scenes and mini-games are torn down
// (showReport clears the overlay; the sesame timer checks endedEarly).
endBtn.onclick = () => {
  if (endBtn.disabled) return;
  state.endedEarly = true;
  logEvent('The player ended the shift early.');
  showReport();
};

updateGameControls();

/* ---------------------------------------------------------------------- */
/* Input                                                                   */
/* ---------------------------------------------------------------------- */

const MOVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];

window.addEventListener('keydown', (e) => {
  if (state.userPaused) return;
  const k = e.key.toLowerCase();
  if (MOVE_KEYS.includes(k)) { keysDown.add(k); player.moveTarget = null; player.moveQueue = []; e.preventDefault(); }
  if (k === 'shift') keysDown.add('shift');
  if (k === 'e') {
    if (!keysDown.has('e')) tryInteract();
    keysDown.add('e');
  }
});
window.addEventListener('keyup', (e) => { keysDown.delete(e.key.toLowerCase()); });

function toCanvasCoords(clientX, clientY) {
  const rect = canvasEl.getBoundingClientRect();
  const scaleX = CANVAS_W / rect.width, scaleY = CANVAS_H / rect.height;
  return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
}

function pointInRect(pt, r) { return pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h; }

function cookPassRect() {
  return { x: EXPO.x - 20, y: EXPO.y + EXPO.h + 2, w: EXPO.w + 40, h: 40 };
}

function wireCanvasPointer() {
  canvasEl.addEventListener('pointerdown', (e) => {
    if (!state.running) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    if (state.pendingPassEvent && !state.pendingPassEvent.resolved && pointInRect(pt, cookPassRect())) {
      resolvePassEvent(true);
      return;
    }
    if (state.paused) return;
    const obj = objectAt(pt);
    if (obj) setMovePath(obj.cx, obj.cy, obj.interact);
    else setMovePath(pt.x, pt.y, null);
  });
}

/* ---------------------------------------------------------------------- */
/* Lightweight grid pathfinding for tap-to-move                          */
/* The floor's two table rows sit close enough together that a straight   */
/* line toward a tapped target can cut through an obstacle with no clean  */
/* per-axis slide around it. A coarse BFS over a 20px grid, simplified by */
/* line-of-sight, keeps movement feeling straight-line while guaranteeing */
/* taps on any unlocked object are actually reachable.                    */
/* ---------------------------------------------------------------------- */

const GRID_CELL = 20;
const GRID_COLS = CANVAS_W / GRID_CELL;
const GRID_ROWS = CANVAS_H / GRID_CELL;

function currentSolids() { return [SINK, EXPO, THREE_COMP, SHELF, ...tables.filter(t => !t.locked).map(tableSolidRect)]; }

function isCellBlocked(col, row, solids) {
  const pad = PLAYER_SIZE / 2 + 2;
  const cx = col * GRID_CELL + GRID_CELL / 2, cy = row * GRID_CELL + GRID_CELL / 2;
  const rect = { x: cx - pad, y: cy - pad, w: pad * 2, h: pad * 2 };
  return solids.some(s => rectsOverlap(rect, s));
}

function hasLineOfSight(ax, ay, bx, by, solids) {
  const pad = PLAYER_SIZE / 2;
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 6));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    const rect = { x: x - pad, y: y - pad, w: pad * 2, h: pad * 2 };
    if (solids.some(s => rectsOverlap(rect, s))) return false;
  }
  return true;
}

function findPath(startX, startY, targetX, targetY) {
  const solids = currentSolids();
  const toCell = (x, y) => ({ col: clamp(Math.floor(x / GRID_CELL), 0, GRID_COLS - 1), row: clamp(Math.floor(y / GRID_CELL), 0, GRID_ROWS - 1) });
  const start = toCell(startX, startY);
  let goal = toCell(targetX, targetY);

  const nudgeToOpenCell = (cell) => {
    if (!isCellBlocked(cell.col, cell.row, solids)) return cell;
    for (let r = 1; r <= 4; r++) {
      for (let dc = -r; dc <= r; dc++) {
        for (let dr = -r; dr <= r; dr++) {
          const c = cell.col + dc, rr = cell.row + dr;
          if (c < 0 || c >= GRID_COLS || rr < 0 || rr >= GRID_ROWS) continue;
          if (!isCellBlocked(c, rr, solids)) return { col: c, row: rr };
        }
      }
    }
    return cell;
  };
  goal = nudgeToOpenCell(goal);
  const startOpen = nudgeToOpenCell(start);

  const key = (c, r) => r * GRID_COLS + c;
  const visited = new Uint8Array(GRID_COLS * GRID_ROWS);
  const prev = new Int32Array(GRID_COLS * GRID_ROWS).fill(-1);
  const queue = [startOpen];
  visited[key(startOpen.col, startOpen.row)] = 1;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  let qi = 0;
  let foundGoal = (startOpen.col === goal.col && startOpen.row === goal.row);
  while (qi < queue.length && !foundGoal) {
    const cur = queue[qi++];
    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc, nr = cur.row + dr;
      if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue;
      if (visited[key(nc, nr)]) continue;
      if (isCellBlocked(nc, nr, solids)) continue;
      if (dc !== 0 && dr !== 0 && isCellBlocked(cur.col + dc, cur.row, solids) && isCellBlocked(cur.col, cur.row + dr, solids)) continue;
      visited[key(nc, nr)] = 1;
      prev[key(nc, nr)] = key(cur.col, cur.row);
      queue.push({ col: nc, row: nr });
      if (nc === goal.col && nr === goal.row) { foundGoal = true; break; }
    }
  }
  if (!foundGoal) return [{ x: targetX, y: targetY }];

  const cells = [];
  let k = key(goal.col, goal.row);
  while (k !== -1) {
    const col = k % GRID_COLS, row = Math.floor(k / GRID_COLS);
    cells.push({ x: col * GRID_CELL + GRID_CELL / 2, y: row * GRID_CELL + GRID_CELL / 2 });
    k = prev[k];
  }
  cells.reverse();
  cells.push({ x: targetX, y: targetY });

  const simplified = [cells[0]];
  let i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    while (j > i + 1 && !hasLineOfSight(cells[i].x, cells[i].y, cells[j].x, cells[j].y, solids)) j--;
    simplified.push(cells[j]);
    i = j;
  }
  return simplified.slice(1);
}

function setMovePath(targetX, targetY, interactAfter) {
  const path = findPath(player.x + PLAYER_SIZE / 2, player.y + PLAYER_SIZE / 2, targetX, targetY);
  if (!path.length) { player.moveTarget = { x: targetX, y: targetY, interactAfter }; player.moveQueue = []; return; }
  player.moveQueue = path.map((wp, i) => ({ x: wp.x, y: wp.y, interactAfter: i === path.length - 1 ? interactAfter : null }));
  player.moveTarget = player.moveQueue.shift();
}

function objectAt(pt) {
  // Sink/expo route through the open corridor just below them rather than their
  // exact center — they sit in a tight row with the 3-comp sink and the
  // sanitizer/gloves shelf, and a straight line into the dead center can wedge
  // the player against a neighboring solid with no way to slide around it.
  if (pointInRect(pt, SINK)) return { cx: SINK.x + SINK.w / 2, cy: SINK.y + SINK.h + 10, interact: { type: 'sink' } };
  if (pointInRect(pt, EXPO)) return { cx: EXPO.x + EXPO.w / 2, cy: EXPO.y + EXPO.h + 10, interact: { type: 'expo' } };
  for (const t of tables) {
    if (t.locked) continue;
    if (pointInRect(pt, t)) return { cx: t.x + t.w / 2, cy: t.y + t.h / 2, interact: { type: 'table', tableId: t.id } };
  }
  return null;
}

function tryInteract() {
  if (!state.running || state.paused) return;
  if (state.pendingPassEvent && !state.pendingPassEvent.resolved) {
    const near = nearestInteractable();
    if (near && near.type === 'expo') { resolvePassEvent(true); return; }
  }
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
    if (t.locked) continue;
    if (rectsOverlap(pr, expand(t, INTERACT_MARGIN))) return { type: 'table', table: t };
  }
  return null;
}

function sameInteractTarget(near, wanted) {
  if (!near || !wanted) return false;
  if (near.type !== wanted.type) return false;
  if (wanted.type === 'table') return near.table && near.table.id === wanted.tableId;
  return true;
}

function updateTapMovement() {
  if (!player.moveTarget) return;
  const mt = player.moveTarget;
  if (mt.interactAfter) {
    const near = nearestInteractable();
    if (sameInteractTarget(near, mt.interactAfter)) {
      player.moveTarget = null;
      player.moveQueue = [];
      tryInteract();
      return;
    }
  }
  const cx = player.x + PLAYER_SIZE / 2, cy = player.y + PLAYER_SIZE / 2;
  const dist = Math.hypot(mt.x - cx, mt.y - cy);
  if (dist < MOVE_ARRIVE_DIST) {
    player.moveTarget = (player.moveQueue && player.moveQueue.length) ? player.moveQueue.shift() : null;
  }
}

/* ---------------------------------------------------------------------- */
/* Interactions                                                           */
/* ---------------------------------------------------------------------- */

function onSinkInteract() {
  state.handsNeedWashing = false;
  if (!state.beat6Done && state.storyClockMin >= parseStoryTime('FRI 7:45 PM')) { runBeat6(false); return; }
  if (state.beat3m4Pending && !state.beat3m4Done) { runBeat3Moment4(); return; }
  logEvent('You wash your hands. 🧼');
}

function onExpoInteract() {
  if (player.carrying) { logEvent("Hands are full — deliver what you're carrying first."); return; }
  if (ticketQueue.length === 0) { logEvent("Nothing's ready to grab yet."); return; }
  if (!state.beat6Done && state.storyClockMin >= parseStoryTime('FRI 7:45 PM')) { runBeat6(false); return; }
  if (state.beat3m4Pending && !state.beat3m4Done) { runBeat3Moment4(); return; }
  if (!state.beat3m3Done && state.storyClockMin >= parseStoryTime('FRI 5:50 PM')) { runBeat3Moment3(); return; }
  grabTicket();
}

function grabTicket() {
  const ticket = ticketQueue.shift();
  if (!ticket) return;
  player.carrying = ticket;
  logEvent(`Grabbed the plate for ${ticket.tableName}.`);
}

function onTableInteract(table) {
  if (table.locked) return;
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
  if (table === table12 && !state.beat4Done) { runBeat4(table); return; }
  if (!state.beat3m1Done && state.storyClockMin >= parseStoryTime('FRI 5:25 PM')) { runBeat3Moment1(table); return; }
  if (state.beat3m1Done && !state.beat3m2Done) { runBeat3Moment2(table); return; }
  finalizeOrder(table, table.pendingOrder);
}

function finalizeOrder(table, food) {
  const now = Date.now();
  table.state = 'waiting';
  table.sinceAt = now;
  table.orderEmoji = food.emoji;
  table.orderName = food.name;
  table.orderPlacedAt = now;
  table.cookReadyAt = now + randBetween(COOK_MIN, COOK_MAX) * 1000 * state.cookTimeMultiplier;
  table.ticketCreated = false;
}

function createTicketFor(table, opts) {
  table.ticketCreated = true;
  const ticket = {
    tableId: table.id, tableName: table.name,
    emoji: table.orderEmoji, name: table.orderName, readyAt: Date.now()
  };
  ticketQueue.push(ticket);
  if (!(opts && opts.silent)) {
    logEvent(`${table.name}'s order is up at the expo!`);
    showToast(`🔔 Order up! ${table.name} — ${table.orderName} ready at the expo.`);
  }
  return ticket;
}

function deliverToTable(table) {
  const ticketSeconds = (Date.now() - table.orderPlacedAt) / 1000;
  state.ticketTimes.push(ticketSeconds);
  table.state = 'eating';
  table.sinceAt = Date.now();
  table.eatReadyAt = Date.now() + randBetween(EAT_MIN, EAT_MAX) * 1000;
  player.carrying = null;
  logEvent(`Delivered to ${table.name}.`);

  if (table === table12 && table.table12Compromised && !state.beat4ReactionDone) {
    runBeat4Reaction(table);
  }
}

function settleCheck(table) {
  state.tablesServed += 1;
  let tip;
  if (table.tipOverride !== undefined) tip = table.tipOverride;
  else tip = Math.max(0, randBetween(12, 18) - (table.maxNeglect || 0) * 0.4);
  addTip(tip);
  table.state = 'empty';
  table.sinceAt = Date.now();
  table.spawnAt = Date.now() + randBetween(...spawnDelayRange()) * 1000;
  table.maxNeglect = 0;
  table.tipOverride = undefined;
  logEvent(`${table.name} settled up. Table turned.`);

  // No reminder toast: handwashing is the player's call (GDD: no hints).
  state.handsNeedWashing = true;

  if (!state.beat6Done && state.storyClockMin >= parseStoryTime('FRI 7:45 PM')) { runBeat6(false); return; }
  if (!state.beat3m4Done && !state.beat3m4Pending && state.storyClockMin >= parseStoryTime('FRI 6:05 PM')) {
    state.beat3m4Pending = true;
  }
}

function spawnDelayRange() {
  const span = parseStoryTime('FRI 7:45 PM') - FLOOR_OPEN_MIN;
  const t = clamp((state.storyClockMin - FLOOR_OPEN_MIN) / span, 0, 1);
  return [SPAWN_MIN - t * (SPAWN_MIN - 2), SPAWN_MAX - t * (SPAWN_MAX - 4)];
}

/* ---------------------------------------------------------------------- */
/* Beat 3 — The Burger Table (about 5:30–6:08 PM)                         */
/* ---------------------------------------------------------------------- */

function runBeat3Moment1(table) {
  state.beat3m1Done = true;
  pauseWorld();
  showPanel(BEAT3.m1_p1, () => {
    showPanel(BEAT3.m1_p2, (pick) => {
      logChoice('beat3', 'm1_p2', pick, { correct: pick === BEAT3.m1_p2.correctIndex });
      if (pick === BEAT3.m1_p2.correctIndex) {
        showPanel(BEAT3.m1_p3_correct, () => {
          table.tipOverride = 7;
          resumeWorld();
          finalizeOrder(table, { emoji: '🍔', name: 'Burger' });
        });
      } else {
        addMistake('beat3', BEAT3.m1_mistake.what, BEAT3.m1_mistake.rule, BEAT3.m1_mistake.severity);
        resumeWorld();
        finalizeOrder(table, { emoji: '🍔', name: 'Burger' });
      }
    });
  });
}

function runBeat3Moment2(table) {
  state.beat3m2Done = true;
  pauseWorld();
  showPanel(BEAT3.m2_p1, () => {
    showPanel(BEAT3.m2_p2, (pick) => {
      logChoice('beat3', 'm2_p2', pick, { correct: pick === BEAT3.m2_p2.correctIndex });
      if (pick === BEAT3.m2_p2.correctIndex) {
        resumeWorld();
        finalizeOrder(table, table.pendingOrder);
      } else {
        const text = pick === 0 ? BEAT3.m2_outcomeA : BEAT3.m2_outcomeC;
        const oc = pick === 0 ? BEAT3.m2_overcautiousA : BEAT3.m2_overcautiousC;
        addOvercautious('beat3', oc.what, oc.rule);
        showPanel({ dashed: [{ label: 'OUTCOME', caption: text }] }, () => {
          table.tipOverride = 8;
          resumeWorld();
          finalizeOrder(table, table.pendingOrder);
        });
      }
    });
  });
}

function runBeat3Moment3() {
  state.beat3m3Done = true;
  pauseWorld();
  showPanel(BEAT3.m3_p1, () => {
    ensureOverlayRoot();
    const root = document.getElementById('overlay-root');
    let tapped = null;
    root.innerHTML = `
      <div class="modal-overlay scene scene-pass">
        <div class="scene-panels">
          <div class="scene-card">
            <div class="task-bar"><span>Temp the chicken sandwich before it goes out. Tap a spot to take a reading.</span></div>
            <div class="chicken-shape">
              <button class="temp-spot" data-spot="A" type="button">A</button>
              <button class="temp-spot" data-spot="B" type="button">B</button>
            </div>
            <div class="probe-readout" id="probe-readout">&mdash; &deg;F</div>
            <button class="btn btn-primary" id="therm-continue" disabled type="button">Continue</button>
          </div>
        </div>
      </div>`;
    root.querySelectorAll('.temp-spot').forEach(btn => {
      btn.onclick = () => {
        tapped = btn.dataset.spot;
        document.getElementById('probe-readout').textContent = tapped === 'A' ? '168°F' : '158°F';
        document.getElementById('therm-continue').disabled = false;
      };
    });
    document.getElementById('therm-continue').onclick = () => {
      clearOverlay();
      showPanel(BEAT3.m3_p2, (pick) => {
        const sentBack = pick === 0;
        const correct = tapped === 'B' && sentBack;
        logChoice('beat3', 'm3_p2', pick, { correct, tapped });
        logMiniGame('beat3', 'thermometer', { tapped, sentBack });
        const ticket = ticketQueue[0] || null;
        if (ticket) { ticket.emoji = '🥪'; ticket.name = 'Chicken Sandwich'; }
        const tableForTicket = ticket ? tables.find(t => t.id === ticket.tableId) : null;
        if (correct) {
          showPanel({ speech: BEAT3.m3_correct }, () => {
            if (ticket) {
              ticketQueue.shift();
              if (tableForTicket) {
                tableForTicket.ticketCreated = false;
                tableForTicket.cookReadyAt = Date.now() + randBetween(4, 7) * 1000;
              }
            }
            resumeWorld();
          });
        } else {
          const m = tapped === 'A' ? BEAT3.m3_mistakeThin : BEAT3.m3_mistakeUnder;
          addMistake('beat3', m.what, m.rule, m.severity);
          addHiddenReveal('An illness complaint was linked to it.');
          resumeWorld();
          grabTicket();
        }
      });
    };
  });
}

function runBeat3Moment4() {
  state.beat3m4Done = true;
  state.beat3m4Pending = false;
  pauseWorld();
  showPanel(BEAT3.m4_p1, () => {
    showPanel(BEAT3.m4_p2, (pick) => {
      logChoice('beat3', 'm4_p2', pick, { correct: pick === BEAT3.m4_p2.correctIndex });
      if (pick === BEAT3.m4_p2.correctIndex) {
        showPanel({ dashed: [{ label: 'OUTCOME', caption: BEAT3.m4_correct }] }, () => {
          state.storyClockMin += 2;
          resumeWorld();
        });
      } else {
        const m = pick === 0 ? BEAT3.m4_mistakeA : pick === 1 ? BEAT3.m4_mistakeB : BEAT3.m4_mistakeD;
        addMistake('beat3', m.what, m.rule, m.severity);
        resumeWorld();
      }
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Beat 4 — Table 12, The Birthday Allergy (about 6:30–7:10 PM)           */
/* ---------------------------------------------------------------------- */

function seatTable12() {
  if (!table12 || !table12.locked) return;
  table12.locked = false;
  table12.state = 'seated';
  table12.sinceAt = Date.now();
  table12.partySeed = nextPartySeed();
  table12.pendingOrder = { emoji: '🍔', name: 'Burger' };
  table12.table12Compromised = false;
  state.beat4Seated = true;
}

function runBeat4(table) {
  state.beat4Done = true;
  pauseWorld();
  showPanel(BEAT4.p1, () => {
    showPanel(BEAT4.p2, (pick) => {
      logChoice('beat4', 'p2', pick, { correct: pick === BEAT4.p2.correctIndex });
      if (pick !== BEAT4.p2.correctIndex) {
        addMistake('beat4', BEAT4.mistakeNoChef.what, BEAT4.mistakeNoChef.rule, BEAT4.mistakeNoChef.severity);
        table.table12Compromised = true;
        resumeWorld();
        finalizeOrder(table, table.pendingOrder);
        return;
      }
      showPanel(BEAT4.p3, () => {
        clearOverlay();
        runSesameMiniGame((result) => {
          logMiniGame('beat4', 'sesame', result);
          if (result.missed.length) {
            const m = BEAT4.mistakeSesameMissed(result.missed);
            addMistake('beat4', m.what, m.rule, m.severity);
            table.table12Compromised = true;
          }
          state.storyClockMin += result.decoysChecked;
          resumeWorld();
          finalizeOrder(table, table.pendingOrder);
          armPassEvent(table);
        });
      });
    });
  });
}

function runSesameMiniGame(onResult) {
  ensureOverlayRoot();
  const root = document.getElementById('overlay-root');
  let secondsLeft = 20;
  let finished = false;
  const checked = new Array(SESAME_GRID.length).fill(false);
  let drawn = false; // only fade in on the first draw; the timer redraws every second

  function draw() {
    const secs = Math.max(0, secondsLeft);
    root.innerHTML = `
      <div class="modal-overlay scene scene-dining${drawn ? ' no-anim' : ''}">
        <div class="scene-figures">${renderFiguresHTML(BEAT4.p1.figures)}</div>
        <div class="scene-panels">
          <div class="scene-card">
            <div class="task-bar"><span>${BEAT4.sesameHeader}</span><span class="task-timer">0:${String(secs).padStart(2, '0')}</span></div>
            <div class="menu-label">&mdash; MENU &mdash;</div>
            <div class="sesame-grid">
              ${SESAME_GRID.map((item, i) => `
                <button class="sesame-item${checked[i] ? ' checked' : ''}" data-i="${i}" type="button">
                  <span class="check-box">${checked[i] ? '&#10003;' : ''}</span>
                  <span class="item-text"><strong>${item.label}</strong>${item.sub ? `<small>${item.sub}</small>` : ''}</span>
                </button>`).join('')}
            </div>
            <button class="btn btn-primary" id="sesame-done" type="button">Done</button>
          </div>
        </div>
      </div>`;
    drawn = true;
    root.querySelectorAll('.sesame-item').forEach(btn => {
      btn.onclick = () => { const i = Number(btn.dataset.i); checked[i] = !checked[i]; draw(); };
    });
    document.getElementById('sesame-done').onclick = finish;
  }

  function finish() {
    if (finished) return;
    finished = true;
    clearInterval(timerHandle);
    clearOverlay();
    const missed = SESAME_GRID.filter((item, i) => item.sesame && !checked[i]).map(item => item.label);
    const decoysChecked = SESAME_GRID.filter((item, i) => !item.sesame && checked[i]).length;
    onResult({ missed, decoysChecked });
  }

  const timerHandle = setInterval(() => {
    if (state.endedEarly) { clearInterval(timerHandle); return; } // shift ended mid-game
    if (state.userPaused) return; // countdown holds while the player has paused
    secondsLeft -= 1;
    if (secondsLeft <= 0) { finish(); return; }
    draw();
  }, 1000);
  draw();
}

function armPassEvent(table) {
  if (state.beat4PassDone) return;
  state.pendingPassEvent = { tableId: table.id, deadline: Date.now() + 5000, resolved: false };
}

function resolvePassEvent(caught) {
  const evt = state.pendingPassEvent;
  if (!evt || evt.resolved) return;
  evt.resolved = true;
  state.beat4PassDone = true;
  const table = tables.find(t => t.id === evt.tableId);
  logMiniGame('beat4', 'pass', { caught });
  if (caught) {
    pauseWorld();
    showPanel(BEAT4.passCaught ? { time: 'FRI 6:45 PM', speech: BEAT4.passCaught } : { dashed: [] }, () => {
      if (table) {
        const idx = ticketQueue.findIndex(tk => tk.tableId === table.id);
        if (idx !== -1) ticketQueue.splice(idx, 1);
        table.ticketCreated = false;
        table.cookReadyAt = Date.now() + randBetween(4, 7) * 1000;
      }
      resumeWorld();
      state.pendingPassEvent = null;
    });
  } else {
    if (table) {
      addMistake('beat4', BEAT4.mistakeCrossContact.what, BEAT4.mistakeCrossContact.rule, BEAT4.mistakeCrossContact.severity);
      table.table12Compromised = true;
    }
    state.pendingPassEvent = null;
  }
}

function runBeat4Reaction(table) {
  state.beat4ReactionDone = true;
  pauseWorld();
  showPanel(BEAT4.reaction_p1, () => {
    showPanel(BEAT4.reaction_p2, (pick) => {
      logChoice('beat4', 'reaction_p2', pick, { correct: pick === BEAT4.reaction_p2.correctIndex });
      const outcomeText = pick === BEAT4.reaction_p2.correctIndex ? BEAT4.reaction_correct : BEAT4.reaction_wrong;
      if (pick !== BEAT4.reaction_p2.correctIndex) {
        addMistake('beat4', BEAT4.mistakeDelayed911.what, BEAT4.mistakeDelayed911.rule, BEAT4.mistakeDelayed911.severity);
      }
      table.tipOverride = 0;
      showPanel({ time: 'FRI 7:10 PM', dashed: [{ label: 'OUTCOME', caption: outcomeText }] }, () => {
        // GDD: an allergic reaction is a critical failure that ends the shift
        // early with the closure report.
        jumpClockTo(19 * 60 + 10);
        addMistake('beat4', BEAT4.mistakeReaction.what, BEAT4.mistakeReaction.rule, BEAT4.mistakeReaction.severity);
        state.restaurantClosed = true;
        showReport();
      });
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Beat 5 — PLACEHOLDER. Not storyboarded yet — do not invent content.    */
/* Would sit between Beat 4 (ends ~7:10 PM) and Beat 6 (starts ~7:45 PM).  */
/* When storyboarded: add its dialogue/choices to story.js as BEAT5, add  */
/* a runBeat5(...) driver here following the same shape as runBeat6, and  */
/* hook it into whichever interaction its storyboard specifies, gated on  */
/* a `FRI h:mm PM` story-clock window like the other beats.               */
/* ---------------------------------------------------------------------- */

/* ---------------------------------------------------------------------- */
/* Beat 6 — Climax: No Hot Water + The Inspector (7:45–8:10 PM)           */
/* ---------------------------------------------------------------------- */

function runBeat6(forced) {
  if (state.beat6Done) return;
  state.beat6Done = true;
  pauseWorld();
  const start = () => {
    showPanel(BEAT6.p1, () => {
      showPanel(BEAT6.p2, () => {
        showPanel(BEAT6.p3, (pick) => {
          logChoice('beat6', 'p3', pick, { correct: pick === BEAT6.p3.correctIndex });
          if (pick === BEAT6.p3.correctIndex) {
            showPanel(BEAT6.p4_manager, () => {
              state.tipsFrozen = true;
              state.servicePaused = true;
              tables.forEach(t => {
                if (!t.locked && t.state !== 'empty' && t.state !== 'locked') {
                  t.state = 'empty'; t.sinceAt = Date.now(); t.spawnAt = Infinity;
                }
              });
              ticketQueue = [];
              showPanel(BEAT6.p5_inspectorGood, () => {
                state.restaurantClosed = false;
                state.storyClockMin = REPORT_MIN;
                showReport();
              });
            });
          } else {
            const rule = BEAT6.mistakeHotWater.rule + ' ' + (BEAT6.pickLabel[pick] || '');
            addMistake('beat6', BEAT6.mistakeHotWater.what, rule, BEAT6.mistakeHotWater.severity);
            state.beat6WrongPathPending = true;
            resumeWorld();
          }
        });
      });
    });
  };
  if (forced) {
    showPanel({ dashed: [{ label: 'SINK', caption: 'You head to the sink after bussing a table.' }] }, start);
  } else {
    start();
  }
}

function finishBeat6WrongPath() {
  state.beat6WrongPathPending = false;
  pauseWorld();
  showPanel(BEAT6.p6_inspectorBad, () => {
    showPanel(BEAT6.p7_closed, () => {
      state.restaurantClosed = true;
      state.storyClockMin = REPORT_MIN;
      showReport();
    });
  });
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
  const keyboardActive = dx !== 0 || dy !== 0;

  if (!keyboardActive && player.moveTarget) {
    const cx = player.x + PLAYER_SIZE / 2, cy = player.y + PLAYER_SIZE / 2;
    const tx = player.moveTarget.x - cx, ty = player.moveTarget.y - cy;
    const dist = Math.hypot(tx, ty);
    if (dist >= MOVE_ARRIVE_DIST) { dx = tx / dist; dy = ty / dist; }
  } else if (keyboardActive) {
    const len = Math.hypot(dx, dy);
    dx /= len; dy /= len;
  }

  const solids = [SINK, EXPO, THREE_COMP, SHELF, ...tables.filter(t => !t.locked).map(tableSolidRect)];
  const isMoving = dx !== 0 || dy !== 0;
  const sprinting = keyboardActive && isMoving && keysDown.has('shift') && !player.exhausted && player.stamina > 0;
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

function applyNeglect(table, elapsed, onExpire) {
  if (elapsed > GRACE) table.maxNeglect = Math.max(table.maxNeglect || 0, elapsed - GRACE);
  if (elapsed > MAX_WAIT) onExpire();
}

function updateWorld(dt) {
  const now = Date.now();

  if (!state.servicePaused) {
    state.storyClockMin += STORY_MINUTES_PER_REAL_SECOND * dt;
  }

  if (!state.beat4Seated && state.storyClockMin >= parseStoryTime('FRI 6:25 PM')) seatTable12();

  for (const table of tables) {
    if (table.locked) continue;
    const elapsed = (now - table.sinceAt) / 1000;
    if (table.state === 'empty') {
      if (!state.servicePaused && now >= table.spawnAt) {
        table.state = 'seated'; table.sinceAt = now; table.partySeed = nextPartySeed();
        table.pendingOrder = randomFood();
      }
    } else if (table.state === 'seated') {
      applyNeglect(table, elapsed, () => {
        addTip(-2);
        logEvent(`${table.name} walked out — nobody took their order in time.`);
        table.state = 'empty'; table.sinceAt = now; table.spawnAt = now + randBetween(...spawnDelayRange()) * 1000;
      });
    } else if (table.state === 'waiting') {
      if (!table.ticketCreated && now >= table.cookReadyAt) {
        createTicketFor(table);
      }
    } else if (table.state === 'eating') {
      if (now >= table.eatReadyAt) { table.state = 'check'; table.sinceAt = now; }
    } else if (table.state === 'check') {
      applyNeglect(table, elapsed, () => {
        addTip(-2);
        logEvent(`${table.name} left annoyed — nobody came back with the check.`);
        table.state = 'empty'; table.sinceAt = now; table.spawnAt = now + randBetween(...spawnDelayRange()) * 1000;
      });
    }
  }

  ticketQueue = ticketQueue.filter(ticket => {
    const elapsed = (now - ticket.readyAt) / 1000;
    if (elapsed > MAX_WAIT) {
      addTip(-2);
      logEvent(`${ticket.tableName}'s food went cold on the pass and had to be tossed.`);
      const table = tables.find(t => t.id === ticket.tableId);
      if (table) { table.state = 'empty'; table.sinceAt = now; table.spawnAt = now + randBetween(...spawnDelayRange()) * 1000; }
      return false;
    }
    return true;
  });

  if (state.pendingPassEvent && !state.pendingPassEvent.resolved && now >= state.pendingPassEvent.deadline) {
    resolvePassEvent(false);
  }

  if (state.beat6WrongPathPending && state.storyClockMin >= parseStoryTime('FRI 8:00 PM')) {
    finishBeat6WrongPath();
    return;
  }
  if (!state.beat6Done && state.storyClockMin >= parseStoryTime('FRI 7:50 PM')) {
    runBeat6(true);
  }
}

/* ---------------------------------------------------------------------- */
/* Rendering                                                              */
/* ---------------------------------------------------------------------- */

const CANVAS_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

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
  for (let y = 120; y < CANVAS_H; y += 34) {
    c.fillStyle = (Math.floor((y - 120) / 34) % 2 === 0) ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.05)';
    c.fillRect(0, y, CANVAS_W, 34);
  }
  c.strokeStyle = 'rgba(0,0,0,0.15)';
  for (let y = 120; y < CANVAS_H; y += 34) { c.beginPath(); c.moveTo(0, y); c.lineTo(CANVAS_W, y); c.stroke(); }
}

function drawPausedSign(c) {
  if (!state.servicePaused) return;
  drawRoundedRect(c, CANVAS_W / 2 - 110, 2, 220, 26, 6, 'rgba(27,20,16,0.9)', '#d9534f');
  c.font = `bold 12px ${CANVAS_FONT}`; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
  c.fillText('Food service paused', CANVAS_W / 2, 19);
}

function drawSinkRow(c) {
  [[SINK, 'Handwash Sink', '🚰'], [THREE_COMP, '3-Comp Sink', '🧽'], [SHELF, 'Sanitizer + Gloves', '🧴']].forEach(([rect, label, icon]) => {
    drawRoundedRect(c, rect.x, rect.y, rect.w, rect.h, 8, '#4a372a', '#2a1f18');
    c.font = `20px ${CANVAS_FONT}`; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
    c.fillText(icon, rect.x + rect.w / 2, rect.y + rect.h / 2 + 7);
    c.font = `9px ${CANVAS_FONT}`; c.fillStyle = '#c9b8a8';
    c.fillText(label, rect.x + rect.w / 2, rect.y + rect.h + 12);
  });
}

function drawExpoStation(c, now) {
  const pulse = 0.85 + 0.15 * Math.sin(now / 600);
  const glow = c.createRadialGradient(EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h / 2, 4, EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h / 2, 70);
  glow.addColorStop(0, `rgba(255,150,60,${0.35 * pulse})`);
  glow.addColorStop(1, 'rgba(255,150,60,0)');
  c.fillStyle = glow; c.fillRect(EXPO.x - 30, EXPO.y - 30, EXPO.w + 60, EXPO.h + 60);

  drawRoundedRect(c, EXPO.x, EXPO.y, EXPO.w, EXPO.h, 8, '#4a372a', '#e2772e');
  c.font = `26px ${CANVAS_FONT}`; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
  c.fillText('🔔', EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h / 2 + 8);
  c.font = `11px ${CANVAS_FONT}`; c.fillStyle = '#c9b8a8';
  c.fillText('Expo Counter', EXPO.x + EXPO.w / 2, EXPO.y + EXPO.h + 14);
  if (ticketQueue.length) {
    c.font = `10px ${CANVAS_FONT}`; c.fillStyle = '#f4a65a';
    c.fillText(`${ticketQueue.length} ready: ${ticketQueue.map(t => t.tableName.replace('Table ', 'T')).join(', ')}`, EXPO.x + EXPO.w / 2, EXPO.y - 10);
  }

  if (state.pendingPassEvent && !state.pendingPassEvent.resolved) {
    const r = cookPassRect();
    const flip = Math.sin(now / 150) > 0;
    // Neutral fill: the player has to notice the cook on their own (GDD: no hints).
    drawRoundedRect(c, r.x, r.y, r.w, r.h, 6, 'rgba(243,233,223,0.9)', '#1b140f');
    c.font = `18px ${CANVAS_FONT}`; c.textAlign = 'center'; c.fillStyle = '#1b140f';
    c.fillText('👨‍🍳', r.x + r.w / 2 - 20, r.y + r.h / 2 + 6);
    c.font = `14px ${CANVAS_FONT}`;
    c.fillText(flip ? '🥯' : '🍞', r.x + r.w / 2 + 20, r.y + r.h / 2 + 5);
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

  // Offset up and a little to the right of the table, clear of the
  // customers' heads (which sit centered over the table at cx).
  drawStatusBubble(c, table, cx + 22, table.y - 20, now);

  c.font = `bold 11px ${CANVAS_FONT}`; c.fillStyle = '#f4a65a'; c.textAlign = 'center';
  c.fillText(table.name, cx, table.y - 8);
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
  c.font = `16px ${CANVAS_FONT}`; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
  c.fillText(icon, bx, by + bounce);
}

function drawPlayer(c, now) {
  const px = player.x, py = player.y;
  const moving = (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].some(k => keysDown.has(k))) || !!player.moveTarget;
  const bob = moving ? Math.sin(now / 90) * 2 : 0;

  c.beginPath(); c.fillStyle = 'rgba(0,0,0,0.35)';
  c.ellipse(px + PLAYER_SIZE / 2, py + PLAYER_SIZE + 2, PLAYER_SIZE / 2 - 2, 5, 0, 0, Math.PI * 2); c.fill();

  drawRoundedRect(c, px, py + bob, PLAYER_SIZE, PLAYER_SIZE, 8, '#3a2c22', '#1b140f');
  drawRoundedRect(c, px + 5, py + bob + 10, PLAYER_SIZE - 10, PLAYER_SIZE - 12, 4, '#f3e9df', null);
  c.beginPath(); c.fillStyle = '#e8b98c'; c.arc(px + PLAYER_SIZE / 2, py + bob + 2, 8, 0, Math.PI * 2); c.fill();

  if (player.carrying) {
    c.font = `18px ${CANVAS_FONT}`; c.textAlign = 'center'; c.fillStyle = '#f3e9df';
    c.fillText(player.carrying.emoji, px + PLAYER_SIZE / 2, py + bob - 10);
    c.font = `10px ${CANVAS_FONT}`; c.fillStyle = '#f4a65a';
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
  drawSinkRow(ctx);
  drawExpoStation(ctx, now);
  drawPausedSign(ctx);
  tables.filter(t => !t.locked).forEach(table => drawTable(ctx, table, now));
  drawPlayer(ctx, now);

  const target = nearestInteractable();
  if (target && !state.paused) {
    const prompt = getPromptText(target);
    if (prompt) {
      ctx.font = `bold 12px ${CANVAS_FONT}`; ctx.textAlign = 'center';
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
    updateTapMovement();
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
/* Inspector's Report                                                     */
/* ---------------------------------------------------------------------- */

function buildRunRecord() {
  return {
    runId: state.runId,
    choices: state.choiceLog,
    miniGames: state.miniGameLog,
    tips: Math.round(state.tips),
    mistakes: state.mistakes,
    safetyScore: state.safety,
    safetyRating: safetyRating().label,
    criticalFailure: state.criticalFailure,
    overcautious: state.overcautious,
    restaurantOpen: !state.restaurantClosed,
    tablesServed: state.tablesServed,
    preTestScore: state.preTestScore,
    preTestSkipped: state.preTestSkipped,
    endedEarly: state.endedEarly,
    postTestScore: state.postTestScore
  };
}

function persistRun() {
  try {
    const runs = JSON.parse(localStorage.getItem('orderup_runs') || '[]').filter(r => r.runId !== state.runId);
    runs.push(buildRunRecord());
    localStorage.setItem('orderup_runs', JSON.stringify(runs));
  } catch (e) { /* localStorage unavailable — skip persistence */ }
}

function downloadResultsJSON() {
  const data = buildRunRecord();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `orderup_run_${state.runId}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

/* GDD inspector-report tiers: clean 90–100, warning 75–89, written up <75.
   A critical failure (allergic reaction) overrides the tier. */
function safetyRating() {
  if (state.criticalFailure) return { label: 'Critical failure', note: 'A guest had an allergic reaction. The shift ended early.' };
  if (state.safety >= 90) return { label: 'Clean', note: 'No significant violations.' };
  if (state.safety >= 75) return { label: 'Warning', note: 'Violations noted. A follow-up inspection may be scheduled.' };
  return { label: 'Written up', note: 'Serious violations recorded on the inspection report.' };
}

function showReport() {
  state.running = false;
  state.reportShown = true;
  clearOverlay();
  updateHud();
  persistRun();

  const avgTicket = state.ticketTimes.length
    ? `${(state.ticketTimes.reduce((a, b) => a + b, 0) / state.ticketTimes.length).toFixed(1)}s`
    : '—';

  const rating = safetyRating();
  const time = formatStoryClock(state.storyClockMin);
  const mistakesHTML = state.mistakes.length
    ? state.mistakes.map(m => `
        <div class="report-row">
          <span class="report-x">&#10007;</span>
          <div><strong>${m.what}</strong><div class="report-rule">Rule: ${m.rule}</div></div>
        </div>`).join('')
    : `<p class="report-rule">No safety mistakes this shift.</p>`;
  const overcautiousHTML = state.overcautious.map(m => `
        <div class="report-row soft">
          <span class="report-x">!</span>
          <div><strong>${m.what}</strong><div class="report-rule">${m.rule}</div></div>
        </div>`).join('');
  const hiddenHTML = state.hiddenReveals.map(r => `<p class="report-rule">${r}</p>`).join('');

  // Layout follows the artist's "End of shift" frame: dimmed dining room,
  // inspector on the left, report card on the right.
  render(`
    <div class="modal-overlay scene scene-dining dimmed report-scene">
      <div class="scene-figures">${renderFiguresHTML([{ name: 'Inspector' }])}</div>
      <div class="scene-panels">
        <div class="scene-card report-card">
          <div class="report-kicker">KING COUNTY &middot; FOOD ESTABLISHMENT INSPECTION</div>
          <div class="report-head"><h1>Inspector's report</h1><span>${time}</span></div>
          <div class="report-list">${mistakesHTML}</div>
          ${hiddenHTML ? `<div class="report-sub">Found later</div>${hiddenHTML}` : ''}
          ${overcautiousHTML ? `<div class="report-sub">Calls that cost you without making anyone safer</div><div class="report-list">${overcautiousHTML}</div>` : ''}
          <div class="report-boxes">
            <div class="report-box"><span>Tips earned</span><strong>$${Math.round(state.tips)}</strong></div>
            <div class="report-box"><span>Safety rating</span><strong>${rating.label}</strong><small>${rating.note}</small></div>
            <div class="report-box${state.restaurantClosed ? ' dark' : ''}"><span>Restaurant</span><strong>${state.restaurantClosed ? 'Closed' : 'Open'}</strong></div>
            <button class="report-box report-btn" id="post-test-btn" type="button">Take the post-test</button>
          </div>
          <div class="report-extra">
            Tables served: ${state.tablesServed} &middot; Average ticket time: ${avgTicket}
            &middot; <button class="link-btn" id="download-link" type="button">Download results (JSON)</button>
            &middot; <button class="link-btn" id="quit-link" type="button">Quit to title</button>
          </div>
        </div>
      </div>
    </div>
  `);
  document.getElementById('post-test-btn').onclick = startPostTest;
  document.getElementById('download-link').onclick = () => downloadResultsJSON();
  document.getElementById('quit-link').onclick = screenIntro;
  updateGameControls();
}

function startPostTest() {
  hudEl.classList.add('hidden');
  state.inPostTest = true;
  screenTest('post', (answers) => {
    state.inPostTest = false;
    state.postTestAnswers = answers;
    state.postTestScore = answers.filter((a, i) => a === TEST_QUESTIONS[i].correct).length;
    showResultsScreen();
  });
}

function showResultsScreen() {
  state.resultsShown = true;
  persistRun();
  const perQ = TEST_QUESTIONS.map((q, i) => `
    <div class="result-row">
      <p><strong>${i + 1}. ${q.q}</strong></p>
      <p class="dim">Correct answer: ${q.choices[q.correct]}</p>
      <p class="dim">Rule: ${q.rule}</p>
    </div>`).join('');
  render(`
    <div class="card">
      <span class="tag">Results</span>
      <h1>Pre vs. Post</h1>
      <div class="summary-row"><span>Pre-test</span><strong>${state.preTestSkipped ? 'Skipped' : `${state.preTestScore}/${TEST_QUESTIONS.length}`}</strong></div>
      <div class="summary-row"><span>Post-test</span><strong>${state.postTestScore}/${TEST_QUESTIONS.length}</strong></div>
      <h2>Answer key</h2>
      ${perQ}
      <footer class="center">
        <button class="btn btn-primary" id="again-btn" type="button">Play the shift again</button>
      </footer>
    </div>
  `);
  document.getElementById('again-btn').onclick = screenIntro;
}

/* ---------------------------------------------------------------------- */
screenIntro();
