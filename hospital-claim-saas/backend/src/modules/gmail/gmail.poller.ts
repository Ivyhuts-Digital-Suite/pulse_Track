/** Checks the mailbox on a timer while the API runs as a long-lived server. Serverless hosting has no timer. */
import { env } from "../../config/env";
import { findActiveHospitalId } from "../../repositories/hospital.repository";
import { isGmailConfigured } from "./gmail.client";
import { autoSync } from "./gmail.sync";

export function startMailPolling(): void {
  const seconds = env.GMAIL_AUTO_SYNC_SECONDS;
  if (seconds === 0 || !isGmailConfigured()) return;
  let lastError = "";
  const tick = async (): Promise<void> => {
    try {
      const hospitalId = await findActiveHospitalId("CITYCARE");
      const result = hospitalId ? await autoSync(hospitalId) : null;
      if (result && (result.matched || result.unmatched || result.failed)) {
        console.info(`Gmail: ${result.matched} filed, ${result.unmatched} waiting to be assigned, ${result.failed} failed`);
      }
      lastError = "";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A lasting fault, such as an expired token, is reported once.
      if (message !== lastError) console.error("Automatic Gmail check failed", message);
      lastError = message;
    }
    setTimeout(() => void tick(), seconds * 1000).unref();
  };
  void tick();
  console.info(`Gmail is checked every ${seconds} seconds`);
}
