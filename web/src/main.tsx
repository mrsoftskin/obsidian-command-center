import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Tablet } from "./Tablet";
import type { Bundle } from "./Tablet";

const POLL_MS = 20_000;

interface Feed {
  data: Bundle;
  /** Wall-clock of the last SUCCESSFUL poll, for the "updated Ns ago" chip. */
  lastOk: number | null;
  /** True once a poll has failed since the last success — the PC may be asleep. */
  offline: boolean;
}

function App() {
  const [feed, setFeed] = useState<Feed>({ data: {}, lastOk: null, offline: false });
  // Drives the clock and the relative "updated" label between polls.
  const [, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    let timer: number;

    async function poll() {
      try {
        const res = await fetch("/api/data", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { data: Bundle };
        if (!alive) return;
        setFeed({ data: body.data ?? {}, lastOk: Date.now(), offline: false });
      } catch {
        // Keep showing the last good payload — the desktop going to sleep or a
        // Wi-Fi blip should dim the screen, not blank it.
        if (alive) setFeed((f) => ({ ...f, offline: true }));
      }
    }

    void poll();
    timer = window.setInterval(poll, POLL_MS);
    // A tablet that has been asleep resumes with stale numbers; refetch on wake.
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);

  useWakeLock();

  return <Tablet data={feed.data} lastOk={feed.lastOk} offline={feed.offline} />;
}

/**
 * Holds the screen awake so the dashboard does not black out mid-work.
 *
 * Safari released the Screen Wake Lock API in iOS 16.4, and the lock is dropped
 * automatically whenever the page is hidden, so it has to be re-taken on every
 * return to visibility. On anything older this is simply absent and the iPad's
 * own auto-lock applies — turn auto-lock off in Settings > Display if so.
 */
function useWakeLock() {
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> };
    };
    if (!nav.wakeLock) return;

    let sentinel: { release(): Promise<void> } | null = null;
    let alive = true;

    const acquire = async () => {
      if (!alive || document.visibilityState !== "visible") return;
      try {
        sentinel = await nav.wakeLock!.request("screen");
      } catch {
        /* denied (low battery, backgrounded) — not worth surfacing */
      }
    };

    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release().catch(() => {});
    };
  }, []);
}

const root = document.getElementById("root");
if (root) {
  root.innerHTML = "";
  render(<App />, root);
}
