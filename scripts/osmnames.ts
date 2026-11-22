import type { MappedVideoLevel, OsmFeature, OSMType } from "../src/types";

export interface OsmFeatureQuery {
  searchQuery: string;
  name: string;
  level: MappedVideoLevel;
  countryCode?: string;
}

export interface OsmFeatureResolverOptions {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

interface OsmNamesResult {
  osm_id: number | string;
  osm_type: string;
  name?: string | null;
  alternative_names?: string | null;
  display_name?: string | null;
  lat?: number | string | null;
  lon?: number | string | null;
  importance?: number | null;
  class?: string | null;
  type?: string | null;
  admin_level?: number | string | null;
  country_code?: string | null;
}

type OsmNamesResponse = OsmNamesResult[] | { results: OsmNamesResult[] };

function parseOsmNamesPayload(raw: string): OsmNamesResponse {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("OSMNames response was empty");
  }

  let payload: unknown;
  try {
    try {
      payload = JSON.parse(trimmed);
    } catch {
      const match = trimmed.match(/^[^(]*\((.*)\)\s*;?\s*$/s);
      if (!match) {
        throw new Error("Response was neither JSON nor JSONP");
      }
      payload = JSON.parse(match[1]);
    }
  } catch (error) {
    throw new Error("Failed to parse OSMNames response", { cause: error });
  }

  const results = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.results)
      ? payload.results
      : undefined;
  if (!results) {
    throw new Error("Malformed OSMNames response: expected a results array");
  }

  if (!results.every(isOsmNamesResult)) {
    throw new Error("Malformed OSMNames response: invalid result entry");
  }

  return Array.isArray(payload)
    ? (results as OsmNamesResult[])
    : { results: results as OsmNamesResult[] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isOsmNamesResult(value: unknown): value is OsmNamesResult {
  if (!isRecord(value)) return false;
  const id = value.osm_id;
  const validId =
    (typeof id === "number" && Number.isSafeInteger(id) && id > 0) ||
    (typeof id === "string" && /^[1-9]\d*$/.test(id));
  const optionalString = (key: string) =>
    value[key] === undefined ||
    value[key] === null ||
    typeof value[key] === "string";
  const optionalCoordinate = (key: string) =>
    value[key] === undefined ||
    value[key] === null ||
    typeof value[key] === "number" ||
    typeof value[key] === "string";
  return (
    validId &&
    typeof value.osm_type === "string" &&
    ["name", "alternative_names", "display_name", "class", "type", "country_code"].every(
      optionalString
    ) &&
    ["lon", "lat", "admin_level"].every(optionalCoordinate) &&
    (value.importance === undefined ||
      value.importance === null ||
      (typeof value.importance === "number" &&
        Number.isFinite(value.importance)))
  );
}

function parseAdminLevel(
  value: number | string | null | undefined
): number | undefined {
  if (value === undefined || value === null) return undefined;
  const numeric =
    typeof value === "number" ? value : Number.parseInt(value, 10);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function levelFromAdminLevel(
  adminLevel: number | undefined
): MappedVideoLevel | undefined {
  if (adminLevel === undefined) return undefined;
  if (adminLevel <= 2) return "country";
  if (adminLevel <= 6) return "region";
  if (adminLevel <= 10) return "city";
  return undefined;
}

function determineLevelFromResult(
  result: OsmNamesResult
): MappedVideoLevel | undefined {
  const adminLevel = levelFromAdminLevel(parseAdminLevel(result.admin_level));
  if (adminLevel) return adminLevel;

  const cls = result.class?.toLowerCase();
  const type = result.type?.toLowerCase();
  if (cls !== "place") return undefined;

  switch (type) {
    case "country":
      return "country";
    case "state":
    case "province":
    case "region":
    case "territory":
      return "region";
    case "city":
    case "town":
    case "municipality":
    case "borough":
    case "village":
    case "hamlet":
    case "locality":
    case "suburb":
      return "city";
    default:
      return undefined;
  }
}

function mapOsmType(osmType: string): OSMType | undefined {
  switch (osmType.toLowerCase()) {
    case "relation":
    case "r":
      return "relation";
    case "way":
    case "w":
      return "way";
    case "node":
    case "n":
      return "node";
    default:
      return undefined;
  }
}

function matchesRequestedLevel(
  result: OsmNamesResult,
  requested: MappedVideoLevel
): boolean {
  const derived = determineLevelFromResult(result);
  return derived === undefined || derived === requested;
}

function scoreResult(
  result: OsmNamesResult,
  requestedLevel: MappedVideoLevel,
  targetName: string,
  countryCode?: string
): number {
  const importance = Number(result.importance ?? 0);
  let score = Number.isFinite(importance) ? importance : 0;
  const derivedLevel = determineLevelFromResult(result);

  if (derivedLevel === requestedLevel) score += 5;
  else if (derivedLevel) score -= 2;

  if (
    countryCode &&
    result.country_code?.toLowerCase() === countryCode.toLowerCase()
  ) {
    score += 2;
  }

  const target = targetName.toLowerCase();
  for (const candidate of [result.name, result.display_name]) {
    if (!candidate) continue;
    const normalized = candidate.toLowerCase();
    if (normalized === target) {
      score += 3;
      break;
    }
    if (normalized.includes(target)) {
      score += 1.5;
      break;
    }
  }
  return score;
}

function nameMatch(result: OsmNamesResult, targetName: string): number {
  const normalize = (value: string) => value.trim().normalize("NFKC").toLowerCase();
  const target = normalize(targetName);
  if (result.name && normalize(result.name) === target) return 2;
  if (result.alternative_names?.split(",").some((name) => normalize(name) === target)) return 1;
  return 0;
}

function asResultArray(payload: OsmNamesResponse): OsmNamesResult[] {
  return Array.isArray(payload) ? payload : payload.results;
}

export function createOsmFeatureResolver(
  options: OsmFeatureResolverOptions
): (query: OsmFeatureQuery) => Promise<OsmFeature | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const featureCache = new Map<string, OsmFeature>();

  return async (query) => {
    const searchQuery =
      query.searchQuery.trim().replace(/^q=/i, "").trim() || query.name;
    const normalizedCountry = query.countryCode?.trim().toLowerCase();
    const cacheKey = JSON.stringify([
      query.level,
      normalizedCountry,
      searchQuery.toLowerCase(),
      query.name.trim().normalize("NFKC").toLowerCase(),
    ]);
    const cached = featureCache.get(cacheKey);
    if (cached) return cached;

    const countrySegment = normalizedCountry
      ? `/${normalizedCountry.toUpperCase()}`
      : "";
    const requestUrl = new URL(
      `${options.baseUrl.replace(/\/$/, "")}${countrySegment}/q/${encodeURIComponent(searchQuery)}.js`
    );
    requestUrl.searchParams.set("key", options.apiKey);
    requestUrl.searchParams.set("limit", "10");

    const response = await fetchImpl(requestUrl.href);
    if (!response.ok) {
      throw new Error(
        `OSMNames request failed: ${response.status} ${response.statusText}`
      );
    }

    let payload: OsmNamesResponse;
    try {
      payload = parseOsmNamesPayload(await response.text());
    } catch (error) {
      throw error instanceof Error
        ? error
        : new Error("Failed to parse OSMNames response", { cause: error });
    }

    const results = asResultArray(payload);
    if (!results.length) return null;

    const filteredByLevel = results.filter((result) =>
      matchesRequestedLevel(result, query.level)
    );
    const filteredByCountry = (result: OsmNamesResult) =>
      !normalizedCountry ||
      result.country_code?.toLowerCase() === normalizedCountry;
    const levelAndCountryMatches = filteredByLevel.filter(filteredByCountry);
    const candidates = (levelAndCountryMatches.length
      ? levelAndCountryMatches
      : filteredByLevel.filter(
          (result) => !normalizedCountry || !result.country_code
        )).filter((result) => nameMatch(result, query.name) > 0);
    const bestEntry = candidates
      .map((result, index) => ({
        result,
        nameMatch: nameMatch(result, query.name),
        score:
          scoreResult(
            result,
            query.level,
            query.name,
            normalizedCountry ?? query.countryCode
          ) -
          index * 0.05,
      }))
      .sort((a, b) => b.nameMatch - a.nameMatch || b.score - a.score)[0]?.result;

    if (!bestEntry) return null;

    const osmType = mapOsmType(bestEntry.osm_type);
    if (!osmType) {
      throw new Error(
        `OSMNames result has unsupported osm_type: ${bestEntry.osm_type}`
      );
    }

    const feature: OsmFeature = {
      osmId: String(bestEntry.osm_id),
      osmType,
      level: determineLevelFromResult(bestEntry) ?? query.level,
      name: bestEntry.name ?? bestEntry.display_name ?? query.name,
    };
    const lon =
      typeof bestEntry.lon === "number"
        ? bestEntry.lon
        : typeof bestEntry.lon === "string" && bestEntry.lon.trim() !== ""
          ? Number(bestEntry.lon)
          : Number.NaN;
    const lat =
      typeof bestEntry.lat === "number"
        ? bestEntry.lat
        : typeof bestEntry.lat === "string" && bestEntry.lat.trim() !== ""
          ? Number(bestEntry.lat)
          : Number.NaN;
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      feature.center = [lon, lat];
    }

    featureCache.set(cacheKey, feature);
    return feature;
  };
}
