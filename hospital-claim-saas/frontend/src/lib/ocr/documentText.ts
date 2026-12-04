import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { StepGroup } from "../../data/stageFields";
import { docxText, docxType } from "../files";
import { findAadhaarNumber, findGroupedNumbers, readAadhaarImage, readNumberBand } from "./aadhaar";
import { loadImage, preprocessRegion } from "./imagePrep";
import { withOcrReader } from "./recognize";
import { extractStageFields, looksLikeAadhaar } from "./stageExtractors";
import { toCleanText } from "./textClean";

const maximumPages = 10;
// A picture this large on a page may be a scanned insert with writing in it; logos and stamps are smaller.
const scanPixels = 300_000;

interface TextPiece {
  str: string;
  transform: number[];
  width: number;
}

/** Rebuilds reading-order lines from positioned PDF text. */
function toLines(pieces: TextPiece[]): string {
  const rows: Array<{ y: number; pieces: TextPiece[] }> = [];
  for (const piece of pieces.filter((item) => item.str.trim())) {
    const y = piece.transform[5];
    const row = rows.find((item) => Math.abs(item.y - y) <= 3);
    if (row) row.pieces.push(piece);
    else rows.push({ y, pieces: [piece] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => row.pieces.sort((a, b) => a.transform[4] - b.transform[4]).map((item) => item.str.trim()).join(" "))
    .join("\n");
}

/** PDFs are read from their text layer. Pages without one, or with a large picture on them, are also run through OCR. */
async function readPdf(file: Blob): Promise<string> {
  // Loaded on demand so the PDF library is only downloaded when a PDF is opened.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= Math.min(document.numPages, maximumPages); number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      let text = toLines(content.items.filter((item) => "str" in item) as unknown as TextPiece[]);
      const bare = text.replace(/\s/g, "").length < 20;
      const operators = bare ? null : await page.getOperatorList();
      const pictured = operators?.fnArray.some((operation, index) => {
        if (operation === pdfjs.OPS.paintImageXObject) return Number(operators.argsArray[index][1]) * Number(operators.argsArray[index][2]) >= scanPixels;
        if (operation !== pdfjs.OPS.paintInlineImageXObject) return false;
        const picture = operators.argsArray[index][0] as { width: number; height: number };
        return picture.width * picture.height >= scanPixels;
      });
      if (bare || pictured) {
        const viewport = page.getViewport({ scale: 2 });
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas image processing is unavailable.");
        await page.render({ canvasContext: context, viewport }).promise;
        const scanned = await withOcrReader((reader) => reader.read(preprocessRegion(canvas)));
        // Scanned pages go through the same confidence filter as images.
        const recognised = toCleanText(scanned.lines) || scanned.text;
        // Typed text comes first, so that it wins over the same words read from the picture.
        text = bare ? recognised : `${text}\n${recognised}`;
      }
      pages.push(text.trim());
    }
    return pages.join("\n");
  } finally {
    await task.destroy();
  }
}

export async function extractFromDocument(file: Blob, group: StepGroup): Promise<{ fields: Record<string, string>; rawText: string }> {
  if (file.type === "application/pdf" || file.type === docxType) {
    const rawText = file.type === docxType ? await docxText(file) : await readPdf(file);
    return { fields: extractStageFields(group, rawText), rawText };
  }

  const image = await loadImage(file);
  const page = await withOcrReader((reader) => reader.read(preprocessRegion(image)));
  // Fields come from the filtered words; the raw text stays complete for cross-checking.
  let rawText = page.text;
  const fields = extractStageFields(group, toCleanText(page.lines));

  if (group === "eligibility") {
    if (looksLikeAadhaar(rawText)) {
      const card = await readAadhaarImage(image);
      fields.patientName = card.fullName || fields.patientName;
      fields.memberId = card.uhid || fields.memberId;
      rawText = card.rawText || rawText;
    } else if (!fields.memberId) {
      const numbers = await withOcrReader((reader) => readNumberBand(reader, image));
      const numberText = numbers.text;
      const found = findAadhaarNumber([numberText, findGroupedNumbers(numbers.lines)]);
      // Without other signs of an Aadhaar card, accept only a number that passes the check digit.
      if (found.checked) {
        fields.memberId = found.number;
        rawText = `${rawText.trim()}\n--- Number pass ---\n${numberText.trim()}`;
      }
    }
  }
  return { fields, rawText: rawText.trim() };
}
