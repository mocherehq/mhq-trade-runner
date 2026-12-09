import { CloudController, type CloudPlan, type CloudState } from "./lib/cloud";
import { Engine } from "./lib/engine";
import { Fatal, type Host, type Kind, type Notice } from "./lib/host";

// The cloud runner. GitHub starts it with a run number. It asks MHQ for the plan
// and the saved settings, connects to Deriv with a one-time address from MHQ
// (the Deriv login itself never leaves MHQ), trades, and reports back every
// few seconds. After about 5 and a half hours it hands over to the next runner.

export type Options = { base: string; runId: string; beatMs: number; jobMs: number; devToken?: string };

export const optionsFromEnv = (): Options => ({
  base: (process.env.MHQ_BASE ?? "https://mhqautomates.site").replace(/\/$/, ""),
  runId: process.env.RUN_ID ?? "",
  beatMs: Number(process.env.BEAT_MS ?? 15000),
  jobMs: Number(process.env.JOB_MS ?? 5.6 * 3_600_000),
  devToken: process.env.RUNNER_DEV_TOKEN,
});

let O: Options = optionsFromEnv();
let idToken = { value: "", at: 0 };
async function token(): Promise<string> {
  const BASE = O.base;
  if (O.devToken) return O.devToken; // tests only
  if (idToken.value && Date.now() - idToken.at < 240_000) return idToken.value;
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) throw new Fatal("This is not running on GitHub, so it cannot prove who it is.");
  const res = await fetch(`${url}&audience=${encodeURIComponent(BASE)}`, { headers: { Authorization: `bearer ${bearer}` } });
  const body = (await res.json().catch(() => ({}))) as { value?: string };
  if (!res.ok || !body.value) throw new Error("GitHub gave no identity token.");
  idToken = { value: body.value, at: Date.now() };
  return idToken.value;
}

async function api<T>(path: string, body: Record<string, unknown>): Promise<{ status: number; data: T }> {
  const res = await fetch(`${O.base}/api/trade/cloud/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ runId: O.runId, ...body }),
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

type Claim = { plan: CloudPlan; state: CloudState; profile: Record<string, unknown>; kind: Kind; endsAt: number; message?: string };
type Beat = { stop?: boolean; pause?: boolean; message?: string };

export async function runRunner(options: Options): Promise<{ ended: string; note: string }> {
  O = options;
  idToken = { value: "", at: 0 };
  if (!O.runId) throw new Fatal("No run number.");
  const claim = await api<Claim>("claim", {});
  if (claim.status !== 200) throw new Fatal(claim.data.message ?? `MHQ said ${claim.status}.`);
  const { plan, profile, kind, endsAt } = claim.data;

  const lines: { at: number; tone: string; text: string }[] = [];
  const sent = new Set<number>();
  // Notices go to MHQ one after another, so Telegram shows them in the order they happened.
  let sending: Promise<unknown> = Promise.resolve();
  const sendInOrder = (n: Notice) => { sending = sending.then(() => api("event", { notice: n })).catch(() => undefined); };
  const host: Host = {
    cloud: true,
    load: () => JSON.stringify(profile),
    save: () => undefined,
    publicAddress: async () => "wss://api.derivws.com/trading/v1/options/ws/public",
    async tradeAddress(k) {
      const r = await api<{ url?: string; accountId?: string; currency?: string; balance?: number; message?: string }>("address", { kind: k });
      if (r.status === 200 && r.data.url) return { url: r.data.url, accountId: r.data.accountId ?? "", currency: r.data.currency ?? "USD", balance: r.data.balance ?? 0 };
      if (r.status >= 400 && r.status < 500) throw new Fatal(r.data.message ?? "MHQ would not give a Deriv address.");
      throw new Error(r.data.message ?? "Could not get a Deriv address.");
    },
    rate: async () => null,
    tell(n: Notice) {
      sendInOrder(n);
    },
    line(tone, text) {
      lines.push({ at: Date.now(), tone, text });
      console.log(`[${tone}] ${text}`);
    },
  };

  const engine = new Engine({ demo: kind === "demo", real: kind === "real" }, host);
  engine.start();
  if (kind === "real") engine.switchKind("real");

  let state = claim.data.state;
  const controller = new CloudController(engine, plan, state, {
    tell: (n) => host.tell(n),
    line: (t, x) => host.line?.(t, x),
    save: (s) => { state = s; },
  }, endsAt);

  let stopNow = false;
  let ended: "done" | "handoff" | "stopped" | "failed" = "done";
  let note = "";

  const beat = async (extra: Record<string, unknown> = {}) => {
    const snap = engine.get();
    const fresh = snap.trades.filter((t) => t.profit !== null && !sent.has(t.id));
    const out = lines.splice(0, 60);
    const r = await api<Beat>("beat", {
      state: controller.state,
      stats: {
        mode: snap.mode, balance: snap.account?.balance ?? null, currency: snap.account?.currency ?? "USD",
        session: snap.session, paused: snap.paused, markets: snap.lanes.map((l) => ({ symbol: l.symbol, armed: l.armed, stopped: l.stopped })),
      },
      lines: out,
      trades: fresh.map((t) => ({ id: t.id, at: t.at, symbol: t.symbol, type: t.type, barrier: t.barrier ?? null, stake: t.stake, payout: t.payout, profit: t.profit, entry: t.entry ?? "", exit: t.exit ?? "" })),
      ...extra,
    }).catch(() => null);
    if (!r) { lines.unshift(...out); return null; }   // MHQ unreachable: keep the lines and try again
    for (const t of fresh) sent.add(t.id);
    if (r.status === 401 || r.status === 404) { stopNow = true; ended = "failed"; note = r.data.message ?? "MHQ no longer knows this run."; }
    return r.data;
  };

  const started = Date.now();
  let lastBeat = 0;
  let paused = false;
  await new Promise<void>((resolve) => {
    const tick = setInterval(async () => {
      try {
        await controller.step();
        if (Date.now() - lastBeat >= O.beatMs) {
          lastBeat = Date.now();
          const r = await beat();
          if (r?.stop) { stopNow = true; ended = "stopped"; note = r.message ?? "Stopped from MHQ."; }
          if (r && typeof r.pause === "boolean" && r.pause !== paused) {
            paused = r.pause;
            if (paused) engine.pause(); else engine.resume();
          }
        }
        // The Deriv login ended, or MHQ refused the address: nothing more to do here.
        const snap = engine.get();
        if (snap.linkTrade === "off" && Date.now() - started > 20_000 && snap.mode === "idle") {
          stopNow = true; ended = "failed"; note = snap.note || "Could not connect to your Deriv account.";
        }
        if (stopNow) {
          if (engine.get().mode !== "idle") engine.stopBot(note || "Stopped.", true);
          clearInterval(tick);
          return resolve();
        }
        if (controller.finished) { ended = "done"; note = controller.finished; clearInterval(tick); return resolve(); }
        if (Date.now() - started > O.jobMs && Date.now() < endsAt - 120_000) {
          await controller.handOver();
          ended = "handoff";
          clearInterval(tick);
          resolve();
        }
      } catch (e) {
        console.error("step failed:", e instanceof Error ? e.message : e);
      }
    }, 1000);
  });

  await beat({ final: ended, note });
  engine.destroy();
  console.log(`Runner finished: ${ended}. ${note}`);
  return { ended, note };
}
