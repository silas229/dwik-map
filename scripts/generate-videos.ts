import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  FeatureKey,
  FeatureVideos,
  OsmFeature,
  VideoEntry,
  VideoLevel,
  OSMType,
} from "../src/types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = path.resolve(__dirname, "../");
const DATA_DIR = path.join(ROOT_DIR, "data");
const OUTPUT_PATH = path.join(DATA_DIR, "videos.json");

const DEFAULT_CHANNEL_ID = "UCpowGd5wTdcU3a926YehtUg"; // @dieweltinkarten
const OSMNAMES_BASE_URL =
  process.env.OSMNAMES_BASE_URL ?? "https://search.osmnames.org";
const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const OPENAI_API_URL =
  process.env.OPENAI_API_URL ?? "https://api.openai.com/v1/chat/completions";

const YOUTUBE_API_KEY = requireEnv("YOUTUBE_API_KEY");
const OPENAI_API_KEY = requireEnv("OPENAI_API_KEY");
const OSMNAMES_API_KEY = requireEnv("OSMNAMES_API_KEY");
const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-5-nano";
const YOUTUBE_CHANNEL_ID = process.env.YOUTUBE_CHANNEL_ID ?? DEFAULT_CHANNEL_ID;
const YOUTUBE_MAX_RESULTS = Number.parseInt(
  process.env.YOUTUBE_MAX_RESULTS ?? "200",
  10
);

const featureCache = new Map<string, OsmFeature>();

const ENTITY_TO_LEVEL: Record<ExtractionResult["entityType"], VideoLevel> = {
  country: "country",
  region: "region",
  city: "city",
};

interface YouTubeSearchResponse {
  nextPageToken?: string;
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      thumbnails?: Record<
        string,
        {
          url?: string;
        }
      >;
    };
  }>;
}

interface YouTubeVideo {
  id: string;
  title: string;
  description: string;
  publishedAt?: string;
  thumbnail: string;
}

interface ExtractionResult {
  name: string;
  entityType: "country" | "region" | "city";
  searchQuery: string;
  countryCode?: string;
}

interface OsmNamesResult {
  osm_id: number;
  osm_type: string;
  name?: string;
  display_name?: string;
  lat?: number | string;
  lon?: number | string;
  importance?: number;
  class?: string;
  type?: string;
  admin_level?: number | string;
  country_code?: string;
}

type OsmNamesResponse =
  | OsmNamesResult[]
  | {
      results?: OsmNamesResult[];
    };

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseOsmNamesPayload(raw: string): OsmNamesResponse {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { results: [] };
  }

  try {
    return JSON.parse(trimmed) as OsmNamesResponse;
  } catch (jsonError) {
    const match = trimmed.match(/^[^(]*\((.*)\)\s*;?\s*$/s);
    if (!match) {
      throw jsonError;
    }
    const inner = match[1];
    return JSON.parse(inner) as OsmNamesResponse;
  }
}

function parseAdminLevel(
  value: number | string | undefined
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const numeric =
    typeof value === "number" ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function levelFromAdminLevel(
  adminLevel: number | undefined
): VideoLevel | undefined {
  if (adminLevel === undefined) {
    return undefined;
  }

  if (adminLevel <= 2) {
    return "country";
  }
  if (adminLevel <= 6) {
    return "region";
  }
  if (adminLevel <= 10) {
    return "city";
  }
  return undefined;
}

function determineLevelFromResult(
  result: OsmNamesResult
): VideoLevel | undefined {
  const adminLevel = levelFromAdminLevel(parseAdminLevel(result.admin_level));
  if (adminLevel) {
    return adminLevel;
  }

  const cls = result.class?.toLowerCase();
  const type = result.type?.toLowerCase();

  if (cls === "place") {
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

  if (cls === "boundary" && type === "administrative") {
    return undefined; // rely on admin_level if available
  }

  return undefined;
}

function mapOsmType(osmType: string): OSMType | undefined {
  const normalized = osmType.toLowerCase();
  switch (normalized) {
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
  requested: VideoLevel
): boolean {
  const derived = determineLevelFromResult(result);
  return derived === undefined || derived === requested;
}

function scoreResult(
  result: OsmNamesResult,
  requestedLevel: VideoLevel,
  targetName: string,
  countryCode?: string
): number {
  const importance = Number(result.importance ?? 0);
  let score = Number.isFinite(importance) ? importance : 0;
  const derivedLevel = determineLevelFromResult(result);

  if (derivedLevel === requestedLevel) {
    score += 5;
  } else if (derivedLevel && derivedLevel !== requestedLevel) {
    score -= 2;
  }

  if (countryCode) {
    const resultCode = result.country_code?.toLowerCase();
    if (resultCode === countryCode.toLowerCase()) {
      score += 2;
    }
  }

  const target = targetName.toLowerCase();
  const candidates = [result.name, result.display_name];
  for (const candidate of candidates) {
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

function toVideoEntry(video: YouTubeVideo): VideoEntry {
  return {
    id: video.id,
    title: video.title,
    description: video.description,
    videoUrl: `https://www.youtube.com/watch?v=${video.id}`,
    thumbnail: video.thumbnail,
    youtubeVideoId: video.id,
    publishedAt: video.publishedAt,
  };
}

async function fetchChannelVideos(): Promise<YouTubeVideo[]> {
  const videos: YouTubeVideo[] = [];
  let pageToken: string | undefined;
  const pageSize = 50;

  do {
    const remaining = YOUTUBE_MAX_RESULTS - videos.length;
    if (remaining <= 0) break;

    const url = new URL(`${YOUTUBE_API_BASE}/search`);
    url.searchParams.set("key", YOUTUBE_API_KEY);
    url.searchParams.set("channelId", YOUTUBE_CHANNEL_ID);
    url.searchParams.set("part", "snippet");
    url.searchParams.set("order", "date");
    url.searchParams.set("type", "video");
    url.searchParams.set(
      "maxResults",
      Math.min(pageSize, remaining).toString()
    );
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const response = await fetch(url.href);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch YouTube videos: ${response.status} ${response.statusText}`
      );
    }

    const data = (await response.json()) as YouTubeSearchResponse;
    for (const item of data.items ?? []) {
      const id = item.id?.videoId;
      const snippet = item.snippet;
      if (!id || !snippet || !snippet.title) {
        continue;
      }

      const thumbnail =
        snippet.thumbnails?.maxres?.url ??
        snippet.thumbnails?.high?.url ??
        snippet.thumbnails?.medium?.url ??
        snippet.thumbnails?.default?.url ??
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

      videos.push({
        id,
        title: snippet.title,
        description: snippet.description ?? "",
        publishedAt: snippet.publishedAt,
        thumbnail,
      });
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return videos;
}

async function extractFeature(
  video: YouTubeVideo
): Promise<ExtractionResult | null> {
  const response = await fetch(OPENAI_API_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "feature_extraction",
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["name", "entityType", "searchQuery"],
            properties: {
              name: {
                type: "string",
                description: "Der Name des geografischen Objekts auf Deutsch.",
              },
              entityType: {
                type: "string",
                enum: ["country", "region", "city"],
                description:
                  "Kategorisierung des Objekts (Land, Region, Stadt).",
              },
              searchQuery: {
                type: "string",
                description:
                  "Eine Suchanfrage für OSMNames, die den Ort eindeutig macht (z. B. 'Yangon, Myanmar').",
              },
              countryCode: {
                type: "string",
                pattern: "^[A-Za-z]{2}$",
                description:
                  "Optionaler ISO 3166-1 Alpha-2 Code des Landes (z. B. 'DE' für Deutschland).",
              },
            },
          },
        },
      },
      messages: [
        {
          role: "system",
          content:
            "Du liest Titel und Beschreibungen von deutschsprachigen YouTube-Videos über Geografie. Bestimme das wichtigste geografische Objekt (Land, Region oder Stadt) und formuliere eine klare OSMNames-Suchanfrage (z. B. 'Ort, Land'). Ergänze optional einen ISO-Ländercode, falls er bei der Disambiguierung hilft.",
        },
        {
          role: "user",
          content: `Titel: ${video.title}\nBeschreibung: ${video.description}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    console.warn(
      `OpenAI extraction failed for ${video.id}: ${response.status} ${response.statusText}`
    );
    return null;
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const rawContent = data.choices?.[0]?.message?.content;
  if (!rawContent) {
    console.warn(`OpenAI returned no content for ${video.id}`);
    return null;
  }

  try {
    const parsed = JSON.parse(rawContent) as ExtractionResult;
    return parsed;
  } catch (error) {
    console.warn(`Failed to parse OpenAI response for ${video.id}: ${error}`);
    return null;
  }
}

async function fetchOsmFeature(
  searchQuery: string,
  name: string,
  level: VideoLevel,
  countryCode?: string
): Promise<OsmFeature | null> {
  const query = searchQuery.trim() || name;
  const normalizedCountry = countryCode?.trim().toLowerCase();
  const cacheKey = `${level}|${normalizedCountry ?? ""}|${query.toLowerCase()}`;
  const cached = featureCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const base = OSMNAMES_BASE_URL.replace(/\/$/, "");
  const countrySegment = normalizedCountry
    ? normalizedCountry.toUpperCase()
    : "search-planet";
  const encodedQuery = encodeURIComponent(query);
  const requestUrl = new URL(`${base}/${countrySegment}/q/${encodedQuery}.js`);
  requestUrl.searchParams.set("key", OSMNAMES_API_KEY);
  requestUrl.searchParams.set("limit", "10");

  const response = await fetch(requestUrl.href);
  if (!response.ok) {
    console.warn(
      `OSMNames request failed for ${name}: ${response.status} ${response.statusText}`
    );
    return null;
  }

  const rawPayload = await response.text();
  let payload: OsmNamesResponse;
  try {
    payload = parseOsmNamesPayload(rawPayload);
  } catch (error) {
    console.warn(`Failed to parse OSMNames payload for ${name}:`, error);
    return null;
  }

  const results: OsmNamesResult[] = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.results)
    ? payload.results
    : [];

  if (!results.length) {
    console.warn(`OSMNames returned no results for ${name}`);
    return null;
  }

  const filteredByLevel = results.filter((result) =>
    matchesRequestedLevel(result, level)
  );
  const filteredByCountry = (entry: OsmNamesResult) =>
    !normalizedCountry ||
    entry.country_code?.toLowerCase() === normalizedCountry;

  const levelAndCountryMatches = filteredByLevel.filter(filteredByCountry);
  const candidates = levelAndCountryMatches.length
    ? levelAndCountryMatches
    : filteredByLevel.length
    ? filteredByLevel
    : results;

  const scored = candidates.map((result, index) => ({
    result,
    score:
      scoreResult(result, level, name, normalizedCountry ?? countryCode) -
      index * 0.05,
  }));

  const bestEntry = scored.sort((a, b) => b.score - a.score)[0]?.result;

  if (!bestEntry) {
    console.warn(`OSMNames yielded no suitable feature for ${name}`);
    return null;
  }

  const osmType = mapOsmType(bestEntry.osm_type);
  if (!osmType) {
    console.warn(
      `OSMNames result has unsupported osm_type for ${name}: ${bestEntry.osm_type}`
    );
    return null;
  }

  const lon = Number.parseFloat(String(bestEntry.lon ?? ""));
  const lat = Number.parseFloat(String(bestEntry.lat ?? ""));
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    console.warn(`OSMNames result missing coordinates for ${name}`);
    return null;
  }

  const inferredLevel = determineLevelFromResult(bestEntry) ?? level;

  const feature: OsmFeature = {
    osmId: String(bestEntry.osm_id),
    osmType,
    level: inferredLevel,
    name: bestEntry.name ?? bestEntry.display_name ?? name,
    center: [lon, lat],
  };

  featureCache.set(cacheKey, feature);
  return feature;
}

function sortVideos(videos: VideoEntry[]): VideoEntry[] {
  return videos.slice().sort((a, b) => {
    const aTime = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const bTime = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return bTime - aTime;
  });
}

async function buildLibrary(): Promise<FeatureVideos[]> {
  const videos = await fetchChannelVideos();
  const map = new Map<FeatureKey, FeatureVideos>();

  for (const video of videos) {
    const extraction = await extractFeature(video);
    if (!extraction) {
      continue;
    }

    const level = ENTITY_TO_LEVEL[extraction.entityType];
    if (!level) {
      console.warn(
        `Unsupported entity type for ${video.id}: ${extraction.entityType}`
      );
      continue;
    }
    const feature = await fetchOsmFeature(
      extraction.searchQuery || extraction.name,
      extraction.name,
      level,
      extraction.countryCode
    );
    if (!feature) {
      continue;
    }

    const featureKey: FeatureKey = `${feature.osmType}:${feature.osmId}`;
    const entry = toVideoEntry(video);

    const existing = map.get(featureKey);
    if (existing) {
      existing.videos.push(entry);
      existing.videos = sortVideos(existing.videos);
    } else {
      map.set(featureKey, {
        feature,
        videos: [entry],
      });
    }
  }

  const groups = Array.from(map.values());
  groups.sort((a, b) =>
    a.feature.name.localeCompare(b.feature.name, "de", {
      sensitivity: "base",
    })
  );

  return groups;
}

async function run() {
  const groups = await buildLibrary();
  if (!groups.length) {
    throw new Error(
      "No video groups generated; check API credentials and channel data."
    );
  }

  await writeFile(OUTPUT_PATH, `${JSON.stringify(groups, null, 2)}\n`, "utf-8");
  console.log(
    `Written ${groups.length} feature groups to ${path.relative(
      ROOT_DIR,
      OUTPUT_PATH
    )}`
  );
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
