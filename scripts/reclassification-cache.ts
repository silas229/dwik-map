import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { OsmFeature } from "../src/types";
import type { OsmFeatureQuery } from "./osmnames";
import {
  isValidResolvedFeature,
  isVideoClassification,
  type ReclassificationServices,
  type VideoClassification,
} from "./reclassification";
import { writeJsonAtomic } from "./write-json-atomic";
import { classifierCacheVersion } from "./video-classifier";

// Increment when resolver selection or parsing semantics change.
const RESOLVER_VERSION = "osmnames-v2";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, canonical(item)])
    );
  }
  return value;
}

export function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

interface CacheData {
  version: 1;
  classifications: Record<string, VideoClassification>;
  resolutions: Record<string, OsmFeature>;
  preview?: { source: string; config: string; result: string };
}

const hashPattern = /^[a-f0-9]{64}$/;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateCache(value: unknown): value is CacheData {
  if (!record(value) || value.version !== 1 ||
      Object.keys(value).some((key) => !["version", "classifications", "resolutions", "preview"].includes(key)) ||
      !record(value.classifications) || !record(value.resolutions)) return false;
  if (!Object.entries(value.classifications).every(([key, item]) => hashPattern.test(key) && isVideoClassification(item)) ||
      !Object.entries(value.resolutions).every(([key, item]) => hashPattern.test(key) && isValidResolvedFeature(item))) return false;
  if (value.preview === undefined) return true;
  return record(value.preview) &&
    Object.keys(value.preview).sort().join(",") === "config,result,source" &&
    [value.preview.source, value.preview.config, value.preview.result]
      .every((item) => typeof item === "string" && hashPattern.test(item));
}

export async function openReclassificationCache(
  cachePath: string,
  classifierEndpoint: string,
  osmEndpoint: string,
  services: ReclassificationServices,
  offline: boolean
) {
  let data: CacheData;
  try {
    const parsed: unknown = JSON.parse(await readFile(cachePath, "utf8"));
    if (!validateCache(parsed)) throw new Error("invalid cache structure");
    data = parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      data = { version: 1, classifications: {}, resolutions: {} };
    } else {
      throw new Error(`Cannot read reclassification cache ${cachePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  const config = digest([classifierCacheVersion, classifierEndpoint, RESOLVER_VERSION, osmEndpoint]);
  const persist = () => writeJsonAtomic(cachePath, data, { mode: 0o600 });
  const cachedServices: ReclassificationServices = {
    async classify(video, feature) {
      const key = digest([classifierCacheVersion, classifierEndpoint, video, feature]);
      const cached = data.classifications[key];
      if (cached) return structuredClone(cached);
      if (offline) throw new Error("Cached preview is incomplete; run a new preview");
      const result = await services.classify(video, feature);
      if (!isVideoClassification(result)) throw new Error("Invalid geographic classification shape");
      data.classifications[key] = result;
      try { await persist(); } catch (error) { delete data.classifications[key]; throw error; }
      return structuredClone(result);
    },
    async resolveOsmFeature(query: OsmFeatureQuery) {
      const key = digest([RESOLVER_VERSION, osmEndpoint, query]);
      const cached = data.resolutions[key];
      if (cached) {
        if (cached.level !== query.level) throw new Error("Invalid cached OSM feature level");
        return structuredClone(cached);
      }
      if (offline) throw new Error("Cached preview is incomplete; run a new preview");
      const result = await services.resolveOsmFeature(query);
      if (!result) return null;
      if (!isValidResolvedFeature(result) || result.level !== query.level) {
        throw new Error("Invalid OSM feature shape or level");
      }
      data.resolutions[key] = result;
      try { await persist(); } catch (error) { delete data.resolutions[key]; throw error; }
      return structuredClone(result);
    },
  };
  return {
    services: cachedServices,
    assertPreview(source: string) {
      if (!data.preview || data.preview.source !== source || data.preview.config !== config) {
        throw new Error("No matching validated preview; run the preview before --write");
      }
    },
    assertResult(result: unknown) {
      if (data.preview?.result !== digest(result)) throw new Error("Cached result differs from the validated preview");
    },
    async savePreview(source: string, result: unknown) {
      data.preview = { source, config, result: digest(result) };
      await persist();
    },
  };
}
