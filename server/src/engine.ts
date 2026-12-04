import { COLS, GRID, PROPS, ROWS, SPAWN, TILE } from "./map-deserto";

export type Team = "ct" | "tr";
export type PlayerPublic = {
  id: string;
  name: string;
  team: Team;
  x: number;
  y: number;
  a: number;
  hp: number;
  ammo: number;
  reload: boolean;
  alive: boolean;
  kills: number;
  deaths: number;
};

type Player = PlayerPublic & {
  inputX: number;
  inputY: number;
  lastInputAt: number;
  nextShotAt: number;
  reloadUntil: number;
};

export type EngineEvent =
  | { type: "shot"; id: string; x: number; y: number; a: number }
  | { type: "hit"; id: string; target: string; hp: number }
  | { type: "kill"; id: string; target: string }
  | { type: "round"; winner: Team; round: number; score: Record<Team, number> }
  | { type: "match"; winner: Team; score: Record<Team, number> };

const SPEED = 200;
const PLAYER_R = 14;
const MAX_DT = 0.1;
const SHOT_MS = 100;
const SHOT_RANGE = 750;
const DAMAGE = 30;
const RELOAD_MS = 2000;
const MAX_ROUND_WINS = 5;

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function normAngle(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function cellBlockedGrid() {
  const grid: number[][] = Array.from({ length: ROWS }, (_, r) =>
    Array.from({ length: COLS }, (_, c) => (r === 0 || c === 0 || r === ROWS - 1 || c === COLS - 1 || GRID[r][c] === "#" ? 1 : 0)),
  );
  for (const p of PROPS) {
    const mirror = COLS - 1 - p.c - (p.w - 1);
    for (const c0 of [p.c, mirror]) {
      for (let i = 0; i < p.w; i++) {
        if (grid[p.r] && c0 + i >= 0 && c0 + i < COLS) grid[p.r][c0 + i] = 3;
      }
    }
  }
  return grid;
}

const BLOCKED_GRID = cellBlockedGrid();

export function blocked(x: number, y: number, rad = PLAYER_R) {
  const c0 = Math.floor((x - rad) / TILE), c1 = Math.floor((x + rad) / TILE);
  const r0 = Math.floor((y - rad) / TILE), r1 = Math.floor((y + rad) / TILE);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return true;
    if (BLOCKED_GRID[r][c] && x + rad > c * TILE && x - rad < (c + 1) * TILE && y + rad > r * TILE && y - rad < (r + 1) * TILE) return true;
  }
  return false;
}

export function rayHit(x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy), steps = Math.max(1, Math.ceil(d / 12));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (blocked(x1 + dx * t, y1 + dy * t, 2)) return true;
  }
  return false;
}

function slide(p: Player, dx: number, dy: number) {
  if (!blocked(p.x + dx, p.y, PLAYER_R)) p.x += dx;
  if (!blocked(p.x, p.y + dy, PLAYER_R)) p.y += dy;
}

function spawnFor(team: Team, slot: number) {
  const sp = SPAWN[team];
  return {
    x: (sp.c + sp.w / 2) * TILE,
    y: (sp.r + 1 + slot * 2) * TILE,
    a: team === "ct" ? 0 : Math.PI,
  };
}

export class RoomEngine {
  players = new Map<string, Player>();
  round = 1;
  score: Record<Team, number> = { ct: 0, tr: 0 };
  phase: "play" | "end" | "over" = "play";
  roundEndsAt = 0;

  static restore(raw: unknown): RoomEngine {
    const engine = new RoomEngine();
    if (!raw || typeof raw !== "object") return engine;
    const data = raw as {
      round?: number;
      score?: Partial<Record<Team, number>>;
      phase?: "play" | "end" | "over";
      roundEndsAt?: number;
      players?: Player[];
    };
    engine.round = Math.max(1, data.round || 1);
    engine.score.ct = Math.max(0, data.score?.ct || 0);
    engine.score.tr = Math.max(0, data.score?.tr || 0);
    engine.phase = data.phase === "end" || data.phase === "over" ? data.phase : "play";
    engine.roundEndsAt = finite(data.roundEndsAt) ? data.roundEndsAt : 0;
    for (const p of data.players || []) {
      if (p && typeof p.id === "string") engine.players.set(p.id, { ...p });
    }
    return engine;
  }

  serialize() {
    return {
      round: this.round,
      score: this.score,
      phase: this.phase,
      roundEndsAt: this.roundEndsAt,
      players: [...this.players.values()],
    };
  }

  addPlayer(id: string, name: string, now: number): PlayerPublic | { error: string } {
    if (this.players.has(id)) return this.publicPlayer(this.players.get(id)!);
    if (this.players.size >= 10) return { error: "Sala cheia" };
    const ct = [...this.players.values()].filter((p) => p.team === "ct").length;
    const tr = this.players.size - ct;
    const team: Team = ct <= tr ? "ct" : "tr";
    const slot = (team === "ct" ? ct : tr) % 5;
    const sp = spawnFor(team, slot);
    const cleanName = String(name || "Jogador").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 14) || "Jogador";
    const p: Player = {
      id, name: cleanName, team, x: sp.x, y: sp.y, a: sp.a,
      hp: 100, ammo: 30, reload: false, alive: true, kills: 0, deaths: 0,
      inputX: 0, inputY: 0, lastInputAt: now, nextShotAt: 0, reloadUntil: 0,
    };
    if (blocked(p.x, p.y)) return { error: "Spawn inválido" };
    this.players.set(id, p);
    return this.publicPlayer(p);
  }

  removePlayer(id: string) {
    this.players.delete(id);
  }

  input(id: string, mx: unknown, my: unknown, angle: unknown, now: number): boolean {
    const p = this.players.get(id);
    if (!p || !p.alive || this.phase !== "play") return false;
    if (!finite(mx) || !finite(my) || !finite(angle)) return false;
    if (Math.abs(mx) > 1 || Math.abs(my) > 1) return false;
    const dt = clamp((now - p.lastInputAt) / 1000, 0, MAX_DT);
    p.lastInputAt = now;
    p.a = normAngle(angle);
    let x = clamp(mx, -1, 1), y = clamp(my, -1, 1);
    const mag = Math.hypot(x, y);
    if (mag > 1) { x /= mag; y /= mag; }
    const ca = Math.cos(p.a), sa = Math.sin(p.a), f = -y;
    slide(p, (ca * f - sa * x) * SPEED * dt, (sa * f + ca * x) * SPEED * dt);
    return true;
  }

  reload(id: string, now: number): boolean {
    const p = this.players.get(id);
    if (!p || !p.alive || p.ammo === 30 || p.reloadUntil > now) return false;
    p.reloadUntil = now + RELOAD_MS;
    p.reload = true;
    return true;
  }

  shoot(id: string, angle: unknown, now: number): EngineEvent[] {
    const p = this.players.get(id);
    if (!p || !p.alive || this.phase !== "play" || !finite(angle)) return [];
    this.advancePlayer(p, now);
    if (p.reload || now < p.nextShotAt) return [];
    if (p.ammo <= 0) {
      this.reload(id, now);
      return [];
    }
    p.ammo--;
    p.nextShotAt = now + SHOT_MS;
    const a = normAngle(angle);
    const events: EngineEvent[] = [{ type: "shot", id, x: p.x, y: p.y, a }];
    if (p.ammo === 0) this.reload(id, now);

    let best: Player | null = null;
    let bestDist = Infinity;
    for (const target of this.players.values()) {
      if (!target.alive || target.team === p.team) continue;
      const dx = target.x - p.x, dy = target.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > SHOT_RANGE || dist < 1) continue;
      const diff = normAngle(Math.atan2(dy, dx) - a);
      if (Math.abs(diff) > Math.atan(PLAYER_R / dist) + 0.02) continue;
      if (rayHit(p.x, p.y, target.x, target.y)) continue;
      if (dist < bestDist) { best = target; bestDist = dist; }
    }
    if (best) {
      best.hp = Math.max(0, best.hp - DAMAGE);
      events.push({ type: "hit", id, target: best.id, hp: best.hp });
      if (best.hp === 0 && best.alive) {
        best.alive = false;
        best.deaths++;
        p.kills++;
        events.push({ type: "kill", id, target: best.id });
        const end = this.checkRoundEnd(now);
        if (end) events.push(end);
      }
    }
    return events;
  }

  tick(now: number): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const p of this.players.values()) this.advancePlayer(p, now);
    if (this.phase === "end" && now >= this.roundEndsAt) {
      if (this.score.ct >= MAX_ROUND_WINS || this.score.tr >= MAX_ROUND_WINS) {
        this.phase = "over";
        events.push({ type: "match", winner: this.score.ct > this.score.tr ? "ct" : "tr", score: { ...this.score } });
      } else {
        this.round++;
        this.resetRound(now);
      }
    }
    return events;
  }

  snapshot(now: number) {
    this.tick(now);
    return {
      round: this.round,
      phase: this.phase,
      score: { ...this.score },
      players: [...this.players.values()].map((p) => this.publicPlayer(p)),
    };
  }

  private advancePlayer(p: Player, now: number) {
    if (p.reload && p.reloadUntil <= now) {
      p.reload = false;
      p.reloadUntil = 0;
      p.ammo = 30;
    }
  }

  private checkRoundEnd(now: number): EngineEvent | null {
    const aliveCt = [...this.players.values()].some((p) => p.team === "ct" && p.alive);
    const aliveTr = [...this.players.values()].some((p) => p.team === "tr" && p.alive);
    if (aliveCt && aliveTr) return null;
    if (!aliveCt && !aliveTr) return null;
    const winner: Team = aliveCt ? "ct" : "tr";
    this.score[winner]++;
    this.phase = "end";
    this.roundEndsAt = now + 3000;
    return { type: "round", winner, round: this.round, score: { ...this.score } };
  }

  private resetRound(now: number) {
    const counts: Record<Team, number> = { ct: 0, tr: 0 };
    for (const p of this.players.values()) {
      const sp = spawnFor(p.team, counts[p.team]++ % 5);
      p.x = sp.x; p.y = sp.y; p.a = sp.a;
      p.hp = 100; p.ammo = 30; p.alive = true; p.reload = false; p.reloadUntil = 0;
      p.nextShotAt = now; p.lastInputAt = now;
    }
    this.phase = "play";
    this.roundEndsAt = 0;
  }

  private publicPlayer(p: Player): PlayerPublic {
    return {
      id: p.id, name: p.name, team: p.team, x: p.x, y: p.y, a: p.a,
      hp: p.hp, ammo: p.ammo, reload: p.reload, alive: p.alive, kills: p.kills, deaths: p.deaths,
    };
  }
}
