import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";

const continents = new Set(["Africa", "Antarctica", "Asia", "Europe", "North America", "Oceania", "South America"]);

function validateFeature(feature, mapping) {
  if (!feature || typeof feature.name !== "string" || !feature.name.trim()) throw new Error("Invalid feature name");
  if (feature.level === "world") return;
  if (feature.level === "continent") {
    if (!continents.has(feature.continent)) throw new Error("Invalid continent");
    return;
  }
  if (!["country", "region", "city"].includes(feature.level) ||
      !["relation", "way", "node"].includes(feature.osmType) ||
      !/^[1-9]\d*$/.test(feature.osmId) ||
      !/^[A-Z]{3}$/.test(feature.countryIso3) || !continents.has(feature.continent)) {
    throw new Error("Invalid mapped feature");
  }
  if (feature.level === "country" && (feature.osmType !== "relation" || mapping[feature.osmId] !== feature.countryIso3)) {
    throw new Error("Invalid country relation mapping");
  }
  if (feature.level !== "country" && (!Array.isArray(feature.center) || feature.center.length !== 2 ||
      !Number.isFinite(feature.center[0]) || !Number.isFinite(feature.center[1]) ||
      Math.abs(feature.center[0]) > 180 || Math.abs(feature.center[1]) > 90)) {
    throw new Error("Invalid marker coordinates");
  }
}

export function validateWeeklyUpdate(original, updated, additions, oldMapping, newMapping) {
  for (const [id, code] of Object.entries(oldMapping)) {
    if (newMapping[id] !== code) throw new Error(`Existing country mapping changed: ${id}`);
  }
  for (const [id, code] of Object.entries(newMapping)) {
    if (!/^[1-9]\d*$/.test(id) || typeof code !== "string" || !/^[A-Z]{3}$/.test(code)) throw new Error("Invalid country mapping");
  }
  const expected = new Map();
  for (const group of original) {
    for (const video of group.videos) {
      if (expected.has(video.id)) throw new Error(`Duplicate original ID: ${video.id}`);
      expected.set(video.id, { video, feature: group.feature });
    }
  }
  for (const video of additions) {
    if (expected.has(video.id)) throw new Error(`Duplicate new ID: ${video.id}`);
    expected.set(video.id, { video });
  }
  const seen = new Set();
  const featureKeys = new Set();
  for (const group of updated) {
    const feature = group.feature;
    const key = feature.level === "world" ? "scope:world" :
      feature.level === "continent" ? `scope:continent:${feature.continent}` :
      `${feature.osmType}:${feature.osmId}`;
    if (featureKeys.has(key)) throw new Error(`Duplicate feature group: ${key}`);
    featureKeys.add(key);
    for (const video of group.videos) {
      const entry = expected.get(video.id);
      if (!entry || seen.has(video.id) || !isDeepStrictEqual(entry.video, video)) {
        throw new Error(`Unexpected or changed video: ${video.id}`);
      }
      if (entry.feature) {
        if (!isDeepStrictEqual(entry.feature, group.feature)) throw new Error(`Original feature changed: ${video.id}`);
      } else {
        validateFeature(group.feature, newMapping);
      }
      seen.add(video.id);
    }
  }
  if (seen.size !== expected.size) throw new Error("Some videos are missing from the update");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = process.argv.slice(2);
  if (paths.length !== 5) throw new Error("Expected original, updated, additions, old mapping and new mapping paths");
  const data = await Promise.all(paths.map(async (path) => JSON.parse(await readFile(path, "utf8"))));
  validateWeeklyUpdate(...data);
  console.log("Weekly update validation passed");
}
