'use strict';
/* ============================================================
   MATH DASH — Geometry Dash style endless runner + math speed-ups
   ============================================================ */

// ---------- canvas & scaling ----------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W = 0, H = 600, SCALE = 1;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
  SCALE = canvas.height / 600;
  H = 600;
  W = canvas.width / SCALE;
}
addEventListener('resize', resize);
resize();

// ---------- constants ----------
const GROUND_Y = H - 64;          // floor surface
const CEIL_Y = 38;                // ceiling surface
const BASE_SPEED = 380;           // px/s at 1.00x
const GRAV = 2700;
const JUMP_V = 950;
const SHIP_GRAV = 1250;
const SHIP_THRUST = 3000;
const SHIP_MAX_V = 540;
const SIZE = 34;
const STEP = 0.25;                // speed step per answer
const MAX_MULT = 3.0, MIN_MULT = 0.75;
const PROBLEM_EVERY = 10;         // seconds between problems
const ANSWER_TIME = 5.5;          // seconds to answer
const PLAYER_X = () => Math.max(140, Math.min(W * 0.24, 300));

// debug / test hooks
const AUTO = new URLSearchParams(location.search).get('auto') === '1';
const BOT = new URLSearchParams(location.search).get('bot') === '1';

// ---------- state ----------
let state = 'menu';               // menu | playing | dying | over
let worldX = 0, genX = 0, sinceSection = 0;
let lastTime = 0, tGlobal = 0, playTime = 0;
let mult = 1, maxMult = 1, score = 0;
let best = +(localStorage.getItem('md_best') || 0);
let solved = 0, streak = 0;
let obstacles = [], portals = [], particles = [], trail = [], popups = [], bgSquares = [];
let shake = 0, dyingT = 0, overReady = false;
let problem = null;               // {q, ans, choices, correctIdx, tLeft, tTotal}
let problemTimer = 0;
let muted = localStorage.getItem('md_mute') === '1';
let holding = false;
let botAnswerT = -1;

const player = { y: GROUND_Y - SIZE / 2, vy: 0, mode: 'cube', grav: 1, rot: 0, onGround: true, dead: false };

// ---------- helpers ----------
const rnd = (a, b) => a + Math.random() * (b - a);
const irnd = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const $ = id => document.getElementById(id);

// ---------- audio ----------
let AC = null;
function ac() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(f0, f1, dur, type, vol) {
  if (muted) return;
  const a = ac(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type || 'square';
  o.frequency.setValueAtTime(Math.max(f0, 1), a.currentTime);
  o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), a.currentTime + dur);
  g.gain.setValueAtTime(vol || 0.12, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  o.connect(g); g.connect(a.destination);
  o.start(); o.stop(a.currentTime + dur + 0.03);
}
function noiseBurst(dur, vol) {
  if (muted) return;
  const a = ac(); if (!a) return;
  const n = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = a.createBufferSource(); s.buffer = buf;
  const g = a.createGain(); g.gain.value = vol || 0.25;
  s.connect(g); g.connect(a.destination); s.start();
}
const sfx = {
  jump: () => tone(280, 540, 0.09, 'square', 0.07),
  correct: () => { tone(620, 620, 0.08, 'sine', 0.16); setTimeout(() => tone(930, 1180, 0.14, 'sine', 0.16), 80); },
  wrong: () => tone(230, 75, 0.3, 'sawtooth', 0.16),
  death: () => { noiseBurst(0.45, 0.3); tone(170, 38, 0.45, 'square', 0.2); },
  portal: () => tone(280, 940, 0.28, 'sine', 0.14),
  flip: () => tone(520, 170, 0.22, 'sine', 0.14),
};

// ---------- background squares (init once) ----------
for (let i = 0; i < 30; i++) {
  bgSquares.push({
    x: rnd(0, 4200), y: rnd(40, 520),
    s: rnd(50, 260),
    a: rnd(0.03, 0.09),
    par: rnd(0.12, 0.38),
    stroke: Math.random() < 0.5,
  });
}

// ============================================================
//  MATH SYSTEM
// ============================================================
function tier() {
  if (solved >= 10 || playTime > 150) return 3;
  if (solved >= 6 || playTime > 90) return 2;
  if (solved >= 3 || playTime > 40) return 1;
  return 0;
}

function makeProblem() {
  const t = tier();
  let q, ans;
  if (t === 0) {                       // single digits
    const a = irnd(1, 9), b = irnd(1, 9);
    if (Math.random() < 0.5) { q = `${a} + ${b}`; ans = a + b; }
    else { const x = Math.max(a, b), y = Math.min(a, b); q = `${x} − ${y}`; ans = x - y; }
  } else if (t === 1) {                // up to 19
    const a = irnd(4, 19), b = irnd(3, 19);
    if (Math.random() < 0.5) { q = `${a} + ${b}`; ans = a + b; }
    else { const x = Math.max(a, b), y = Math.min(a, b); q = `${x} − ${y}`; ans = x - y; }
  } else if (t === 2) {                // two digits
    const a = irnd(11, 49), b = irnd(11, 49);
    if (Math.random() < 0.5) { q = `${a} + ${b}`; ans = a + b; }
    else { const x = Math.max(a, b), y = Math.min(a, b); q = `${x} − ${y}`; ans = x - y; }
  } else {                             // three terms, mixed
    const a = irnd(9, 29), b = irnd(5, 19), c = irnd(3, 19);
    if (Math.random() < 0.5) { q = `${a} + ${b} − ${c}`; ans = a + b - c; }
    else { const bb = Math.min(b, a); q = `${a} − ${bb} + ${c}`; ans = a - bb + c; }
  }
  // distractors
  const set = new Set([ans]);
  let guard = 0;
  while (set.size < 3 && guard++ < 60) {
    const d = ans + pick([1, -1, 2, -2, 3, -3, 10, -10, 5, -5]);
    if (!set.has(d)) set.add(d);
  }
  const choices = [...set];
  // shuffle
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return { q, ans, choices, correctIdx: choices.indexOf(ans), tLeft: ANSWER_TIME, tTotal: ANSWER_TIME };
}

function spawnProblem() {
  problem = makeProblem();
  $('math-question').textContent = problem.q + ' = ?';
  document.querySelectorAll('.answer-btn').forEach((btn, i) => {
    btn.querySelector('.ans').textContent = problem.choices[i];
    btn.classList.remove('picked-right', 'picked-wrong');
  });
  $('math-panel').classList.remove('hidden');
  popup('SOLVE!', PLAYER_X() + 40, player.y - 70, '#29e7ff');
}

function resolveProblem(idx) {         // idx = chosen index, -1 = timeout
  if (!problem) return;
  const t = tier();
  const correct = idx === problem.correctIdx;
  if (correct) {
    mult = Math.min(MAX_MULT, mult + STEP);
    maxMult = Math.max(maxMult, mult);
    streak++; solved++;
    score += 100 + 50 * t + 25 * streak;
    popup('+0.25× SPEED', PLAYER_X() + 40, player.y - 70, '#a3ff12');
    flash('go-green');
    sfx.correct();
  } else {
    mult = Math.max(MIN_MULT, mult - STEP);
    streak = 0;
    popup('−0.25×', PLAYER_X() + 40, player.y - 70, '#ff4d6d');
    flash('go-red');
    sfx.wrong();
    if (idx >= 0) {
      const btns = document.querySelectorAll('.answer-btn');
      btns[idx].classList.add('picked-wrong');
      btns[problem.correctIdx].classList.add('picked-right');
    }
  }
  problem = null;
  problemTimer = 0;
  setTimeout(() => $('math-panel').classList.add('hidden'), correct ? 0 : 550);
}

function effMult() {                   // effective speed multiplier (slow-mo while solving)
  const m = problem ? mult - STEP : mult;
  return Math.max(0.5, m);
}

// ============================================================
//  WORLD GENERATION
// ============================================================
function gapPx() {
  const s = BASE_SPEED * mult;
  return clamp(s * 0.52, 240, 640) + rnd(0, 80);
}

function placeGroundPattern(x) {
  const hard = mult >= 1.5;
  const r = Math.random();
  if (r < 0.42) {                       // spike row
    const n = hard ? irnd(1, 3) : irnd(1, 2);
    obstacles.push({ k: 'spike', x, base: GROUND_Y, n, w: 34 * n, h: 46, flip: 0 });
    return 34 * n + gapPx();
  } else if (r < 0.62) {                // tall block (can stand on top)
    const w = irnd(38, 46), h = irnd(64, 104);
    obstacles.push({ k: 'block', x, w, h, flip: 0 });
    return w + gapPx();
  } else if (r < 0.78) {                // ground saw
    obstacles.push({ k: 'saw', x: x + 26, y: GROUND_Y - 8, r: 26 });
    return 60 + gapPx();
  } else if (r < 0.9) {                 // block + spike after it
    const w = 42, h = irnd(60, 90);
    obstacles.push({ k: 'block', x, w, h, flip: 0 });
    const sx = x + w + 70;
    obstacles.push({ k: 'spike', x: sx, base: GROUND_Y, n: 1, w: 34, h: 46, flip: 0 });
    return w + 70 + 34 + gapPx();
  } else {                              // spike pair with gap (double jump rhythm)
    obstacles.push({ k: 'spike', x, base: GROUND_Y, n: 2, w: 68, h: 46, flip: 0 });
    return 68 + gapPx() * 1.15;
  }
}

function genGroundChunk() {
  let x = genX;
  const n = irnd(2, 3);
  for (let i = 0; i < n; i++) x += placeGroundPattern(x);
  x += rnd(240, 420);                   // breather
  sinceSection += x - genX;
  genX = x;
}

function genShipSection() {
  let x = genX + 120;
  portals.push({ x, type: 'ship', used: false });
  x += 480;
  const n = irnd(4, 6);
  for (let i = 0; i < n; i++) {
    const gapH = clamp(215 - (mult - 1) * 25, 165, 215);
    const gc = rnd(CEIL_Y + 120, GROUND_Y - 120);
    const top = gc - gapH / 2, bot = gc + gapH / 2, w = 64;
    if (top > CEIL_Y + 26) obstacles.push({ k: 'block', x, w, h: top - CEIL_Y, flip: 2 });   // hangs from ceiling
    if (bot < GROUND_Y - 26) obstacles.push({ k: 'block', x, w, h: GROUND_Y - bot, flip: 0 });
    if (Math.random() < 0.35) {
      obstacles.push({ k: 'saw', x: x + w + 130, y: gc + pick([-1, 1]) * (gapH / 2 + 34), r: 24 });
    }
    x += w + rnd(285, 350);
  }
  portals.push({ x: x + 110, type: 'cube', used: false });
  x += 560;                             // landing breather
  sinceSection = 0;
  genX = x;
}

function genGravSection() {
  let x = genX + 120;
  portals.push({ x, type: 'flip', used: false });
  x += 400;
  const n = irnd(3, 5);
  for (let i = 0; i < n; i++) {
    const r = Math.random();
    if (r < 0.55) {                     // ceiling spikes
      const nn = irnd(1, mult >= 1.5 ? 3 : 2);
      obstacles.push({ k: 'spike', x, base: CEIL_Y, n: nn, w: 34 * nn, h: 46, flip: 1 });
    } else {                            // hanging block
      obstacles.push({ k: 'block', x, w: irnd(40, 50), h: irnd(64, 100), flip: 2 });
    }
    x += clamp(BASE_SPEED * mult * 0.5, 240, 560) + rnd(30, 90);
  }
  portals.push({ x: x + 110, type: 'flipback', used: false });
  x += 520;
  sinceSection = 0;
  genX = x;
}

function genNext() {
  while (genX < worldX + W + 700) {
    const canSpecial = genX > 2400 && sinceSection > 1500;
    const r = Math.random();
    if (canSpecial && r < 0.17) genShipSection();
    else if (canSpecial && r < 0.32) genGravSection();
    else genGroundChunk();
  }
}

// ============================================================
//  GAME FLOW
// ============================================================
function resetWorld() {
  worldX = 0; sinceSection = 0;
  obstacles = []; portals = []; particles = []; trail = []; popups = [];
  mult = 1; maxMult = 1; score = 0; solved = 0; streak = 0; playTime = 0;
  problem = null; problemTimer = 0; shake = 0; dyingT = 0; overReady = false;
  player.y = GROUND_Y - SIZE / 2; player.vy = 0; player.mode = 'cube';
  player.grav = 1; player.rot = 0; player.onGround = true; player.dead = false;
  genX = 1000;                        // safe warmup zone
  const FORCE = new URLSearchParams(location.search).get('force');
  if (FORCE === 'ship') genShipSection();
  else if (FORCE === 'grav') genGravSection();
  genNext();
}

function startGame() {
  ac();
  resetWorld();
  state = 'playing';
  $('start-screen').classList.add('hidden');
  $('gameover-screen').classList.add('hidden');
  $('math-panel').classList.add('hidden');
  $('hud').classList.remove('hidden');
}

function die() {
  if (state !== 'playing') return;
  state = 'dying';
  dyingT = 0;
  player.dead = true;
  shake = 16;
  sfx.death();
  for (let i = 0; i < 26; i++) {
    const a = rnd(0, Math.PI * 2), sp = rnd(120, 520);
    particles.push({
      x: worldX + PLAYER_X(), y: player.y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120,
      t: 0, life: rnd(0.5, 1.1),
      color: pick(['#a3ff12', '#ffffff', '#29e7ff', '#3ec70b']),
      size: rnd(4, 10), grav: 900,
    });
  }
  if (problem) { problem = null; $('math-panel').classList.add('hidden'); }
}

function gameOver() {
  state = 'over';
  overReady = false;
  setTimeout(() => { overReady = true; }, 400);
  best = Math.max(best, Math.floor(score));
  localStorage.setItem('md_best', best);
  $('final-score').textContent = Math.floor(score);
  $('final-best').textContent = best;
  $('final-solved').textContent = solved;
  $('final-speed').textContent = maxMult.toFixed(2) + '×';
  $('gameover-screen').classList.remove('hidden');
  $('hud').classList.add('hidden');
}

// ============================================================
//  UPDATE
// ============================================================
function popup(txt, x, y, color) {
  popups.push({ txt, x, y, color, t: 0 });
}

function flash(cls) {
  const f = $('flash');
  f.classList.remove('go-green', 'go-red');
  void f.offsetWidth;                 // restart animation
  f.classList.add(cls);
}

function pressJump() {
  if (state === 'menu') { startGame(); return; }
  if (state === 'over') { if (overReady) startGame(); return; }
  if (state !== 'playing') return;
  if (player.mode === 'cube') {
    if (player.onGround) {
      player.vy = -JUMP_V * player.grav;
      player.onGround = false;
      sfx.jump();
      burst(4, '#a3ff12', 0.25);
    }
  } else {
    holding = true;
  }
}
function releaseJump() { holding = false; }

function burst(n, color, power) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x: worldX + PLAYER_X() + rnd(-14, 14), y: player.y + rnd(-14, 14),
      vx: rnd(-160, 160) * (power || 1), vy: rnd(-160, 160) * (power || 1),
      t: 0, life: rnd(0.3, 0.6), color, size: rnd(3, 6), grav: 0,
    });
  }
}

const playerWorldX = () => worldX + PLAYER_X();

function playerBox(shrink) {
  const s = (shrink == null ? 5 : shrink);
  return {
    l: playerWorldX() - SIZE / 2 + s,
    r: playerWorldX() + SIZE / 2 - s,
    t: player.y - SIZE / 2 + s,
    b: player.y + SIZE / 2 - s,
  };
}

function obstacleRect(o) {
  if (o.k === 'spike') {
    const pad = o.w * 0.16;
    if (o.flip === 1) return { l: o.x + pad, r: o.x + o.w - pad, t: o.base, b: o.base + o.h * 0.82 };
    return { l: o.x + pad, r: o.x + o.w - pad, t: o.base - o.h * 0.82, b: o.base };
  }
  if (o.k === 'block') {
    if (o.flip === 2) return { l: o.x + 3, r: o.x + o.w - 3, t: CEIL_Y, b: CEIL_Y + o.h };
    return { l: o.x + 3, r: o.x + o.w - 3, t: GROUND_Y - o.h, b: GROUND_Y };
  }
  return null;
}

function rectsOverlap(a, b) {
  return a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
}

function update(dt) {
  if (state === 'dying') {
    dyingT += dt;
    updateParticles(dt);
    if (shake > 0) shake = Math.max(0, shake - dt * 26);
    if (dyingT > 0.95) gameOver();
    return;
  }
  if (state !== 'playing') return;

  const speed = BASE_SPEED * effMult();
  worldX += speed * dt;
  playTime += dt;
  score += speed * dt * 0.045;
  if (shake > 0) shake = Math.max(0, shake - dt * 26);

  genNext();
  // cleanup behind
  const cutoff = worldX - 300;
  obstacles = obstacles.filter(o => (o.x + (o.w || o.r * 2 || 60)) > cutoff);
  portals = portals.filter(o => o.x > cutoff);

  // ---- math scheduling ----
  if (!problem) {
    problemTimer += dt;
    if (problemTimer >= PROBLEM_EVERY) spawnProblem();
  } else {
    problem.tLeft -= dt;
    $('math-timer-fill').style.width = clamp(problem.tLeft / problem.tTotal * 100, 0, 100) + '%';
    if (problem.tLeft <= 0) resolveProblem(-1);
  }

  // ---- portals ----
  const pwx = playerWorldX();
  for (const p of portals) {
    if (!p.used && pwx >= p.x) {
      p.used = true;
      applyPortal(p.type);
    }
  }

  // ---- player physics ----
  const prevY = player.y;
  if (player.mode === 'cube') {
    player.vy += GRAV * player.grav * dt;
    player.y += player.vy * dt;
    const floor = player.grav === 1 ? GROUND_Y - SIZE / 2 : CEIL_Y + SIZE / 2;
    if (player.grav === 1 && player.y >= floor) {
      player.y = floor; player.vy = 0; player.onGround = true;
      player.rot = Math.round(player.rot / (Math.PI / 2)) * (Math.PI / 2);
    } else if (player.grav === -1 && player.y <= floor) {
      player.y = floor; player.vy = 0; player.onGround = true;
      player.rot = Math.round(player.rot / (Math.PI / 2)) * (Math.PI / 2);
    } else {
      player.onGround = false;
      player.rot += dt * 7.5 * player.grav;
    }
    // stand on blocks
    if (!player.onGround) {
      for (const o of obstacles) {
        if (o.k !== 'block') continue;
        const r = obstacleRect(o);
        const half = SIZE / 2;
        const overlapX = pwx + half - 4 > r.l && pwx - half + 4 < r.r;
        if (!overlapX) continue;
        if (player.grav === 1 && o.flip === 0) {
          const prevB = prevY + half, newB = player.y + half;
          if (prevB <= r.t + 2 && newB >= r.t && player.vy >= 0) {
            player.y = r.t - half; player.vy = 0; player.onGround = true;
            player.rot = Math.round(player.rot / (Math.PI / 2)) * (Math.PI / 2);
          }
        } else if (player.grav === -1 && o.flip === 2) {
          const prevT = prevY - half, newT = player.y - half;
          if (prevT >= r.b - 2 && newT <= r.b && player.vy <= 0) {
            player.y = r.b + half; player.vy = 0; player.onGround = true;
            player.rot = Math.round(player.rot / (Math.PI / 2)) * (Math.PI / 2);
          }
        }
      }
    }
  } else { // ship
    const acc = (holding ? -SHIP_THRUST : 0) + SHIP_GRAV;
    player.vy += acc * player.grav * dt;
    player.vy = clamp(player.vy, -SHIP_MAX_V, SHIP_MAX_V);
    player.y += player.vy * dt;
    const top = CEIL_Y + SIZE / 2, bot = GROUND_Y - SIZE / 2;
    if (player.y < top) { player.y = top; player.vy = Math.max(player.vy, 0); }
    if (player.y > bot) { player.y = bot; player.vy = Math.min(player.vy, 0); }
    player.rot = clamp(player.vy * 0.0011, -0.45, 0.45) * player.grav;
    if (holding && Math.random() < 0.7) {
      particles.push({
        x: pwx - 22, y: player.y + rnd(-6, 6),
        vx: -rnd(120, 240), vy: rnd(-40, 40),
        t: 0, life: rnd(0.2, 0.4), color: pick(['#ffb020', '#ff7b20', '#a3ff12']),
        size: rnd(3, 7), grav: 0,
      });
    }
  }

  // ---- collisions ----
  const pb = playerBox();
  for (const o of obstacles) {
    if (o.k === 'saw') {
      const cx = clamp(o.x, pb.l, pb.r), cy = clamp(o.y, pb.t, pb.b);
      const dx = o.x - cx, dy = o.y - cy;
      if (dx * dx + dy * dy < (o.r * 0.82) * (o.r * 0.82)) { die(); break; }
    } else if (o.k === 'spike') {
      if (rectsOverlap(pb, obstacleRect(o))) { die(); break; }
    } else if (o.k === 'block') {
      const r = obstacleRect(o);
      if (player.mode === 'cube') {
        const standing =
          (player.grav === 1 && o.flip === 0 && player.onGround && Math.abs(player.y + SIZE / 2 - r.t) < 2) ||
          (player.grav === -1 && o.flip === 2 && player.onGround && Math.abs(player.y - SIZE / 2 - r.b) < 2);
        if (!standing && rectsOverlap(pb, r)) { die(); break; }
      } else {
        if (rectsOverlap(pb, r)) { die(); break; }   // ship dies on any block contact
      }
    }
  }

  // ---- trail ----
  trail.unshift({ x: pwx, y: player.y, rot: player.rot, mode: player.mode });
  if (trail.length > 14) trail.pop();

  updateParticles(dt);

  // popups
  for (const p of popups) { p.t += dt; p.y -= dt * 46; }
  popups = popups.filter(p => p.t < 1.1);

  // bot (testing)
  if (BOT) runBot(dt, speed);
}

function updateParticles(dt) {
  for (const p of particles) {
    p.t += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += (p.grav || 0) * dt;
  }
  particles = particles.filter(p => p.t < p.life);
}

function applyPortal(type) {
  burst(14, type === 'flip' || type === 'flipback' ? '#ff4dd8' : '#22d3ee', 1.4);
  if (type === 'ship') {
    player.mode = 'ship'; player.vy = 0;
    popup('SHIP!', PLAYER_X() + 50, player.y - 60, '#22d3ee');
    sfx.portal();
  } else if (type === 'cube') {
    player.mode = 'cube'; player.grav = 1; player.vy = 0;
    popup('CUBE!', PLAYER_X() + 50, player.y - 60, '#f97316');
    sfx.portal();
  } else if (type === 'flip') {
    player.grav = -1; player.vy = 0;
    popup('GRAVITY FLIP!', PLAYER_X() + 50, player.y + 80, '#ff4dd8');
    sfx.flip();
  } else if (type === 'flipback') {
    player.grav = 1; player.vy = 0;
    popup('GRAVITY BACK!', PLAYER_X() + 50, player.y - 60, '#a855f7');
    sfx.flip();
  }
}

// ---------- autopilot for testing ----------
function runBot(dt, speed) {
  const pwx = playerWorldX();
  if (player.mode === 'cube') {
    const airTime = 2 * JUMP_V / GRAV;
    const jumpDist = airTime * speed;
    for (const o of obstacles) {
      let start = null, end = null, onMySurface = false;
      if (o.k === 'spike') {
        onMySurface = (player.grav === 1 && o.flip === 0) || (player.grav === -1 && o.flip === 1);
        start = o.x; end = o.x + o.w;
      } else if (o.k === 'block') {
        onMySurface = (player.grav === 1 && o.flip === 0) || (player.grav === -1 && o.flip === 2);
        start = o.x; end = o.x + o.w;
      } else if (o.k === 'saw') {
        onMySurface = Math.abs(o.y - (player.grav === 1 ? GROUND_Y : CEIL_Y)) < 90;
        start = o.x - o.r; end = o.x + o.r;
      }
      if (!onMySurface || start === null) continue;
      const trigger = end + 34 - jumpDist * 0.92;
      if (pwx >= trigger && pwx < start - 4 && player.onGround) {
        player.vy = -JUMP_V * player.grav;
        player.onGround = false;
        break;
      }
    }
  } else {
    // ship: aim for middle of next gate
    let target = (GROUND_Y + CEIL_Y) / 2;
    const aheadX = pwx + 150;
    let topLim = CEIL_Y + 40, botLim = GROUND_Y - 40, found = false;
    for (const o of obstacles) {
      if (o.k !== 'block') continue;
      if (o.x + (o.w || 0) < pwx - 60 || o.x > aheadX + 120) continue;
      if (o.flip === 2) { topLim = Math.max(topLim, CEIL_Y + o.h); found = true; }
      else if (o.flip === 0) { botLim = Math.min(botLim, GROUND_Y - o.h); found = true; }
    }
    if (found) target = (topLim + botLim) / 2;
    // release early to account for upward momentum
    const overshoot = Math.max(0, -player.vy) * 0.22;
    holding = player.y - overshoot > target + 6;
  }
  if (problem) {
    if (botAnswerT < 0) botAnswerT = rnd(0.5, 1.2);
    botAnswerT -= dt;
    if (botAnswerT <= 0) {
      const idx = Math.random() < 0.85 ? problem.correctIdx : (problem.correctIdx + 1) % 3;
      resolveProblem(idx);
      botAnswerT = -1;
    }
  } else botAnswerT = -1;
}

// ============================================================
//  RENDER
// ============================================================
const PORTAL_COLORS = { ship: '#22d3ee', cube: '#f97316', flip: '#ff4dd8', flipback: '#a855f7' };

function draw() {
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  if (shake > 0) ctx.translate(rnd(-shake, shake), rnd(-shake, shake));

  // background gradient
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#3a0f78');
  g.addColorStop(0.55, '#230857');
  g.addColorStop(1, '#12042e');
  ctx.fillStyle = g;
  ctx.fillRect(-30, -30, W + 60, H + 60);

  // drifting background squares
  for (const s of bgSquares) {
    const span = W + 500;
    let sx = (s.x - worldX * s.par) % span;
    if (sx < 0) sx += span;
    sx -= 250;
    ctx.globalAlpha = s.a;
    if (s.stroke) {
      ctx.strokeStyle = '#b79cff';
      ctx.lineWidth = 3;
      ctx.strokeRect(sx, s.y, s.s, s.s);
    } else {
      ctx.fillStyle = '#8b5cf6';
      ctx.fillRect(sx, s.y, s.s, s.s);
    }
  }
  ctx.globalAlpha = 1;

  // speed streaks
  if (state === 'playing' && effMult() > 1.4) {
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 2;
    const n = Math.floor(effMult() * 3);
    for (let i = 0; i < n; i++) {
      const y = ((i * 197.3 + tGlobal * 900 * (1 + i * 0.13)) % (GROUND_Y - CEIL_Y - 60)) + CEIL_Y + 30;
      const x = W - ((tGlobal * (1400 + i * 220)) % (W + 300));
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 90, y); ctx.stroke();
    }
  }

  drawFloorCeil();
  drawPortals();
  drawObstacles();
  drawTrail();
  if (!player.dead && state !== 'menu') drawPlayer();
  drawParticles();
  drawPopups();

  if (state === 'menu') {
    // idle demo cube
    ctx.save();
    ctx.translate(W / 2, GROUND_Y - SIZE / 2 - Math.abs(Math.sin(tGlobal * 2)) * 40);
    ctx.rotate(Math.sin(tGlobal * 2) * 0.3);
    drawCubeBody();
    ctx.restore();
  }
}

function drawFloorCeil() {
  ctx.fillStyle = '#0d0722';
  ctx.fillRect(-30, GROUND_Y, W + 60, H - GROUND_Y + 30);
  ctx.fillRect(-30, -30, W + 60, CEIL_Y + 30);

  // subtle moving grid on floor
  ctx.strokeStyle = 'rgba(120,80,220,0.25)';
  ctx.lineWidth = 1;
  const off = -(worldX % 64);
  for (let x = off; x < W + 64; x += 64) {
    ctx.beginPath(); ctx.moveTo(x, GROUND_Y); ctx.lineTo(x, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, CEIL_Y); ctx.stroke();
  }

  const active = player.grav === -1 && state === 'playing';
  neonLine(CEIL_Y, active ? '#ff4dd8' : '#29e7ff', active ? 1 : 0.55);
  neonLine(GROUND_Y, active ?  '#29e7ff' : '#29e7ff', active ? 0.55 : 1);
}

function neonLine(y, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.beginPath(); ctx.moveTo(-30, y); ctx.lineTo(W + 30, y); ctx.stroke();
  ctx.restore();
}

function drawObstacles() {
  for (const o of obstacles) {
    const sx = o.x - worldX;
    if (sx < -120 || sx > W + 120) continue;
    if (o.k === 'spike') drawSpike(sx, o);
    else if (o.k === 'block') drawBlock(sx, o);
    else if (o.k === 'saw') drawSaw(sx, o);
  }
}

function drawSpike(sx, o) {
  ctx.save();
  ctx.fillStyle = '#0c0a18';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  for (let i = 0; i < o.n; i++) {
    const x0 = sx + i * 34;
    if (o.flip === 1) {
      ctx.moveTo(x0, o.base);
      ctx.lineTo(x0 + 17, o.base + o.h);
      ctx.lineTo(x0 + 34, o.base);
    } else {
      ctx.moveTo(x0, o.base);
      ctx.lineTo(x0 + 17, o.base - o.h);
      ctx.lineTo(x0 + 34, o.base);
    }
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawBlock(sx, o) {
  const y = o.flip === 2 ? CEIL_Y : GROUND_Y - o.h;
  ctx.save();
  ctx.fillStyle = '#0c0a18';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 10;
  ctx.fillRect(sx, y, o.w, o.h);
  ctx.strokeRect(sx, y, o.w, o.h);
  // inner detail
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(140,110,255,0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(sx + 7, y + 7, o.w - 14, o.h - 14);
  ctx.beginPath();
  ctx.moveTo(sx + 7, y + 7); ctx.lineTo(sx + o.w - 7, y + o.h - 7);
  ctx.moveTo(sx + o.w - 7, y + 7); ctx.lineTo(sx + 7, y + o.h - 7);
  ctx.stroke();
  ctx.restore();
}

function drawSaw(sx, o) {
  ctx.save();
  ctx.translate(sx, o.y);
  ctx.rotate(tGlobal * 3.2);
  ctx.fillStyle = '#0c0a18';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#ff4dd8';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  const teeth = 12;
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? o.r : o.r * 0.62;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, o.r * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = '#ff4dd8';
  ctx.fill();
  ctx.restore();
}

function drawPortals() {
  const midY = (GROUND_Y + CEIL_Y) / 2;
  for (const p of portals) {
    const sx = p.x - worldX;
    if (sx < -140 || sx > W + 140) continue;
    const color = PORTAL_COLORS[p.type];
    ctx.save();
    ctx.translate(sx, midY);
    // floating particles
    for (let i = 0; i < 5; i++) {
      const a = tGlobal * 1.6 + i * 1.256;
      const px = Math.cos(a) * 44, py = Math.sin(a * 1.3) * 84;
      ctx.globalAlpha = 0.5 + 0.3 * Math.sin(tGlobal * 3 + i);
      ctx.fillStyle = color;
      ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
    }
    ctx.globalAlpha = 1;
    // outer ring
    ctx.strokeStyle = color;
    ctx.lineWidth = 7;
    ctx.shadowColor = color;
    ctx.shadowBlur = 26;
    ctx.beginPath(); ctx.ellipse(0, 0, 30, 72, 0, 0, Math.PI * 2); ctx.stroke();
    // inner swirl arcs
    ctx.lineWidth = 3.5;
    ctx.rotate(tGlobal * 1.4);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 18, 58, 0, i * 2.09, i * 2.09 + 1.3);
      ctx.stroke();
    }
    ctx.rotate(-tGlobal * 1.4);
    // icon
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    if (p.type === 'ship') {
      ctx.beginPath();
      ctx.moveTo(12, 0); ctx.lineTo(-9, -9); ctx.lineTo(-4, 0); ctx.lineTo(-9, 9);
      ctx.closePath(); ctx.fill();
    } else if (p.type === 'cube') {
      ctx.fillRect(-8, -8, 16, 16);
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -12); ctx.lineTo(9, 0); ctx.lineTo(3, 0); ctx.lineTo(3, 8); ctx.lineTo(-3, 8); ctx.lineTo(-3, 0); ctx.lineTo(-9, 0);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
}

function drawTrail() {
  for (let i = trail.length - 1; i >= 0; i--) {
    const t = trail[i];
    const a = (1 - i / trail.length) * 0.28;
    const s = SIZE * (1 - i / trail.length * 0.6);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(t.x - worldX, t.y);
    ctx.rotate(t.rot);
    ctx.fillStyle = '#a3ff12';
    ctx.fillRect(-s / 2, -s / 2, s, s);
    ctx.restore();
  }
}

function drawCubeBody() {
  const s = SIZE;
  ctx.save();
  ctx.shadowColor = '#a3ff12';
  ctx.shadowBlur = 18;
  const g = ctx.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2);
  g.addColorStop(0, '#c8ff4d');
  g.addColorStop(1, '#4de30b');
  ctx.fillStyle = g;
  ctx.fillRect(-s / 2, -s / 2, s, s);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(-s / 2, -s / 2, s, s);
  ctx.shadowBlur = 0;
  // face: GD-style inner square + eye
  ctx.fillStyle = '#0b3d02';
  ctx.fillRect(-s / 2 + 7, -s / 2 + 7, s - 14, s - 14);
  ctx.fillStyle = '#c8ff4d';
  ctx.fillRect(-s / 2 + 12, -s / 2 + 12, s - 24, s - 24);
  ctx.fillStyle = '#0b3d02';
  ctx.fillRect(2, -6, 7, 7);
  ctx.restore();
}

function drawPlayer() {
  ctx.save();
  ctx.translate(PLAYER_X(), player.y);
  if (player.mode === 'cube') {
    ctx.rotate(player.rot);
    drawCubeBody();
  } else {
    ctx.rotate(player.rot);
    // little rocket
    ctx.shadowColor = '#a3ff12';
    ctx.shadowBlur = 18;
    const g = ctx.createLinearGradient(-20, 0, 20, 0);
    g.addColorStop(0, '#4de30b');
    g.addColorStop(1, '#c8ff4d');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(20, 0);
    ctx.lineTo(-10, -13);
    ctx.lineTo(-16, 0);
    ctx.lineTo(-10, 13);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#0b3d02';
    ctx.beginPath(); ctx.arc(4, 0, 4.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawParticles() {
  for (const p of particles) {
    const a = 1 - p.t / p.life;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 8;
    const s = p.size * a + 1;
    ctx.fillRect(p.x - worldX - s / 2, p.y - s / 2, s, s);
    ctx.restore();
  }
}

function drawPopups() {
  ctx.save();
  ctx.textAlign = 'left';
  ctx.font = '900 22px Orbitron, sans-serif';
  for (const p of popups) {
    const a = 1 - p.t / 1.1;
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 14;
    ctx.fillText(p.txt, p.x, p.y);
  }
  ctx.restore();
}

// ============================================================
//  INPUT & UI
// ============================================================
addEventListener('keydown', e => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    e.preventDefault();
    if (!e.repeat) pressJump(); else if (player.mode === 'ship') holding = true;
  }
  if (e.code === 'KeyM') toggleMute();
  if (problem && (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3')) {
    resolveProblem(+e.code.slice(-1) - 1);
  }
  if (e.code === 'Enter' && (state === 'menu' || (state === 'over' && overReady))) startGame();
});
addEventListener('keyup', e => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') releaseJump();
});
canvas.addEventListener('pointerdown', e => { e.preventDefault(); pressJump(); });
addEventListener('pointerup', releaseJump);
addEventListener('pointercancel', releaseJump);
canvas.addEventListener('contextmenu', e => e.preventDefault());

function toggleMute() {
  muted = !muted;
  localStorage.setItem('md_mute', muted ? '1' : '0');
  $('mute-btn').textContent = muted ? '🔇' : '🔊';
}

document.querySelectorAll('.answer-btn').forEach((btn, i) => {
  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (problem) resolveProblem(i);
    btn.blur();
  });
});

$('start-btn').addEventListener('click', e => { e.currentTarget.blur(); startGame(); });
$('restart-btn').addEventListener('click', e => { e.currentTarget.blur(); startGame(); });
$('mute-btn').addEventListener('click', e => { e.currentTarget.blur(); toggleMute(); });
$('mute-btn').textContent = muted ? '🔇' : '🔊';
$('start-best').textContent = best > 0 ? 'BEST: ' + best : '';

// ============================================================
//  MAIN LOOP
// ============================================================
function updateHUD() {
  if (state !== 'playing' && state !== 'dying') return;
  $('score').textContent = Math.floor(score);
  $('best').textContent = 'BEST ' + Math.max(best, Math.floor(score));
  $('speed').textContent = effMult().toFixed(2) + '×';
  $('streak').textContent = streak >= 2 ? '🔥 STREAK ' + streak : '';
}

function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min((t - lastTime) / 1000, 1 / 30) || 0;
  lastTime = t;
  tGlobal += dt;
  update(dt);
  draw();
  updateHUD();
}

resetWorld();
if (AUTO) startGame();
const PROB_FAST = parseFloat(new URLSearchParams(location.search).get('prob') || '0');
if (PROB_FAST > 0) problemTimer = PROBLEM_EVERY - PROB_FAST;
// test-only fast-forward: ?auto=1&bot=1&warp=25 simulates 25s instantly
const WARP = parseFloat(new URLSearchParams(location.search).get('warp') || '0');
if (WARP > 0 && state === 'playing') {
  const steps = Math.floor(WARP * 60);
  for (let i = 0; i < steps && (state === 'playing' || state === 'dying'); i++) update(1 / 60);
}
requestAnimationFrame(t => { lastTime = t; requestAnimationFrame(loop); });
