/** Makes a large emailed photo small enough to keep and to read. */
export async function shrinkPhoto(content: Buffer, limit: number): Promise<Buffer | null> {
  try {
    // Loaded only when needed, so that a missing native library cannot stop the whole API.
    const { default: sharp } = await import("sharp");
    let side = 3000;
    let quality = 85;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const result = await sharp(content, { failOn: "none" })
        // Phone photos carry their orientation separately, and that is lost on re-encoding.
        .rotate()
        .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality })
        .toBuffer();
      if (result.length <= limit) return result;
      side = Math.round(side * 0.8);
      quality = Math.max(60, quality - 7);
    }
  } catch (error) {
    console.error("A large photo could not be made smaller", error instanceof Error ? error.message : error);
  }
  return null;
}
