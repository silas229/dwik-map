import type {
  Continent,
  MappedVideoLevel,
  RuntimeGeographicFeature,
  VideoEntry,
} from "../src/types";

export type VideoClassification =
  | { level: "world"; name: string }
  | { level: "continent"; name: string; continent: Continent }
  | {
      level: MappedVideoLevel;
      name: string;
      searchQuery: string;
      countryIso3: string;
      continent: Continent;
      countryCode?: string;
    };

export interface VideoClassifierOptions {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

const CONTINENTS: readonly Continent[] = [
  "Africa", "Antarctica", "Asia", "Europe", "North America", "Oceania",
  "South America",
];
const FIELDS = [
  "level", "name", "continent", "countryIso3", "searchQuery", "countryCode",
] as const;
const schema = {
  type: "object",
  additionalProperties: false,
  required: FIELDS,
  properties: {
    level: { type: "string", enum: ["world", "continent", "country", "region", "city"] },
    name: { type: "string" },
    continent: { anyOf: [{ type: "string", enum: CONTINENTS }, { type: "null" }] },
    countryIso3: { anyOf: [{ type: "string", pattern: "^[A-Z]{3}$" }, { type: "null" }] },
    searchQuery: { type: ["string", "null"] },
    countryCode: { anyOf: [{ type: "string", pattern: "^[A-Za-z]{2}$" }, { type: "null" }] },
  },
};
const model = "gpt-5-nano";
const systemPrompt = "Klassifiziere das wichtigste geografische Thema dieses Videos als world, continent, country, region oder city. Nutze Titel und Beschreibung; der bisherige Ort ist nur ein Hinweis und kann falsch sein. Gib einen deutschen Namen an. Für world setze continent, countryIso3, searchQuery und countryCode auf null. Für continent gib den kanonischen englischen Kontinent an und setze die übrigen Felder auf null. Für country, region und city gib den Kontinent, ISO-3166-1-Alpha-3-Code und eine eindeutige OSMNames-Suchanfrage an; countryCode ist ein optionaler ISO-Alpha-2-Code oder null.";
export const classifierCacheVersion = { model, schema, systemPrompt, version: 1 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseClassification(value: unknown): VideoClassification {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== FIELDS.length ||
    !FIELDS.every((key) => Object.hasOwn(value, key)) ||
    typeof value.name !== "string" ||
    !value.name.trim()
  ) {
    throw new Error("Invalid classification shape");
  }
  const { level, name, continent, countryIso3, searchQuery, countryCode } = value;
  const hasContinent =
    typeof continent === "string" && CONTINENTS.includes(continent as Continent);
  if (
    level === "world" && continent === null && countryIso3 === null &&
    searchQuery === null && countryCode === null
  ) {
    return { level, name };
  }
  if (
    level === "continent" && hasContinent && countryIso3 === null &&
    searchQuery === null && countryCode === null
  ) {
    return { level, name, continent: continent as Continent };
  }
  if (
    (level === "country" || level === "region" || level === "city") &&
    hasContinent && typeof countryIso3 === "string" &&
    /^[A-Z]{3}$/.test(countryIso3) &&
    typeof searchQuery === "string" && searchQuery.trim().length > 0 &&
    (countryCode === null ||
      (typeof countryCode === "string" && /^[A-Za-z]{2}$/.test(countryCode)))
  ) {
    return {
      level, name, continent: continent as Continent, countryIso3, searchQuery,
      ...(countryCode === null ? {} : { countryCode }),
    };
  }
  throw new Error("Invalid classification fields");
}

export function createVideoClassifier(
  options: VideoClassifierOptions
): (video: VideoEntry, currentFeature: RuntimeGeographicFeature) => Promise<VideoClassification> {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (video, currentFeature) => {
    try {
      const response = await fetchImpl(options.baseUrl, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          model,
          response_format: {
            type: "json_schema",
            json_schema: { name: "video_geography", strict: true, schema },
          },
          messages: [
            {
              role: "system",
              content: systemPrompt,
            },
            {
              role: "user",
              content: JSON.stringify({
                title: video.title,
                description: video.description ?? "",
                currentFeature,
              }),
            },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(`OpenAI request failed: ${response.status} ${response.statusText}`);
      }
      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.choices) ||
          !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message) ||
          typeof payload.choices[0].message.content !== "string") {
        throw new Error("OpenAI returned no classification");
      }
      return parseClassification(JSON.parse(payload.choices[0].message.content));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Failed to classify video ${video.id}: ${detail}`, { cause });
    }
  };
}
