// What the trading engine needs from the place it runs in. The same engine runs
// in the browser (your open tab) and in the cloud (a GitHub runner); each gives
// it a host. Nothing here touches the screen.

export type Kind = "demo" | "real";
export type TradeAddress = { url: string; accountId: string; currency: string; balance: number };

export type Notice = {
  key: string; // the same key is told at most once a minute
  title: string;
  body: string;
  email?: boolean; // also by email (the big events)
  // Told with a settled trade, worked out AFTER that trade was counted, so the run total is never behind.
  run?: { pnl: number; trades: number; wins: number; losses: number };
  // What Telegram shows about this trade (all optional).
  detail?: { label?: string; market?: string; stake?: number; digits?: string; step?: number; exit?: string; entry?: string; balance?: number; lossStreak?: number; maxLossStreak?: number; goal?: number; account?: "demo" | "real" };
  kind?: "enter" | "leave" | "win" | "loss" | "bought" | "stop" | "signal" | "target" | "warn" | "info" | "journal" | "start";
};

// Thrown when trying again cannot help (a missing token, an ended login).
export class Fatal extends Error {}

export type Host = {
  cloud: boolean;
  load(): string | null;
  save(text: string): void;
  publicAddress(): Promise<string>;
  tradeAddress(kind: Kind): Promise<TradeAddress>;
  rate(): Promise<number | null>;
  tell(n: Notice): void;
  // Every journal line, for hosts that keep their own record (the cloud).
  line?(tone: "info" | "win" | "loss" | "warn", text: string): void;
  keepAwake?(): Promise<{ release: () => Promise<void> } | null>;
  alertedAt?(key: string): number;
  markAlerted?(key: string): void;
  // Wake up listeners (online, tab visible) are for browsers only.
  onWake?(fn: () => void): () => void;
};

// Nairobi time now, "HH:MM". The cloud and the browser both use Nairobi time.
export function nowNairobi(date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" }).format(date);
}

export function dayNairobi(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Africa/Nairobi" }).format(date);
}
