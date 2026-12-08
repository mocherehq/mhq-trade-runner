// A WebSocket to Deriv that looks after itself: it says hello every 25
// seconds, notices when the line has gone quiet, and reconnects with growing
// pauses. Streams are not remembered across a reconnect, so whoever opened a
// stream sets it up again in `onOpen`.

export type Link = "connecting" | "open" | "reconnecting" | "off";

export type Msg = {
  msg_type?: string;
  req_id?: number;
  error?: { code?: string; message?: string };
} & Record<string, unknown>;

import { Fatal } from "./host";
export { Fatal };

export class DerivError extends Error {
  readonly code: string;
  constructor(message: string, code = "") {
    super(message);
    this.code = code;
  }
}

type Options = {
  address: () => Promise<string>;
  quietMs: number; // silence longer than this means the line is dead
  onLink: (link: Link, note?: string) => void;
  onOpen: () => void;
  onWake?: (fn: () => void) => () => void; // browsers: back online or back on screen
};

type Waiting = { done: (m: Msg) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class DerivSocket {
  private ws: WebSocket | null = null;
  private id = 1;
  private waiting = new Map<number, Waiting>();
  private listeners = new Map<string, Set<(m: Msg) => void>>();
  private stopped = true;
  private attempt = 0;
  private lastSeen = 0;
  private pingAt = 0;
  private timers: ReturnType<typeof setInterval>[] = [];
  private retry: ReturnType<typeof setTimeout> | null = null;
  private unwake: (() => void) | null = null;
  latency = 0;

  private opt: Options;

  constructor(opt: Options) {
    this.opt = opt;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    this.unwake = this.opt.onWake?.(this.wake) ?? null;
    void this.connect();
  }

  stop() {
    this.stopped = true;
    this.unwake?.();
    this.unwake = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.clean();
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.failAll("Disconnected.");
    this.opt.onLink("off");
  }

  get isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  // Back online or back on screen: don't wait for the next retry.
  private wake = () => {
    if (this.stopped) return;
    if (!this.isOpen && this.ws?.readyState !== WebSocket.CONNECTING) {
      if (this.retry) clearTimeout(this.retry);
      this.retry = null;
      void this.connect();
    }
  };

  private clean() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  private failAll(why: string) {
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.fail(new DerivError(why, "ConnectionLost"));
    }
    this.waiting.clear();
  }

  private async connect() {
    if (this.stopped) return;
    this.opt.onLink(this.attempt === 0 ? "connecting" : "reconnecting");
    let url: string;
    try {
      url = await this.opt.address();
    } catch (e) {
      if (e instanceof Fatal) {
        this.stopped = true;
        this.opt.onLink("off", e.message);
        return;
      }
      this.lose(e instanceof Error ? e.message : "");
      return;
    }
    if (this.stopped) return;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.lastSeen = Date.now();
      this.opt.onLink("open");
      this.timers.push(
        setInterval(() => {
          this.pingAt = Date.now();
          this.raw({ ping: 1 });
        }, 25000),
        setInterval(() => {
          if (Date.now() - this.lastSeen > this.opt.quietMs) ws.close();
        }, 5000)
      );
      this.opt.onOpen();
    };
    ws.onmessage = (event) => {
      this.lastSeen = Date.now();
      let m: Msg;
      try {
        m = JSON.parse(String(event.data)) as Msg;
      } catch {
        return;
      }
      if (m.msg_type === "ping") this.latency = Date.now() - this.pingAt;
      const w = m.req_id !== undefined ? this.waiting.get(m.req_id) : undefined;
      if (w && m.req_id !== undefined) {
        this.waiting.delete(m.req_id);
        clearTimeout(w.timer);
        if (m.error) w.fail(new DerivError(m.error.message ?? "Deriv refused that.", m.error.code));
        else w.done(m);
      }
      if (m.msg_type) this.listeners.get(m.msg_type)?.forEach((fn) => fn(m));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clean();
      this.failAll("The connection dropped.");
      if (!this.stopped) this.lose("");
    };
    ws.onerror = () => ws.close();
  }

  private lose(note: string) {
    this.attempt += 1;
    this.opt.onLink("reconnecting", note);
    const wait = Math.min(1000 * 2 ** Math.min(this.attempt - 1, 4), 15000) + Math.random() * 400;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.connect();
    }, wait);
  }

  private raw(m: Record<string, unknown>) {
    if (this.isOpen) this.ws?.send(JSON.stringify(m));
  }

  // Sends one request and waits for its answer. Never retries by itself: a
  // buy that is sent twice would be bought twice.
  request(m: Record<string, unknown>, timeoutMs = 15000): Promise<Msg> {
    return new Promise((done, fail) => {
      if (!this.isOpen) return fail(new DerivError("Not connected to Deriv right now.", "NotConnected"));
      const req_id = this.id++;
      const timer = setTimeout(() => {
        this.waiting.delete(req_id);
        fail(new DerivError("Deriv did not answer in time.", "Timeout"));
      }, timeoutMs);
      this.waiting.set(req_id, { done, fail, timer });
      this.raw({ ...m, req_id });
    });
  }

  on(type: string, fn: (m: Msg) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
    return () => {
      set.delete(fn);
    };
  }
}
