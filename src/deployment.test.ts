// @vitest-environment node
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";

it("builds assets that can be served from a GitHub Pages subdirectory", async () => {
  const output = await mkdtemp(path.join(tmpdir(), "dwik-pages-"));
  try {
    await build({ logLevel: "silent", build: { outDir: output } });
    const html = await readFile(path.join(output, "index.html"), "utf8");
    const assets = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
    expect(assets.length).toBeGreaterThan(0);
    for (const asset of assets) {
      expect(asset).toMatch(/^\.\//);
      expect((await stat(path.join(output, asset))).isFile()).toBe(true);
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 30_000);
