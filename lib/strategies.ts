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
export type Op = "<" | "<=" | ">" | ">=" | "==" | "!=";
export type LastTest = "gt" | "gte" | "lt" | "lte" | "eq" | "neq" | "even" | "odd" | "between" | "outside";
export type LastStat = "sum" | "avg" | "max" | "min" | "range" | "even" | "odd";
export type Pattern = "same" | "rising" | "falling" | "up-or-level" | "down-or-level" | "alternating" | "all-different";
export type Cond =
  | { t: "digitPct"; digit: number; op: Op; value: number } // a digit's share of the last 1000 ticks
  | { t: "greenIn"; lo: number; hi: number } // the most common digit sits in this range
  | { t: "redIn"; lo: number; hi: number } // the least common digit sits in this range
  | { t: "greenPct"; op: Op; value: number }
  | { t: "redPct"; op: Op; value: number }
  | { t: "greenGap"; vs: number; op: Op; value: number } // green share minus this digit's share
  | { t: "share"; side: "over" | "under" | "even" | "odd" | "match" | "differ"; n: number; op: Op; value: number } // share of digits that would win
  | { t: "last"; k: number; test: LastTest; a: number; b: number } // the last k digits all pass
  | { t: "strongSide"; side: "even" | "odd" } // more digits over 10% on this side than the other
  | { t: "sideGap"; side: "even" | "odd"; op: Op; value: number } // this side's share minus the other's
  | { t: "trend"; k: number; dir: "up" | "down" } // the price moved one way on each of the last k ticks
  | { t: "greenDigit"; op: Op; digit: number } // which digit the green circle sits on
  | { t: "redDigit"; op: Op; digit: number }
  | { t: "spread"; op: Op; value: number } // green share minus red share
  | { t: "digitVs"; a: number; b: number; op: Op; value: number } // digit A's share minus digit B's share
  | { t: "digitRank"; digit: number; op: Op; rank: number } // 1 = the most common digit, 10 = the least
  | { t: "pattern"; k: number; pattern: Pattern } // the last k digits follow a pattern
  | { t: "lastIs"; back: number; op: Op; digit: number } // the digit that came `back` ticks ago (0 = the latest)
  | { t: "since"; digit: number; op: Op; value: number } // ticks since this digit last came
  | { t: "count"; digit: number; window: number; op: Op; value: number } // times this digit came in the last `window` ticks
  | { t: "recent"; side: "over" | "under" | "even" | "odd" | "match" | "differ"; n: number; window: number; op: Op; value: number } // winning share in just the last `window` ticks
  | { t: "priceChange"; k: number; op: Op; value: number } // how far the price moved over the last k ticks (up is positive)
  | { t: "priceAvg"; k: number; dir: "above" | "below" }
  | { t: "lastStat"; k: number; stat: LastStat; op: Op; value: number } // a number worked out from the last k digits
  | { t: "lastCount"; k: number; test: LastTest; a: number; b: number; op: Op; n: number } // how many of the last k digits pass a test
  | { t: "lastCompare"; x: number; y: number; op: Op }
  | { t: "strategy"; id: string }; // another strategy's market rules all hold // the digit x ticks ago against the digit y ticks ago (0 = latest) // the price is above or below its average of the last k ticks

export type CustomEntry = Entry | { kind: "now" };

// "If these hold, trade this": the first branch whose rules hold decides what is traded.
// A branch with no rules is the "otherwise" branch.
export type Branch = { groups: Cond[][]; contract: ContractSpec };

export type CustomRule = {
  kind: "custom";
  branches?: Branch[]; // if any, the bot trades the contract of the first branch that matches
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
  contract?: ContractSpec; // a branch matched: trade this instead of the strategy's own contract
};

// Finds a strategy by id (with the owner's changes applied). Used by strategies that hold other strategies.
export type Lib = (id: string) => Strategy | undefined;
const MAX_DEPTH = 3;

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

export function evaluate(strategy: Strategy, digits: readonly number[], quotes: readonly number[] = [], lib?: Lib, depth = 0): Evaluation {
  if (strategy.kind === "custom") return evaluateCustom(strategy, digits, quotes, lib, depth);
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
const OPS: Record<Op, (a: number, b: number) => boolean> = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b, "==": (a, b) => Math.abs(a - b) < 1e-9, "!=": (a, b) => Math.abs(a - b) >= 1e-9 };
export const OP_WORDS: Record<Op, string> = { "<": "< less than", "<=": "≤ less than or equal to", ">": "> greater than", ">=": "≥ greater than or equal to", "==": "= equal to", "!=": "≠ not equal to" };
export const TEST_WORDS: Record<LastTest, string> = { gt: "> greater than", gte: "≥ greater than or equal to", lt: "< less than", lte: "≤ less than or equal to", eq: "= equal to", neq: "≠ not equal to", even: "even", odd: "odd", between: "between", outside: "outside" };
export const STAT_WORDS: Record<LastStat, string> = { sum: "The sum", avg: "The average", max: "The highest", min: "The lowest", range: "The spread (highest minus lowest)", even: "The number of even digits", odd: "The number of odd digits" };
const PATTERN_WORDS: Record<Pattern, string> = { same: "the same digit", rising: "going up each time", falling: "going down each time", "up-or-level": "never going down", "down-or-level": "never going up", alternating: "swapping even and odd each time", "all-different": "all different" };
const OP_SENT: Record<Op, string> = { "<": "less than", "<=": "less than or equal to", ">": "greater than", ">=": "greater than or equal to", "==": "equal to", "!=": "not equal to" };
const TEST_SENT: Record<LastTest, string> = { gt: "greater than", gte: "greater than or equal to", lt: "less than", lte: "less than or equal to", eq: "equal to", neq: "not equal to", even: "even", odd: "odd", between: "between", outside: "outside" };
const SIDE_WORDS = { over: "Over", under: "Under", even: "Even", odd: "Odd", match: "Matches", differ: "Differs" } as const;

export function condLabel(c: Cond): string {
  switch (c.t) {
    case "digitPct": return `Digit ${c.digit} ${OP_SENT[c.op]} ${c.value}%`;
    case "greenIn": return c.lo === c.hi ? `Green circle on ${c.lo}` : `Green circle on ${c.lo} to ${c.hi}`;
    case "redIn": return c.lo === c.hi ? `Red circle on ${c.lo}` : `Red circle on ${c.lo} to ${c.hi}`;
    case "greenPct": return `Green circle ${OP_SENT[c.op]} ${c.value}%`;
    case "redPct": return `Red circle ${OP_SENT[c.op]} ${c.value}%`;
    case "greenGap": return `Green beats digit ${c.vs} by ${OP_SENT[c.op]} ${c.value} points`;
    case "share": return `${SIDE_WORDS[c.side]}${c.side === "even" || c.side === "odd" ? "" : ` ${c.n}`} share ${OP_SENT[c.op]} ${c.value}%`;
    case "last": {
      const what = c.test === "even" || c.test === "odd" ? c.test : c.test === "between" || c.test === "outside" ? `${TEST_SENT[c.test]} ${c.a} and ${c.b}` : `${TEST_SENT[c.test]} ${c.a}`;
      return `Last ${c.k} digit${c.k > 1 ? "s" : ""} all ${what}`;
    }
    case "strongSide": return `More ${c.side} digits over 10% than ${c.side === "even" ? "odd" : "even"}`;
    case "sideGap": return `${c.side === "even" ? "Even" : "Odd"} ahead of ${c.side === "even" ? "odd" : "even"} by ${OP_SENT[c.op]} ${c.value} points`;
    case "trend": return `Price ${c.dir === "up" ? "rose" : "fell"} on each of the last ${c.k} ticks`;
    case "greenDigit": return `Green circle is ${OP_SENT[c.op]} digit ${c.digit}`;
    case "redDigit": return `Red circle is ${OP_SENT[c.op]} digit ${c.digit}`;
    case "spread": return `Green minus red is ${OP_SENT[c.op]} ${c.value} points`;
    case "digitVs": return `Digit ${c.a} minus digit ${c.b} is ${OP_SENT[c.op]} ${c.value} points`;
    case "digitRank": return `Digit ${c.digit} ranks ${OP_SENT[c.op]} number ${c.rank} (1 is the green circle)`;
    case "pattern": return `Last ${c.k} digits: ${PATTERN_WORDS[c.pattern]}`;
    case "lastIs": return c.back === 0 ? `The latest digit is ${OP_SENT[c.op]} ${c.digit}` : `The digit ${c.back} tick${c.back > 1 ? "s" : ""} ago is ${OP_SENT[c.op]} ${c.digit}`;
    case "since": return `Digit ${c.digit} last came ${OP_SENT[c.op]} ${c.value} ticks ago`;
    case "count": return `Digit ${c.digit} came ${OP_SENT[c.op]} ${c.value} times in the last ${c.window} ticks`;
    case "recent": return `${SIDE_WORDS[c.side]}${c.side === "even" || c.side === "odd" ? "" : ` ${c.n}`} share in the last ${c.window} ticks is ${OP_SENT[c.op]} ${c.value}%`;
    case "priceChange": return `Price moved ${OP_SENT[c.op]} ${c.value} over the last ${c.k} ticks`;
    case "priceAvg": return `Price is ${c.dir} its average of the last ${c.k} ticks`;
    case "lastStat": return `${STAT_WORDS[c.stat]} of the last ${c.k} digits is ${OP_SENT[c.op]} ${c.value}`;
    case "lastCount": return `How many of the last ${c.k} digits are ${c.test === "even" || c.test === "odd" ? c.test : c.test === "between" || c.test === "outside" ? `${TEST_SENT[c.test]} ${c.a} and ${c.b}` : `${TEST_SENT[c.test]} ${c.a}`}: ${OP_SENT[c.op]} ${c.n}`;
    case "strategy": return "Another strategy's rules all hold";
    case "lastCompare": return `Digit ${c.x === 0 ? "now" : `${c.x} tick${c.x > 1 ? "s" : ""} ago`} is ${OP_SENT[c.op]} digit ${c.y === 0 ? "now" : `${c.y} tick${c.y > 1 ? "s" : ""} ago`}`;
  }
}

function checkCond(c: Cond, s: DigitStats, digits: readonly number[], quotes: readonly number[], lib?: Lib, depth = 0): Check {
  const label = condLabel(c);
  switch (c.t) {
    case "strategy": {
      const other = lib?.(c.id);
      if (!other || depth >= MAX_DEPTH) return { label: "Another strategy's rules all hold", ok: false, value: "not found" };
      const ev = evaluate(other, digits, quotes, lib, depth + 1);
      return { label: `Rules of "${other.name}" all hold`, ok: ev.ready, value: `${ev.met} of ${ev.of}` };
    }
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
      const lo = Math.min(c.a, c.b), hi = Math.max(c.a, c.b);
      const pass = (d: number) => {
        switch (c.test) {
          case "gt": return d > c.a;
          case "gte": return d >= c.a;
          case "lt": return d < c.a;
          case "lte": return d <= c.a;
          case "eq": return d === c.a;
          case "neq": return d !== c.a;
          case "even": return d % 2 === 0;
          case "odd": return d % 2 === 1;
          case "between": return d >= lo && d <= hi;
          case "outside": return d < lo || d > hi;
        }
      };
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
    case "greenDigit": return { label, ok: OPS[c.op](s.green, c.digit), value: `on ${s.green}` };
    case "redDigit": return { label, ok: OPS[c.op](s.red, c.digit), value: `on ${s.red}` };
    case "spread": {
      const gap = s.pct[s.green] - s.pct[s.red];
      return { label, ok: OPS[c.op](gap, c.value), value: `${gap.toFixed(1)} pts` };
    }
    case "digitVs": {
      const gap = (s.pct[c.a] ?? 0) - (s.pct[c.b] ?? 0);
      return { label, ok: OPS[c.op](gap, c.value), value: `${gap.toFixed(1)} pts` };
    }
    case "digitRank": {
      const rank = 1 + s.pct.filter((p) => p > (s.pct[c.digit] ?? 0)).length;
      return { label, ok: OPS[c.op](rank, c.rank), value: `number ${rank}` };
    }
    case "pattern": {
      const t = digits.slice(-c.k);
      const pairs = t.slice(1).map((d, i) => [t[i], d] as const);
      const ok = t.length === c.k && (
        c.pattern === "same" ? t.every((d) => d === t[0])
          : c.pattern === "rising" ? pairs.every(([a, b]) => b > a)
            : c.pattern === "falling" ? pairs.every(([a, b]) => b < a)
              : c.pattern === "up-or-level" ? pairs.every(([a, b]) => b >= a)
                : c.pattern === "down-or-level" ? pairs.every(([a, b]) => b <= a)
                  : c.pattern === "alternating" ? pairs.every(([a, b]) => a % 2 !== b % 2)
                    : new Set(t).size === t.length
      );
      return { label, ok, value: t.length === c.k ? t.join(" ") : "waiting for ticks" };
    }
    case "lastIs": {
      const d = digits[digits.length - 1 - c.back];
      return { label, ok: d !== undefined && OPS[c.op](d, c.digit), value: d === undefined ? "waiting for ticks" : String(d) };
    }
    case "since": {
      const at = digits.lastIndexOf(c.digit);
      const ago = at < 0 ? digits.length : digits.length - 1 - at;
      return { label, ok: OPS[c.op](ago, c.value), value: `${ago} ago` };
    }
    case "count": {
      const tail = digits.slice(-c.window);
      const n = tail.filter((d) => d === c.digit).length;
      return { label, ok: tail.length === c.window && OPS[c.op](n, c.value), value: tail.length === c.window ? `${n} times` : "waiting for ticks" };
    }
    case "recent": {
      const tail = digits.slice(-c.window);
      if (tail.length < c.window) return { label, ok: false, value: "waiting for ticks" };
      const share = winShare({ type: ({ over: "DIGITOVER", under: "DIGITUNDER", even: "DIGITEVEN", odd: "DIGITODD", match: "DIGITMATCH", differ: "DIGITDIFF" } as const)[c.side], barrier: c.n, ticks: 1 }, digitStats(tail));
      return { label, ok: OPS[c.op](share, c.value), value: f1(share) };
    }
    case "priceChange": {
      const tail = quotes.slice(-(c.k + 1));
      if (tail.length < c.k + 1) return { label, ok: false, value: "waiting for ticks" };
      const move = tail[tail.length - 1] - tail[0];
      return { label, ok: OPS[c.op](move, c.value), value: move.toFixed(3) };
    }
    case "lastStat": {
      const t = digits.slice(-c.k);
      if (t.length < c.k) return { label, ok: false, value: "waiting for ticks" };
      const v = c.stat === "sum" ? t.reduce((n, d) => n + d, 0) : c.stat === "avg" ? t.reduce((n, d) => n + d, 0) / t.length : c.stat === "max" ? Math.max(...t) : c.stat === "min" ? Math.min(...t) : c.stat === "range" ? Math.max(...t) - Math.min(...t) : c.stat === "even" ? t.filter((d) => d % 2 === 0).length : t.filter((d) => d % 2 === 1).length;
      return { label, ok: OPS[c.op](v, c.value), value: f1(v) };
    }
    case "lastCount": {
      const t = digits.slice(-c.k);
      if (t.length < c.k) return { label, ok: false, value: "waiting for ticks" };
      const lo = Math.min(c.a, c.b), hi = Math.max(c.a, c.b);
      const pass = (d: number) => c.test === "gt" ? d > c.a : c.test === "gte" ? d >= c.a : c.test === "lt" ? d < c.a : c.test === "lte" ? d <= c.a : c.test === "eq" ? d === c.a : c.test === "neq" ? d !== c.a : c.test === "even" ? d % 2 === 0 : c.test === "odd" ? d % 2 === 1 : c.test === "between" ? d >= lo && d <= hi : d < lo || d > hi;
      const n = t.filter(pass).length;
      return { label, ok: OPS[c.op](n, c.n), value: `${n} of ${c.k}` };
    }
    case "lastCompare": {
      const x = digits[digits.length - 1 - c.x], y = digits[digits.length - 1 - c.y];
      if (x === undefined || y === undefined) return { label, ok: false, value: "waiting for ticks" };
      return { label, ok: OPS[c.op](x, y), value: `${x} vs ${y}` };
    }
    case "priceAvg": {
      const tail = quotes.slice(-c.k);
      if (tail.length < c.k) return { label, ok: false, value: "waiting for ticks" };
      const avg = tail.reduce((n, q) => n + q, 0) / tail.length;
      const now = tail[tail.length - 1];
      return { label, ok: c.dir === "above" ? now > avg : now < avg, value: now > avg ? "above" : now < avg ? "below" : "level" };
    }
  }
}

const needsStats = (c: Cond) => !["strategy", "last", "trend", "pattern", "lastIs", "since", "count", "recent", "priceChange", "priceAvg", "lastStat", "lastCount", "lastCompare"].includes(c.t);

function runGroups(groups: Cond[][], s: DigitStats, digits: readonly number[], quotes: readonly number[], lib?: Lib, depth = 0): Check[] {
  const checks: Check[] = [];
  for (const group of groups) {
    if (!group.length) continue;
    if (group.some(needsStats) && s.total < 100) {
      checks.push({ label: "Enough ticks to measure (100 or more)", ok: false, value: `${s.total}` });
      continue;
    }
    const each = group.map((c) => checkCond(c, s, digits, quotes, lib, depth));
    if (each.length === 1) checks.push(each[0]);
    else checks.push({ label: `Any one of: ${each.map((e) => e.label).join("  or  ")}`, ok: each.some((e) => e.ok), value: `${each.filter((e) => e.ok).length} of ${each.length}` });
  }
  return checks;
}

export const branchLabel = (b: Branch) =>
  `${b.groups.some((g) => g.length) ? `If ${b.groups.filter((g) => g.length).map((g) => g.map(condLabel).join(" or ")).join(" and ")}` : "Otherwise"}, trade ${recoveryName(b.contract)}`;

export function evaluateCustom(st: Custom, digits: readonly number[], quotes: readonly number[] = [], lib?: Lib, depth = 0): Evaluation {
  const s = digitStats(digits);
  const checks = runGroups(st.groups, s, digits, quotes, lib, depth);
  let contract: ContractSpec | undefined;
  const branches = st.branches ?? [];
  if (branches.length) {
    const hit = branches.findIndex((b) => runGroups(b.groups, s, digits, quotes, lib, depth).every((c) => c.ok));
    contract = hit >= 0 ? branches[hit].contract : undefined;
    checks.push({ label: "One of the \"if\" rules holds", ok: hit >= 0, value: hit >= 0 ? branchLabel(branches[hit]) : `none of ${branches.length} yet` });
  }
  const met = checks.filter((c) => c.ok).length;
  const indicator = s.total >= 100 ? winShare(contract ?? st.contract, s) : undefined;
  return { ready: met === checks.length, met, of: Math.max(1, checks.length), checks, indicator, contract };
}

// What this strategy would trade right now (a branch's contract, or its own).
export const contractFor = (st: Strategy, digits: readonly number[], quotes: readonly number[], lib?: Lib): ContractSpec =>
  st.kind === "custom" && st.branches?.length ? (evaluate(st, digits, quotes, lib).contract ?? st.contract) : st.contract;

// Looks strategies up by id, with the owner's changes applied.
export const makeLib = (overrides: Record<string, Override>, mine: readonly Custom[]): Lib => (id) => {
  const base = mine.find((c) => c.id === id) ?? strategyById(id);
  return base ? applyOverride(base, overrides[id]) : undefined;
};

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
    case "greenDigit": return { t, op: ">=", digit: 5 };
    case "redDigit": return { t, op: "<=", digit: 3 };
    case "spread": return { t, op: ">=", value: 3 };
    case "digitVs": return { t, a: 5, b: 2, op: ">=", value: 1 };
    case "digitRank": return { t, digit: 2, op: ">=", rank: 8 };
    case "pattern": return { t, k: 3, pattern: "same" };
    case "lastIs": return { t, back: 0, op: ">=", digit: 5 };
    case "since": return { t, digit: 2, op: ">=", value: 20 };
    case "count": return { t, digit: 2, window: 50, op: "<=", value: 3 };
    case "recent": return { t, side: "over", n: 2, window: 50, op: ">=", value: 75 };
    case "priceChange": return { t, k: 5, op: ">=", value: 0.5 };
    case "priceAvg": return { t, k: 20, dir: "above" };
    case "lastStat": return { t, k: 3, stat: "avg", op: "<=", value: 5 };
    case "lastCount": return { t, k: 5, test: "gte", a: 5, b: 9, op: ">=", n: 3 };
    case "lastCompare": return { t, x: 0, y: 1, op: ">=" };
    case "strategy": return { t, id: "" };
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
  greenDigit: "Which digit the green circle is on",
  redDigit: "Which digit the red circle is on",
  spread: "Green minus red (how uneven the digits are)",
  digitVs: "One digit's share minus another's",
  digitRank: "A digit's rank (1st most common ... 10th)",
  pattern: "A pattern in the last few digits",
  lastIs: "A digit that just came (latest, one ago, two ago…)",
  since: "Ticks since a digit last came (a drought)",
  count: "How often a digit came in the last few ticks",
  recent: "Winning share over only the last few ticks",
  priceChange: "How far the price moved over a few ticks",
  priceAvg: "Price above or below its recent average",
  lastStat: "A number from the last few digits (sum, average, highest…)",
  lastCount: "How many of the last few digits pass a test",
  lastCompare: "One recent digit against another",
  strategy: "Another of my strategies (its rules all hold)",
};

export const emptyCustom = (id: string): Custom => ({
  id, name: "", blurb: "My own strategy.", source: "custom", group: "Yours", kind: "custom",
  contract: { type: "DIGITOVER", barrier: 2, ticks: 1 }, groups: [], entry: { kind: "now" }, markets: [],
});

// A step of a recovery chain: either a strategy, or a plain trade ("rec:DIGITEVEN",
// "rec:DIGITOVER:3") that is placed on every tick until the losses are won back.
export function chainStrategy(id: string, overrides: Record<string, Override>, mine: readonly Custom[] = []): Strategy {
  if (id.startsWith("rec:")) {
    const [, type, barrier] = id.split(":");
    const spec: ContractSpec = { type: (type as ContractType) ?? "DIGITEVEN", barrier: barrier === undefined || barrier === "" ? undefined : Number(barrier), ticks: 1 };
    const name = `${recoveryName(spec)} (recovery)`;
    return { ...emptyCustom(id), name, blurb: "A plain trade to win the losses back.", contract: spec, groups: [], entry: { kind: "now" } };
  }
  return effective(id, overrides, mine);
}
export const recoveryName = (c: { type: string; barrier?: number }) =>
  ({ DIGITEVEN: "Even", DIGITODD: "Odd", DIGITOVER: `Over ${c.barrier}`, DIGITUNDER: `Under ${c.barrier}`, DIGITMATCH: `Matches ${c.barrier}`, DIGITDIFF: `Differs ${c.barrier}` } as Record<string, string>)[c.type] ?? c.type;
