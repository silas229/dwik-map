import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { VideoDatasetGroup } from "../src/types";
import { createOsmFeatureResolver } from "./osmnames";
import {
  parseWriteFlag,
  reclassifyCatalog,
  writeReclassifiedCatalog,
} from "./reclassification";
import { createVideoClassifier } from "./video-classifier";

const outputPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), "../data/videos.json"
);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function runReclassification(args: string[]): Promise<void> {
  const write = parseWriteFlag(args);
  const apiKey = requireEnv("OPENAI_API_KEY");
  const osmKey = requireEnv("OSMNAMES_API_KEY");
  const groups = JSON.parse(await readFile(outputPath, "utf-8")) as VideoDatasetGroup[];
  const result = await reclassifyCatalog(groups, {
    classify: createVideoClassifier({
      apiKey,
      baseUrl: process.env.OPENAI_API_URL ?? "https://api.openai.com/v1/chat/completions",
    }),
    resolveOsmFeature: createOsmFeatureResolver({
      apiKey: osmKey,
      baseUrl: process.env.OSMNAMES_BASE_URL ?? "https://search.osmnames.org",
    }),
  });
  for (const group of result) {
    for (const video of group.videos) {
      console.log(`${video.id}: ${group.feature.level} — ${group.feature.name}`);
    }
  }
  if (write) await writeReclassifiedCatalog(outputPath, groups, result);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runReclassification(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
