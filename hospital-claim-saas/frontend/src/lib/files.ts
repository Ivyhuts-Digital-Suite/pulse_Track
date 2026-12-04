/** The document formats the app reads, and how to show the ones a browser cannot show by itself. */

export const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const typesByExtension: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  bmp: "image/bmp", heic: "image/heic", heif: "image/heif", docx: docxType,
};

export const supportedTypes = [...new Set(Object.values(typesByExtension))];

/** For file pickers. Extensions are listed too, as not every system knows the type of a HEIC or Word file. */
export const acceptedFiles = [...supportedTypes, ...Object.keys(typesByExtension).map((extension) => `.${extension}`)].join(",");

export const readableName = /\.(pdf|jpe?g|png|gif|webp|bmp|hei[cf]|docx)$/i;

export const formatList = "PDF, JPG, PNG, WEBP, GIF, BMP, HEIC or Word (DOCX)";

/** The file's type, taken from its name when the browser does not know it. Empty when unsupported. */
export function mimeTypeOf(file: { name?: string; type: string }): string {
  if (supportedTypes.includes(file.type)) return file.type;
  return typesByExtension[file.name?.split(".").pop()?.toLowerCase() ?? ""] ?? "";
}

export function withType(file: File): File {
  const type = mimeTypeOf(file);
  return type && type !== file.type ? new File([file], file.name, { type }) : file;
}

export const isHeic = (type: string): boolean => type === "image/heic" || type === "image/heif";

/** iPhone photos are converted before they can be shown or read. The converter is only downloaded when needed. */
export async function toJpeg(blob: Blob): Promise<Blob> {
  const { heicTo } = await import("heic-to");
  return heicTo({ blob, type: "image/jpeg", quality: 0.92 });
}

export async function docxText(blob: Blob): Promise<string> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.extractRawText({ arrayBuffer: await blob.arrayBuffer() });
  // Paragraphs come out with blank lines between them.
  return value.replace(/\n{2,}/g, "\n").trim();
}

/** What to put in a preview: the file itself, or a version of it that the browser can display. */
export async function previewBlob(blob: Blob, type = blob.type): Promise<Blob> {
  if (isHeic(type)) return toJpeg(blob);
  if (type === docxType) return new Blob([await docxText(blob) || "This Word document has no text to show."], { type: "text/plain;charset=utf-8" });
  return blob;
}

/** Whether a preview is shown in a frame rather than as a picture. */
export const needsFrame = (type: string): boolean => type === "application/pdf" || type.startsWith("text/plain");
