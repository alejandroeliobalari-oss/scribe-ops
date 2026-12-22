/**
 * Makes a logo small enough to keep and send in emails (docs/adr/0073): fits it in LOGO_BOX, never
 * enlarging it. PNG keeps a clear background; a picture too detailed for that becomes a JPEG on white.
 */
import { LOGO_BOX, LOGO_MAX_CHARS } from "@scribe-ops/shared";

/** The largest size that fits the box, at `scale` of it. Pure. */
export function fitLogo(w: number, h: number, scale = 1): { width: number; height: number } {
  const k = Math.min(1, (LOGO_BOX.width * scale) / w, (LOGO_BOX.height * scale) / h);
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

const fits = (url: string) => url.length - url.indexOf(",") - 1 <= LOGO_MAX_CHARS;

export async function resizeLogo(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const draw = (scale: number, white: boolean) => {
    const { width, height } = fitLogo(bitmap.width, bitmap.height, scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    // Emails show it 40px tall and at most 240px wide, so a very wide logo gets room above and below.
    canvas.height = Math.max(height, Math.ceil(width / 6));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    if (white) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, Math.floor((canvas.height - height) / 2), width, height);
    return canvas;
  };
  try {
    for (const scale of [1, 0.75]) {
      const png = draw(scale, false).toDataURL("image/png");
      if (fits(png)) return png;
    }
    for (const q of [0.88, 0.75, 0.6]) {
      const jpeg = draw(1, true).toDataURL("image/jpeg", q);
      if (fits(jpeg)) return jpeg;
    }
  } finally {
    bitmap.close?.();
  }
  throw new Error("too_big");
}
