import { useEffect } from "react";
import { axiosClient } from "../../api/axiosClient";
import type { GmailStatus } from "../../types/journey";
import { identifyHeldMail, registerFromWaitingMail } from "./mailIntake";

/** Checks the mailbox while the app is on screen, and tells open views to reload when mail changes. */
export function useMailAutoSync(): void {
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let delay = 0;
    let revision: string | null = null;
    let running = false;
    let autoRegister = false;

    async function tick(): Promise<void> {
      window.clearTimeout(timer);
      if (running) return;
      running = true;
      try {
        if (document.visibilityState === "visible") {
          const { data } = await axiosClient.post<{ revision: string }>("/gmail/sync/auto");
          if (!stopped && data.revision !== revision) {
            revision = data.revision;
            window.dispatchEvent(new CustomEvent("claims-updated"));
            window.dispatchEvent(new CustomEvent("mail-updated"));
          }
          // Not awaited: reading documents must not delay the next mailbox check.
          if (!stopped) void registerFromWaitingMail(autoRegister).catch(() => undefined).then(() => identifyHeldMail()).catch(() => undefined);
        }
      } catch {
        // The Gmail panel and Settings explain connection problems. The next check tries again.
      } finally {
        running = false;
        // Paused while the tab is hidden; becoming visible again checks at once and restarts the timer.
        if (!stopped && document.visibilityState === "visible") timer = window.setTimeout(() => void tick(), delay);
      }
    }

    const whenVisible = () => {
      if (delay && document.visibilityState === "visible") void tick();
    };
    axiosClient.get<GmailStatus>("/gmail/status").then(({ data }) => {
      if (stopped || !data.allowed || !data.configured || !data.autoSyncSeconds) return;
      delay = data.autoSyncSeconds * 1000;
      autoRegister = data.autoRegister;
      void tick();
    }).catch(() => undefined);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, []);
}
