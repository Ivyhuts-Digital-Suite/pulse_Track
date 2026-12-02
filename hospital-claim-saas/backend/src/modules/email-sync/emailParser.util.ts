import type { WorkflowStage } from "../../types/workflow.types";

export interface ParsedClaimEmail {
  subject: string;
  claimReference?: string;
  suggestedStage?: WorkflowStage;
}

export function parseClaimEmailSubject(subject: string): ParsedClaimEmail {
  const reference = subject.match(/\b(?:claim|case)\s*[:#-]?\s*([A-Z0-9-]+)\b/i)?.[1];
  return { subject: subject.trim(), claimReference: reference };
}
