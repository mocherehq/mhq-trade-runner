import { digitStats, shareOver, shareUnder, type DigitStats } from "./digits";

// The strategies, written down as data so the panel, the market scanner and
// the bot all read the same rules.
//
// Where the rules come from: the YouTube channel "Deriv Navigator Academy"
// (the DNA-Binary tutorials and the older Full Course). The text under each
// video lists some rules; the rest are spoken in the video. Each strategy says
// which it is (`source`) and what was filled in by pattern (`note`). Nothing
// here predicts the next digit: Deriv's synthetic markets are random, and each
// rule is only an entry condition. Every number can be changed by the owner.

export type ContractType = "DIGITOVER" | "DIGITUNDER" | "DIGITEVEN" | "DIGITODD" | "DIGITMATCH" | "DIGITDIFF" | "CALL" | "PUT";
export type ContractSpec = { type: ContractType; barrier?: number; ticks: number };

// navigator: written in the video text. pattern: part filled in from the same
// family of rules. custom: built by the owner.
export type Source = "navigator" | "pattern" | "custom";

// When to place the trade, once the market rules hold.
export type Entry =
  | { kind: "rise"; points: number } // wait for the winning share to climb this many points
  | { kind: "touch"; k: number; zone: [number, number] } // the last k digits all sit in this range
  | { kind: "parity"; k: number; parity: "even" | "odd" }; // the last k digits are all even / all odd

export type AnalysisRule = {
  kind: "analysis";
  weak: number[]; // these digits must each be under `weakMax` percent
  weakMax: number;
  weakOverride?: Record<number, number>; // a different limit for one digit
  strong?: { digits: number[]; min: number }; // these digits must each be over `min` percent
  green: [number, number]; // the most common digit must sit in this range
  greenMin?: number; // ...and be over this percent
  red?: [number, number]; // the least common digit must sit in this range
  redMax?: number; // ...and be under this percent
  gapVs: number[]; // the most common digit must beat these digits...
  gapMin: number; // ...by at least this many percentage points
  indicator?: { side: "over" | "under"; n: number; min: number }; // share of winning digits
  parity?: { side: "even" | "odd"; gap: number }; // Even/Odd: more strong digits on my side, and a gap
  entry: Entry;
};

export type SequenceRule = {
  kind: "sequence";
  k: number; // look at the last k digits
  cmp: "gt" | "lt" | "even" | "odd";
  digit: number;
};

// ---- strategies the owner builds. Any rules, any contract, any markets.
export type Op = "<" | "<=" | ">" | ">=";
export type Cond =
  | { t: "digitPct"; digit: number; op: Op; value: number } // a digit's share of the last 1000 ticks
  | { t: "greenIn"; lo: number; hi: number } // the most common digit sits in this range
  | { t: "redIn"; lo: number; hi: number } // the least common digit sits in this range
  | { t: "greenPct"; op: Op; value: number }
  | { t: "redPct"; op: Op; value: number }
  | { t: "greenGap"; vs: number; op: Op; value: number } // green share minus this digit's share
  | { t: "share"; side: "over" | "under" | "even" | "odd" | "match" | "differ"; n: number; op: Op; value: number } // share of digits that would win
  | { t: "last"; k: number; test: "gt" | "lt" | "even" | "odd" | "between"; a: number; b: number } // the last k digits all pass
  | { t: "strongSide"; side: "even" | "odd" } // more digits over 10% on this side than the other
  | { t: "sideGap"; side: "even" | "odd"; op: Op; value: number } // this side's share minus the other's
  | { t: "trend"; k: number; dir: "up" | "down" }; // the price moved one way on each of the last k ticks

export type CustomEntry = Entry | { kind: "now" };

export type CustomRule = {
  kind: "custom";
  groups: Cond[][]; // every group must pass; inside a group ANY one condition is enough
  entry: CustomEntry;
  markets: string[]; // empty = the market picked on screen; otherwise trade all of these at once
};

type Base = { id: string; name: string; blurb: string; source: Source; note?: string; group: string; contract: ContractSpec };
export type Strategy = Base & (AnalysisRule | SequenceRule | CustomRule);
export type Custom = Base & CustomRule;
export type Analysis = Base & AnalysisRule;

const NOTE_DNA = "Written down in the DNA-Binary video text.";

const dna = (
  id: string, type: "DIGITOVER" | "DIGITUNDER", n: number,
  rule: Pick<AnalysisRule, "weak" | "weakMax" | "green" | "gapVs"> & { weakOverride?: Record<number, number>; min: number },
  source: Source = "navigator", note: string = NOTE_DNA
): Analysis => {
  const { min, ...rest } = rule;
  const over = type === "DIGITOVER";
  return {
    id, name: `${over ? "Over" : "Under"} ${n}`, group: over ? "Over" : "Under", source, note,
    blurb: `Wins when the next digit is ${over ? "above" : "below"} ${n}.`,
    contract: { type, barrier: n, ticks: 1 },
    kind: "analysis", gapMin: 0.5, ...rest,
    indicator: { side: over ? "over" : "under", n, min },
    entry: { kind: "rise", points: 0.2 },
  };
};

export const STRATEGIES: Strategy[] = [
  // ---- DNA-Binary (the newest tutorials)
  dna("over-1", "DIGITOVER", 1, { weak: [0, 1, 2], weakMax: 10.5, weakOverride: { 1: 9.5 }, green: [4, 9], gapVs: [2, 3], min: 80.3 }),
  dna("over-3", "DIGITOVER", 3, { weak: [0, 1, 2, 3], weakMax: 10.5, green: [5, 9], gapVs: [4, 5], min: 60.3 }, "navigator",
    "Written down: digits 0-3 under 10.5%, the green circle two or three places above them, indicator over 60.3%, then a 0.2 climb. The phone video puts the green circle on 7-9: see 'Over 3 (phone)'."),
  dna("under-6", "DIGITUNDER", 6, { weak: [6, 7, 8, 9], weakMax: 10.5, green: [0, 3], gapVs: [4, 5], min: 60.3 }),
  dna("under-7", "DIGITUNDER", 7, { weak: [7, 8, 9], weakMax: 10.5, green: [0, 4], gapVs: [5, 6], min: 70.3 }, "navigator", "Written down. The video says a gap of 0.5 to 1 point or more."),
  dna("under-8", "DIGITUNDER", 8, { weak: [7, 8, 9], weakMax: 10.5, green: [0, 5], gapVs: [6, 7], min: 80.3 }),
  dna("over-2", "DIGITOVER", 2, { weak: [0, 1, 2], weakMax: 10, green: [4, 5], gapVs: [3, 4], min: 70.3 }, "pattern",
    "Written down: digits 0, 1 and 2 under 10%, and the green circle two or three places away (4 or 5). The 70.3% indicator and the 0.2 climb follow the same pattern as the others: the video text does not give them."),
  {
    id: "over-3-phone", name: "Over 3 (phone)", group: "Over", source: "navigator",
    blurb: "Wins when the next digit is above 3. Phone strategy, 1 tick, best on Volatility 10.",
    note: "Written down in the phone video: digits 0-3 under 10.5% and digit 0 under 10%, green circle on 7, 8 or 9 and over 12%, red circle ignored. The entry timing is not in the text: it uses the 0.2 climb.",
    contract: { type: "DIGITOVER", barrier: 3, ticks: 1 },
    kind: "analysis", weak: [0, 1, 2, 3], weakMax: 10.5, weakOverride: { 0: 10 }, green: [7, 9], greenMin: 12, gapVs: [], gapMin: 0,
    indicator: { side: "over", n: 3, min: 60.3 }, entry: { kind: "rise", points: 0.2 },
  },
  // ---- the older Full Course: "absolute under" markets, enter after the ticker touches numbers
  {
    id: "under-1", name: "Under 1", group: "Under", source: "navigator",
    blurb: "Wins when the next digit is 0. High risk, high payout.",
    note: "Written down: absolute market (taken as green on 0), green circle over 13%, red circle under 8%, wait for the ticker to touch at least 6 numbers, 1 tick.",
    contract: { type: "DIGITUNDER", barrier: 1, ticks: 1 },
    kind: "analysis", weak: [], weakMax: 10.5, green: [0, 0], greenMin: 13, redMax: 8, gapVs: [], gapMin: 0,
    entry: { kind: "touch", k: 6, zone: [1, 9] },
  },
  {
    id: "under-3", name: "Under 3", group: "Under", source: "navigator",
    blurb: "Wins when the next digit is 0, 1 or 2. Strict conditions.",
    note: "Written down: absolute under market (green circle on 0, red on 9), digits 0, 1, 2 and 3 over 10.7%, digits above 3 under 10.5%, then wait for the ticker to touch 4 or 5 numbers above 3 (5 is safer).",
    contract: { type: "DIGITUNDER", barrier: 3, ticks: 1 },
    kind: "analysis", weak: [4, 5, 6, 7, 8, 9], weakMax: 10.5, strong: { digits: [0, 1, 2, 3], min: 10.7 }, green: [0, 0], red: [9, 9], gapVs: [], gapMin: 0,
    entry: { kind: "touch", k: 4, zone: [4, 9] },
  },
  {
    id: "under-4", name: "Under 4", group: "Under", source: "navigator",
    blurb: "Wins when the next digit is 0 to 3. Payout about 144%.",
    note: "Written down: absolute under market (green on 0, red on 9), digits 0-4 over 10.5%, digits above 4 under 10.5%, wait for the ticker to touch 5 or 6 numbers above 4. The video also allows green on 0 and red on 1.",
    contract: { type: "DIGITUNDER", barrier: 4, ticks: 1 },
    kind: "analysis", weak: [5, 6, 7, 8, 9], weakMax: 10.5, strong: { digits: [0, 1, 2, 3, 4], min: 10.5 }, green: [0, 0], red: [9, 9], gapVs: [], gapMin: 0,
    entry: { kind: "touch", k: 5, zone: [5, 9] },
  },
  {
    id: "under-5", name: "Under 5", group: "Under", source: "navigator",
    blurb: "Wins when the next digit is 0 to 4. First strategy of two.",
    note: "Written down: green and red circles both below 5, digits 0-4 over 10%, digits 5-9 under 10%, wait for the ticker to touch at least 3 numbers above 5. (The video text mixes up whether 5 itself counts; it is treated as the losing side.)",
    contract: { type: "DIGITUNDER", barrier: 5, ticks: 1 },
    kind: "analysis", weak: [5, 6, 7, 8, 9], weakMax: 10, strong: { digits: [0, 1, 2, 3, 4], min: 10 }, green: [0, 4], red: [0, 4], gapVs: [], gapMin: 0,
    entry: { kind: "touch", k: 3, zone: [6, 9] },
  },
  {
    id: "under-5-absolute", name: "Under 5 (absolute)", group: "Under", source: "navigator",
    blurb: "Wins when the next digit is 0 to 4. Second strategy: an absolute under market.",
    note: "Written down: green circle on 0 and red circle on 9, then trade when the ticker touches 8.",
    contract: { type: "DIGITUNDER", barrier: 5, ticks: 1 },
    kind: "analysis", weak: [], weakMax: 10, green: [0, 0], red: [9, 9], gapVs: [], gapMin: 0,
    entry: { kind: "touch", k: 1, zone: [8, 8] },
  },
  // ---- Even / Odd
  {
    id: "even", name: "Even", group: "Even / Odd", source: "navigator",
    blurb: "Wins when the next digit is even. 1 tick.",
    note: "Written down in the DNA-Binary video: count how many even and odd digits are over 10%, and keep a gap of at least 1.5 points between Even and Odd. The older video adds the entry: wait for 3 odd digits, then trade Even.",
    contract: { type: "DIGITEVEN", ticks: 1 },
    kind: "analysis", weak: [], weakMax: 10, green: [0, 9], gapVs: [], gapMin: 0,
    parity: { side: "even", gap: 1.5 }, entry: { kind: "parity", k: 3, parity: "odd" },
  },
  {
    id: "odd", name: "Odd", group: "Even / Odd", source: "navigator",
    blurb: "Wins when the next digit is odd. 1 tick.",
    note: "The Odd side of the same rule: more odd digits over 10%, a gap of at least 1.5 points, then wait for 3 even digits. The channel's Odd video does not write its numbers down, so this is the mirror of the Even rule.",
    contract: { type: "DIGITODD", ticks: 1 },
    kind: "analysis", weak: [], weakMax: 10, green: [0, 9], gapVs: [], gapMin: 0,
    parity: { side: "odd", gap: 1.5 }, entry: { kind: "parity", k: 3, parity: "even" },
  } as Strategy,
  // ---- the Auto Trader (sequence) methods
  {
    id: "seq-over-2-high", name: "Over 2 after 3 digits above 2", group: "Auto Trader", source: "navigator",
    blurb: "Auto Trader, method 1: the last 3 digits were above 2, then trade Over 2.",
    note: "Written down in the Auto Trader video (a first test showed 4 wins and 1 loss in 5 trades, which proves nothing).",
    contract: { type: "DIGITOVER", barrier: 2, ticks: 1 },
    kind: "sequence", k: 3, cmp: "gt", digit: 2,
  },
  {
    id: "seq-over-2-low", name: "Over 2 after 3 digits below 2", group: "Auto Trader", source: "navigator",
    blurb: "Auto Trader, method 2: the last 3 digits were below 2, then trade Over 2.",
    note: "Written down in the Auto Trader video.",
    contract: { type: "DIGITOVER", barrier: 2, ticks: 1 },
    kind: "sequence", k: 3, cmp: "lt", digit: 2,
  },
  {
    id: "seq-under-7", name: "Under 7 after 3 digits below 7", group: "Auto Trader", source: "pattern",
    blurb: "The Under 7 twin of method 1: the last 3 digits were below 7, then trade Under 7.",
    note: "The video pairs Over 2 with Under 7 but does not spell out this exact rule. Change it freely.",
    contract: { type: "DIGITUNDER", barrier: 7, ticks: 1 },
    kind: "sequence", k: 3, cmp: "lt", digit: 7,
  },
  // ---- yours
  {
    id: "custom", name: "Your own Over / Under", group: "Yours", source: "custom",
    blurb: "Pick Over or Under and a digit. The rules are filled in with the same pattern as the Navigator ones, and you can change every number.",
    note: "Built by pattern from the Navigator rules, not copied from a video.",
    contract: { type: "DIGITOVER", barrier: 4, ticks: 1 },
    kind: "analysis", weak: [], weakMax: 10.5, green: [0, 9], gapVs: [], gapMin: 0.5, entry: { kind: "rise", points: 0.2 },
  },
];

// What the channel teaches but does not write down. Shown on screen so nobody
// believes it is missing by mistake; the "Your own" strategy covers Over/Under.
export const MISSING = [
  "Navigator: Over 0, 4, 5, 6, 7 and 8, Under 2 and 9, Matches and Differs, Rise and Fall, Accumulators",
  "PK (Elite Traders): the Reversal strategy, the Over 3 and Under 6 recovery ideas, LDP",
  "Money 8 GG: his Over 3, Over 5, Under 8 and Even/Odd strategies",
  "Greenprint: his bot is a paid product and does not publish its rules",
];

export const strategyById = (id: string) => STRATEGIES.find((s) => s.id === id);

// ---- the owner's changes to a strategy
export type Override = {
  k?: number; digit?: number; barrier?: number; ticks?: number; // sequence
  weakMax?: number; greenMin?: number; redMax?: number; gapMin?: number; indicatorMin?: number; // analysis
  entryK?: number; risePoints?: number; parityGap?: number;
  dir?: "DIGITOVER" | "DIGITUNDER"; // "Your own" only
};

// Over/Under N written by the same pattern as the Navigator rules.
function custom(base: Analysis, o: Override): Analysis {
  const type = o.dir ?? "DIGITOVER";
  const n = Math.min(8, Math.max(1, Math.round(o.barrier ?? 4)));
  const over = type === "DIGITOVER";
  const weak = over ? Array.from({ length: n + 1 }, (_, i) => i) : Array.from({ length: 10 - n }, (_, i) => n + i);
  const green: [number, number] = over ? [Math.min(9, n + 3), 9] : [0, Math.max(0, n - 3)];
  const gapVs = (over ? [n + 1, n + 2] : [n - 2, n - 1]).filter((d) => d >= 0 && d <= 9);
  const min = (over ? 9 - n : n) * 10 + 0.3;
  return {
    ...base, name: `Your ${over ? "Over" : "Under"} ${n}`, blurb: `Wins when the next digit is ${over ? "above" : "below"} ${n}.`,
    contract: { type, barrier: n, ticks: o.ticks ?? 1 }, weak, green, gapVs,
    indicator: { side: over ? "over" : "under", n, min },
  };
}

export function applyOverride(strategy: Strategy, o: Override | undefined): Strategy {
  if (!o || strategy.kind === "custom") return strategy;
  if (strategy.kind === "sequence") {
    return {
      ...strategy, k: o.k ?? strategy.k, digit: o.digit ?? strategy.digit,
      contract: { ...strategy.contract, barrier: strategy.contract.barrier === undefined ? undefined : (o.barrier ?? strategy.contract.barrier), ticks: o.ticks ?? strategy.contract.ticks },
    };
  }
  let s: Analysis = strategy.id === "custom" ? custom(strategy, o) : strategy;
  s = {
    ...s,
    weakMax: o.weakMax ?? s.weakMax,
    weakOverride: o.weakMax !== undefined ? undefined : s.weakOverride,
    greenMin: s.greenMin === undefined ? (strategy.id === "custom" ? o.greenMin : undefined) : (o.greenMin ?? s.greenMin),
    redMax: s.redMax === undefined ? (strategy.id === "custom" ? o.redMax : undefined) : (o.redMax ?? s.redMax),
    gapMin: o.gapMin ?? s.gapMin,
    indicator: s.indicator && { ...s.indicator, min: o.indicatorMin ?? s.indicator.min },
    parity: s.parity && { ...s.parity, gap: o.parityGap ?? s.parity.gap },
    entry:
      s.entry.kind === "rise" ? { kind: "rise", points: o.risePoints ?? s.entry.points }
        : { ...s.entry, k: o.entryK ?? s.entry.k },
    contract: { ...s.contract, ticks: o.ticks ?? s.contract.ticks },
  };
  return s;
}

// Built-in strategies, minus the ones deleted, plus the ones built by the owner.
export const library = (mine: readonly Custom[], deleted: readonly string[]): Strategy[] => [
  ...STRATEGIES.filter((s) => !deleted.includes(s.id)),
  ...mine,
];

export const effective = (id: string, overrides: Record<string, Override>, mine: readonly Custom[] = []): Strategy =>
  applyOverride(mine.find((c) => c.id === id) ?? strategyById(id) ?? STRATEGIES[0], overrides[id]);

// ---- reading the market against a strategy
export type Check = { label: string; ok: boolean; value: string };

export type Evaluation = {
  ready: boolean; // every market rule is satisfied right now
  met: number;
  of: number;
  checks: Check[];
  indicator?: number; // analysis strategies: share of digits that would win
};

const f1 = (n: number) => `${n.toFixed(1)}%`;

// Share of the last digits that would win this contract.
export function winShare(c: ContractSpec, s: DigitStats): number {
  switch (c.type) {
    case "DIGITOVER": return shareOver(s, c.barrier ?? 0);
    case "DIGITUNDER": return shareUnder(s, c.barrier ?? 0);
    case "DIGITEVEN": return s.pct.reduce((n, p, d) => (d % 2 === 0 ? n + p : n), 0);
    case "DIGITODD": return s.pct.reduce((n, p, d) => (d % 2 === 1 ? n + p : n), 0);
    case "DIGITMATCH": return s.pct[c.barrier ?? 0];
    case "CALL":
    case "PUT": return 50;
    default: return 100 - s.pct[c.barrier ?? 0];
  }
}

export function evaluate(strategy: Strategy, digits: readonly number[], quotes: readonly number[] = []): Evaluation {
  if (strategy.kind === "custom") return evaluateCustom(strategy, digits, quotes);
  if (strategy.kind === "sequence") {
    const last = digits.slice(-strategy.k);
    const have = last.length === strategy.k;
    const pass = (d: number) =>
      strategy.cmp === "gt" ? d > strategy.digit : strategy.cmp === "lt" ? d < strategy.digit : strategy.cmp === "even" ? d % 2 === 0 : d % 2 === 1;
    const word = strategy.cmp === "gt" ? `above ${strategy.digit}` : strategy.cmp === "lt" ? `below ${strategy.digit}` : strategy.cmp;
    const ok = have && last.every(pass);
    return { ready: ok, met: ok ? 1 : 0, of: 1, checks: [{ label: `Last ${strategy.k} digits are ${word}`, ok, value: have ? last.join(" ") : "waiting for ticks" }] };
  }
  return evaluateAnalysis(strategy, digitStats(digits));
}

export function evaluateAnalysis(st: Analysis, s: DigitStats): Evaluation {
  if (s.total < 100) {
    return { ready: false, met: 0, of: 1, checks: [{ label: "Enough ticks to measure (100 or more)", ok: false, value: `${s.total}` }] };
  }
  const checks: Check[] = [];
  for (const d of st.weak) {
    const max = st.weakOverride?.[d] ?? st.weakMax;
    checks.push({ label: `Digit ${d} below ${max}%`, ok: s.pct[d] < max, value: f1(s.pct[d]) });
  }
  if (st.strong) {
    for (const d of st.strong.digits) checks.push({ label: `Digit ${d} above ${st.strong.min}%`, ok: s.pct[d] > st.strong.min, value: f1(s.pct[d]) });
  }
  if (!(st.green[0] === 0 && st.green[1] === 9)) {
    const [lo, hi] = st.green;
    checks.push({ label: lo === hi ? `Green circle on ${lo}` : `Green circle on ${lo} to ${hi}`, ok: s.green >= lo && s.green <= hi, value: `on ${s.green}` });
  }
  if (st.greenMin !== undefined) checks.push({ label: `Green circle above ${st.greenMin}%`, ok: s.pct[s.green] > st.greenMin, value: f1(s.pct[s.green]) });
  if (st.red) {
    const [lo, hi] = st.red;
    checks.push({ label: lo === hi ? `Red circle on ${lo}` : `Red circle on ${lo} to ${hi}`, ok: s.red >= lo && s.red <= hi, value: `on ${s.red}` });
  }
  if (st.redMax !== undefined) checks.push({ label: `Red circle below ${st.redMax}%`, ok: s.pct[s.red] < st.redMax, value: f1(s.pct[s.red]) });
  const top = s.pct[s.green];
  for (const d of st.gapVs) {
    const gap = top - s.pct[d];
    checks.push({ label: `Green beats digit ${d} by ${st.gapMin}+ points`, ok: gap >= st.gapMin, value: `${gap.toFixed(1)} pts` });
  }
  if (st.parity) {
    const mine = st.parity.side === "even" ? 0 : 1;
    const strong = (par: number) => s.pct.filter((p, d) => d % 2 === par && p > 10).length;
    const sum = (par: number) => s.pct.reduce((n, p, d) => (d % 2 === par ? n + p : n), 0);
    const a = strong(mine);
    const b = strong(1 - mine);
    checks.push({ label: `More ${st.parity.side} digits over 10% than ${st.parity.side === "even" ? "odd" : "even"}`, ok: a > b, value: `${a} vs ${b}` });
    const gap = sum(mine) - sum(1 - mine);
    checks.push({ label: `${st.parity.side === "even" ? "Even" : "Odd"} ahead by ${st.parity.gap}+ points`, ok: gap >= st.parity.gap, value: `${gap.toFixed(1)} pts` });
  }
  const indicator = winShare(st.contract, s);
  if (st.indicator) {
    const { side, n, min } = st.indicator;
    checks.push({ label: `${side === "over" ? "Over" : "Under"} ${n} indicator above ${min}%`, ok: indicator > min, value: f1(indicator) });
  }
  const met = checks.filter((c) => c.ok).length;
  return { ready: checks.length > 0 && met === checks.length, met, of: Math.max(1, checks.length), checks, indicator };
}

// ---- when to place the trade
export type Watch = { baseline: number | null };
export const newWatch = (): Watch => ({ baseline: null });

export type Decision = { watch: Watch; armed: boolean; fire: boolean; started: boolean; lost: boolean; recovering: boolean };

// One step of the bot's thinking, on each new tick.
// `armed`: the climb has already happened and trading is under way.
// `recovering`: the bot is behind after losses and the owner wants it to get
// back to even before leaving, so it keeps trading even if the rules broke.
export function decide(st: Strategy, ev: Evaluation, w: Watch, digits: readonly number[], armed: boolean, recovering = false): Decision {
  if (!ev.ready) {
    if (recovering) return { watch: w, armed, fire: true, started: false, lost: false, recovering: true };
    return { watch: newWatch(), armed: false, fire: false, started: false, lost: armed, recovering: false };
  }
  if (st.kind === "sequence") return { watch: w, armed: false, fire: true, started: false, lost: false, recovering: false };
  const e = st.entry;
  if (e.kind === "now") return { watch: w, armed: true, fire: true, started: !armed, lost: false, recovering: false };
  if (e.kind === "rise") {
    if (armed) return { watch: w, armed: true, fire: true, started: false, lost: false, recovering: false };
    const ind = ev.indicator ?? 0;
    const baseline = w.baseline ?? ind;
    const fire = ind >= baseline + e.points;
    return { watch: { baseline }, armed: fire, fire, started: fire, lost: false, recovering: false };
  }
  // A pattern of digits is the way IN. After that the runs carry on, trade after
  // trade, until a rule breaks or a stop limit is reached.
  if (armed) return { watch: w, armed: true, fire: true, started: false, lost: false, recovering: false };
  const tail = digits.slice(-e.k);
  const ok =
    tail.length === e.k &&
    tail.every((d) => (e.kind === "touch" ? d >= e.zone[0] && d <= e.zone[1] : (d % 2 === 0) === (e.parity === "even")));
  return { watch: w, armed: ok, fire: ok, started: ok, lost: false, recovering: false };
}

// What the scanner shows for one market and strategy.
export function scanLabel(ev: Evaluation): "ready" | "close" | "far" {
  if (ev.ready) return "ready";
  return ev.of > 1 && ev.met >= ev.of - 2 ? "close" : "far";
}

// ---- reading a market against a strategy the owner built
const OPS: Record<Op, (a: number, b: number) => boolean> = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b };
const OP_WORDS: Record<Op, string> = { "<": "below", "<=": "at most", ">": "above", ">=": "at least" };
const SIDE_WORDS = { over: "Over", under: "Under", even: "Even", odd: "Odd", match: "Matches", differ: "Differs" } as const;

export function condLabel(c: Cond): string {
  switch (c.t) {
    case "digitPct": return `Digit ${c.digit} ${OP_WORDS[c.op]} ${c.value}%`;
    case "greenIn": return c.lo === c.hi ? `Green circle on ${c.lo}` : `Green circle on ${c.lo} to ${c.hi}`;
    case "redIn": return c.lo === c.hi ? `Red circle on ${c.lo}` : `Red circle on ${c.lo} to ${c.hi}`;
    case "greenPct": return `Green circle ${OP_WORDS[c.op]} ${c.value}%`;
    case "redPct": return `Red circle ${OP_WORDS[c.op]} ${c.value}%`;
    case "greenGap": return `Green beats digit ${c.vs} by ${OP_WORDS[c.op]} ${c.value} points`;
    case "share": return `${SIDE_WORDS[c.side]}${c.side === "even" || c.side === "odd" ? "" : ` ${c.n}`} share ${OP_WORDS[c.op]} ${c.value}%`;
    case "last": {
      const what = c.test === "gt" ? `above ${c.a}` : c.test === "lt" ? `below ${c.a}` : c.test === "between" ? `between ${c.a} and ${c.b}` : c.test;
      return `Last ${c.k} digit${c.k > 1 ? "s" : ""} all ${what}`;
    }
    case "strongSide": return `More ${c.side} digits over 10% than ${c.side === "even" ? "odd" : "even"}`;
    case "sideGap": return `${c.side === "even" ? "Even" : "Odd"} ahead of ${c.side === "even" ? "odd" : "even"} by ${OP_WORDS[c.op]} ${c.value} points`;
    case "trend": return `Price ${c.dir === "up" ? "rose" : "fell"} on each of the last ${c.k} ticks`;
  }
}

function checkCond(c: Cond, s: DigitStats, digits: readonly number[], quotes: readonly number[]): Check {
  const label = condLabel(c);
  switch (c.t) {
    case "digitPct": return { label, ok: OPS[c.op](s.pct[c.digit] ?? 0, c.value), value: f1(s.pct[c.digit] ?? 0) };
    case "greenIn": return { label, ok: s.green >= c.lo && s.green <= c.hi, value: `on ${s.green}` };
    case "redIn": return { label, ok: s.red >= c.lo && s.red <= c.hi, value: `on ${s.red}` };
    case "greenPct": return { label, ok: OPS[c.op](s.pct[s.green], c.value), value: f1(s.pct[s.green]) };
    case "redPct": return { label, ok: OPS[c.op](s.pct[s.red], c.value), value: f1(s.pct[s.red]) };
    case "greenGap": {
      const gap = s.pct[s.green] - (s.pct[c.vs] ?? 0);
      return { label, ok: OPS[c.op](gap, c.value), value: `${gap.toFixed(1)} pts` };
    }
    case "share": {
      const share = winShare({ type: ({ over: "DIGITOVER", under: "DIGITUNDER", even: "DIGITEVEN", odd: "DIGITODD", match: "DIGITMATCH", differ: "DIGITDIFF" } as const)[c.side], barrier: c.n, ticks: 1 }, s);
      return { label, ok: OPS[c.op](share, c.value), value: f1(share) };
    }
    case "last": {
      const tail = digits.slice(-c.k);
      const pass = (d: number) => c.test === "gt" ? d > c.a : c.test === "lt" ? d < c.a : c.test === "even" ? d % 2 === 0 : c.test === "odd" ? d % 2 === 1 : d >= c.a && d <= c.b;
      const ok = tail.length === c.k && tail.every(pass);
      return { label, ok, value: tail.length === c.k ? tail.join(" ") : "waiting for ticks" };
    }
    case "strongSide": {
      const mine = c.side === "even" ? 0 : 1;
      const count = (par: number) => s.pct.filter((p, d) => d % 2 === par && p > 10).length;
      return { label, ok: count(mine) > count(1 - mine), value: `${count(mine)} vs ${count(1 - mine)}` };
    }
    case "sideGap": {
      const mine = c.side === "even" ? 0 : 1;
      const sum = (par: number) => s.pct.reduce((n, p, d) => (d % 2 === par ? n + p : n), 0);
      const gap = sum(mine) - sum(1 - mine);
      return { label, ok: OPS[c.op](gap, c.value), value: `${gap.toFixed(1)} pts` };
    }
    case "trend": {
      const tail = quotes.slice(-(c.k + 1));
      const ok = tail.length === c.k + 1 && tail.every((q, i) => i === 0 || (c.dir === "up" ? q > tail[i - 1] : q < tail[i - 1]));
      return { label, ok, value: tail.length === c.k + 1 ? (ok ? (c.dir === "up" ? "rising" : "falling") : "no") : "waiting for ticks" };
    }
  }
}

const needsStats = (c: Cond) => c.t !== "last" && c.t !== "trend";

export function evaluateCustom(st: Custom, digits: readonly number[], quotes: readonly number[] = []): Evaluation {
  const s = digitStats(digits);
  const checks: Check[] = [];
  for (const group of st.groups) {
    if (!group.length) continue;
    if (group.some(needsStats) && s.total < 100) {
      checks.push({ label: "Enough ticks to measure (100 or more)", ok: false, value: `${s.total}` });
      continue;
    }
    const each = group.map((c) => checkCond(c, s, digits, quotes));
    if (each.length === 1) checks.push(each[0]);
    else checks.push({ label: `Any one of: ${each.map((e) => e.label).join("  or  ")}`, ok: each.some((e) => e.ok), value: `${each.filter((e) => e.ok).length} of ${each.length}` });
  }
  const met = checks.filter((c) => c.ok).length;
  const indicator = s.total >= 100 ? winShare(st.contract, s) : undefined;
  return { ready: met === checks.length, met, of: Math.max(1, checks.length), checks, indicator };
}

// A copy of any strategy as one the owner can edit freely.
export function toCustom(st: Strategy, id: string): Custom {
  const base = { id, name: `${st.name} (mine)`, blurb: st.blurb, source: "custom" as const, note: `Copied from ${st.name}. Change anything.`, group: "Yours", contract: st.contract, kind: "custom" as const, markets: [] as string[] };
  if (st.kind === "custom") return { ...st, id, name: `${st.name} (copy)` };
  if (st.kind === "sequence") {
    return { ...base, groups: [[{ t: "last", k: st.k, test: st.cmp, a: st.digit, b: st.digit }]], entry: { kind: "now" } };
  }
  const groups: Cond[][] = [];
  for (const d of st.weak) groups.push([{ t: "digitPct", digit: d, op: "<", value: st.weakOverride?.[d] ?? st.weakMax }]);
  for (const d of st.strong?.digits ?? []) groups.push([{ t: "digitPct", digit: d, op: ">", value: st.strong!.min }]);
  if (!(st.green[0] === 0 && st.green[1] === 9)) groups.push([{ t: "greenIn", lo: st.green[0], hi: st.green[1] }]);
  if (st.greenMin !== undefined) groups.push([{ t: "greenPct", op: ">", value: st.greenMin }]);
  if (st.red) groups.push([{ t: "redIn", lo: st.red[0], hi: st.red[1] }]);
  if (st.redMax !== undefined) groups.push([{ t: "redPct", op: "<", value: st.redMax }]);
  for (const d of st.gapVs) groups.push([{ t: "greenGap", vs: d, op: ">=", value: st.gapMin }]);
  if (st.parity) {
    groups.push([{ t: "strongSide", side: st.parity.side }]);
    groups.push([{ t: "sideGap", side: st.parity.side, op: ">=", value: st.parity.gap }]);
  }
  if (st.indicator) {
    const ind = st.indicator;
    groups.push([{ t: "share", side: ind.side, n: ind.n, op: ">", value: ind.min }]);
  }
  return { ...base, groups, entry: st.entry };
}

export const newCond = (t: Cond["t"]): Cond => {
  switch (t) {
    case "digitPct": return { t, digit: 0, op: "<", value: 10.5 };
    case "greenIn": return { t, lo: 4, hi: 9 };
    case "redIn": return { t, lo: 0, hi: 3 };
    case "greenPct": return { t, op: ">", value: 12 };
    case "redPct": return { t, op: "<", value: 8 };
    case "greenGap": return { t, vs: 2, op: ">=", value: 0.5 };
    case "share": return { t, side: "over", n: 1, op: ">", value: 80.3 };
    case "last": return { t, k: 3, test: "gt", a: 2, b: 9 };
    case "strongSide": return { t, side: "even" };
    case "sideGap": return { t, side: "even", op: ">=", value: 1.5 };
    case "trend": return { t, k: 3, dir: "up" };
  }
};

export const COND_NAMES: Record<Cond["t"], string> = {
  digitPct: "A digit's share",
  greenIn: "Where the green circle is",
  redIn: "Where the red circle is",
  greenPct: "How big the green circle is",
  redPct: "How big the red circle is",
  greenGap: "Green circle beats a digit by",
  share: "Share of winning digits",
  last: "The last few digits",
  strongSide: "Even or odd has more strong digits",
  sideGap: "Even versus odd gap",
  trend: "Price keeps rising or falling",
};

export const emptyCustom = (id: string): Custom => ({
  id, name: "", blurb: "My own strategy.", source: "custom", group: "Yours", kind: "custom",
  contract: { type: "DIGITOVER", barrier: 2, ticks: 1 }, groups: [], entry: { kind: "now" }, markets: [],
});
