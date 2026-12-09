import { digitStats, lastDigit } from "./digits";
import { afterTrade, isRecovering, laneReason, limitReason, newSession, resolveRisk, riskProblem, round2, totalOf, type Risk, type Session } from "./risk";
import {
  chainStrategy, contractFor, decide, effective, evaluate, library, makeLib, newWatch, toCustom,
  type ContractSpec, type Custom, type Override, type Watch,
} from "./strategies";
import { DerivError, DerivSocket, type Link, type Msg } from "./socket";
import { browserHost } from "./browser-host";
import type { Host, Notice } from "./host";

// Everything the trading screen does lives here, outside React, so a bot keeps
// running no matter which tab of the screen is open.

export type Kind = "demo" | "real";
export type Market = { symbol: string; name: string };
export type Trade = {
  id: number; at: number; symbol: string; type: string; barrier?: number; ticks: number;
  stake: number; payout: number; profit: number | null; entry?: string; exit?: string; by: "bot" | "you"; kind: Kind;
  strategy?: string; // the name of the strategy that placed it (bot trades)
};
export type Line = { at: number; tone: "info" | "win" | "loss" | "warn"; text: string };
export type Mode = "idle" | "waiting" | "trading";
export type { Override };

// One market the bot is trading. Each has its own rules, stake and run of losses;
// the profit, loss and runs limits cover all of them together.
export type Lane = {
  key: string; sid: string; // one lane per strategy and market
  symbol: string; name: string;
  armed: boolean; recovering: boolean; inFlight: boolean;
  watch: Watch; session: Session; stopped: string | null; lastActed: number;
  ok: boolean; met: number; of: number; // the rules, on the last tick
  sig: boolean; // sniper: was the signal on during the last tick?
  cycleStart: number; // hit and run: this market's profit when the current run began
  since: number; // ticks since the last trade, for the wait between trades
  chainIdx: number; // -1 = the main strategy; otherwise which recovery strategy it is trading
  chainBase: number; // the profit to win back before returning to the main strategy
  pool: Record<string, { watch: Watch; sig: boolean }>; // recovery "any of them": each strategy's own entry watch
  burst: number; // trades done in the current burst
  rest: number; // ticks of rest left after a burst or (chase) a loss
  drought: number; // hunter: ticks since the signal was last on
};

export type Feed = { digits: number[]; quotes: number[] };

export type Snapshot = {
  linkPublic: Link; linkTrade: Link; note: string; latency: number;
  kind: Kind; account: { id: string; currency: string; balance: number } | null;
  rate: number | null;
  markets: Market[]; symbol: string; decimals: number;
  digits: number[]; quotes: number[]; last: number | null;
  feeds: Record<string, Feed>; // every market being followed live
  botMarkets: string[]; // the markets chosen for the bot (more than one = several at once)
  lanes: Lane[];
  custom: Custom[]; // the owner's own strategies
  deleted: string[]; // built-in strategies in the bin (can be restored)
  trash: Custom[]; // the owner's own strategies in the bin (can be restored)
  purged: string[]; // built-in strategies deleted for good
  scan: Record<string, number[]>; scanAt: number; scanning: boolean;
  strategyId: string; strategyIds: string[]; overrides: Record<string, Override>;
  risk: Risk; runRisk: Risk | null; mode: Mode; session: Session | null; inFlight: boolean; manualBusy: boolean;
  trades: Trade[]; journal: Line[];
  changes: Line[]; // which rules flipped, and when
  recovering: boolean; // behind after losses and trading on until back to even
  paused: boolean; // the bot is on but holding still
  watch: Watch;
};

export const DEFAULT_RISK: Risk = { stakeUnit: "usd", takeProfitUnit: "usd", stopLossUnit: "usd", stake: 1, martingale: 2, maxStake: 50, takeProfit: 5, stopLoss: 10, runs: 20, maxLossStreak: 0, recoverFirst: true,
  plan: "martingale", style: "flow", cooldown: 0, windowFrom: "", windowTo: "", recoveryOn: false, recoveryType: "DIGITOVER", recoveryDigit: 3,
};

const FALLBACK: Market[] = [
  ["R_10", "Volatility 10 Index"], ["R_25", "Volatility 25 Index"], ["R_50", "Volatility 50 Index"], ["R_75", "Volatility 75 Index"], ["R_100", "Volatility 100 Index"],
  ["1HZ10V", "Volatility 10 (1s) Index"], ["1HZ25V", "Volatility 25 (1s) Index"], ["1HZ50V", "Volatility 50 (1s) Index"], ["1HZ75V", "Volatility 75 (1s) Index"], ["1HZ100V", "Volatility 100 (1s) Index"],
].map(([symbol, name]) => ({ symbol, name }));

const KEEP = 1000; // ticks measured, like the digit circles on Deriv
const MAX_TRADES = 300;
const MAX_LINES = 300;

// Deriv allows 80 buys and proposals a minute. Stay well inside.
const CALL_LIMIT = 60;

const num = (v: unknown) => Number(v);

export class Engine {
  private s: Snapshot;
  private listeners = new Set<() => void>();
  private pub: DerivSocket | null = null;
  private trade: DerivSocket | null = null;
  private open = new Map<number, { stake: number; by: "bot" | "you"; symbol: string; lane?: string; at: number; watchdog: ReturnType<typeof setTimeout> }>();
  private calls: number[] = [];
  private lastTickAt = 0;
  private lastActedTick = 0;
  private wake: { release: () => Promise<void> } | null = null;
  private scanTimer: ReturnType<typeof setInterval> | null = null;
  private dead = false;
  private peak = 0; // the best total profit of this run, for the trailing take profit
  private startBalance = 0;

  readonly setup: { demo: boolean; real: boolean };
  private host: Host;
  // Called once each time a bot run ends (a limit, a stop, an error).
  onStopped: ((why: string, session: Session | null, kind: Kind) => void) | null = null;

  constructor(setup: { demo: boolean; real: boolean }, host: Host = browserHost()) {
    this.setup = setup;
    this.host = host;
    this.s = {
      linkPublic: "connecting", linkTrade: "off", note: "", latency: 0,
      kind: "demo", account: null, rate: null,
      markets: FALLBACK, symbol: "R_100", decimals: 2,
      digits: [], quotes: [], last: null, feeds: {}, botMarkets: ["R_100"], lanes: [], custom: [], deleted: [], trash: [], purged: [],
      scan: {}, scanAt: 0, scanning: false,
      strategyId: "", strategyIds: [], overrides: {},
      risk: DEFAULT_RISK, runRisk: null, mode: "idle", session: null, inFlight: false, manualBusy: false,
      trades: [], journal: [], changes: [], recovering: false, paused: false, watch: newWatch(),
    };
  }

  // ---- React hooks into this
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get = () => this.s;
  private set(p: Partial<Snapshot>) {
    this.s = { ...this.s, ...p };
    this.listeners.forEach((f) => f());
  }

  // ---- starting and stopping
  start() {
    this.dead = false;
    this.load();
    this.pub = new DerivSocket({
      address: () => this.host.publicAddress(),
      onWake: this.host.onWake,
      quietMs: 20000,
      onLink: (l, note) => this.set({ linkPublic: l, note: l === "open" ? "" : (note ?? this.s.note) }),
      onOpen: () => void this.afterPublicOpen(),
    });
    this.pub.on("tick", (m) => this.onTick(m));
    this.pub.start();
    void this.getRate();
    if (this.setup.demo) this.connectTrade("demo");
    // The market scan is for the screen (which market fits). A cloud run does not need it.
    if (!this.host.cloud) this.scanTimer = setInterval(() => void this.scan(), 45000);
    this.timer = setInterval(() => this.set({ latency: Math.max(this.pub?.latency ?? 0, this.trade?.latency ?? 0) }), 5000);
  }
  private timer: ReturnType<typeof setInterval> | null = null;

  destroy() {
    this.dead = true;
    if (this.mode() !== "idle") this.stopBot("Screen closed.", false);
    this.pub?.stop();
    this.trade?.stop();
    if (this.scanTimer) clearInterval(this.scanTimer);
    if (this.timer) clearInterval(this.timer);
    void this.wake?.release();
  }

  private mode = () => this.s.mode;

  // ---- saved between visits (this browser only)
  private load() {
    const raw = this.host.load();
    if (raw) this.applySaved(raw);
  }

  // Strategies and settings kept on the account, for a device that has none of its own yet.
  // Only used when nothing is saved here, so it never overwrites this device's own work.
  restoreFromAccount(profile: unknown): boolean {
    const p = (profile && typeof profile === "object" ? profile : {}) as { custom?: unknown[]; overrides?: Record<string, unknown> };
    const empty = !this.s.strategyId && !this.s.custom.length && !Object.keys(this.s.overrides).length;
    const has = (Array.isArray(p.custom) && p.custom.length > 0) || Object.keys(p.overrides ?? {}).length > 0;
    if (!empty || !has) return false;
    const keep = { trades: this.s.trades, journal: this.s.journal };
    this.applySaved(JSON.stringify({ ...p, ...keep }));
    this.s = { ...this.s, watch: newWatch() };
    this.set({});
    this.save();
    return true;
  }

  private applySaved(raw: string) {
    try {
      const d = JSON.parse(raw) as Partial<Pick<Snapshot, "risk" | "strategyId" | "overrides" | "trades" | "journal" | "symbol" | "custom" | "deleted" | "trash" | "purged" | "botMarkets">>;
      const mine = Array.isArray(d.custom) ? d.custom.filter((c) => c && c.kind === "custom" && typeof c.id === "string") : [];
      const binned = Array.isArray(d.deleted) ? d.deleted.filter((x) => typeof x === "string") : [];
      const gone = [...binned, ...(Array.isArray(d.purged) ? d.purged.filter((x) => typeof x === "string") : [])];
      this.s = {
        ...this.s,
        risk: { ...DEFAULT_RISK, ...(d.risk ?? {}), windowFrom: "", windowTo: "" },
        custom: mine,
        deleted: binned,
        trash: Array.isArray(d.trash) ? d.trash.filter((c) => c && c.kind === "custom" && typeof c.id === "string") : [],
        purged: Array.isArray(d.purged) ? d.purged.filter((x) => typeof x === "string") : [],
        // A strategy is only remembered if you chose it yourself (older saves had one picked for you).
        strategyId: (d as { picked?: boolean }).picked === true && typeof d.strategyId === "string" && library(mine, gone).some((x) => x.id === d.strategyId) ? d.strategyId : "",
        overrides: d.overrides ?? {},
        strategyIds: (d as { picked?: boolean }).picked === true && Array.isArray((d as { strategyIds?: unknown }).strategyIds) ? ((d as { strategyIds: string[] }).strategyIds).filter((x) => typeof x === "string" && library(mine, gone).some((l) => l.id === x)) : [],
        trades: Array.isArray(d.trades) ? d.trades.slice(0, MAX_TRADES) : [],
        journal: Array.isArray(d.journal) ? d.journal.slice(0, MAX_LINES) : [],
        symbol: d.symbol ?? this.s.symbol,
        botMarkets: Array.isArray(d.botMarkets) && d.botMarkets.length ? d.botMarkets.filter((x) => typeof x === "string") : [d.symbol ?? this.s.symbol],
      };
    } catch {
      // a broken save is ignored
    }
  }
  private save() {
    try {
      const { risk, strategyId, strategyIds, overrides, trades, journal, symbol, custom, deleted, trash, purged, botMarkets } = this.s;
      this.host.save(JSON.stringify({ picked: strategyId !== "", risk, strategyId, strategyIds, overrides, trades, journal, symbol, custom, deleted, trash, purged, botMarkets }));
    } catch {
      // full or blocked: nothing to do
    }
  }

  // The settings a cloud run needs to trade the same way as this screen.
  exportProfile() {
    const { risk, strategyId, strategyIds, overrides, symbol, custom, deleted, trash, purged, botMarkets } = this.s;
    return { picked: strategyId !== "", risk, strategyId, strategyIds, overrides, symbol, custom, deleted, trash, purged, botMarkets };
  }

  private log(tone: Line["tone"], text: string) {
    this.set({ journal: [{ at: Date.now(), tone, text }, ...this.s.journal].slice(0, MAX_LINES) });
    this.host.line?.(tone, text);
    this.save();
  }

  // ---- the dollar to shilling rate
  private async getRate() {
    const rate = await this.host.rate().catch(() => null);
    if (typeof rate === "number") this.set({ rate });
  }

  // ---- market data (no sign-in needed)
  private async afterPublicOpen() {
    if (this.s.markets === FALLBACK || this.s.markets.length < 3) {
      try {
        const m = await this.pub!.request({ active_symbols: "brief" });
        const list = (m.active_symbols as { underlying_symbol: string; underlying_symbol_name: string; market: string; submarket: string; is_trading_suspended: number }[]) ?? [];
        const found = list
          .filter((x) => x.market === "synthetic_index" && x.submarket === "random_index" && !x.is_trading_suspended)
          .map((x) => ({ symbol: x.underlying_symbol, name: x.underlying_symbol_name }))
          .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
        if (found.length) this.set({ markets: found });
      } catch {
        // the built-in list stays
      }
    }
    if (!this.s.markets.some((x) => x.symbol === this.s.symbol)) this.set({ symbol: this.s.markets[0].symbol });
    await this.syncFeeds(true);
    if (!this.host.cloud) void this.scan();
  }

  private async history(symbol: string) {
    const m = await this.pub!.request({ ticks_history: symbol, count: KEEP, end: "latest", style: "ticks" });
    const h = m.history as { prices: number[] };
    const decimals = num(m.pip_size) || 2;
    return { decimals, quotes: h.prices, digits: h.prices.map((p) => lastDigit(p, decimals)) };
  }

  // Markets the bot is trading, besides the one on screen.
  private extraFeeds: string[] = [];

  // Loads (or reloads) the last 1000 ticks of every market being followed, then
  // listens to all of them live. A reload fills any gap after a lost line.
  private async syncFeeds(reload: boolean) {
    const want = [...new Set([this.s.symbol, ...this.extraFeeds])];
    try {
      const feeds: Record<string, Feed> = {};
      let decimals = this.s.decimals;
      for (const symbol of want) {
        const old = this.s.feeds[symbol];
        if (old && !reload) {
          feeds[symbol] = old;
          continue;
        }
        const h = await this.history(symbol);
        feeds[symbol] = { digits: h.digits, quotes: h.quotes.slice(-120) };
        if (symbol === this.s.symbol) decimals = h.decimals;
      }
      const main = feeds[this.s.symbol];
      if (!main) return;
      this.set({ feeds, digits: main.digits, quotes: main.quotes, decimals, last: main.digits[main.digits.length - 1] ?? null });
      await this.pub!.request({ forget_all: "ticks" }).catch(() => undefined);
      for (const symbol of want) await this.pub!.request({ ticks: symbol, subscribe: 1 });
    } catch (e) {
      this.set({ note: e instanceof Error ? e.message : "Could not load the market." });
    }
  }

  // Chooses the market(s) for the bot. One market, or several at once.
  chooseMarkets(list: string[]) {
    if (this.s.mode !== "idle") return;
    const known = new Set(this.s.markets.map((m) => m.symbol));
    const pick = [...new Set(list)].filter((x) => known.has(x));
    if (!pick.length) return;
    const primary = pick.includes(this.s.symbol) ? this.s.symbol : pick[0];
    const changed = primary !== this.s.symbol;
    this.set({ botMarkets: pick, symbol: primary, ...(changed ? { digits: [], quotes: [], last: null, watch: newWatch() } : {}) });
    this.save();
    if (changed) void this.syncFeeds(false);
  }
  selectSymbol(symbol: string) {
    this.chooseMarkets([symbol]);
  }

  private onTick(m: Msg) {
    const t = m.tick as { symbol: string; quote: number; pip_size: number; epoch: number } | undefined;
    const feed = t && this.s.feeds[t.symbol];
    if (!t || !feed) return;
    const d = lastDigit(t.quote, t.pip_size);
    const next: Feed = { digits: [...feed.digits, d].slice(-KEEP), quotes: [...feed.quotes, t.quote].slice(-120) };
    this.lastTickAt = t.epoch;
    this.set({
      feeds: { ...this.s.feeds, [t.symbol]: next },
      ...(t.symbol === this.s.symbol ? { digits: next.digits, quotes: next.quotes, last: d, decimals: t.pip_size } : {}),
    });
    this.thinkLane(t.symbol, t.epoch);
  }

  async scan() {
    if (this.dead || !this.pub?.isOpen || this.s.scanning) return;
    this.set({ scanning: true });
    const next: Record<string, number[]> = { ...this.s.scan };
    for (const mk of this.s.markets) {
      try {
        next[mk.symbol] = (await this.history(mk.symbol)).digits;
      } catch {
        // one market failing leaves its old numbers in place
      }
    }
    this.set({ scan: next, scanAt: Date.now(), scanning: false });
    this.alertReady();
  }

  // Tells the owner when a market fits the chosen strategy (at most once every
  // 30 minutes for the same strategy and market), while no bot is running.
  // Only where the host remembers it (a browser), so a reload does not tell you again.
  private alertReady() {
    if (this.s.mode !== "idle" || !this.s.account || !this.host.alertedAt || !this.host.markAlerted) return;
    if (!library(this.s.custom, this.hidden()).some((x) => x.id === this.s.strategyId)) return; // nothing chosen, nothing to watch for
    const st = this.strategy();
    for (const m of this.s.markets) {
      const digits = m.symbol === this.s.symbol && this.s.digits.length ? this.s.digits : this.s.scan[m.symbol];
      if (!digits || !evaluate(st, digits, [], this.lib()).ready) continue;
      const key = `${st.id}:${m.symbol}`;
      if (Date.now() - this.host.alertedAt(key) < 30 * 60_000) continue;
      this.host.markAlerted(key);
      this.tell(`ready:${key}`, `${st.name} fits ${m.name}`, "All the rules hold right now. Open Trading to start the bot.", false, "signal");
      break;
    }
  }

  // ---- the account (needs your Deriv token, which stays on the server)
  private connectTrade(kind: Kind) {
    this.trade?.stop();
    this.set({ kind, account: null, linkTrade: "connecting" });
    const sock = new DerivSocket({
      address: async () => {
        const a = await this.host.tradeAddress(kind);
        this.set({ account: { id: a.accountId, currency: a.currency, balance: a.balance } });
        return a.url;
      },
      onWake: this.host.onWake,
      quietMs: 60000,
      onLink: (l, note) => this.set({ linkTrade: l, note: note && l !== "open" ? note : this.s.linkPublic === "open" && l === "open" ? "" : this.s.note }),
      onOpen: () => void this.afterTradeOpen(sock),
    });
    sock.on("balance", (m) => {
      const b = m.balance as { balance: number; currency: string } | undefined;
      if (b && this.s.account) this.set({ account: { ...this.s.account, balance: num(b.balance), currency: b.currency } });
    });
    sock.on("proposal_open_contract", (m) => this.onContract(m));
    this.trade = sock;
    sock.start();
  }

  private async afterTradeOpen(sock: DerivSocket) {
    try {
      await sock.request({ balance: 1, subscribe: 1 });
      await sock.request({ proposal_open_contract: 1, subscribe: 1 });
    } catch (e) {
      this.log("warn", `Could not follow your account: ${e instanceof Error ? e.message : ""}`);
    }
    // A line that dropped in the middle of a trade: ask about it again.
    for (const id of this.open.keys()) void sock.request({ proposal_open_contract: 1, contract_id: id }).catch(() => undefined);
  }

  // Demo and real. The screen asks "are you sure" before it calls this for real.
  switchKind(kind: Kind) {
    if (kind === this.s.kind) return;
    if (this.s.mode !== "idle" || this.open.size) {
      this.log("warn", "Stop the bot and wait for open trades to finish before switching account.");
      return;
    }
    if (!this.setup[kind]) {
      this.set({ kind, account: null, linkTrade: "off", note: `The ${kind} Deriv token is not set up yet.` });
      this.trade?.stop();
      return;
    }
    this.connectTrade(kind);
    this.log("info", `Switched to your ${kind === "real" ? "REAL" : "demo"} account.`);
  }

  // ---- strategy and risk choices
  selectStrategy(id: string) {
    if (this.s.mode !== "idle" || !library(this.s.custom, this.hidden()).some((x) => x.id === id)) return;
    this.set({ strategyId: id, strategyIds: [id], watch: newWatch() });
    this.save();
  }
  // Several strategies at once: add one, or take one out (at least one stays).
  toggleStrategy(id: string) {
    if (this.s.mode !== "idle" || !library(this.s.custom, this.hidden()).some((x) => x.id === id)) return;
    const have = this.s.strategyIds.length ? this.s.strategyIds : this.s.strategyId ? [this.s.strategyId] : [];
    const next = have.includes(id) ? have.filter((x) => x !== id) : [...have, id];
    if (!next.length) return;
    this.set({ strategyIds: next, strategyId: next[0], watch: newWatch() });
    this.save();
  }
  resetOverride(id: string) {
    if (this.s.mode !== "idle") return;
    const { [id]: _gone, ...rest } = this.s.overrides;
    void _gone;
    this.set({ overrides: rest });
    this.save();
  }
  override(id: string, o: Override) {
    if (this.s.mode !== "idle") return;
    this.set({ overrides: { ...this.s.overrides, [id]: { ...this.s.overrides[id], ...o } } });
    this.save();
  }
  setRisk(p: Partial<Risk>) {
    this.set({ risk: { ...this.s.risk, ...p } });
    this.save();
  }
  strategy = () => effective(this.s.strategyId, this.s.overrides, this.s.custom);

  // Add a strategy of your own, or save changes to one.
  saveCustom(c: Custom) {
    if (this.s.mode !== "idle") return;
    const has = this.s.custom.some((x) => x.id === c.id);
    this.set({ custom: has ? this.s.custom.map((x) => (x.id === c.id ? c : x)) : [...this.s.custom, c], strategyId: c.id, strategyIds: [c.id], watch: newWatch() });
    this.save();
  }
  // Built-in strategies that are out of sight: in the bin, or gone for good.
  private hidden = () => [...this.s.deleted, ...this.s.purged];

  // Any strategy can go, built-in or yours, down to none. It goes to the bin
  // first, where it can be restored or deleted for good.
  deleteStrategy(id: string) {
    if (this.s.mode !== "idle") return;
    const mine = this.s.custom.find((x) => x.id === id);
    const custom = this.s.custom.filter((x) => x.id !== id);
    const trash = mine ? [...this.s.trash, mine] : this.s.trash;
    const deleted = mine || this.hidden().includes(id) ? this.s.deleted : [...this.s.deleted, id];
    const left = library(custom, [...deleted, ...this.s.purged]);
    const ids = this.s.strategyIds.filter((x) => x !== id);
    const newId = this.s.strategyId === id ? (ids[0] ?? left[0]?.id ?? "") : this.s.strategyId;
    this.set({ custom, trash, deleted, strategyId: newId, strategyIds: ids.length ? ids : newId ? [newId] : [], watch: newWatch() });
    this.save();
  }
  // Takes one strategy out of the bin.
  restoreStrategy(id: string) {
    if (this.s.mode !== "idle") return;
    const back = this.s.trash.find((x) => x.id === id);
    const custom = back ? [...this.s.custom, back] : this.s.custom;
    const trash = this.s.trash.filter((x) => x.id !== id);
    const deleted = this.s.deleted.filter((x) => x !== id);
    this.set({ custom, trash, deleted, strategyId: this.s.strategyId || id });
    this.save();
  }
  // Deletes a strategy in the bin for good.
  purgeStrategy(id: string) {
    if (this.s.mode !== "idle") return;
    const wasBuiltIn = this.s.deleted.includes(id);
    this.set({
      trash: this.s.trash.filter((x) => x.id !== id),
      deleted: this.s.deleted.filter((x) => x !== id),
      purged: wasBuiltIn ? [...this.s.purged, id] : this.s.purged,
    });
    this.save();
  }
  // Deletes everything in the bin for good.
  purgeAll() {
    if (this.s.mode !== "idle") return;
    this.set({ trash: [], deleted: [], purged: [...new Set([...this.s.purged, ...this.s.deleted])] });
    this.save();
  }
  restoreAll() {
    if (this.s.mode !== "idle") return;
    const custom = [...this.s.custom, ...this.s.trash];
    const left = library(custom, this.s.purged);
    this.set({ custom, trash: [], deleted: [], strategyId: this.s.strategyId || (left[0]?.id ?? "") });
    this.save();
  }
  // A copy of a strategy the owner can change however they like. Returns its id.
  copyToCustom(id: string): string | null {
    if (this.s.mode !== "idle") return null;
    const from = effective(id, this.s.overrides, this.s.custom);
    const copy = toCustom(from, `mine-${Date.now().toString(36)}`);
    this.set({ custom: [...this.s.custom, copy], strategyId: copy.id, strategyIds: [copy.id] });
    this.save();
    return copy.id;
  }

  // ---- buying
  private roomForCall() {
    const now = Date.now();
    this.calls = this.calls.filter((t) => now - t < 60000);
    return this.calls.length < CALL_LIMIT;
  }

  private async buy(spec: ContractSpec, stake: number, by: "bot" | "you", symbol: string = this.s.symbol, laneKey?: string, strategy?: string) {
    const sock = this.trade;
    const account = this.s.account;
    if (!sock?.isOpen || !account) throw new DerivError("Your Deriv account is not connected right now.");
    if (stake > account.balance) throw new DerivError("The stake is more than your balance.");
    if (!this.roomForCall()) throw new DerivError("Slowing down to stay inside Deriv's request limit.", "Slow");
    this.calls.push(Date.now(), Date.now());
    const p = await sock.request({
      proposal: 1, amount: stake, basis: "stake", contract_type: spec.type, currency: account.currency,
      duration: spec.ticks, duration_unit: "t", underlying_symbol: symbol,
      ...(spec.barrier !== undefined ? { barrier: String(spec.barrier) } : {}),
    });
    const prop = p.proposal as { id: string; ask_price: number; payout: number } | undefined;
    if (!prop) throw new DerivError("Deriv gave no price.");
    if (prop.ask_price > stake + 0.011) throw new DerivError(`Deriv asked ${prop.ask_price} for a ${stake} stake, so nothing was bought.`);
    // Buy by proposal id, with a ceiling price, and never send it twice.
    const b = (await sock.request({ buy: prop.id, price: prop.ask_price })).buy as { contract_id: number; buy_price: number; payout: number; balance_after: number };
    this.open.set(b.contract_id, {
      stake: num(b.buy_price), by, symbol, lane: laneKey, at: Date.now(),
      watchdog: setTimeout(() => this.unsettled(b.contract_id), (spec.ticks * 2 + 40) * 1000),
    });
    const row: Trade = {
      id: b.contract_id, at: Date.now(), symbol, type: spec.type, barrier: spec.barrier, ticks: spec.ticks,
      stake: num(b.buy_price), payout: num(b.payout), profit: null, by, kind: this.s.kind, ...(strategy ? { strategy: strategy.slice(0, 60) } : {}),
    };
    this.set({ trades: [row, ...this.s.trades].slice(0, MAX_TRADES), account: { ...account, balance: num(b.balance_after) } });
    this.save();
    return row;
  }

  private label(t: { type: string; barrier?: number }) {
    const w: Record<string, string> = { DIGITOVER: "Over", DIGITUNDER: "Under", DIGITEVEN: "Even", DIGITODD: "Odd", DIGITMATCH: "Matches", DIGITDIFF: "Differs", CALL: "Rise", PUT: "Fall" };
    return `${w[t.type] ?? t.type}${t.barrier !== undefined ? ` ${t.barrier}` : ""}`;
  }

  async manualBuy(spec: ContractSpec, stake: number) {
    if (this.s.manualBusy || this.s.inFlight) return;
    this.set({ manualBusy: true });
    try {
      const row = await this.buy(spec, round2(stake), "you");
      this.log("info", `You bought ${this.label(row)} for ${row.stake.toFixed(2)}.`);
    } catch (e) {
      this.log("warn", e instanceof Error ? e.message : "The trade did not go through.");
    } finally {
      this.set({ manualBusy: false });
    }
  }

  // ---- results
  private onContract(m: Msg) {
    const c = m.proposal_open_contract as
      | { contract_id: number; is_sold?: number; status?: string; profit?: string | number; entry_spot?: string | null; exit_spot?: string | null; sell_price?: string | number; payout?: string | number }
      | undefined;
    if (!c || !this.open.has(c.contract_id)) return;
    const finished = c.is_sold === 1 || c.status === "won" || c.status === "lost";
    if (!finished) return;
    const mine = this.open.get(c.contract_id)!;
    clearTimeout(mine.watchdog);
    this.open.delete(c.contract_id);
    // Deriv sometimes closes a contract before it fills in `profit`: then it is what came back minus the stake.
    const hasProfit = c.profit !== undefined && c.profit !== null && c.profit !== "";
    const profit = round2(hasProfit ? num(c.profit) : c.status === "lost" ? -mine.stake : num(c.sell_price ?? c.payout) - mine.stake);
    const trades = this.s.trades.map((t) =>
      t.id === c.contract_id ? { ...t, profit, entry: c.entry_spot ?? undefined, exit: c.exit_spot ?? undefined } : t
    );
    this.set({ trades });
    const t = trades.find((x) => x.id === c.contract_id);
    const wl = this.s.lanes.find((l) => l.key === mine.lane);
    const wh = wl ? this.laneLabel(wl) : "";
    this.log(profit > 0 ? "win" : "loss", `${t ? this.label(t) : "Trade"}${wh ? ` on ${wh}` : ""} ${profit > 0 ? "won" : "lost"} ${profit > 0 ? "+" : ""}${profit.toFixed(2)}.`);
    const lane = mine.by === "bot" ? this.s.lanes.find((l) => l.key === mine.lane) : undefined;
    if (!lane) return;
    const rule = this.s.runRisk ?? this.s.risk;
    const session = afterTrade(lane.session, rule, mine.stake, profit);
    const chain = this.chainStep(lane, session, rule);
    if (this.shared()) {
      // One stake plan and one recovery for the whole run: every market carries the same session.
      this.setLanes(this.s.lanes.map((l) => ({ ...l, session, ...chain, ...(l.key === lane.key ? { inFlight: false, recovering: isRecovering(session, rule) && lane.recovering } : {}) })));
    } else {
      this.patchLane(lane.key, { session, inFlight: false, recovering: isRecovering(session, rule) && lane.recovering, ...chain });
    }
    {
      // Told only now, after this trade is counted, so the run total in the notice is right.
      const all = this.total(this.s.lanes);
      const run = { pnl: all.pnl, trades: all.trades, wins: all.wins, losses: all.losses };
      this.tell(`settled:${c.contract_id}`, `${profit > 0 ? "Won" : "Lost"} ${profit > 0 ? "+" : ""}${profit.toFixed(2)}`, `${t ? this.label(t) : "Trade"} on ${this.nameOf(mine.symbol)}, stake ${mine.stake.toFixed(2)}`, false, profit > 0 ? "win" : "loss", {
        run,
        detail: { label: t ? this.label(t) : undefined, market: this.nameOf(mine.symbol), stake: mine.stake, exit: t?.exit ? String(t.exit) : undefined, entry: t?.entry ? String(t.entry) : undefined, digits: (this.s.feeds[mine.symbol]?.digits ?? []).slice(-3).join(" - ") || undefined, balance: this.s.account?.balance, lossStreak: session.lossStreak, maxLossStreak: rule.maxLossStreak > 0 ? rule.maxLossStreak : undefined, goal: rule.takeProfit > 0 ? rule.takeProfit : undefined, account: this.s.kind },
      });
    }
    if (rule.panicPct && this.startBalance > 0 && (this.s.account?.balance ?? this.startBalance) <= this.startBalance * (1 - rule.panicPct / 100)) {
      return this.stopBot(`Panic stop: the balance fell ${rule.panicPct}% below where it started.`, true);
    }
    // Chase: a market that just lost rests for a while.
    if ((rule.style ?? "flow") === "chase" && profit <= 0) this.patchLane(lane.key, { rest: Math.max(1, rule.chaseRest ?? 20) });
    // Hit and run: once this market's run is in profit, get out and wait for the next entry.
    if ((rule.style ?? "flow") === "hitrun" && lane.armed && session.pnl > lane.cycleStart) {
      this.patchLane(lane.key, { armed: false, recovering: false, watch: newWatch(), sig: true });
      this.log("win", `In profit${this.laneLabel(lane) ? ` on ${this.laneLabel(lane)}` : ""}: out of the market. Waiting for the next entry.`);
    }
    // The profit, loss and runs limits cover every market together.
    const why = limitReason(this.total(this.s.lanes), rule);
    if (why) return this.stopBot(why, true);
    const laneWhy = laneReason(session, rule, this.s.account?.balance ?? 0);
    if (laneWhy) {
      this.patchLane(lane.key, { stopped: laneWhy });
      this.log("warn", `${this.laneLabel(lane) || this.nameOf(lane.symbol)} stopped: ${laneWhy}`);
      if (this.s.lanes.every((l) => l.stopped)) this.stopBot(laneWhy, true);
    }
  }

  // Recovery with other strategies: which strategy this market trades next.
  private chainStep(lane: Lane, session: Session, rule: Risk): Partial<Lane> {
    const ids = rule.chainOn ? (rule.chainIds ?? []).filter((id) => id) : [];
    if (!ids.length) return lane.chainIdx >= 0 ? { chainIdx: -1, watch: newWatch(), pool: {} } : {};
    if (rule.chainMode !== "steps") {
      // Any of the chosen strategies: the first one to show an entry is the one traded. No order.
      if (lane.chainIdx >= 0 && session.pnl >= lane.chainBase) {
        this.log("win", `Losses won back${this.laneLabel(lane) ? ` on ${this.laneLabel(lane)}` : ""}: back to the main strategy.`);
        this.tell(`chain:${lane.key}`, "Back to the main strategy", "The losses are won back, so the bot returned to its first strategy.", false, "win");
        return { chainIdx: -1, watch: newWatch(), armed: false, pool: {} };
      }
      if (lane.chainIdx < 0 && session.lossStreak >= Math.max(1, rule.chainAfter ?? 1)) {
        const names = ids.map((id) => chainStrategy(id, this.s.overrides, this.s.custom).name).join(", ");
        this.log("warn", `${session.lossStreak} loss${session.lossStreak > 1 ? "es" : ""} in a row: recovering with whichever of these shows an entry first: ${names}.`);
        this.tell(`chain:${lane.key}`, "Recovery on", `${session.lossStreak} losses in a row. The bot trades whichever recovery strategy shows an entry first (${names}) until the losses are won back.`, false, "warn");
        return { chainIdx: 0, chainBase: session.streakStart, watch: newWatch(), armed: false, pool: {} };
      }
      return {};
    }
    const after = Math.max(1, rule.chainAfter ?? 1);
    if (lane.chainIdx >= 0 && session.pnl >= lane.chainBase) {
      this.log("win", `Losses won back${this.laneLabel(lane) ? ` on ${this.laneLabel(lane)}` : ""}: back to the main strategy.`);
      this.tell(`chain:${lane.key}`, "Back to the main strategy", "The losses are won back, so the bot returned to its first strategy.", false, "win");
      return { chainIdx: -1, watch: newWatch(), armed: false, pool: {} };
    }
    if (session.lossStreak >= after) {
      const want = Math.min(ids.length - 1, Math.max(0, Math.floor(session.lossStreak / after) - 1));
      const idx = Math.max(lane.chainIdx, want);
      if (idx !== lane.chainIdx) {
        const to = chainStrategy(ids[idx], this.s.overrides, this.s.custom);
        this.log("warn", `${session.lossStreak} loss${session.lossStreak > 1 ? "es" : ""} in a row: recovering with ${to.name}.`);
        this.tell(`chain:${lane.key}`, "Recovery strategy on", `${session.lossStreak} losses in a row, so the bot is trading ${to.name} until the losses are won back.`, false, "warn");
        return { chainIdx: idx, chainBase: lane.chainIdx < 0 ? session.streakStart : lane.chainBase, watch: newWatch(), armed: false };
      }
    }
    return {};
  }
  // The strategy a market is trading right now.
  private lib = () => makeLib(this.s.overrides, this.s.custom);
  private laneStrategy(lane: Lane) {
    const r = this.s.runRisk ?? this.s.risk;
    const id = lane.chainIdx >= 0 ? (r.chainMode !== "steps" ? r.chainIds?.[0] : r.chainIds?.[lane.chainIdx]) : undefined;
    return id ? chainStrategy(id, this.s.overrides, this.s.custom) : effective(lane.sid || this.s.strategyId, this.s.overrides, this.s.custom);
  }

  // A trade nobody has heard back about: ask Deriv once, then stop and say so.
  private async unsettled(id: number) {
    if (!this.open.has(id) || !this.trade) return;
    try {
      await this.trade.request({ proposal_open_contract: 1, contract_id: id });
      await new Promise((r) => setTimeout(r, 1500));
    } catch {
      // handled below
    }
    const mine = this.open.get(id);
    if (!mine) return;
    this.open.delete(id);
    if (mine.by === "bot") this.patchLane(mine.lane ?? "", { inFlight: false });
    this.log("warn", `Not sure how trade ${id} ended. Check Deriv before trusting these numbers.`);
    if (this.s.mode !== "idle") this.stopBot("A trade's result never arrived, so the bot stopped to be safe.", true);
  }

  // ---- the bot
  private nameOf = (symbol: string) => this.s.markets.find((x) => x.symbol === symbol)?.name ?? symbol;
  private marketName = () => this.nameOf(this.s.symbol);

  // One lane for every strategy chosen and every market it trades.
  private laneSpecs(): { sid: string; symbol: string }[] {
    const known = new Set(this.s.markets.map((m) => m.symbol));
    const valid = new Set(library(this.s.custom, this.hidden()).map((x) => x.id));
    const ids = (this.s.strategyIds.length ? this.s.strategyIds : [this.s.strategyId]).filter((id) => valid.has(id));
    const out: { sid: string; symbol: string }[] = [];
    for (const sid of ids) {
      const st = effective(sid, this.s.overrides, this.s.custom);
      const own = st.kind === "custom" ? st.markets.filter((x) => known.has(x)) : [];
      for (const symbol of own.length ? own : this.s.botMarkets.filter((x) => known.has(x))) if (!out.some((o) => o.sid === sid && o.symbol === symbol)) out.push({ sid, symbol });
    }
    return out;
  }
  // The markets the bot will trade: the strategy's own list, or the ones chosen on screen.
  private botSymbols(): string[] {
    const st = this.strategy();
    const known = new Set(this.s.markets.map((m) => m.symbol));
    const own = st.kind === "custom" ? st.markets.filter((x) => known.has(x)) : [];
    return own.length ? own : this.s.botMarkets.filter((x) => known.has(x));
  }

  // Recomputes the totals from the markets' own numbers.
  private setLanes(lanes: Lane[], more: Partial<Snapshot> = {}) {
    this.set({
      lanes,
      mode: this.s.mode === "idle" ? "idle" : lanes.some((l) => l.armed) ? "trading" : "waiting",
      session: lanes.length ? this.total(lanes) : this.s.session,
      inFlight: lanes.some((l) => l.inFlight),
      recovering: lanes.some((l) => l.recovering),
      watch: lanes[0]?.watch ?? this.s.watch,
      ...more,
    });
  }
  // Several markets share one session unless the trader chose one per market.
  private shared() {
    return this.s.lanes.length > 1 && (this.s.runRisk ?? this.s.risk).scope === "run";
  }
  private total(lanes: Lane[]): Session {
    const t = totalOf((this.shared() && lanes.length > 1 ? lanes.slice(0, 1) : lanes).map((l) => l.session));
    this.peak = Math.max(this.peak, t.pnl);
    return { ...t, peak: this.peak };
  }
  private patchLane(key: string, patch: Partial<Lane>) {
    this.setLanes(this.s.lanes.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  // What tells the lanes apart on screen: the strategy, the market, or both. Empty when there is one lane.
  private laneLabel(lane: Lane): string {
    const lanes = this.s.lanes;
    const manyS = new Set(lanes.map((l) => l.sid)).size > 1;
    const manyM = new Set(lanes.map((l) => l.symbol)).size > 1;
    const sName = manyS ? effective(lane.sid, this.s.overrides, this.s.custom).name : "";
    const mName = manyM ? this.nameOf(lane.symbol) : "";
    return [sName, mName].filter(Boolean).join(" on ");
  }

  async startBot(): Promise<string | null> {
    if (this.s.mode !== "idle") return null;
    if (!this.trade?.isOpen || !this.s.account) return "Your Deriv account is not connected yet.";
    const todo = this.laneSpecs();
    if (!todo.length) return "Choose or create a strategy first.";
    const problem = riskProblem(this.s.risk, this.s.account.balance);
    if (problem) return problem;
    const symbols = [...new Set(todo.map((x) => x.symbol))];
    if (!symbols.length) return "Choose a market first.";
    this.extraFeeds = symbols;
    await this.syncFeeds(false);
    if (this.s.mode !== "idle") return null;
    if (symbols.some((x) => (this.s.feeds[x]?.digits.length ?? 0) < 100)) {
      this.extraFeeds = [];
      return "Wait for the market numbers to load.";
    }
    this.prevChecks = {};
    const run = resolveRisk(this.s.risk, this.s.account.balance);
    const lanes: Lane[] = todo.map(({ sid, symbol }) => ({
      key: `${sid}|${symbol}`, sid, symbol, name: this.nameOf(symbol), armed: false, recovering: false, inFlight: false,
      watch: newWatch(), session: newSession(run), stopped: null, lastActed: 0, ok: false, met: 0, of: 1,
      sig: false, cycleStart: 0, since: 9999, chainIdx: -1, chainBase: 0, pool: {}, burst: 0, rest: 0, drought: 0,
    }));
    this.peak = 0;
    this.startBalance = this.s.account.balance;
    this.set({ mode: "waiting", runRisk: run, changes: [], paused: false });
    this.setLanes(lanes);
    const sids = [...new Set(todo.map((x) => x.sid))];
    const what = sids.length > 1 ? `${sids.length} strategies` : this.strategy().name;
    this.log("info", `Bot started on ${symbols.length > 1 ? `${symbols.length} markets` : this.marketName()} with ${what} (${this.s.kind === "real" ? "REAL money" : "demo"}).`);
    void this.keepAwake();
    for (const symbol of symbols) this.thinkLane(symbol, this.lastTickAt);
    return null;
  }

  stopBot(why: string, tell: boolean) {
    if (this.s.mode === "idle") return;
    const s = this.s.session;
    this.set({ mode: "idle" });
    this.setLanes(this.s.lanes.map((l) => ({ ...l, armed: false, recovering: false, watch: newWatch() })));
    this.log("info", `Bot stopped. ${why}`);
    void this.wake?.release();
    this.wake = null;
    if (tell && s) {
      const text = `${why} ${s.wins} won, ${s.losses} lost, ${s.pnl >= 0 ? "+" : ""}${s.pnl.toFixed(2)}.`;
      const t = this.total(this.s.lanes);
      this.tell("stopped", `Trading bot stopped (${this.s.kind})`, text, true, why.startsWith("Take profit") ? "target" : "stop", {
        run: { pnl: t.pnl, trades: t.trades, wins: t.wins, losses: t.losses },
        detail: { balance: this.s.account?.balance, account: this.s.kind },
      });
    }
    this.onStopped?.(why, s, this.s.kind);
    // Only the market on screen stays live now.
    this.extraFeeds = [];
    if (!this.dead) void this.syncFeeds(false);
  }

  // A notice (phone and laptop in the browser; Telegram too in the cloud). The
  // same notice at most once a minute. `email` also sends an email.
  private told = new Map<string, number>();
  private tell(key: string, title: string, body: string, email = false, kind: Notice["kind"] = "info", extra: { run?: Notice["run"]; detail?: Notice["detail"] } = {}) {
    if (Date.now() - (this.told.get(key) ?? 0) < 60_000) return;
    this.told.set(key, Date.now());
    this.host.tell({ key, title, body, email, kind, ...(extra.run ? { run: extra.run } : {}), ...(extra.detail ? { detail: extra.detail } : {}) });
  }

  private async keepAwake() {
    this.wake = (await this.host.keepAwake?.()) ?? null;
  }

  // Which rules held on the last tick of each market, to notice when one flips.
  private prevChecks: Record<string, Record<string, { ok: boolean; value: string }>> = {};

  private noteChanges(key: string, checks: { label: string; ok: boolean; value: string }[]) {
    const now: Record<string, { ok: boolean; value: string }> = {};
    for (const c of checks) now[c.label] = { ok: c.ok, value: c.value };
    const before = this.prevChecks[key];
    this.prevChecks[key] = now;
    if (!before) return;
    const wlane = this.s.lanes.find((l) => l.key === key);
    const where = wlane && this.laneLabel(wlane) ? `${this.laneLabel(wlane)}: ` : "";
    const lines: Line[] = [];
    for (const c of checks) {
      const was = before[c.label];
      if (was && was.ok !== c.ok) {
        lines.push({ at: Date.now(), tone: c.ok ? "win" : "warn", text: `${where}${c.label}: ${c.ok ? "holds again" : "no longer holds"} (${was.value} → ${c.value})` });
      }
    }
    if (!lines.length) return;
    this.set({ changes: [...lines, ...this.s.changes].slice(0, 60) });
    const lane = wlane;
    if (lane?.armed && lines.some((l) => l.tone === "warn")) {
      this.tell(`changed:${key}`, "A rule changed while the bot is in the market", lines.find((l) => l.tone === "warn")!.text, false, "warn");
    }
  }

  // Holds the bot still, or lets it go on. It stays on, and keeps watching.
  pause() {
    if (this.s.mode === "idle" || this.s.paused) return;
    this.set({ paused: true });
    this.log("info", "Paused. The bot watches but places no trades.");
  }
  resume() {
    if (this.s.mode === "idle" || !this.s.paused) return;
    this.set({ paused: false });
    this.log("info", "Resumed.");
  }

  // Looks at one market on each of its ticks, and trades when the rules say so.
  private thinkLane(symbol: string, epoch: number) {
    for (const l of this.s.lanes.filter((x) => x.symbol === symbol)) this.thinkOne(l.key, epoch);
  }
  private thinkOne(key: string, epoch: number) {
    if (this.s.mode === "idle") return;
    const lane = this.s.lanes.find((l) => l.key === key);
    const symbol = lane?.symbol ?? "";
    const feed = this.s.feeds[symbol];
    if (!lane || !feed || lane.stopped) return;
    const st = this.laneStrategy(lane);
    const ev = evaluate(st, feed.digits, feed.quotes, this.lib());
    this.noteChanges(key, ev.checks);
    const rule = this.s.runRisk ?? this.s.risk;
    const style = rule.style ?? "flow";
    const seen = { ok: ev.ready, met: ev.met, of: ev.of, since: lane.inFlight ? 0 : lane.since + 1, rest: Math.max(0, lane.rest - 1), drought: ev.ready ? lane.drought : lane.drought + 1 };
    // With one shared plan only one trade is open at a time, so every stake knows the result before it.
    if (lane.inFlight || lane.lastActed === epoch || (this.shared() && this.s.lanes.some((l) => l.inFlight))) return this.patchLane(key, seen);
    // Outside the trading hours, or paused: watch, but place nothing new.
    if (this.s.paused) return this.patchLane(key, seen);
    const recovering = isRecovering(lane.session, rule);
    const name = this.laneLabel(lane) || this.nameOf(symbol);
    const where = this.laneLabel(lane) ? ` on ${this.laneLabel(lane)}` : "";
    const gap = style === "pulse" ? Math.max(rule.cooldown ?? 0, (rule.pulseEvery ?? 5) - 1) : (rule.cooldown ?? 0);
    const hourAgo = Date.now() - 3_600_000;
    const hourFull = (rule.perHour ?? 0) > 0 && this.s.trades.filter((t) => t.by === "bot" && t.at > hourAgo).length >= (rule.perHour ?? 0);
    const waited = seen.since > gap && !hourFull && !((style === "burst" || style === "chase") && lane.rest > 0); // N ticks of rest means the (N+1)th tick may trade

    // Recovery with "any of them": every chosen strategy watches the market; the first to show an entry trades.
    if (lane.chainIdx >= 0 && style !== "watch" && rule.chainMode !== "steps" && rule.chainOn && (rule.chainIds ?? []).length) {
      const pool = { ...lane.pool };
      let pick: string | null = null;
      for (const id of rule.chainIds ?? []) {
        if (!id) continue;
        const cs = chainStrategy(id, this.s.overrides, this.s.custom);
        const cev = evaluate(cs, feed.digits, feed.quotes, this.lib());
        const sig = decide(cs, cev, pool[id]?.watch ?? newWatch(), feed.digits, false, false);
        const always = id.startsWith("rec:");
        if (!pick && sig.fire && (always || !pool[id]?.sig)) pick = id;
        pool[id] = { watch: sig.watch, sig: sig.fire };
      }
      this.patchLane(key, { ...seen, pool, armed: false, recovering });
      if (pick && waited) {
        this.log("info", `Recovery entry${where}: ${chainStrategy(pick, this.s.overrides, this.s.custom).name}. One trade.`);
        void this.botTrade(key, epoch, pick);
      }
      return;
    }

    // Sniper and watch: act once each time the signal shows up, not on every tick.
    if (style === "sniper" || style === "watch" || style === "hunter") {
      const sig = decide(st, ev, lane.watch, feed.digits, false, false);
      // The hunter only strikes when the signal returns after a long drought.
      const edge = sig.fire && !lane.sig && (style !== "hunter" || lane.drought >= (rule.huntWait ?? 30));
      const owed = recovering && waited; // a run of losses is finished first, like in flow
      this.patchLane(key, { ...seen, watch: sig.watch, armed: false, recovering, sig: sig.fire, ...(sig.fire && edge ? { drought: 0 } : {}) });
      if (style === "watch") {
        if (edge) {
          this.log("info", `Signal found${where}: every rule holds. (Watch only, so nothing is traded.)`);
          this.tell(`signal:${key}`, `Signal on ${name}`, `${st.name}`, false, "signal");
        }
        return;
      }
      if ((edge && waited) || owed) {
        this.log("info", owed && !edge ? `Recovering${where}: one more trade.` : `Signal found${where}. One trade.`);
        void this.botTrade(key, epoch);
      }
      return;
    }

    // Hit and run, just after getting out: the signal must go away and come back before it goes in again.
    if (style === "hitrun" && !lane.armed && lane.sig) {
      const probe = decide(st, ev, lane.watch, feed.digits, false, false).fire;
      this.patchLane(key, { ...seen, sig: probe });
      if (probe) return;
    }
    // Flow and hit and run: enter, then keep trading while the rules hold.
    const d = decide(st, ev, lane.watch, feed.digits, lane.armed, recovering);
    this.patchLane(key, { ...seen, watch: d.watch, armed: d.armed, recovering: d.recovering, ...(d.started ? { cycleStart: lane.session.pnl } : {}) });
    if (d.recovering && !lane.recovering) {
      this.log("warn", `The rules no longer hold${where}, but the bot is behind, so it keeps trading until it is back to even, then leaves.`);
    }
    if (d.lost && lane.armed) {
      this.log("info", lane.recovering ? `Back to even${where}. The rules no longer hold, so the bot left the market.` : `The rules no longer hold${where}, so the bot left the market and is waiting again.`);
      this.tell(`left:${key}`, "The bot left the market", `${name}: waiting for the rules to hold again`, false, "leave");
    }
    if (d.started) {
      this.log("info", `Entry found${where}: every rule holds. ${style === "hitrun" ? "Trading until it is in profit, then out." : "Trading, and it keeps going until a rule breaks or a stop limit is reached."}`);
      this.tell(`entered:${key}`, `Signal found on ${this.nameOf(symbol)}`, `${st.name}`, false, "enter", {
        detail: { market: this.nameOf(symbol), digits: feed ? feed.digits.slice(-3).join(" - ") : undefined, label: st.name, account: this.s.kind },
      });
    }
    if (d.fire && waited) {
      if (style === "burst") {
        const n = Math.max(1, rule.burstN ?? 3);
        this.patchLane(key, lane.burst + 1 >= n ? { burst: 0, rest: Math.max(1, rule.burstRest ?? 10) } : { burst: lane.burst + 1 });
      }
      void this.botTrade(key, epoch);
    }
  }

  // The opposite contract, when "trade the opposite" is on.
  private mirrored(spec: ContractSpec, rule: Risk): ContractSpec {
    if (!rule.mirror) return spec;
    const b = spec.barrier;
    switch (spec.type) {
      case "DIGITOVER": return b !== undefined && b <= 8 ? { ...spec, type: "DIGITUNDER", barrier: b + 1 } : spec;
      case "DIGITUNDER": return b !== undefined && b >= 1 ? { ...spec, type: "DIGITOVER", barrier: b - 1 } : spec;
      case "DIGITEVEN": return { ...spec, type: "DIGITODD" };
      case "DIGITODD": return { ...spec, type: "DIGITEVEN" };
      case "DIGITMATCH": return { ...spec, type: "DIGITDIFF" };
      case "DIGITDIFF": return { ...spec, type: "DIGITMATCH" };
      case "CALL": return { ...spec, type: "PUT" };
      case "PUT": return { ...spec, type: "CALL" };
      default: return spec;
    }
  }

  private async botTrade(key: string, epoch: number, via?: string) {
    const lane = this.s.lanes.find((l) => l.key === key);
    if (!lane || lane.stopped) return;
    const symbol = lane.symbol;
    const rule = this.s.runRisk ?? this.s.risk;
    const feed = this.s.feeds[symbol];
    const chosen = via ? chainStrategy(via, this.s.overrides, this.s.custom) : this.laneStrategy(lane);
    const base = this.mirrored(feed ? contractFor(chosen, feed.digits, feed.quotes, this.lib()) : chosen.contract, rule);
    // After a loss, some traders switch to a safer contract until the next win.
    const spec: ContractSpec =
      rule.recoveryOn && lane.session.lossStreak > 0 && rule.recoveryType
        ? { type: rule.recoveryType, barrier: rule.recoveryType === "DIGITEVEN" || rule.recoveryType === "DIGITODD" ? undefined : (rule.recoveryDigit ?? 3), ticks: base.ticks }
        : base;
    this.patchLane(key, { inFlight: true, lastActed: epoch, since: 0 });
    try {
      const row = await this.buy(spec, lane.session.nextStake, "bot", symbol, key, chosen.name);
      this.log("info", `Bot bought ${this.label(row)} for ${row.stake.toFixed(2)} on ${this.nameOf(symbol)}.`);
      this.tell(`bought:${row.id}`, `Trade placed: ${this.label(row)}`, `${this.nameOf(symbol)} · stake ${row.stake.toFixed(2)}${this.laneLabel(lane) ? ` · ${this.laneLabel(lane)}` : ""}`, false, "bought", {
        run: (() => { const t = this.total(this.s.lanes); return { pnl: t.pnl, trades: t.trades, wins: t.wins, losses: t.losses }; })(),
        detail: { balance: this.s.account?.balance, label: this.label(row), market: this.nameOf(symbol), stake: row.stake, digits: feed ? feed.digits.slice(-3).join(" - ") : undefined, step: lane.session.lossStreak > 0 && (rule.plan ?? "martingale") === "martingale" && rule.martingale > 1 ? lane.session.lossStreak + 1 : undefined, account: this.s.kind },
      });
    } catch (e) {
      this.patchLane(key, { inFlight: false });
      const slow = e instanceof DerivError && e.code === "Slow";
      this.log("warn", e instanceof Error ? e.message : "A trade did not go through.");
      // Lost line in the middle of a buy: we cannot know if it went through.
      if (e instanceof DerivError && (e.code === "Timeout" || e.code === "ConnectionLost")) {
        this.stopBot("The connection failed while buying. Check Deriv before restarting.", true);
      } else if (!slow && e instanceof DerivError && e.code && e.code !== "NotConnected") {
        this.stopBot(`Deriv refused the trade: ${e.message}`, true);
      }
    }
  }

  stats = () => digitStats(this.s.digits);
}
