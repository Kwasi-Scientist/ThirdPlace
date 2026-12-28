import sharp from "sharp";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PIXELS = 20_000_000;

export async function processImage(input, { width, height, fit = "inside" } = {}) {
  const bytes = Buffer.isBuffer(input)
    ? input
    : Buffer.from(String(input ?? ""), "base64");
  if (!bytes.length || bytes.length > MAX_BYTES)
    throw new Error("Use an image up to 5 MB");
  const image = sharp(bytes, { limitInputPixels: MAX_PIXELS });
  const meta = await image.metadata();
  if (!["jpeg", "png", "webp"].includes(meta.format) || meta.pages > 1)
    throw new Error("Use a still JPEG, PNG or WebP under 5 MB and 20 megapixels");
  return image
    .rotate()
    .resize(width, height, { fit, withoutEnlargement: fit === "inside" })
    .webp({ quality: 84 })
    .toBuffer();
}
