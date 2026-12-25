// Screenshots are shrunk before they go to a model: width at most 1366 (two 768 px tiles across, one down for 16:9),
// JPEG. That is about a third of the image tokens of a full-HD capture and far fewer bytes. Clicks are planned on a
// 0-1000 scale, so the position of a click does not depend on the size sent.
import { nativeImage } from "electron";

export const SHOT_WIDTH = 1366;

export function shrinkImage(png: Buffer, maxWidth = SHOT_WIDTH): { mime: string; data: string } {
  const img = nativeImage.createFromBuffer(png);
  if (img.isEmpty()) return { mime: "image/png", data: png.toString("base64") };
  const small = img.getSize().width > maxWidth ? img.resize({ width: maxWidth, quality: "good" }) : img;
  const jpg = small.toJPEG(80);
  return jpg.length < png.length ? { mime: "image/jpeg", data: jpg.toString("base64") } : { mime: "image/png", data: png.toString("base64") };
}

export type Crop = { src: string; x: number; y: number }; // x, y: where the click lands inside the cut-out, in %

/** The piece of a screenshot around a planned click (0-1000 scale), for the approval card. Null when it cannot be cut. */
export function cropAt(img: { data: string }, x: number, y: number): Crop | null {
  try {
    const n = nativeImage.createFromBuffer(Buffer.from(img.data, "base64"));
    const { width: W, height: H } = n.getSize();
    if (n.isEmpty() || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const w = Math.min(W, Math.round(W * 0.24)), h = Math.min(H, Math.round(w * 0.3)); // the same part of the screen at any size
    const px = Math.max(0, Math.min(1, x / 1000)) * (W - 1), py = Math.max(0, Math.min(1, y / 1000)) * (H - 1);
    const left = Math.round(Math.max(0, Math.min(W - w, px - w / 2))), top = Math.round(Math.max(0, Math.min(H - h, py - h / 2)));
    if (w < 8 || h < 8) return null;
    return { src: n.crop({ x: left, y: top, width: w, height: h }).toDataURL(), x: ((px - left) / w) * 100, y: ((py - top) / h) * 100 };
  } catch {
    return null;
  }
}

// "Did the screen change?": a tiny grey copy of a screenshot. The same idea as Freefall's change gate (MIT, see
// THIRD_PARTY.md): when the next look is the same picture, another model call would plan the same thing again.
const THUMB_W = 64, THUMB_H = 40;
export const SAME_SCREEN = 1.5; // mean grey difference (0-255) below which two looks count as the same

/** 64x40 grey values of a screenshot, or null when it cannot be read (then it counts as changed). */
export function thumbOf(img: { data: string }): Uint8Array | null {
  try {
    const n = nativeImage.createFromBuffer(Buffer.from(img.data, "base64"));
    if (n.isEmpty()) return null;
    const bgra = n.resize({ width: THUMB_W, height: THUMB_H, quality: "good" }).toBitmap();
    if (bgra.length < THUMB_W * THUMB_H * 4) return null;
    const out = new Uint8Array(THUMB_W * THUMB_H);
    for (let i = 0; i < out.length; i++) out[i] = (bgra[i * 4]! * 29 + bgra[i * 4 + 1]! * 150 + bgra[i * 4 + 2]! * 77) >> 8; // B, G, R
    return out;
  } catch {
    return null;
  }
}

/** Mean absolute grey difference of two thumbnails; 255 when either is missing. */
export function thumbDiff(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
}

const CELL_JUMP = 40, CELLS_CHANGED = 4; // a small area can change a lot (a dialog, a menu) while the mean stays low
/** True when two looks show the same picture: a small mean difference AND no small area that changed a lot. */
export function sameScreen(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (!a || !b || a.length !== b.length || thumbDiff(a, b) >= SAME_SCREEN) return false;
  let jumps = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) >= CELL_JUMP && ++jumps >= CELLS_CHANGED) return false;
  return true;
}
