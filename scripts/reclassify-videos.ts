import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { VideoDatasetGroup } from "../src/types";
import { createOsmFeatureResolver } from "./osmnames";
import {
  parseWriteFlag,
  reclassifyCatalog,
  writeReclassifiedCatalog,
  type ReclassificationServices,
} from "./reclassification";
import { digest, openReclassificationCache } from "./reclassification-cache";
import { createVideoClassifier } from "./video-classifier";

const outputPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), "../data/videos.json"
);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

interface RunOptions {
  outputPath: string;
  cachePath: string;
  services?: ReclassificationServices;
  classifierEndpoint?: string;
  osmEndpoint?: string;
}

export async function runReclassification(args: string[], options?: RunOptions): Promise<void> {
  const write = parseWriteFlag(args);
  const target = options?.outputPath ?? outputPath;
  const classifierEndpoint = options?.classifierEndpoint ?? process.env.OPENAI_API_URL ?? "https://api.openai.com/v1/chat/completions";
  const osmEndpoint = options?.osmEndpoint ?? process.env.OSMNAMES_BASE_URL ?? "https://search.osmnames.org";
  const services = options?.services ?? {
    classify: (...args: Parameters<ReclassificationServices["classify"]>) =>
      createVideoClassifier({ apiKey: requireEnv("OPENAI_API_KEY"), baseUrl: classifierEndpoint })(...args),
    resolveOsmFeature: (...args: Parameters<ReclassificationServices["resolveOsmFeature"]>) =>
      createOsmFeatureResolver({ apiKey: requireEnv("OSMNAMES_API_KEY"), baseUrl: osmEndpoint })(...args),
  };
  const sourceBytes = await readFile(target);
  const groups = JSON.parse(sourceBytes.toString("utf8")) as VideoDatasetGroup[];
  const source = digest(sourceBytes.toString("base64"));
  const cache = await openReclassificationCache(
    options?.cachePath ?? path.resolve(path.dirname(outputPath), "reclassification-cache.local"),
    classifierEndpoint, osmEndpoint, services, write
  );
  if (write) cache.assertPreview(source);
  const result = await reclassifyCatalog(groups, cache.services);
  if (write) cache.assertResult(result);
  else await cache.savePreview(source, result);
  for (const group of result) {
    for (const video of group.videos) {
      console.log(`${video.id}: ${group.feature.level} — ${group.feature.name}`);
    }
  }
  if (write) await writeReclassifiedCatalog(target, groups, result, sourceBytes);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runReclassification(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
