import "./style.css";

const W = 1280;
const H = 720;
const TILE = 32;
const COLS = 36;
const ROWS = 18;
const OX = 64;
const OY = 80;
const DT = 1 / 120;
const COLORS = {
  fog: "#03060c",
  floor: "#0a1422",
  wall: "#16293d",
  rim: "#24506b",
  player: "#46f0e0",
  plankton: "#b8f5c8",
  sonar: "#5ef2ff",
  amber: "#ffd166",
  violet: "#c46bff",
  orange: "#ff7a59",
  ink: "#0b0a1f",
  text: "#e6edf3",
  dim: "#8a94a6",
  lost: "#ffb24a",
};
const DIRS = {
  up: { x: 0, y: -1, frame: 2 },
  down: { x: 0, y: 1, frame: 0 },
  left: { x: -1, y: 0, frame: 4 },
  right: { x: 1, y: 0, frame: 6 },
};
const OPP = { up: "down", down: "up", left: "right", right: "left" };

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

const assetUrls = import.meta.glob("../assets/**/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function loadFrames(folder, count) {
  const frames = [];
  for (let i = 0; i < count; i += 1) {
    frames.push(await loadImage(assetUrls[`../assets/${folder}/${i}.png`]));
  }
  return frames;
}

const assets = {};
const audio = {
  ctx: null,
  muted: false,
  ensure() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === "suspended") this.ctx.resume();
  },
  beep(freq, dur = 0.08, type = "sine", gain = 0.05, slide = 1) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(t);
    o.stop(t + dur);
  },
};

function center(c, r) {
  return { x: OX + c * TILE + TILE / 2, y: OY + r * TILE + TILE / 2 };
}
function tileAt(x, y) {
  let c = Math.floor((x - OX) / TILE);
  let r = Math.floor((y - OY) / TILE);
  if (c < 0) c = COLS - 1;
  if (c >= COLS) c = 0;
  return { c, r };
}
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function buildMaze() {
  const rows = [
    "####################################",
    "#...#.....#.....#..#.....#.....#...#",
    "#.#.#.###.#.###.#..#.###.#.###.#.#.#",
    "#.#.....#...#..........#...#.....#.#",
    "#.###.#.###.#.########.#.###.#.###.#",
    "#.....#.....#....##....#.....#.....#",
    "###.#####.#######GG#######.#####.###",
    "#...#.....#...#DDDD#...#.....#...#",
    "#.#.#.###.#.#.#DDDD#.#.#.###.#.#.#",
    "#.#.....#...#.#DDDD#.#...#.....#.#",
    "#.#####.###.#.######.#.###.#####.#",
    "#......#....#........#....#......#",
    "....................................",
    "#.####.###.####.##.####.###.####.#",
    "#......#......#..#......#......#",
    "#.##.#.#.####.#..#.####.#.#.##.#",
    "#....#......................#....#",
    "####################################",
  ];
  const grid = rows.map((row) => row.padEnd(COLS, "#").slice(0, COLS).split(""));
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS / 2; c += 1) {
      grid[r][COLS - 1 - c] = grid[r][c];
    }
  }
  for (let c = 15; c <= 20; c += 1) for (let r = 7; r <= 9; r += 1) grid[r][c] = "D";
  grid[6][17] = "G";
  grid[6][18] = "G";
  grid[12][0] = ".";
  grid[12][35] = ".";
  return grid;
}

const game = {
  state: "title",
  menu: 0,
  pauseMenu: 0,
  overMenu: 0,
  t: 0,
  score: 0,
  lives: 3,
  depth: 1,
  countdown: 2.2,
  transition: 0,
  message: "",
  grid: buildMaze(),
  remembered: Array.from({ length: ROWS }, () => Array(COLS).fill(false)),
  lit: Array.from({ length: ROWS }, () => Array(COLS).fill(false)),
  flareLit: Array.from({ length: ROWS }, () => Array(COLS).fill(false)),
  plankton: new Set(),
  player: null,
  predators: [],
  drifters: [],
  pulses: [],
  inks: [],
  alerts: [],
  sonarCd: 0,
  inkCd: 0,
  brightness: 0,
  glowHold: 0,
  drifterTimer: 16,
  keys: new Set(),
};

function isDen(c, r) {
  return game.grid[r]?.[c] === "D";
}
function isGate(c, r) {
  return game.grid[r]?.[c] === "G";
}
function isWall(c, r) {
  if (r < 0 || r >= ROWS) return true;
  if (c < 0 || c >= COLS) return r !== 12;
  return game.grid[r][c] === "#";
}
function openFor(c, r, who = "player") {
  if (r < 0 || r >= ROWS) return false;
  if (c < 0 || c >= COLS) return r === 12;
  if (isWall(c, r)) return false;
  if (who === "player" && (isDen(c, r) || isGate(c, r))) return false;
  return true;
}
function neighbors(c, r, who = "pred") {
  const list = [];
  for (const [name, d] of Object.entries(DIRS)) {
    let nc = c + d.x;
    const nr = r + d.y;
    if (nr === 12 && nc < 0) nc = COLS - 1;
    if (nr === 12 && nc >= COLS) nc = 0;
    if (openFor(nc, nr, who)) list.push({ c: nc, r: nr, dir: name });
  }
  return list;
}
function lineClear(a, b) {
  const steps = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 8);
  for (let i = 1; i < steps; i += 1) {
    const p = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps };
    const t = tileAt(p.x, p.y);
    if (isWall(t.c, t.r)) return false;
  }
  return true;
}
function pathNext(from, goal, who = "pred") {
  const key = (c, r) => `${c},${r}`;
  const q = [{ c: from.c, r: from.r }];
  const prev = new Map([[key(from.c, from.r), null]]);
  while (q.length) {
    const cur = q.shift();
    if (cur.c === goal.c && cur.r === goal.r) break;
    for (const n of neighbors(cur.c, cur.r, who)) {
      const k = key(n.c, n.r);
      if (!prev.has(k)) {
        prev.set(k, cur);
        q.push(n);
      }
    }
  }
  const gk = key(goal.c, goal.r);
  if (!prev.has(gk)) return null;
  let cur = goal;
  let p = prev.get(gk);
  while (p && !(p.c === from.c && p.r === from.r)) {
    cur = p;
    p = prev.get(key(cur.c, cur.r));
  }
  return { c: cur.c, r: cur.r };
}

function entity(c, r, dir = "left") {
  const p = center(c, r);
  return { x: p.x, y: p.y, c, r, dir, desired: dir, moving: false, anim: 0 };
}
function resetTrench(newFog = true) {
  game.grid = buildMaze();
  if (newFog) game.remembered = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  game.plankton = new Set();
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (openFor(c, r, "player") && !(r === 12 && (c === 0 || c === 35))) game.plankton.add(`${c},${r}`);
    }
  }
  game.player = entity(17, 16, "left");
  game.player.moving = true;
  game.sonarCd = 0;
  game.inkCd = 0;
  game.brightness = 0;
  game.glowHold = 0;
  game.drifters = [];
  game.drifterTimer = 16;
  const starts = [
    ["lantern", 17, 8, 0],
    ["gloam", 18, 8, 5],
    ["flare", 17, 9, 10],
  ];
  game.predators = starts.map(([kind, c, r, release]) => ({
    ...entity(c, r, "up"),
    kind,
    released: false,
    release,
    mode: "den",
    fix: null,
    linger: 0,
    mark: 0,
    alert: 0,
    pingTimer: kind === "gloam" ? 2.2 : 0,
    lastPing: -99,
    search: 0,
    flareTimer: kind === "flare" ? 4 : 0,
    flare: 0,
    flarePhase: "",
    cornerSlow: 0,
  }));
  game.pulses = [];
  game.inks = [];
  game.alerts = [];
  revealLight();
}
function startGame() {
  game.score = 0;
  game.lives = 3;
  game.depth = 1;
  resetTrench(true);
  game.countdown = 2.2;
  game.state = "countdown";
}
function loseLife() {
  audio.beep(80, 0.25, "sawtooth", 0.07, 0.45);
  game.lives -= 1;
  if (game.lives <= 0) {
    game.state = "gameover";
    game.overMenu = 0;
    return;
  }
  const eaten = new Set(game.plankton);
  resetTrench(false);
  game.plankton = eaten;
  game.countdown = 2.1;
  game.state = "countdown";
}

function atCenter(e) {
  const p = center(e.c, e.r);
  return Math.abs(e.x - p.x) < 1 && Math.abs(e.y - p.y) < 1;
}
function setTileFromPos(e) {
  const t = tileAt(e.x, e.y);
  e.c = t.c;
  e.r = t.r;
}
function moveGrid(e, speed, who, dt) {
  if (e.x < OX - TILE / 2 && e.r === 12) e.x = OX + (COLS - 0.5) * TILE;
  if (e.x > OX + COLS * TILE + TILE / 2 && e.r === 12) e.x = OX - TILE / 2;
  setTileFromPos(e);
  if (e.desired && e.dir && OPP[e.dir] === e.desired) e.dir = e.desired;
  if (atCenter(e)) {
    const p = center(e.c, e.r);
    e.x = p.x;
    e.y = p.y;
    if (e.desired) {
      const d = DIRS[e.desired];
      let nc = e.c + d.x;
      const nr = e.r + d.y;
      if (nr === 12 && nc < 0) nc = COLS - 1;
      if (nr === 12 && nc >= COLS) nc = 0;
      if (openFor(nc, nr, who)) e.dir = e.desired;
    }
    const d = DIRS[e.dir];
    if (!d || !openFor(e.c + d.x, e.r + d.y, who)) {
      if (!(e.r === 12 && (e.c + d?.x < 0 || e.c + d?.x >= COLS))) {
        e.moving = false;
        return;
      }
    }
  }
  const d = DIRS[e.dir];
  e.x += d.x * speed * dt;
  e.y += d.y * speed * dt;
  e.moving = true;
  e.anim += dt;
  setTileFromPos(e);
}

function flood(c, r, range) {
  const found = new Map();
  const q = [{ c, r, d: 0, from: null }];
  const key = (x, y) => `${x},${y}`;
  found.set(key(c, r), { d: 0, from: null });
  while (q.length) {
    const cur = q.shift();
    if (cur.d >= range) continue;
    for (const n of neighbors(cur.c, cur.r, "player")) {
      const k = key(n.c, n.r);
      if (!found.has(k)) {
        found.set(k, { d: cur.d + 1, from: { c: cur.c, r: cur.r } });
        q.push({ c: n.c, r: n.r, d: cur.d + 1 });
      }
    }
  }
  return found;
}
function addPulse(c, r, range, color, owner, reveal = false, lost = false) {
  const map = flood(c, r, range);
  game.pulses.push({ c, r, age: 0, speed: 0.055, range, color, owner, reveal, lost, map, hit: new Set() });
}
function revealTile(c, r, full = false) {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return;
  game.remembered[r][c] = true;
  if (full) game.lit[r][c] = true;
  for (const n of neighbors(c, r, "pred")) {
    if (isWall(n.c, n.r)) game.remembered[n.r][n.c] = true;
  }
  for (const d of Object.values(DIRS)) {
    const wc = c + d.x;
    const wr = r + d.y;
    if (wc >= 0 && wc < COLS && wr >= 0 && wr < ROWS && isWall(wc, wr)) {
      game.remembered[wr][wc] = true;
      if (full) game.lit[wr][wc] = true;
    }
  }
}
function revealLight() {
  game.lit = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  game.flareLit = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const V = 96 + 64 * game.brightness;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const p = center(c, r);
      if (dist(game.player, p) <= V && lineClear(game.player, p)) revealTile(c, r, true);
    }
  }
  for (const pr of game.predators) {
    if (pr.kind !== "flare" || pr.flare <= 0 || pr.flarePhase === "charge") continue;
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        if (dist(pr, center(c, r)) <= 192) {
          game.remembered[r][c] = true;
          game.flareLit[r][c] = true;
        }
      }
    }
  }
}
function fireAlert(pr) {
  pr.alert = 0.5;
  game.alerts.push({ x: pr.x, y: pr.y, color: pr.kind === "gloam" ? COLORS.violet : COLORS.orange, age: 0 });
  audio.beep(pr.kind === "gloam" ? 330 : 190, 0.18, "square", 0.06, 1.8);
}
function acquire(pr, fix, alert = false) {
  if (pr.mode !== "chase" && alert) fireAlert(pr);
  pr.mode = "chase";
  pr.fix = { ...fix };
  pr.linger = 2;
  pr.released = true;
  const next = pathNext({ c: pr.c, r: pr.r }, fix, "pred");
  if (next) {
    const dx = Math.sign(next.c - pr.c);
    const dy = Math.sign(next.r - pr.r);
    if (dx) pr.desired = dx > 0 ? "right" : "left";
    if (dy) pr.desired = dy > 0 ? "down" : "up";
  }
}
function blinded(pr) {
  if (pr.kind === "gloam") return false;
  for (const ink of game.inks) {
    if (dist(pr, ink) < 80 || dist(game.player, ink) < 80) return true;
    const steps = 12;
    for (let i = 1; i < steps; i += 1) {
      const p = { x: pr.x + ((game.player.x - pr.x) * i) / steps, y: pr.y + ((game.player.y - pr.y) * i) / steps };
      if (dist(p, ink) < 80) return true;
    }
  }
  return false;
}
function chooseWander(e, who = "pred") {
  const opts = neighbors(e.c, e.r, who).map((n) => n.dir);
  const filtered = opts.filter((d) => d !== OPP[e.dir]);
  const pool = filtered.length ? filtered : opts;
  e.desired = pool[Math.floor(Math.random() * pool.length)] || e.dir;
}
function updatePredator(pr, dt) {
  if (!pr.released) {
    pr.release -= dt;
    if (pr.release <= 0) {
      pr.released = true;
      pr.mode = "wander";
      pr.desired = "up";
    } else return;
  }
  const scale = Math.min(1.4, 1 + 0.08 * (game.depth - 1));
  if (atCenter(pr)) {
    if (pr.mode === "chase" && pr.fix) {
      const next = pathNext({ c: pr.c, r: pr.r }, pr.fix, "pred");
      if (next) {
        const old = pr.desired;
        if (next.c !== pr.c) pr.desired = next.c > pr.c ? "right" : "left";
        else if (next.r !== pr.r) pr.desired = next.r > pr.r ? "down" : "up";
        if (pr.kind === "gloam" && old && old !== pr.desired && OPP[old] !== pr.desired) pr.cornerSlow = 2;
      }
    } else {
      chooseWander(pr, "pred");
    }
  }
  const playerTile = { c: game.player.c, r: game.player.r };
  const senseRange = 128 + 192 * game.brightness;
  if ((pr.kind === "lantern" || pr.kind === "flare") && !blinded(pr)) {
    if (dist(pr, game.player) <= senseRange && lineClear(pr, game.player)) {
      acquire(pr, playerTile, pr.kind === "flare");
    } else if (pr.mode === "chase") {
      pr.linger -= dt;
      if (pr.linger <= 0) {
        pr.mode = "wander";
        pr.fix = null;
        if (pr.kind === "flare") pr.flareTimer = 7;
      }
    }
  } else if (blinded(pr) && pr.mode === "chase") {
    pr.mode = "wander";
    pr.fix = null;
    if (pr.kind === "flare") pr.flareTimer = 7;
  }
  if (pr.kind === "gloam") {
    const hearing = dist(pr, game.player) <= 64;
    if (hearing) acquire(pr, playerTile, true);
    if (!hearing) {
      pr.pingTimer -= dt;
      const canPing = game.t - pr.lastPing >= 3;
      if (pr.mode === "chase" && pr.fix && pr.c === pr.fix.c && pr.r === pr.fix.r && dist(pr, game.player) > 28) {
        pr.mode = "search";
        pr.search = 1.2;
      }
      if (pr.mode === "search") {
        pr.search -= dt;
        if (pr.search <= 0 && canPing) {
          addPulse(pr.c, pr.r, 11, COLORS.lost, "gloam", false, true);
          pr.lastPing = game.t;
          pr.search = 5;
          audio.beep(260, 0.18, "triangle", 0.05, 0.65);
        } else if (pr.search < -3.8) pr.mode = "wander";
      } else if (pr.mode !== "chase" && pr.pingTimer <= 0 && canPing) {
        addPulse(pr.c, pr.r, 11, COLORS.violet, "gloam", false);
        pr.lastPing = game.t;
        pr.pingTimer = 4;
        audio.beep(220, 0.14, "triangle", 0.04, 1.5);
      }
    }
  }
  if (pr.kind === "flare") {
    if (pr.mode !== "chase") {
      pr.flareTimer -= dt;
      if (pr.flareTimer <= 0 && pr.flare <= 0) {
        pr.flare = 2;
        pr.flarePhase = "charge";
        pr.flareTimer = 7;
        audio.beep(150, 0.35, "sawtooth", 0.045, 2);
      }
    }
    if (pr.flare > 0) {
      pr.flare -= dt;
      pr.flarePhase = pr.flare > 1.5 ? "charge" : pr.flare > 0.5 ? "bloom" : "fade";
      if (pr.flarePhase === "bloom" && dist(pr, game.player) <= 192 && !blinded(pr)) acquire(pr, playerTile, true);
      if (pr.flare <= 0) pr.flarePhase = "";
    }
  }
  let speed = 116 * scale;
  if (pr.kind === "lantern" && pr.mode !== "chase") speed = 64;
  if (pr.kind === "gloam") {
    speed = pr.mode === "chase" ? 134 * scale : 116 * scale;
    if (pr.cornerSlow > 0) {
      speed = (115 + (1 - pr.cornerSlow / 2) * 19) * scale;
      pr.cornerSlow -= dt;
    }
  }
  moveGrid(pr, speed, "pred", dt);
  pr.alert = Math.max(0, pr.alert - dt);
  pr.mark = Math.max(0, pr.mark - dt);
}

function update(dt) {
  game.t += dt;
  if (game.state === "countdown") {
    game.countdown -= dt;
    if (game.countdown <= 0) game.state = "play";
  }
  if (game.state !== "play" && game.state !== "countdown" && game.state !== "clear") return;
  if (game.state === "clear") {
    game.transition -= dt;
    if (game.transition <= 0) {
      game.depth += 1;
      resetTrench(true);
      game.countdown = 2.2;
      game.state = "countdown";
    }
    return;
  }
  if (game.state !== "play") {
    revealLight();
    return;
  }
  if (game.glowHold > 0) game.glowHold -= dt;
  else game.brightness *= Math.pow(0.5, dt / 0.9);
  game.sonarCd = Math.max(0, game.sonarCd - dt);
  game.inkCd = Math.max(0, game.inkCd - dt);
  moveGrid(game.player, 128, "player", dt);
  const pk = `${game.player.c},${game.player.r}`;
  if (game.plankton.delete(pk)) {
    game.score += 10;
    game.brightness = clamp(game.brightness + 0.34, 0, 1);
    game.glowHold = 1;
    audio.beep(620, 0.055, "sine", 0.04, 1.35);
    if (game.plankton.size === 0) {
      game.score += 500;
      game.message = `DEPTH ${game.depth} CLEARED`;
      game.transition = 2.4;
      game.state = "clear";
      audio.beep(180, 0.45, "triangle", 0.06, 2.3);
    }
  }
  game.drifterTimer -= dt;
  if (game.drifterTimer <= 0 && game.drifters.length < 2) {
    game.drifters.push({ ...entity(17, 6, "left"), anim: Math.random() });
    game.drifterTimer = 25;
  }
  for (const d of game.drifters) {
    if (atCenter(d)) chooseWander(d, "player");
    moveGrid(d, 64, "player", dt);
    if (dist(d, game.player) < 22) {
      d.eaten = true;
      game.score += 200;
      audio.beep(740, 0.12, "sine", 0.05, 1.6);
    }
  }
  game.drifters = game.drifters.filter((d) => !d.eaten);
  for (const pr of game.predators) updatePredator(pr, dt);
  revealLight();
  for (const pulse of game.pulses) {
    pulse.age += dt;
    for (const [k, data] of pulse.map) {
      if (pulse.age >= data.d * pulse.speed && pulse.age <= data.d * pulse.speed + 0.25) {
        const [c, r] = k.split(",").map(Number);
        if (pulse.reveal) revealTile(c, r, true);
        if (pulse.owner === "player") {
          for (const pr of game.predators) {
            if (pr.kind !== "lantern" && pr.c === c && pr.r === r) {
              pr.mark = 1.5;
              if (pr.kind === "gloam" && !pulse.hit.has(k)) {
                pulse.hit.add(k);
                acquire(pr, { c: game.player.c, r: game.player.r }, true);
              }
            }
          }
        } else if (c === game.player.c && r === game.player.r && !pulse.hit.has("player")) {
          pulse.hit.add("player");
          const g = game.predators.find((p) => p.kind === "gloam");
          if (g) acquire(g, { c: game.player.c, r: game.player.r }, true);
        }
      }
    }
  }
  game.pulses = game.pulses.filter((p) => p.age < p.range * p.speed + 1.1);
  for (const ink of game.inks) ink.age += dt;
  game.inks = game.inks.filter((i) => i.age < 3);
  for (const a of game.alerts) a.age += dt;
  game.alerts = game.alerts.filter((a) => a.age < 0.5);
  for (const pr of game.predators) {
    if (pr.released && dist(pr, game.player) < 23) {
      loseLife();
      break;
    }
  }
}

function useSonar() {
  if (game.state !== "play" || game.sonarCd > 0) return;
  const range = Math.max(5, 9 - (game.depth - 1));
  addPulse(game.player.c, game.player.r, range, COLORS.sonar, "player", true);
  game.sonarCd = 1.5;
  audio.beep(480, 0.16, "sine", 0.055, 0.5);
}
function useInk() {
  if (game.state !== "play" || game.inkCd > 0) return;
  game.inks.push({ x: game.player.x, y: game.player.y, age: 0 });
  game.inkCd = 8;
  for (const pr of game.predators) if (blinded(pr)) pr.mode = "wander";
  audio.beep(130, 0.18, "triangle", 0.06, 0.55);
}

function drawGlow(x, y, radius, color, alpha = 0.35) {
  const g = ctx.createRadialGradient(x, y, 1, x, y, radius);
  g.addColorStop(0, color);
  g.addColorStop(0.28, `${color}88`);
  g.addColorStop(1, `${color}00`);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
function drawTile(img, c, r, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, OX + c * TILE, OY + r * TILE, TILE, TILE);
  ctx.globalAlpha = 1;
}
function wallMask(c, r) {
  let m = 0;
  if (isWall(c, r - 1)) m += 1;
  if (isWall(c + 1, r)) m += 2;
  if (isWall(c, r + 1)) m += 4;
  if (isWall(c - 1, r)) m += 8;
  return m;
}
function withinVision(c, r) {
  const R = 192 + 128 * game.brightness;
  return dist(game.player, center(c, r)) <= R + 24;
}
function drawMaze() {
  ctx.fillStyle = COLORS.fog;
  ctx.fillRect(0, 0, W, H);
  drawGlow(game.player.x, game.player.y, 192 + 128 * game.brightness, COLORS.player, 0.16);
  const R = 192 + 128 * game.brightness;
  ctx.save();
  ctx.beginPath();
  ctx.arc(game.player.x, game.player.y, R, 0, Math.PI * 2);
  ctx.clip();
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (!game.remembered[r][c]) {
        drawTile(assets.tiles[17], c, r, 1);
        continue;
      }
      const lit = game.lit[r][c] || game.flareLit[r][c];
      const alpha = lit ? 1 : 0.38;
      if (isWall(c, r)) drawTile(assets.tiles[wallMask(c, r)], c, r, alpha);
      else if (isGate(c, r)) drawTile(assets.tiles[18], c, r, alpha);
      else drawTile(assets.tiles[16], c, r, alpha);
      if (game.plankton.has(`${c},${r}`)) {
        ctx.save();
        ctx.globalAlpha = lit ? 0.95 : 0.32;
        drawGlow(OX + c * TILE + 16, OY + r * TILE + 16, lit ? 16 : 7, COLORS.plankton, lit ? 0.65 : 0.18);
        ctx.fillStyle = COLORS.plankton;
        ctx.beginPath();
        ctx.arc(OX + c * TILE + 16, OY + r * TILE + 16, lit ? 3.5 : 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  ctx.restore();
  for (const pr of game.predators) {
    if (pr.kind === "flare" && pr.flare > 0) drawFlare(pr);
  }
}
function drawSprite(frames, e, baseFrame = null, alpha = 1) {
  const dirFrame = baseFrame ?? DIRS[e.dir]?.frame ?? 0;
  const frame = dirFrame + (e.moving && Math.floor(e.anim * 8) % 2);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(frames[frame], e.x - 16, e.y - 16, 32, 32);
  ctx.restore();
}
function entityLit(e, amber = false) {
  if (amber) return dist(game.player, e) <= 192 + 128 * game.brightness;
  const t = tileAt(e.x, e.y);
  return game.lit[t.r]?.[t.c] || game.flareLit[t.r]?.[t.c];
}
function drawEntities() {
  for (const ink of game.inks) {
    ctx.save();
    ctx.globalAlpha = 0.72 * (1 - Math.max(0, ink.age - 2.2) / 0.8);
    drawGlow(ink.x, ink.y, 88, COLORS.ink, 0.75);
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.arc(ink.x, ink.y, 80, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  for (const d of game.drifters) {
    if (entityLit(d, true)) {
      drawGlow(d.x, d.y, 34, COLORS.amber, 0.65);
      ctx.fillStyle = COLORS.amber;
      ctx.beginPath();
      ctx.arc(d.x, d.y, 4, 0, Math.PI * 2);
      ctx.fill();
      if (entityLit(d)) {
        const frame = 8 + (Math.floor((game.t + d.anim) * 8) % 8);
        ctx.drawImage(assets.lantern[frame], d.x - 16, d.y - 16, 32, 32);
      }
    }
  }
  for (const pr of game.predators) {
    if (!pr.released) continue;
    if (pr.kind === "lantern" && entityLit(pr, true)) {
      drawGlow(pr.x, pr.y, 34, COLORS.amber, 0.65);
      ctx.fillStyle = COLORS.amber;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    const lit = entityLit(pr) || pr.mark > 0 || pr.alert > 0 || (pr.kind === "flare" && pr.flarePhase === "charge");
    if (!lit) continue;
    if (pr.kind === "lantern") {
      if (pr.mode === "chase") drawSprite(assets.lantern, pr);
      else {
        const frame = 8 + (Math.floor(pr.anim * 8) % 8);
        ctx.drawImage(assets.lantern[frame], pr.x - 16, pr.y - 16, 32, 32);
      }
    } else if (pr.kind === "gloam") drawSprite(assets.gloam, pr);
    else drawSprite(assets.flarefish, pr);
  }
  drawGlow(game.player.x, game.player.y, 96 + 64 * game.brightness, COLORS.player, 0.36);
  drawSprite(assets.player, game.player);
}
function drawFlare(pr) {
  const elapsed = 2 - pr.flare;
  let frame = 0;
  if (elapsed < 0.5) frame = Math.min(2, Math.floor((elapsed / 0.5) * 3));
  else if (elapsed < 1.5) frame = 3 + Math.min(2, Math.floor(((elapsed - 0.5) / 1) * 3));
  else frame = 6 + Math.min(1, Math.floor(((elapsed - 1.5) / 0.5) * 2));
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = pr.flarePhase === "charge" ? 0.7 : 0.95;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(assets.bloom[frame], pr.x - 192, pr.y - 192, 384, 384);
  ctx.imageSmoothingEnabled = false;
  ctx.restore();
}
function drawPulses() {
  for (const pulse of game.pulses) {
    ctx.save();
    ctx.strokeStyle = pulse.color;
    ctx.lineWidth = 3;
    ctx.shadowColor = pulse.color;
    ctx.shadowBlur = 12;
    for (const [k, data] of pulse.map) {
      const delta = pulse.age - data.d * pulse.speed;
      if (delta < -0.02 || delta > 0.42) continue;
      const [c, r] = k.split(",").map(Number);
      const p = center(c, r);
      const alpha = 1 - delta / 0.42;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      if (!data.from) {
        ctx.arc(p.x, p.y, 10 + delta * 18, 0, Math.PI * 2);
      } else {
        const dx = c - data.from.c;
        const dy = r - data.from.r;
        const ang = Math.atan2(dy, dx);
        ctx.arc(p.x, p.y, 13, ang - 1.15, ang + 1.15);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}
function drawAlerts() {
  for (const a of game.alerts) {
    const k = a.age / 0.5;
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = a.color;
    ctx.lineWidth = 5;
    ctx.shadowColor = a.color;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(a.x, a.y, 12 + 70 * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}
function text(str, x, y, size = 24, color = COLORS.text, align = "left") {
  ctx.fillStyle = color;
  ctx.font = `${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(str, x, y);
}
function drawGauge(label, x, y, ready) {
  text(label, x, y - 14, 14, COLORS.dim, "center");
  ctx.strokeStyle = COLORS.rim;
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 50, y, 100, 10);
  ctx.fillStyle = ready >= 1 ? COLORS.sonar : COLORS.rim;
  ctx.fillRect(x - 48, y + 2, 96 * clamp(ready, 0, 1), 6);
}
function drawHud() {
  ctx.fillStyle = "#03060cee";
  ctx.fillRect(0, 0, W, 80);
  ctx.fillRect(0, 656, W, 64);
  text(String(game.score).padStart(6, "0"), 82, 42, 46, COLORS.text);
  text("KINDLE", 1195, 28, 18, COLORS.dim, "right");
  for (let i = 0; i < game.lives; i += 1) ctx.drawImage(assets.player[6], 82 + i * 34, 676, 24, 24);
  drawGauge("SONAR", 532, 682, 1 - game.sonarCd / 1.5);
  drawGauge("INK", 686, 682, 1 - game.inkCd / 8);
  text(`DEPTH ${game.depth}`, 1195, 688, 24, COLORS.text, "right");
  text(audio.muted ? "MUTED" : "SOUND", 1195, 52, 14, COLORS.dim, "right");
}
function drawTrench() {
  drawMaze();
  drawEntities();
  drawPulses();
  drawAlerts();
  drawHud();
  if (game.state === "countdown") {
    overlay();
    text("DIVE", W / 2, H / 2 - 26, 72, COLORS.player, "center");
    text(String(Math.max(1, Math.ceil(game.countdown))), W / 2, H / 2 + 44, 42, COLORS.text, "center");
  }
  if (game.state === "clear") {
    overlay();
    text(game.message, W / 2, H / 2, 54, COLORS.player, "center");
  }
}
function overlay(alpha = 0.72) {
  ctx.fillStyle = `rgba(3,6,12,${alpha})`;
  ctx.fillRect(0, 0, W, H);
}
function menu(items, selected, y) {
  items.forEach((it, i) => {
    const sel = i === selected;
    if (sel) {
      drawGlow(W / 2, y + i * 52, 115, COLORS.player, 0.18);
      text(`> ${it} <`, W / 2, y + i * 52, 30, COLORS.player, "center");
    } else text(it, W / 2, y + i * 52, 28, COLORS.dim, "center");
  });
}
function drawTitle() {
  drawMaze();
  overlay(0.76);
  drawGlow(W / 2, 250, 250, COLORS.player, 0.12);
  text("FATHOM", W / 2, 210, 96, COLORS.text, "center");
  text("HUNT IN THE DARK", W / 2, 286, 25, COLORS.player, "center");
  menu(["DIVE", "HOW TO PLAY"], game.menu, 390);
  text("ARROWS/WASD MOVE  SPACE SONAR  SHIFT INK  P PAUSE  M MUTE", W / 2, 640, 17, COLORS.dim, "center");
}
function drawHow() {
  overlay(1);
  text("HOW TO PLAY", W / 2, 88, 54, COLORS.player, "center");
  const lines = [
    "Graze every plankton mote to descend. Eating brightens you: wider vision, but easier prey.",
    "Your light reveals straight lines only. Sonar floods corridors around corners and marks hunters.",
    "Lanternjaw follows your glow. Its amber bulb looks just like a harmless drifter.",
    "Gloamfin hears sonar and close movement. It is faster on straights; cut corners to shake it.",
    "Flarefish lights a wall-piercing bloom. Leave the disc or drop ink before it finds you.",
    "Ink blinds Lanternjaw and Flarefish for a moment. It does nothing to Gloamfin.",
  ];
  lines.forEach((l, i) => text(l, W / 2, 180 + i * 56, 22, i % 2 ? COLORS.dim : COLORS.text, "center"));
  text("ESC / ENTER: BACK", W / 2, 620, 24, COLORS.player, "center");
}
function drawPause() {
  drawTrench();
  overlay(0.68);
  text("PAUSED", W / 2, 230, 56, COLORS.text, "center");
  menu(["RESUME", "RESTART", "QUIT TO MENU"], game.pauseMenu, 330);
}
function drawGameOver() {
  drawMaze();
  overlay(0.78);
  drawGlow(W / 2, 220, 220, COLORS.orange, 0.12);
  text("GAME OVER", W / 2, 200, 72, COLORS.orange, "center");
  text(`FINAL SCORE ${game.score}`, W / 2, 300, 30, COLORS.text, "center");
  text(`DEPTH REACHED ${game.depth}`, W / 2, 342, 25, COLORS.dim, "center");
  menu(["PLAY AGAIN", "MENU"], game.overMenu, 430);
}
function render() {
  ctx.imageSmoothingEnabled = false;
  if (game.state === "title") drawTitle();
  else if (game.state === "how") drawHow();
  else if (game.state === "pause") drawPause();
  else if (game.state === "gameover") drawGameOver();
  else drawTrench();
}

function confirmMenu() {
  audio.ensure();
  if (game.state === "title") {
    if (game.menu === 0) startGame();
    else game.state = "how";
  } else if (game.state === "how") game.state = "title";
  else if (game.state === "pause") {
    if (game.pauseMenu === 0) game.state = "play";
    if (game.pauseMenu === 1) startGame();
    if (game.pauseMenu === 2) game.state = "title";
  } else if (game.state === "gameover") {
    if (game.overMenu === 0) startGame();
    else game.state = "title";
  }
}
function menuMove(delta) {
  if (game.state === "title") game.menu = (game.menu + delta + 2) % 2;
  if (game.state === "pause") game.pauseMenu = (game.pauseMenu + delta + 3) % 3;
  if (game.state === "gameover") game.overMenu = (game.overMenu + delta + 2) % 2;
}
window.addEventListener("keydown", (e) => {
  audio.ensure();
  const k = e.key.toLowerCase();
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " ", "shift"].includes(k)) e.preventDefault();
  if (k === "m") audio.muted = !audio.muted;
  if (game.state === "play") {
    if (k === "arrowup" || k === "w") game.player.desired = "up";
    if (k === "arrowdown" || k === "s") game.player.desired = "down";
    if (k === "arrowleft" || k === "a") game.player.desired = "left";
    if (k === "arrowright" || k === "d") game.player.desired = "right";
    if (k === " ") useSonar();
    if (k === "shift") useInk();
    if (k === "escape" || k === "p") game.state = "pause";
  } else {
    if (k === "arrowup" || k === "w") menuMove(-1);
    if (k === "arrowdown" || k === "s") menuMove(1);
    if (k === "enter" || k === " ") confirmMenu();
    if (k === "escape") {
      if (game.state === "how") game.state = "title";
      else if (game.state === "pause") game.state = "play";
    }
  }
});

window.__fathomDebug = {
  start: startGame,
  gameOver() {
    startGame();
    game.score = 1270;
    game.depth = 3;
    game.lives = 0;
    game.state = "gameover";
  },
  sonarScene() {
    startGame();
    game.state = "play";
    game.countdown = 0;
    game.player.x = center(9, 11).x;
    game.player.y = center(9, 11).y;
    game.player.c = 9;
    game.player.r = 11;
    game.player.dir = "right";
    game.player.desired = "right";
    const g = game.predators.find((p) => p.kind === "gloam");
    Object.assign(g, entity(13, 9, "left"), { kind: "gloam", released: true, mode: "wander", release: 0, mark: 0, alert: 0, pingTimer: 99, lastPing: 0 });
    for (const p of game.predators) if (p !== g) p.released = false;
    useSonar();
  },
  huntScene() {
    startGame();
    game.state = "play";
    const l = game.predators.find((p) => p.kind === "lantern");
    Object.assign(l, entity(16, 16, "right"), { kind: "lantern", released: true, mode: "chase", release: 0, fix: { c: 17, r: 16 }, linger: 2 });
    game.brightness = 1;
    game.glowHold = 1;
  },
};

async function boot() {
  assets.player = await loadFrames("glimmerfin", 8);
  assets.lantern = await loadFrames("lanternjaw", 16);
  assets.gloam = await loadFrames("gloamfin", 8);
  assets.flarefish = await loadFrames("flarefish", 8);
  assets.bloom = await loadFrames("flare-bloom", 8);
  assets.tiles = await loadFrames("trench-walls", 19);
  resetTrench(true);
  let last = performance.now();
  let acc = 0;
  function frame(now) {
    acc += Math.min(0.08, (now - last) / 1000);
    last = now;
    while (acc >= DT) {
      update(DT);
      acc -= DT;
    }
    render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
boot();
