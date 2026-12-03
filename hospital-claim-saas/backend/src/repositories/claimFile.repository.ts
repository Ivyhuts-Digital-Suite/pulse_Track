import { query } from "../config/db";

/** Documents uploaded before journeys kept their own files. */
export async function findClaimFile(documentId: string, claimId: string): Promise<Buffer | null> {
  const rows = await query<{ content: Buffer }>(
    "SELECT content FROM claim_files WHERE document_id = $1 AND claim_id = $2",
    [documentId, claimId],
  );
  return rows[0]?.content ?? null;
}
