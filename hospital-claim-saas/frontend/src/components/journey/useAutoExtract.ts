import { useEffect } from "react";
import { extractWaiting } from "./autoExtract";

// Catches documents added by other people, even when there is no mailbox to announce them.
const interval = 30_000;

/** While the app is on screen, new documents are read as soon as they appear. */
export function useAutoExtract(): void {
  useEffect(() => {
    let stopped = false;
    let running = false;
    let again = false;

    async function run(): Promise<void> {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          if (document.visibilityState === "visible") await extractWaiting();
        } while (again && !stopped);
      } catch {
        // The next change or timer tries again.
      } finally {
        running = false;
      }
    }

    const check = () => void run();
    const events = ["claims-updated", "mail-updated"];
    events.forEach((name) => window.addEventListener(name, check));
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, interval);
    check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      events.forEach((name) => window.removeEventListener(name, check));
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
}
