import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type {
  Continent,
  MappedVideoLevel,
  VideoDatasetGroup,
} from "../src/types";
import { syncVideoCatalog } from "./catalog-sync";
import type { CatalogVideo, VideoClassification } from "./catalog-sync";
import { createOsmFeatureResolver } from "./osmnames";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = path.resolve(__dirname, "../");
const DATA_DIR = path.join(ROOT_DIR, "data");
const OUTPUT_PATH = path.join(DATA_DIR, "videos.json");

const DEFAULT_CHANNEL_ID = "UCpowGd5wTdcU3a926YehtUg"; // @dieweltinkarten
const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const DEFAULT_OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";
const CONTINENTS: readonly Continent[] = [
  "Africa",
  "Antarctica",
  "Asia",
  "Europe",
  "North America",
  "Oceania",
  "South America",
];
const ENTITY_TO_LEVEL: Record<
  VideoClassification["entityType"],
  MappedVideoLevel
> = {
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
      thumbnails?: Record<string, { url?: string }>;
    };
  }>;
}

interface ExtractionResult extends VideoClassification {
  countryCode?: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function fetchChannelVideos(): Promise<CatalogVideo[]> {
  const apiKey = requireEnv("YOUTUBE_API_KEY");
  const channelId = process.env.YOUTUBE_CHANNEL_ID ?? DEFAULT_CHANNEL_ID;
  const maxResults = Number.parseInt(
    process.env.YOUTUBE_MAX_RESULTS ?? "200",
    10
  );
  const videos: CatalogVideo[] = [];
  let pageToken: string | undefined;
  const pageSize = 50;

  do {
    const remaining = maxResults - videos.length;
    if (remaining <= 0) break;

    const url = new URL(`${YOUTUBE_API_BASE}/search`);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("channelId", channelId);
    url.searchParams.set("part", "snippet");
    url.searchParams.set("order", "date");
    url.searchParams.set("type", "video");
    url.searchParams.set("maxResults", Math.min(pageSize, remaining).toString());
    if (pageToken) url.searchParams.set("pageToken", pageToken);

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
      if (!id || !snippet?.title) continue;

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

function isExtractionResult(value: unknown): value is ExtractionResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    typeof result.name === "string" &&
    result.name.trim().length > 0 &&
    (result.entityType === "country" ||
      result.entityType === "region" ||
      result.entityType === "city") &&
    typeof result.searchQuery === "string" &&
    result.searchQuery.trim().length > 0 &&
    typeof result.countryIso3 === "string" &&
    /^[A-Z]{3}$/.test(result.countryIso3) &&
    CONTINENTS.includes(result.continent as Continent) &&
    (result.countryCode === undefined ||
      result.countryCode === null ||
      (typeof result.countryCode === "string" &&
        /^[A-Za-z]{2}$/.test(result.countryCode)))
  );
}

async function extractFeature(
  video: CatalogVideo
): Promise<VideoClassification | null> {
  const apiKey = requireEnv("OPENAI_API_KEY");
  const response = await fetch(
    process.env.OPENAI_API_URL ?? DEFAULT_OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL ?? "gpt-5-nano",
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "feature_extraction",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: [
                "name",
                "entityType",
                "searchQuery",
                "countryCode",
                "countryIso3",
                "continent",
              ],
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
                  anyOf: [
                    { type: "string", pattern: "^[A-Za-z]{2}$" },
                    { type: "null" },
                  ],
                  description:
                    "Optionaler ISO 3166-1 Alpha-2 Code des Landes.",
                },
                countryIso3: {
                  type: "string",
                  pattern: "^[A-Z]{3}$",
                  description: "ISO 3166-1 Alpha-3 code des Landes.",
                },
                continent: {
                  type: "string",
                  enum: CONTINENTS,
                  description: "Der Kontinent des geografischen Objekts.",
                },
              },
            },
          },
        },
        messages: [
          {
            role: "system",
            content:
              "Du liest Titel und Beschreibungen deutschsprachiger YouTube-Videos über Geografie. Bestimme das wichtigste geografische Objekt (Land, Region oder Stadt), formuliere eine klare OSMNames-Suchanfrage und ordne es einem ISO-3166-1-Alpha-3-Ländercode sowie einem Kontinent zu. Ergänze einen ISO-Alpha-2-Code, falls er bei der Disambiguierung hilft.",
          },
          {
            role: "user",
            content: `Titel: ${video.title}\nBeschreibung: ${video.description}`,
          },
        ],
      }),
    }
  );

  if (!response.ok) {
    throw new Error(
      `OpenAI extraction failed for ${video.id}: ${response.status} ${response.statusText}`
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  if (!rawContent) {
    throw new Error(`OpenAI returned no classification for ${video.id}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch (error) {
    throw new Error(`Failed to parse OpenAI response for ${video.id}`, {
      cause: error,
    });
  }
  if (!isExtractionResult(parsed)) {
    throw new Error(`Invalid geographic classification for ${video.id}`);
  }

  return {
    name: parsed.name,
    entityType: ENTITY_TO_LEVEL[parsed.entityType],
    searchQuery: parsed.searchQuery,
    countryCode:
      typeof parsed.countryCode === "string" ? parsed.countryCode : undefined,
    countryIso3: parsed.countryIso3,
    continent: parsed.continent,
  };
}

async function readExistingCatalog() {
  const raw = await readFile(OUTPUT_PATH, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Failed to parse existing catalog ${OUTPUT_PATH}`, {
      cause: error,
    });
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`Existing catalog ${OUTPUT_PATH} must contain an array`);
  }
  return parsed;
}

export async function writeCatalogAtomic(
  outputPath: string,
  groups: VideoDatasetGroup[]
): Promise<void> {
  const content = `${JSON.stringify(groups, null, 2)}\n`;
  const tempPath = path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath)}.${randomUUID()}.tmp`
  );
  let writeCompleted = false;
  try {
    await writeFile(tempPath, content, { encoding: "utf-8", flag: "wx" });
    writeCompleted = true;
    await rename(tempPath, outputPath);
  } catch (error) {
    if (
      writeCompleted ||
      !(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "EEXIST"
      )
    ) {
      await rm(tempPath, { force: true });
    }
    throw error;
  }
}

async function run(): Promise<void> {
  const resolveOsmFeature = createOsmFeatureResolver({
    apiKey: requireEnv("OSMNAMES_API_KEY"),
    baseUrl: process.env.OSMNAMES_BASE_URL ?? "https://search.osmnames.org",
  });

  await syncVideoCatalog({
    readCatalog: readExistingCatalog,
    fetchVideos: fetchChannelVideos,
    classify: extractFeature,
    resolve: resolveOsmFeature,
    writeCatalog: (groups) => writeCatalogAtomic(OUTPUT_PATH, groups),
  });
  console.log(`Catalog synchronized at ${path.relative(ROOT_DIR, OUTPUT_PATH)}`);
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
