import Tesseract from "tesseract.js";
import type { OcrWord } from "./textClean";

export interface OcrPage {
  /** Everything that was recognised. */
  text: string;
  /** The same words with confidence and position, line by line. */
  lines: OcrWord[][];
}

export interface OcrReader {
  /** Reads a block of text. Passing a whitelist limits recognition to those characters. */
  read: (image: string, whitelist?: string) => Promise<OcrPage>;
}

/** Runs work with a single OCR worker, using page segmentation mode 6 (uniform block of text). */
export async function withOcrReader<T>(work: (reader: OcrReader) => Promise<T>): Promise<T> {
  const worker = await Tesseract.createWorker("eng");
  try {
    return await work({
      async read(image, whitelist = "") {
        await worker.setParameters({
          tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
          tessedit_char_whitelist: whitelist,
        });
        const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
        const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) =>
          paragraph.lines.map((line) => line.words.map((word) => ({
            text: word.text,
            confidence: word.confidence,
            ...word.bbox,
          })))));
        return { text: data.text, lines };
      },
    });
  } finally {
    await worker.terminate();
  }
}
