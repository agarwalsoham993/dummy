// Makes the app icons the installers need from one PNG: clawd.png (Linux), clawd.ico (Windows), clawd.icns (macOS).
// Both Windows and macOS accept PNG data inside their icon files, so no image tool is needed: Electron only resizes.
// Run: electron scripts/make-icons.mjs <source.png> <out dir>
import { app, nativeImage } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [src, out] = process.argv.slice(-2);
const png = (img, size) => img.resize({ width: size, height: size, quality: "best" }).toPNG();

app.whenReady().then(() => {
  const img = nativeImage.createFromPath(src);
  if (img.isEmpty()) { console.error("cannot read " + src); return app.exit(1); }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "clawd.png"), png(img, 256));
  const p256 = png(img, 256);
  const ico = Buffer.alloc(22); // header + one 256x256 entry (0 means 256)
  ico.writeUInt16LE(1, 2); ico.writeUInt16LE(1, 4);
  ico[6] = 0; ico[7] = 0; ico.writeUInt16LE(1, 10); ico.writeUInt16LE(32, 12); ico.writeUInt32LE(p256.length, 14); ico.writeUInt32LE(22, 18);
  writeFileSync(join(out, "clawd.ico"), Buffer.concat([ico, p256]));
  const parts = [["ic08", p256], ["ic09", png(img, 512)], ["ic10", png(img, 1024)]].map(([t, d]) => {
    const h = Buffer.alloc(8); h.write(t, 0, "ascii"); h.writeUInt32BE(d.length + 8, 4); return Buffer.concat([h, d]);
  });
  const body = Buffer.concat(parts), head = Buffer.alloc(8);
  head.write("icns", 0, "ascii"); head.writeUInt32BE(body.length + 8, 4);
  writeFileSync(join(out, "clawd.icns"), Buffer.concat([head, body]));
  app.exit(0);
});
