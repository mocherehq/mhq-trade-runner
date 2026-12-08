import { dayNairobi, nowNairobi, type Kind, type Notice } from "./host";
import type { Engine } from "./engine";
import { round2, type Session } from "./risk";

// A cloud run: the bot keeps trading on a GitHub runner while the phone and
// laptop are off. A run lasts some hours (long runs are handed from one runner
// to the next), and inside it the bot can work in sessions: each with its own
// start time, length, target and limit. Pure rules, so they can be tested.

export type SessionPlan = {
  start: string; // "HH:MM", Nairobi
  minutes: number; // longest length, 0 = until a target or limit
  takeProfit: number; // dollars
  stopLoss: number;
  runs: number; // most trades
  strategyId?: string; // empty = the main strategy
};

export type CloudPlan = {
  kind: Kind;
  hours: number; // stop after this many hours; 0 = no time limit (it runs until a stop, target or limit ends it)
  unit?: "usd" | "pct"; // session targets and stops in dollars or in percent of the balance when the session starts
  sessions: SessionPlan[]; // empty = one continuous run with the normal limits
  repeatDays: boolean; // the sessions come back every day for the whole run
  dailyGoal: number; // bank it: stop for the day once the day's profit reaches this (0 = off)
  dailyLoss: number; // stop for the day once the day's loss reaches this (0 = off)
};

export type CloudState = {
  day: string;
  done: number[]; // sessions finished today
  todayPnl: number;
  totalPnl: number;
  trades: number;
  wins: number;
  losses: number;
  closedDay: boolean;
  active: { idx: number; carry: number; startedAt: number } | null; // carry: profit already made in this session by an earlier runner
  finished: string | null; // why the whole run is over
  sessionsRun: number;
  staked?: number; // money staked in finished sessions
  paid?: number; // money paid back in finished sessions
};

export const newCloudState = (now = new Date()): CloudState => ({
  day: dayNairobi(now), done: [], todayPnl: 0, totalPnl: 0, trades: 0, wins: 0, losses: 0, closedDay: false, active: null, finished: null, sessionsRun: 0, staked: 0, paid: 0,
});

export const DEFAULT_PLAN: CloudPlan = { kind: "demo", hours: 0, sessions: [], repeatDays: true, dailyGoal: 0, dailyLoss: 0 };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clamp = (n: unknown, lo: number, hi: number, fallback: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
};

// Cleans a plan sent from the screen. Never trusts the numbers.
export function cleanPlan(raw: unknown): CloudPlan {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(p.sessions) ? p.sessions.slice(0, 12) : [];
  const sessions: SessionPlan[] = list
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .filter((x) => typeof x.start === "string" && HHMM.test(x.start))
    .map((x) => ({
      start: String(x.start),
      minutes: Math.round(clamp(x.minutes, 0, 1439, 0)),
      takeProfit: round2(clamp(x.takeProfit, 0, 100000, 5)), // 0 = no target
      stopLoss: round2(clamp(x.stopLoss, 0, 100000, 10)), // 0 = no stop loss
      runs: Math.round(clamp(x.runs, 0, 100000, 100)), // 0 = no limit
      strategyId: typeof x.strategyId === "string" ? x.strategyId.slice(0, 60) : undefined,
    }))
    .sort((a, b) => a.start.localeCompare(b.start));
  return {
    kind: p.kind === "real" ? "real" : "demo",
    hours: Math.round(clamp(p.hours, 0, 168, 0)),
    unit: p.unit === "pct" ? "pct" : "usd",
    sessions,
    repeatDays: p.repeatDays !== false,
    dailyGoal: round2(clamp(p.dailyGoal, 0, 100000, 0)),
    dailyLoss: round2(clamp(p.dailyLoss, 0, 100000, 0)),
  };
}

export function planProblem(p: CloudPlan): string | null {
  for (let i = 1; i < p.sessions.length; i++) {
    const a = p.sessions[i - 1];
    if (a.minutes > 0 && endOf(a) > p.sessions[i].start) return `Session ${i} runs into session ${i + 1}. Make it shorter or start the next one later.`;
  }
  return null;
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// The time a session must be over by, "HH:MM" ("24:00" = the end of the day).
export const endOf = (s: SessionPlan): string => (s.minutes > 0 ? (toMin(s.start) + s.minutes >= 1440 ? "24:00" : toHHMM(toMin(s.start) + s.minutes)) : "24:00");

// The session that should be running at this time, if any.
export function sessionDue(plan: CloudPlan, state: CloudState, hhmm: string): number {
  for (const [i, s] of plan.sessions.entries()) {
    if (state.done.includes(i)) continue;
    if (hhmm >= s.start && hhmm < endOf(s)) return i;
  }
  return -1;
}

export type Io = {
  tell(n: Notice): void;
  line(tone: "info" | "win" | "loss" | "warn", text: string): void;
  save(state: CloudState): void;
};

// Drives one Engine through the plan: starts each session on time, ends it
// when its time is up, and closes the day when the goal or the loss is met.
export class CloudController {
  state: CloudState;
  private handingOver = false;
  private starting = false;
  private retryAt = 0;

  private engine: Engine;
  readonly plan: CloudPlan;
  private io: Io;
  private endsAt: number;

  constructor(engine: Engine, plan: CloudPlan, state: CloudState, io: Io, endsAt: number) {
    this.engine = engine;
    this.plan = plan;
    this.io = io;
    this.endsAt = endsAt;
    this.state = state;
    engine.onStopped = (why, session) => this.ended(why, session);
  }

  get finished() {
    return this.state.finished;
  }

  private done(why: string) {
    if (this.state.finished) return;
    this.state.finished = why;
    this.io.line("info", why);
    this.io.save(this.state);
  }

  // Called by the engine each time the bot stops.
  private ended(why: string, session: Session | null) {
    const st = this.state;
    const a = st.active;
    const made = session ? session.pnl : 0;
    if (session) {
      st.trades += session.trades;
      st.wins += session.wins;
      st.losses += session.losses;
      st.staked = round2((st.staked ?? 0) + session.totalStake);
      st.paid = round2((st.paid ?? 0) + session.totalPayout);
    }
    if (this.handingOver) {
      // Handed to the next runner: remember what this session made so far.
      if (a) st.active = { ...a, carry: round2(a.carry + made) };
      this.io.save(st);
      return;
    }
    const total = round2(made + (a?.carry ?? 0));
    st.todayPnl = round2(st.todayPnl + total);
    st.totalPnl = round2(st.totalPnl + total);
    if (!this.plan.sessions.length) {
      st.active = null;
      return this.done(why);
    }
    if (a) {
      st.done = [...st.done, a.idx];
      st.sessionsRun += 1;
      this.io.tell({
        key: `session-end:${a.idx}`, kind: total > 0 ? "target" : total < 0 ? "loss" : "stop",
        title: `Session ${a.idx + 1} finished`, body: `${why} Session result ${total >= 0 ? "+" : ""}${total.toFixed(2)}. Today ${st.todayPnl >= 0 ? "+" : ""}${st.todayPnl.toFixed(2)}.`,
      });
    }
    st.active = null;
    this.checkDay();
    this.io.save(st);
  }

  private checkDay() {
    const st = this.state;
    if (st.closedDay) return;
    const p = this.plan;
    if (p.dailyGoal > 0 && st.todayPnl >= p.dailyGoal) {
      st.closedDay = true;
      this.io.tell({ key: "day-goal", kind: "target", title: "Daily goal banked", body: `Today's profit reached +${st.todayPnl.toFixed(2)}. The bot rests until tomorrow.` });
    } else if (p.dailyLoss > 0 && st.todayPnl <= -p.dailyLoss) {
      st.closedDay = true;
      this.io.tell({ key: "day-loss", kind: "stop", title: "Daily loss limit reached", body: `Today is ${st.todayPnl.toFixed(2)}. The bot rests until tomorrow.` });
    }
  }

  // Ask the bot to leave cleanly so another runner can take over.
  async handOver() {
    this.handingOver = true;
    if (this.engine.get().mode !== "idle") {
      // wait for open trades to settle first
      const until = Date.now() + 60_000;
      while (this.engine.get().inFlight && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
      this.engine.stopBot("Handing over to the next runner.", false);
    }
    this.io.save(this.state);
  }

  // Called about once a second.
  async step(now = new Date()) {
    const st = this.state;
    if (st.finished) return;
    const day = dayNairobi(now);
    if (day !== st.day) {
      if (this.engine.get().mode !== "idle") this.engine.stopBot("A new day began.", true);
      this.state = { ...this.state, day, done: [], todayPnl: 0, closedDay: false, active: null };
      if (!this.plan.repeatDays && this.plan.sessions.length) return this.done("The sessions are done.");
      this.io.save(this.state);
      return;
    }
    if (now.getTime() >= this.endsAt) {
      if (this.engine.get().mode !== "idle") this.engine.stopBot("The run time is over.", true);
      return this.done("The run time is over.");
    }
    const mode = this.engine.get().mode;
    const hhmm = nowNairobi(now);
    const a = st.active;

    // A running session: check its clock and the day's goal.
    if (mode !== "idle" && a) {
      const s = this.plan.sessions[a.idx];
      if (s && hhmm >= endOf(s) && endOf(s) !== "24:00") return this.engine.stopBot("The session time is up.", true);
      const live = round2(st.todayPnl + a.carry + (this.engine.get().session?.pnl ?? 0));
      if (this.plan.dailyGoal > 0 && live >= this.plan.dailyGoal) return this.engine.stopBot(`Daily goal reached (+${live.toFixed(2)}).`, true);
      if (this.plan.dailyLoss > 0 && live <= -this.plan.dailyLoss) return this.engine.stopBot(`Daily loss limit reached (${live.toFixed(2)}).`, true);
      return;
    }
    if (mode !== "idle" || this.starting || Date.now() < this.retryAt) return;

    // Nothing running: start what is due.
    if (!this.plan.sessions.length) {
      return this.begin(-1, 0);
    }
    if (st.closedDay) return;
    if (st.active) return this.begin(st.active.idx, st.active.carry); // carried over from the last runner
    const due = sessionDue(this.plan, st, hhmm);
    if (due >= 0) return this.begin(due, 0);
    if (!this.plan.repeatDays && st.done.length >= this.plan.sessions.length) this.done("All the sessions are done.");
  }

  // A session number in dollars: as typed, or a percent of the balance right now.
  private dollars(n: number): number {
    return this.plan.unit === "pct" ? round2(((this.engine.get().account?.balance ?? 0) * n) / 100) : n;
  }

  private async begin(idx: number, carry: number) {
    this.starting = true;
    try {
      const s = idx >= 0 ? this.plan.sessions[idx] : null;
      if (s) {
        const base = this.engine.get().risk;
        this.engine.setRisk({
          takeProfitUnit: "usd", stopLossUnit: "usd", stakeUnit: base.stakeUnit,
          takeProfit: s.takeProfit > 0 ? Math.max(0.01, round2(this.dollars(s.takeProfit) - carry)) : 0,
          stopLoss: s.stopLoss > 0 ? Math.max(0.01, round2(this.dollars(s.stopLoss) + carry)) : 0,
          runs: s.runs,
        });
        if (s.strategyId) this.engine.selectStrategy(s.strategyId);
      }
      const problem = await this.engine.startBot();
      if (problem) {
        this.io.line("warn", `Could not start${s ? ` session ${idx + 1}` : ""}: ${problem}`);
        this.retryAt = Date.now() + 30_000;
        return;
      }
      this.state.active = idx >= 0 ? { idx, carry, startedAt: Date.now() } : null;
      this.io.save(this.state);
      if (s) {
        const bits = [s.takeProfit > 0 ? `target +${s.takeProfit.toFixed(2)}` : "no target", s.stopLoss > 0 ? `limit -${s.stopLoss.toFixed(2)}` : "no stop loss", s.minutes ? `up to ${s.minutes} minutes` : "no time limit"];
        this.io.tell({ key: `session-start:${idx}`, kind: "enter", title: `Session ${idx + 1} started`, body: `${bits.join(", ")}.`.replace(/^./, (c) => c.toUpperCase()) });
      }
    } finally {
      this.starting = false;
    }
  }
}
