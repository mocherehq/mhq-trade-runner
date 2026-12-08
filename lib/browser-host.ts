import { Fatal, type Host, type Kind, type TradeAddress } from "./host";

// The host for the trading screen: your browser, with your saved settings, MHQ's
// own address for the Deriv connection, and phone notices.

const STORE = "mhq-deriv-v1";

export function browserHost(): Host {
  return {
    cloud: false,
    load() {
      try {
        return localStorage.getItem(STORE);
      } catch {
        return null;
      }
    },
    save(text) {
      try {
        localStorage.setItem(STORE, text);
      } catch {
        // full or blocked: nothing to do
      }
    },
    async publicAddress() {
      return "wss://api.derivws.com/trading/v1/options/ws/public";
    },
    async tradeAddress(kind: Kind): Promise<TradeAddress> {
      let res: Response;
      try {
        res = await fetch("/api/trade/deriv/session", {
          method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind }),
        });
      } catch {
        throw new Error("Could not reach MHQ.");
      }
      const body = (await res.json().catch(() => ({}))) as { message?: string; url?: string; accountId?: string; currency?: string; balance?: number };
      if (!res.ok || !body.url) {
        const message = body.message ?? "Could not connect to Deriv.";
        if (res.status === 400 || res.status === 401 || res.status === 404) throw new Fatal(message);
        throw new Error(message);
      }
      return { url: body.url, accountId: body.accountId ?? "", currency: body.currency ?? "USD", balance: body.balance ?? 0 };
    },
    async rate() {
      try {
        const r = (await (await fetch("/api/trade/deriv/rate", { cache: "no-store" })).json()) as { rate?: number | null };
        return typeof r.rate === "number" ? r.rate : null;
      } catch {
        return null;
      }
    },
    tell(n) {
      // Every single trade would flood a phone; those go to Telegram in the cloud only.
      if (n.kind === "bought" || n.kind === "win" || n.kind === "loss") return;
      void fetch("/api/trade/deriv/notify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: n.title, body: n.body, email: n.email === true }),
      }).catch(() => undefined);
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState === "hidden") {
          new Notification(n.title, { body: n.body });
        }
      } catch {
        // not allowed here: the phone notice above still goes
      }
    },
    async keepAwake() {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
        return (await nav.wakeLock?.request("screen")) ?? null;
      } catch {
        return null;
      }
    },
    alertedAt(key) {
      try {
        return Number((JSON.parse(localStorage.getItem("mhq-deriv-alerts") ?? "{}") as Record<string, number>)[key] ?? 0);
      } catch {
        return 0;
      }
    },
    markAlerted(key) {
      try {
        const all = JSON.parse(localStorage.getItem("mhq-deriv-alerts") ?? "{}") as Record<string, number>;
        const keep = Object.fromEntries(Object.entries(all).filter(([, t]) => Date.now() - t < 3_600_000));
        localStorage.setItem("mhq-deriv-alerts", JSON.stringify({ ...keep, [key]: Date.now() }));
      } catch {
        // blocked storage: it may tell you twice, nothing worse
      }
    },
    onWake(fn) {
      const go = () => {
        if (document.visibilityState !== "hidden") fn();
      };
      window.addEventListener("online", go);
      document.addEventListener("visibilitychange", go);
      return () => {
        window.removeEventListener("online", go);
        document.removeEventListener("visibilitychange", go);
      };
    },
  };
}
