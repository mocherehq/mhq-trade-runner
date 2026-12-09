import { winChance } from "./digits";

// Every number the Stats place shows, worked out from a list of settled trades.
// Pure code: the screen, the Telegram bot and the tests all use it.

export type StatTrade = {
  id: string | number; at: number; symbol: string; type: string; barrier: number | null;
  stake: number; payout: number; profit: number; src: "cloud" | "browser"; kind: "demo" | "real"; run?: string;
  strategy?: string; // which strategy placed it (older trades have none)
};

export type Filter = {
  src?: "all" | "cloud" | "browser";
  kind?: "all" | "demo" | "real";
  period?: "today" | "7d" | "30d" | "90d" | "all";
  symbol?: string; // "" = all
  contract?: string; // "" = all, like "Over 2"
  strategy?: string; // "" = all
};

const NAMES: Record<string, string> = { DIGITOVER: "Over", DIGITUNDER: "Under", DIGITEVEN: "Even", DIGITODD: "Odd", DIGITMATCH: "Matches", DIGITDIFF: "Differs", CALL: "Rise", PUT: "Fall" };
export const contractLabel = (t: { type: string; barrier: number | null }) => `${NAMES[t.type] ?? t.type}${t.barrier !== null && t.barrier !== undefined && !/EVEN|ODD|CALL|PUT/.test(t.type) ? ` ${t.barrier}` : ""}`;

export const NO_STRATEGY = "Not recorded";
const r2 = (n: number) => Math.round(n * 100) / 100;
export const nairobiDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Africa/Nairobi" }).format(new Date(ms));
const nairobiParts = (ms: number) => {
  const p = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", hour12: false, timeZone: "Africa/Nairobi" }).formatToParts(new Date(ms));
  const wd = p.find((x) => x.type === "weekday")?.value ?? "Mon";
  const h = Number(p.find((x) => x.type === "hour")?.value ?? 0) % 24;
  return { day: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(wd), hour: h };
};

export function filterTrades(all: StatTrade[], f: Filter, now = Date.now()): StatTrade[] {
  const since = f.period === "today" ? new Date(`${nairobiDay(now)}T00:00:00+03:00`).getTime()
    : f.period === "7d" ? now - 7 * 86_400_000 : f.period === "30d" ? now - 30 * 86_400_000 : f.period === "90d" ? now - 90 * 86_400_000 : 0;
  return all.filter((t) =>
    (!f.src || f.src === "all" || t.src === f.src) &&
    (!f.kind || f.kind === "all" || t.kind === f.kind) &&
    t.at >= since && (!f.symbol || t.symbol === f.symbol) && (!f.contract || contractLabel(t) === f.contract) && (!f.strategy || (t.strategy ?? NO_STRATEGY) === f.strategy)
  );
}

export type Bucket = { key: string; trades: number; wins: number; pnl: number; staked: number };
const bucket = (key: string): Bucket => ({ key, trades: 0, wins: 0, pnl: 0, staked: 0 });
const add = (b: Bucket, t: StatTrade) => {
  b.trades += 1; b.wins += t.profit > 0 ? 1 : 0; b.pnl = r2(b.pnl + t.profit); b.staked = r2(b.staked + t.stake);
};

export type Stats = ReturnType<typeof computeStats>;

export function computeStats(input: StatTrade[]) {
  const t = [...input].sort((a, b) => a.at - b.at);
  const n = t.length;
  const wins = t.filter((x) => x.profit > 0);
  const losses = t.filter((x) => x.profit <= 0);
  const net = r2(t.reduce((s, x) => s + x.profit, 0));
  const grossWin = r2(wins.reduce((s, x) => s + x.profit, 0));
  const grossLoss = r2(Math.abs(losses.reduce((s, x) => s + x.profit, 0)));
  const staked = r2(t.reduce((s, x) => s + x.stake, 0));
  const payout = r2(t.reduce((s, x) => s + x.payout, 0));
  const mean = n ? net / n : 0;
  const sd = n > 1 ? Math.sqrt(t.reduce((s, x) => s + (x.profit - mean) ** 2, 0) / (n - 1)) : 0;

  // Streaks
  let cur = 0; // + for wins, - for losses
  let bestWin = 0, bestLoss = 0;
  const winRuns: number[] = [], lossRuns: number[] = [];
  let curWinBest = 0;
  for (const x of t) {
    const w = x.profit > 0;
    if (cur === 0 || (cur > 0) !== w) {
      if (cur > 0) winRuns.push(cur); else if (cur < 0) lossRuns.push(-cur);
      cur = w ? 1 : -1;
    } else cur += w ? 1 : -1;
    bestWin = Math.max(bestWin, cur > 0 ? cur : 0);
    bestLoss = Math.max(bestLoss, cur < 0 ? -cur : 0);
    curWinBest = Math.max(curWinBest, 0);
  }
  const lastCur = cur;
  if (cur > 0) winRuns.push(cur); else if (cur < 0) lossRuns.push(-cur);
  const hist = (runs: number[], cap = 10) => Array.from({ length: cap }, (_, i) => ({ len: i + 1, count: runs.filter((r) => (i + 1 === cap ? r >= cap : r === i + 1)).length }));
  const avg = (a: number[]) => (a.length ? r2(a.reduce((s, x) => s + x, 0) / a.length) : 0);

  // Money curve and drawdown
  let run = 0, peak = 0, maxDD = 0, ddStart = 0, longestDD = 0, inDD = 0, maxUp = 0, trough = 0;
  const equity: { at: number; pnl: number }[] = [];
  for (const x of t) {
    run = r2(run + x.profit);
    equity.push({ at: x.at, pnl: run });
    if (run > peak) { peak = run; ddStart = x.at; inDD = 0; trough = run; } else inDD = x.at - ddStart;
    maxDD = Math.max(maxDD, r2(peak - run));
    longestDD = Math.max(longestDD, inDD);
    trough = Math.min(trough, run);
    maxUp = Math.max(maxUp, r2(run - Math.min(0, trough)));
  }

  // Days, hours, weekdays, heat map
  const days = new Map<string, Bucket>();
  const hours = Array.from({ length: 24 }, (_, i) => bucket(String(i)));
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => bucket(d));
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ trades: 0, pnl: 0 })));
  for (const x of t) {
    const d = nairobiDay(x.at);
    add(days.get(d) ?? days.set(d, bucket(d)).get(d)!, x);
    const p = nairobiParts(x.at);
    add(hours[p.hour], x);
    add(weekdays[p.day], x);
    heat[p.day][p.hour].trades += 1;
    heat[p.day][p.hour].pnl = r2(heat[p.day][p.hour].pnl + x.profit);
  }
  const dayList = [...days.values()].sort((a, b) => a.key.localeCompare(b.key));
  const bestDay = dayList.reduce<Bucket | null>((m, d) => (!m || d.pnl > m.pnl ? d : m), null);
  const worstDay = dayList.reduce<Bucket | null>((m, d) => (!m || d.pnl < m.pnl ? d : m), null);

  // Groups
  const group = (key: (x: StatTrade) => string) => {
    const m = new Map<string, Bucket>();
    for (const x of t) add(m.get(key(x)) ?? m.set(key(x), bucket(key(x))).get(key(x))!, x);
    return [...m.values()].sort((a, b) => b.pnl - a.pnl);
  };
  const byMarket = group((x) => x.symbol);
  const byContract = group(contractLabel);
  const byStrategy = group((x) => x.strategy || NO_STRATEGY);
  const bySource = group((x) => (x.src === "cloud" ? "Cloud" : "This browser"));
  const byAccount = group((x) => (x.kind === "real" ? "Real" : "Demo"));
  const stakeBand = (s: number) => (s < 1 ? "under $1" : s < 2 ? "$1 to $2" : s < 5 ? "$2 to $5" : s < 10 ? "$5 to $10" : s < 25 ? "$10 to $25" : "$25 and over");
  const byStake = group((x) => stakeBand(x.stake));
  const order = ["under $1", "$1 to $2", "$2 to $5", "$5 to $10", "$10 to $25", "$25 and over"];
  byStake.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));

  // How deep the losses go: the win rate after 0, 1, 2... losses in a row.
  const ladder = Array.from({ length: 8 }, (_, i) => bucket(i === 7 ? "7+" : String(i)));
  let prior = 0;
  for (const x of t) {
    add(ladder[Math.min(7, prior)], x);
    prior = x.profit > 0 ? 0 : prior + 1;
  }

  // Timing
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) gaps.push((t[i].at - t[i - 1].at) / 1000);
  const activeDays = dayList.length;
  const spanDays = n ? Math.max(1, Math.round((t[n - 1].at - t[0].at) / 86_400_000) + 1) : 0;

  // Fair chance vs real
  const fair = n ? r2(t.reduce((s, x) => s + winChance(x.type, x.barrier ?? undefined), 0) / n) : 0;
  const form = (k: number) => {
    const last = t.slice(-k);
    return { n: last.length, wins: last.filter((x) => x.profit > 0).length, pnl: r2(last.reduce((s, x) => s + x.profit, 0)) };
  };

  const best = n ? t.reduce((m, x) => (x.profit > m.profit ? x : m)) : null;
  const worst = n ? t.reduce((m, x) => (x.profit < m.profit ? x : m)) : null;

  return {
    n, wins: wins.length, losses: losses.length, net, grossWin, grossLoss, staked, payout,
    winRate: n ? r2((wins.length / n) * 100) : 0,
    lossRate: n ? r2((losses.length / n) * 100) : 0,
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : grossWin > 0 ? null : 0,
    avgWin: wins.length ? r2(grossWin / wins.length) : 0,
    avgLoss: losses.length ? r2(grossLoss / losses.length) : 0,
    payoutRatio: losses.length && wins.length ? r2(grossWin / wins.length / (grossLoss / losses.length)) : 0,
    expectancy: n ? r2(net / n) : 0,
    roi: staked > 0 ? r2((net / staked) * 100) : 0,
    avgStake: n ? r2(staked / n) : 0,
    maxStake: n ? Math.max(...t.map((x) => x.stake)) : 0,
    minStake: n ? Math.min(...t.map((x) => x.stake)) : 0,
    best, worst,
    spread: r2(sd),
    steadiness: sd > 0 ? r2(mean / sd) : 0,
    bestWinStreak: bestWin, worstLossStreak: bestLoss,
    current: { kind: lastCur > 0 ? "win" : lastCur < 0 ? "loss" : "none", len: Math.abs(lastCur) } as { kind: "win" | "loss" | "none"; len: number },
    avgWinStreak: avg(winRuns), avgLossStreak: avg(lossRuns),
    lossStreaks3: lossRuns.filter((x) => x >= 3).length, lossStreaks5: lossRuns.filter((x) => x >= 5).length, winStreaks3: winRuns.filter((x) => x >= 3).length,
    winHist: hist(winRuns), lossHist: hist(lossRuns),
    equity, maxDrawdown: maxDD, longestDrawdownHours: r2(longestDD / 3_600_000), maxRunUp: maxUp, peak,
    days: dayList, bestDay, worstDay,
    greenDays: dayList.filter((d) => d.pnl > 0).length, redDays: dayList.filter((d) => d.pnl < 0).length,
    avgDay: activeDays ? r2(net / activeDays) : 0, activeDays, spanDays,
    tradesPerDay: activeDays ? r2(n / activeDays) : 0,
    hours, weekdays, heat,
    byMarket, byContract, byStrategy, bySource, byAccount, byStake, ladder,
    avgGapSec: gaps.length ? Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length) : 0,
    longestGapHours: gaps.length ? r2(Math.max(...gaps) / 3600) : 0,
    fairWinRate: fair,
    luck: n ? r2((wins.length / n) * 100 - fair) : 0,
    form10: form(10), form25: form(25), form50: form(50),
    first: n ? t[0].at : 0, last: n ? t[n - 1].at : 0,
  };
}
