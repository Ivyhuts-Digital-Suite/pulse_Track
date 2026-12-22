import { fileKindLabels, stageShortTitles, type JourneyFile } from "../../types/journey";

export interface PreviewItem {
  key: string;
  name: string;
  mimeType: string;
  /** What kind of document it is, and anything else worth saying under its name. */
  label: string;
  /** Where the API serves its content. */
  url: string;
  driveLink?: string | null;
  /** Why it cannot be shown, when it cannot. */
  blocked?: string;
}

/** The documents of a journey, as the viewer takes them. */
export function journeyPreviewItems(journeyId: string, files: JourneyFile[]): PreviewItem[] {
  return files.map((file) => ({
    key: file._id,
    name: file.originalName,
    mimeType: file.mimeType,
    label: `${fileKindLabels[file.kind]} · ${stageShortTitles[file.stage]}${file.verified ? " · Verified" : ""}`,
    url: `/journeys/${journeyId}/files/${file._id}?inline=true`,
    driveLink: file.hidden ? null : file.driveLink,
    blocked: file.hidden
      ? file.source === "EMAIL" ? "Your account cannot open this email document." : "Your account cannot open documents stored in Google Drive."
      : file.stored ? undefined : "No copy is stored. Open it in Gmail, or upload it again from its stage.",
  }));
}
