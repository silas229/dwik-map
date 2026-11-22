import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { FeatureVideos, OsmFeature, VideoDatasetGroup } from "../src/types";
import { createOsmFeatureResolver } from "./osmnames";
import {
  parseWriteFlag,
  reclassifyCatalog,
  isVideoClassification,
  isValidResolvedFeature,
  validateCountryMappings,
  writeReclassifiedCatalog,
  type ReclassificationServices,
  type VideoClassification,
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
  reviewPath?: string;
  overridesPath?: string;
  resolutionsPath?: string;
  services?: ReclassificationServices;
  classifierEndpoint?: string;
  osmEndpoint?: string;
}

async function loadResolutions(path: string, groups: VideoDatasetGroup[]) {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("Cannot read video resolution overrides", { cause: error });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid video resolution overrides");
  }
  const ids = new Set(groups.flatMap((group) => group.videos.map((video) => video.id)));
  const result: Record<string, { classification: VideoClassification; feature: OsmFeature; evidence: string }> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!ids.has(id) || !raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`Invalid resolution override for video ${id}`);
    }
    const entry = raw as Record<string, unknown>;
    if (!isVideoClassification(entry.classification) ||
        !isValidResolvedFeature(entry.feature) ||
        entry.classification.level !== entry.feature.level ||
        typeof entry.evidence !== "string" || !/^https:\/\//.test(entry.evidence)) {
      throw new Error(`Invalid resolution override for video ${id}`);
    }
    result[id] = {
      classification: entry.classification,
      feature: entry.feature,
      evidence: entry.evidence,
    };
  }
  return result;
}

async function loadOverrides(path: string, groups: VideoDatasetGroup[]) {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("Cannot read classification overrides", { cause: error });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid classification overrides");
  }
  const ids = new Set(groups.flatMap((group) => group.videos.map((video) => video.id)));
  const overrides: Record<string, VideoClassification> = {};
  for (const [id, classification] of Object.entries(value)) {
    if (!ids.has(id) || !isVideoClassification(classification)) {
      throw new Error(`Invalid classification override for video ${id}`);
    }
    overrides[id] = classification;
  }
  return overrides;
}

function reviewFor(source: string, result: FeatureVideos[]) {
  return {
    source,
    result: digest(result),
    videos: result.flatMap((group) => group.videos.map((video) => ({
      id: video.id, title: video.title, feature: group.feature, approved: false,
    }))),
  };
}

async function createReview(path: string, source: string, result: FeatureVideos[]) {
  try {
    await writeFile(path, JSON.stringify(reviewFor(source, result), null, 2) + "\n", {
      flag: "wx", mode: 0o600,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

async function assertReviewed(path: string, source: string, result: FeatureVideos[]) {
  let review: unknown;
  try {
    review = JSON.parse(await readFile(path, "utf8"));
  } catch (cause) {
    throw new Error("Missing or invalid per-video review", { cause });
  }
  const expected = reviewFor(source, result);
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    throw new Error("Invalid per-video review");
  }
  const actual = review as { source?: unknown; result?: unknown; videos?: unknown };
  if (actual.source !== expected.source || actual.result !== expected.result ||
      !Array.isArray(actual.videos) || actual.videos.length !== expected.videos.length) {
    throw new Error("Per-video review does not match this preview");
  }
  const entries = new Map<string, { id?: unknown; title?: unknown; feature?: unknown; approved?: unknown }>();
  for (const entry of actual.videos) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string" || entries.has(entry.id)) {
      throw new Error("Invalid per-video review entries");
    }
    entries.set(entry.id, entry);
  }
  for (const item of expected.videos) {
    const entry = entries.get(item.id);
    if (!entry || entry.approved !== true || entry.title !== item.title ||
        digest(entry.feature) !== digest(item.feature)) {
      throw new Error(`Missing or mismatched review for video ${item.id}`);
    }
  }
}

export async function runReclassification(args: string[], options?: RunOptions): Promise<void> {
  const write = parseWriteFlag(args);
  const target = options?.outputPath ?? outputPath;
  const reviewPath = options?.reviewPath ?? path.resolve(path.dirname(target), "reclassification-review.local");
  const overridesPath = options?.overridesPath ?? path.resolve(path.dirname(target), "reclassification-overrides.local");
  const resolutionsPath = options?.resolutionsPath ?? path.resolve(path.dirname(target), "reclassification-resolutions.local");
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
  const overrides = await loadOverrides(overridesPath, groups);
  const resolutions = await loadResolutions(resolutionsPath, groups);
  const source = digest(sourceBytes.toString("base64"));
  const cache = await openReclassificationCache(
    options?.cachePath ?? path.resolve(path.dirname(outputPath), "reclassification-cache.local"),
    classifierEndpoint, osmEndpoint, services, write
  );
  if (write) cache.assertPreview(source);
  const result = await reclassifyCatalog(groups, {
    ...cache.services,
    classify: (video, feature) => overrides[video.id]
      ? Promise.resolve(structuredClone(overrides[video.id]))
      : cache.services.classify(video, feature),
    resolveVideoFeature: async (video, classification) => {
      const entry = resolutions[video.id];
      if (!entry) return undefined;
      if (digest(entry.classification) !== digest(classification)) {
        throw new Error(`Resolution override classification mismatch for video ${video.id}`);
      }
      return structuredClone(entry.feature);
    },
  });
  const countryMappings = JSON.parse(await readFile(
    path.resolve(path.dirname(outputPath), "country-iso-codes.json"), "utf8"
  )) as Record<string, string>;
  validateCountryMappings(result, countryMappings);
  if (write) {
    cache.assertResult(result);
    await assertReviewed(reviewPath, source, result);
  } else {
    await cache.savePreview(source, result);
    await createReview(reviewPath, source, result);
  }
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
