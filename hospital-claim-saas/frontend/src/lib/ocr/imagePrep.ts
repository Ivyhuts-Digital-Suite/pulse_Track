import { isHeic, toJpeg } from "../files";

/** Fractions of the source image. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const fullImage: Region = { x: 0, y: 0, w: 1, h: 1 };

const padding = 28;
const targetScale = 3;
// Keeps large phone photos within canvas and memory limits.
const maximumSide = 3600;

export async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const source = isHeic(file.type) ? await toJpeg(file) : file;
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(source);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Unable to load the selected image."));
    };
    image.src = url;
  });
}

/** Grayscale copy of a region, upscaled, contrast-stretched and padded with white. */
export function preprocessRegion(source: HTMLImageElement | HTMLCanvasElement, region: Region = fullImage): string {
  const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const sourceWidth = region.w * width;
  const sourceHeight = region.h * height;
  const scale = Math.min(targetScale, maximumSide / Math.max(sourceWidth, sourceHeight));
  const drawWidth = Math.max(1, Math.round(sourceWidth * scale));
  const drawHeight = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = drawWidth + padding * 2;
  canvas.height = drawHeight + padding * 2;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas image processing is unavailable.");
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, region.x * width, region.y * height, sourceWidth, sourceHeight, padding, padding, drawWidth, drawHeight);

  const pixels = context.getImageData(padding, padding, drawWidth, drawHeight);
  const histogram = new Array<number>(256).fill(0);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const gray = Math.round(pixels.data[index] * 0.299 + pixels.data[index + 1] * 0.587 + pixels.data[index + 2] * 0.114);
    pixels.data[index] = gray;
    histogram[gray] += 1;
  }
  // Stretch between the 2nd and 98th percentiles so a few extreme pixels do not flatten the text.
  const total = drawWidth * drawHeight;
  const percentile = (fraction: number): number => {
    let seen = 0;
    for (let level = 0; level < 256; level += 1) {
      seen += histogram[level];
      if (seen >= total * fraction) return level;
    }
    return 255;
  };
  const high = percentile(0.98);
  // A minimum spread stops noise on a mostly blank page from being amplified into black speckle.
  const low = Math.max(0, Math.min(percentile(0.02), high - 128));
  const range = Math.max(1, high - low);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const value = Math.max(0, Math.min(255, Math.round(((pixels.data[index] - low) / range) * 255)));
    pixels.data[index] = value;
    pixels.data[index + 1] = value;
    pixels.data[index + 2] = value;
  }
  context.putImageData(pixels, padding, padding);
  return canvas.toDataURL("image/png");
}

/** Re-encodes a photo as JPEG until it fits the upload limit. */
export async function compressImage(file: File, limit: number): Promise<File> {
  if (file.size <= limit) return file;
  const image = await loadImage(file);
  let side = Math.min(3000, Math.max(image.naturalWidth, image.naturalHeight));
  let quality = 0.88;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const scale = side / Math.max(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) break;
    context.fillStyle = "#FFFFFF";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= limit) {
      return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
    }
    side = Math.round(side * 0.82);
    quality = Math.max(0.6, quality - 0.06);
  }
  throw new Error("This photo could not be compressed below 4 MB.");
}
