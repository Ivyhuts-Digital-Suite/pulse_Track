import type { Queryable } from "../../config/db";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { insertAuditLog } from "../../repositories/audit.repository";

export async function recordAuditEvent(
  actor: AuthenticatedUser,
  caseId: string,
  action: string,
  details?: Record<string, unknown>,
  client?: Queryable,
): Promise<void> {
  await insertAuditLog({ hospitalId: actor.hospitalId, caseId, actorId: actor.userId, action, details }, client);
}
