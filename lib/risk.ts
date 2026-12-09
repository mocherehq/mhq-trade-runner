// Stake, martingale, take profit and stop loss. Pure functions so every rule
// can be tested without touching Deriv.

export type Unit = "usd" | "pct";

// How the stake moves after each trade.
export type Plan = "martingale" | "fixed" | "dalembert" | "oscar" | "fibonacci" | "paroli";

// How the bot goes about trading once its rules are met.
//  flow:   enter, then keep trading until a rule breaks or a limit is reached
//  sniper: one trade each time the signal shows up, then wait for the next one
//  hitrun: keep trading until the run is in profit, then leave and wait again
//  watch:  never trade; only say when the signal shows up
//  burst:  trade a few in a row, then rest, then again while the rules hold
//  pulse:  while the rules hold, one trade every few ticks
//  hunter: wait for a long drought without the signal, then strike once when it returns
//  chase:  after a loss a market rests for a while; markets that keep winning keep trading
export type Style = "flow" | "sniper" | "hitrun" | "watch" | "burst" | "pulse" | "hunter" | "chase";

export type Risk = {
  stake: number;
  stakeUnit: Unit; // pct = percent of the balance when the bot starts
  takeProfitUnit: Unit;
  stopLossUnit: Unit;
  martingale: number; // 1 = off. 2 = double the stake after a loss
  maxStake: number; // never stake more than this
  takeProfit: number; // stop when the session is this far ahead
  stopLoss: number; // stop when the session is this far behind
  runs: number; // most trades in one session
  maxLossStreak: number; // 0 = off
  recoverFirst: boolean; // if the rules stop holding while behind, keep trading until back to even, then leave
  plan?: Plan; // how the stake moves (default martingale)
  style?: Style; // default flow
  cooldown?: number; // ticks to let pass after each trade
  windowFrom?: string; // only trade between these times, Nairobi, "HH:MM" (empty = any time)
  windowTo?: string;
  recoveryOn?: boolean; // after a loss, trade a different contract until a win
  recoveryType?: "DIGITOVER" | "DIGITUNDER" | "DIGITEVEN" | "DIGITODD" | "DIGITMATCH" | "DIGITDIFF";
  recoveryDigit?: number;
  // Recovery with other strategies: after this many losses in a row the bot
  // trades the first strategy of the chain, then the next one, and goes back
  // to the main strategy once the losses are won back.
  chainOn?: boolean;
  chainIds?: string[];
  chainAfter?: number;
  // With several markets: "market" (default) = every market keeps its own stakes and recovery and trades at the same time. "run" = ONE stake plan for the whole run, one trade at a time.
  scope?: "run" | "market";
  chainMode?: "any" | "steps"; // any (default): the first recovery strategy to show an entry trades. steps: one after another.
  trailOn?: boolean; // keep the profit once the target is reached: stop only when it falls back by `trailGive`
  trailGive?: number;
  winStreakStop?: number; // stop a market after this many wins in a row (0 = off)
  perHour?: number; // most trades in one hour (0 = off)
  panicPct?: number; // stop everything if the balance falls this percent below where it started (0 = off)
  mirror?: boolean; // trade the opposite of the strategy's contract
  burstN?: number; // burst: trades in one burst
  burstRest?: number; // burst: ticks to rest between bursts
  pulseEvery?: number; // pulse: one trade every this many ticks
  huntWait?: number; // hunter: ticks without the signal before it strikes
  chaseRest?: number; // chase: ticks a market rests after a loss
  resetAfter?: number; // after this many losses in a row, go back to the first stake (0 = off)
  compoundOn?: boolean; // raise the first stake as profit grows
  compoundStep?: number; // every this many dollars of profit...
  compoundPct?: number; // ...the first stake grows by this percent
};

export type Session = {
  trades: number;
  wins: number;
  losses: number;
  pnl: number;
  lossStreak: number;
  streakStart: number; // profit before the current run of losses began
  totalStake: number;
  totalPayout: number;
  nextStake: number;
  step: number; // where it is in a stake plan (Fibonacci position, Paroli wins)
  cycle: number; // profit inside the current cycle (Oscar's Grind)
  winStreak: number;
  peak: number; // the best profit this session has reached
};

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const MIN_STAKE = 0.35; // the smallest stake Deriv accepts

// Turns "5%" into dollars, using the balance at the moment the bot starts.
// Everything after that works in dollars.
export function resolveRisk(r: Risk, balance: number): Risk {
  const dollars = (value: number, unit: Unit) => (unit === "pct" ? round2((balance * value) / 100) : value);
  return {
    ...r,
    stake: Math.max(MIN_STAKE, dollars(r.stake, r.stakeUnit)), // Deriv takes nothing below 0.35
    takeProfit: dollars(r.takeProfit, r.takeProfitUnit),
    stopLoss: dollars(r.stopLoss, r.stopLossUnit),
    stakeUnit: "usd", takeProfitUnit: "usd", stopLossUnit: "usd",
  };
}

// What a field means right now, for the screen: "$1.25".
export const asDollars = (value: number, unit: Unit, balance: number) => (unit === "pct" ? round2((balance * value) / 100) : value);

export const newSession = (risk: Risk): Session => ({
  trades: 0, wins: 0, losses: 0, pnl: 0, lossStreak: 0, streakStart: 0, totalStake: 0, totalPayout: 0,
  nextStake: round2(risk.stake), step: 0, cycle: 0, winStreak: 0, peak: 0,
});

export function riskProblem(input: Risk, balance: number): string | null {
  for (const [v, u, what] of [[input.stake, input.stakeUnit, "stake"], [input.takeProfit, input.takeProfitUnit, "take profit"], [input.stopLoss, input.stopLossUnit, "stop loss"]] as const) {
    if (u === "pct" && !(v >= 0 && v <= 100 && (what === "stake" ? v > 0 : true))) return `The ${what} must be between 0 and 100 percent.`;
  }
  const r = resolveRisk(input, balance);
  if (!(r.stake >= 0.35)) return "The stake must be at least 0.35.";
  if (!(r.martingale >= 1 && r.martingale <= 10)) return "Martingale must be between 1 (off) and 10.";
  if (r.maxStake > 0 && !(r.maxStake >= r.stake)) return "The largest stake must be at least the first stake, or switch it off.";
  if (!(r.takeProfit >= 0)) return "The take profit must be a number, or switch it off.";
  if (!(r.stopLoss >= 0)) return "The stop loss must be a number, or switch it off.";
  if (!(r.runs >= 0)) return "Most runs must be a number, or switch it off.";
  if (r.cooldown !== undefined && !(r.cooldown >= 0 && r.cooldown <= 600)) return "Wait between trades must be between 0 and 600 ticks.";
  for (const [v, what] of [[r.chainAfter, "Switch after"], [r.winStreakStop, "Wins in a row"], [r.perHour, "Trades per hour"], [r.burstN, "Burst size"], [r.burstRest, "Burst rest"], [r.pulseEvery, "Pulse gap"], [r.huntWait, "Hunter wait"], [r.chaseRest, "Chase rest"], [r.resetAfter, "Reset after"], [r.compoundStep, "Compound step"], [r.compoundPct, "Compound percent"], [r.trailGive, "Trailing give-back"]] as const) {
    if (v !== undefined && !(v >= 0 && v <= 100000)) return `${what} must be a positive number.`;
  }
  if (r.panicPct !== undefined && !(r.panicPct >= 0 && r.panicPct <= 100)) return "Panic stop must be between 0 and 100 percent.";
  if (r.chainOn && !(r.chainIds && r.chainIds.length)) return "Choose at least one recovery strategy, or switch the chain off.";
  if (r.stake > balance) return "The stake is more than your balance.";
  return null;
}

const FIB = [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377];

// The next stake, by the chosen plan. `unit` is the first stake.
export function planNext(s: Session, r: Risk, stake: number, profit: number): { next: number; step: number; cycle: number } {
  const made = round2(s.pnl + profit);
  const grown = r.compoundOn && (r.compoundStep ?? 0) > 0 ? 1 + ((r.compoundPct ?? 10) / 100) * Math.max(0, Math.floor(made / (r.compoundStep ?? 1))) : 1;
  const unit = round2(r.stake * grown);
  const won = profit > 0;
  const mult = r.martingale >= 1 ? r.martingale : 2;
  switch (r.plan ?? "martingale") {
    case "fixed":
      return { next: unit, step: 0, cycle: 0 };
    case "dalembert": // one unit up after a loss, one unit down after a win
      return { next: Math.max(unit, won ? stake - unit : stake + unit), step: 0, cycle: 0 };
    case "fibonacci": { // up the sequence after a loss, back two places after a win
      const step = won ? Math.max(0, s.step - 2) : Math.min(FIB.length - 1, s.step + 1);
      return { next: unit * FIB[step], step, cycle: 0 };
    }
    case "paroli": { // press the stake after a win, up to three wins, then start again
      if (!won) return { next: unit, step: 0, cycle: 0 };
      const step = s.step + 1;
      return step >= 3 ? { next: unit, step: 0, cycle: 0 } : { next: stake * mult, step, cycle: 0 };
    }
    case "oscar": { // keep the stake after a loss; one unit more after a win; start over once a unit is won
      const cycle = round2(s.cycle + profit);
      if (cycle >= unit) return { next: unit, step: 0, cycle: 0 };
      const target = unit - cycle; // what is still needed to finish the cycle
      return { next: won ? Math.min(stake + unit, Math.max(unit, target)) : stake, step: 0, cycle };
    }
    default: // martingale (1 = off)
      return { next: won ? unit : stake * r.martingale, step: 0, cycle: 0 };
  }
}

// Fold one finished trade into the session. `profit` is negative for a loss.
export function afterTrade(s: Session, r: Risk, stake: number, profit: number): Session {
  const won = profit > 0;
  const lossStreak = won ? 0 : s.lossStreak + 1;
  const raw = planNext(s, r, stake, profit);
  // Too many losses in a row: take the loss and start again from the first stake.
  const plan = (r.resetAfter ?? 0) > 0 && lossStreak >= (r.resetAfter ?? 0) ? { next: round2(r.stake), step: 0, cycle: 0 } : raw;
  return {
    trades: s.trades + 1,
    wins: s.wins + (won ? 1 : 0),
    losses: s.losses + (won ? 0 : 1),
    pnl: round2(s.pnl + profit),
    lossStreak,
    streakStart: won ? round2(s.pnl + profit) : s.lossStreak === 0 ? s.pnl : s.streakStart,
    totalStake: round2(s.totalStake + stake),
    totalPayout: round2(s.totalPayout + stake + profit),
    nextStake: round2(plan.next),
    step: plan.step,
    cycle: plan.cycle,
    winStreak: won ? s.winStreak + 1 : 0,
    peak: Math.max(s.peak, round2(s.pnl + profit)),
  };
}

// The limits that cover ALL the markets together: profit, loss and runs.
export function limitReason(s: Session, r: Risk): string | null {
  if (r.trailOn && r.takeProfit > 0) {
    const give = r.trailGive && r.trailGive > 0 ? r.trailGive : Math.max(0.01, r.takeProfit / 2);
    if (s.peak >= r.takeProfit && s.pnl <= s.peak - give) return `Take profit reached: the profit was kept (+${s.pnl.toFixed(2)}, best was +${s.peak.toFixed(2)}).`;
  } else if (r.takeProfit > 0 && s.pnl >= r.takeProfit) return `Take profit reached (+${r.takeProfit.toFixed(2)}).`;
  if (r.stopLoss > 0 && s.pnl <= -r.stopLoss) return `Stop loss reached (-${r.stopLoss.toFixed(2)}).`;
  if (r.runs > 0 && s.trades >= r.runs) return `All ${r.runs} runs done.`;
  return null;
}

// What can stop ONE market's run: its losing streak and its stake.
export function laneReason(s: Session, r: Risk, balance: number): string | null {
  if (r.maxLossStreak > 0 && s.lossStreak >= r.maxLossStreak) return `${s.lossStreak} losses in a row.`;
  if ((r.winStreakStop ?? 0) > 0 && s.winStreak >= (r.winStreakStop ?? 0)) return `${s.winStreak} wins in a row.`;
  if (r.maxStake > 0 && s.nextStake > r.maxStake) return `The next stake (${s.nextStake.toFixed(2)}) is above your largest stake.`;
  if (s.nextStake > balance) return "The next stake is more than your balance.";
  return null;
}

// With one market, both together.
export const stopReason = (s: Session, r: Risk, balance: number) => limitReason(s, r) ?? laneReason(s, r, balance);

// The sum of every market's session.
export function totalOf(list: readonly Session[]): Session {
  const sum = (f: (s: Session) => number) => round2(list.reduce((n, s) => n + f(s), 0));
  return {
    trades: sum((s) => s.trades), wins: sum((s) => s.wins), losses: sum((s) => s.losses), pnl: sum((s) => s.pnl),
    lossStreak: Math.max(0, ...list.map((s) => s.lossStreak)), streakStart: 0, winStreak: Math.max(0, ...list.map((s) => s.winStreak)), peak: sum((s) => s.peak),
    totalStake: sum((s) => s.totalStake), totalPayout: sum((s) => s.totalPayout), nextStake: list[0]?.nextStake ?? 0, step: 0, cycle: 0,
  };
}

// Behind after a run of losses, and wanting to get back to even before leaving.
export const isRecovering = (s: Session, r: Risk) => r.recoverFirst && s.lossStreak > 0 && s.pnl < s.streakStart;

// Is this time inside the trading hours? Empty hours mean any time. Hours that
// run past midnight (22:00 to 06:00) work too. `now` is "HH:MM" in Nairobi.
export function inHours(from: string | undefined, to: string | undefined, now: string): boolean {
  if (!from || !to) return true;
  return from <= to ? now >= from && now < to : now >= from || now < to;
}
