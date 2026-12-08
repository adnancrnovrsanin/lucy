// Decodes, encodes, and diffs PNGs on pngjs and pixelmatch, both fetched at
// pinned versions through the npx cache (Lucy keeps no package.json).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolvePinned as defaultResolvePinned } from "./npx.mjs";

export const PNGJS_VERSION = "7.0.0";
export const PIXELMATCH_VERSION = "8.0.0";

async function importEntry(found) {
  const manifest = JSON.parse(readFileSync(join(found.dir, "package.json"), "utf8"));
  const exported = manifest.exports?.["."];
  const entry = (typeof exported === "object" && (exported.import ?? exported.default)) || manifest.main || "index.js";
  return import(pathToFileURL(join(found.dir, entry)).href);
}

export async function loadPixels(deps = { resolvePinned: defaultResolvePinned }) {
  const found = deps.resolvePinned([`pngjs@${PNGJS_VERSION}`, `pixelmatch@${PIXELMATCH_VERSION}`]);
  if (!found) throw new Error(`npm could not fetch pngjs@${PNGJS_VERSION} and pixelmatch@${PIXELMATCH_VERSION}`);
  const pngjs = await importEntry(found.pngjs);
  const { PNG } = pngjs.PNG ? pngjs : pngjs.default;
  const pixelmatchModule = await importEntry(found.pixelmatch);
  const pixelmatch = pixelmatchModule.default ?? pixelmatchModule;

  const decode = (buffer) => {
    const png = PNG.sync.read(buffer);
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  };

  const encode = (image) => {
    const png = new PNG({ width: image.width, height: image.height });
    png.data = Buffer.from(image.data);
    return PNG.sync.write(png);
  };

  const diff = (baseline, candidate, { threshold, ignore }) => {
    const { width, height } = baseline;
    if (candidate.width !== width || candidate.height !== height) {
      throw new Error(`image sizes differ: ${width}x${height} against ${candidate.width}x${candidate.height}`);
    }
    const masked = Uint8Array.from(candidate.data);
    for (const rect of ignore) {
      const x1 = Math.min(width, rect.x + rect.width);
      const y1 = Math.min(height, rect.y + rect.height);
      for (let y = Math.max(0, rect.y); y < y1; y++) {
        const from = (y * width + Math.max(0, rect.x)) * 4;
        const to = (y * width + x1) * 4;
        masked.set(baseline.data.subarray(from, to), from);
      }
    }
    const out = new PNG({ width, height });
    const differing = pixelmatch(baseline.data, masked, out.data, width, height, { threshold, includeAA: false });
    return { differing, total: width * height, png: PNG.sync.write(out) };
  };

  return { decode, encode, diff };
}
