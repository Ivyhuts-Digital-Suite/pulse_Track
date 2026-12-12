import type { UserRole } from "../types";

/** The three roles staff have. */
export const roleLabels: Record<UserRole, string> = {
  ADMIN: "Admin",
  CLINICAL: "Clinical Team",
  TPA_DESK: "TPA / Insurance Desk",
};

/** Every role has the Mailbox. The server narrows what the Clinical Team is shown. */
export const canUseMailbox = (role?: UserRole): boolean => role === "ADMIN" || role === "TPA_DESK" || role === "CLINICAL";

export const roleDescriptions: Record<UserRole, string> = {
  TPA_DESK: "Verifies patient documents, creates and submits claims, answers insurer queries and handles settlement",
  CLINICAL: "Requests and verifies the hospital's diagnosis reports, clinical notes and bills",
  ADMIN: "System oversight, staff approval and tenant configuration; can take any step",
};
