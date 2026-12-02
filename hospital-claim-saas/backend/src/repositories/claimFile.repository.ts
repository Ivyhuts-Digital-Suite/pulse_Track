import { query, type Queryable } from "../config/db";

export async function insertClaimFile(documentId: string, claimId: string, content: Buffer, client: Queryable): Promise<void> {
  await query("INSERT INTO claim_files (document_id, claim_id, content) VALUES ($1, $2, $3)", [documentId, claimId, content], client);
}

export async function findClaimFile(documentId: string, claimId: string): Promise<Buffer | null> {
  const rows = await query<{ content: Buffer }>(
    "SELECT content FROM claim_files WHERE document_id = $1 AND claim_id = $2",
    [documentId, claimId],
  );
  return rows[0]?.content ?? null;
}

export async function deleteClaimFile(documentId: string, claimId: string, client: Queryable): Promise<void> {
  await query("DELETE FROM claim_files WHERE document_id = $1 AND claim_id = $2", [documentId, claimId], client);
}
