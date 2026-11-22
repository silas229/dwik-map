// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeGeographicFeature, VideoEntry } from "../src/types";
import { createVideoClassifier } from "./video-classifier";
import { runReclassification } from "./reclassify-videos";

const video: VideoEntry = {
  id: "abcdefghijk",
  title: "Berlin",
  description: "A video about Berlin",
  videoUrl: "https://example.com/video",
  thumbnail: "https://example.com/image",
};
const legacyFeature: RuntimeGeographicFeature = {
  level: "city",
  name: "Old Berlin",
  osmId: "123",
  osmType: "relation",
};
const city = {
  level: "city",
  name: "Berlin",
  continent: "Europe",
  countryIso3: "DEU",
  searchQuery: "Berlin, Germany",
  countryCode: "DE",
};
const world = {
  level: "world",
  name: "Welt",
  continent: null,
  countryIso3: null,
  searchQuery: null,
  countryCode: null,
};
const continent = {
  level: "continent",
  name: "Europa",
  continent: "Europe",
  countryIso3: null,
  searchQuery: null,
  countryCode: null,
};

function openAiResponse(value: unknown): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(value) } }],
  }), { status: 200 });
}

function classifierWith(fetchImpl: typeof fetch) {
  return createVideoClassifier({
    apiKey: "test-key",
    baseUrl: "https://example.com/chat/completions",
    fetchImpl,
  });
}

const directories: string[] = [];

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("createVideoClassifier", () => {
  it.each([
    [world, { level: "world", name: "Welt" }],
    [continent, { level: "continent", name: "Europa", continent: "Europe" }],
    [city, city],
    [{ ...city, level: "country", countryCode: null }, {
      level: "country", name: "Berlin", continent: "Europe",
      countryIso3: "DEU", searchQuery: "Berlin, Germany",
    }],
    [{ ...city, level: "region" }, { ...city, level: "region" }],
  ])("converts structured $level output", async (output, expected) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(openAiResponse(output));
    const classify = classifierWith(fetchImpl);
    await expect(classify(video, legacyFeature)).resolves.toEqual(expected);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://example.com/chat/completions");
    expect(options?.headers).toMatchObject({ Authorization: "Bearer test-key" });
    const body = JSON.parse(String(options?.body));
    expect(body.model).toBe("gpt-5-nano");
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
    expect(body.response_format.json_schema.schema.required).toEqual([
      "level", "name", "continent", "countryIso3", "searchQuery", "countryCode",
    ]);
    expect(body.response_format.json_schema.schema.properties.level.enum).toEqual([
      "world", "continent", "country", "region", "city",
    ]);
    expect(body.response_format.json_schema.schema.properties.countryIso3.anyOf[0].pattern).toBe("^[A-Z]{3}$");
    expect(body.response_format.json_schema.schema.properties.countryCode.anyOf[0].pattern).toBe("^[A-Za-z]{2}$");
    expect(JSON.stringify(body.messages)).toContain(video.title);
    expect(JSON.stringify(body.messages)).toContain(video.description);
    expect(JSON.stringify(body.messages)).toContain(legacyFeature.name);
  });

  it.each([
    { ...city, level: "planet" },
    { ...city, name: " " },
    { ...city, continent: "Atlantis" },
    { ...city, countryIso3: "deu" },
    { ...city, searchQuery: "" },
    { ...city, countryCode: "DEU" },
    { ...city, countryCode: undefined },
    { ...city, unexpected: true },
    { ...world, countryIso3: "DEU" },
    { ...continent, continent: null },
    { ...city, continent: null },
  ])("rejects invalid structured output for $level", async (output) => {
    const classify = classifierWith(vi.fn<typeof fetch>().mockResolvedValue(openAiResponse(output)));
    await expect(classify(video, legacyFeature)).rejects.toThrow(video.id);
  });

  it.each([
    new Response("bad", { status: 503, statusText: "Unavailable" }),
    new Response("not JSON", { status: 200 }),
    new Response(JSON.stringify({ choices: [{ message: { content: "{bad" } }] }), { status: 200 }),
    new Response(JSON.stringify({ choices: [{ message: { refusal: "no" } }] }), { status: 200 }),
  ])("reports response errors with the video ID", async (response) => {
    const classify = classifierWith(vi.fn<typeof fetch>().mockResolvedValue(response));
    await expect(classify(video, legacyFeature)).rejects.toThrow(video.id);
  });

  it("reports network failures with the video ID", async () => {
    const classify = classifierWith(vi.fn<typeof fetch>().mockRejectedValue(new Error("network")));
    await expect(classify(video, legacyFeature)).rejects.toThrow(video.id);
  });
});

describe("reclassification command", () => {
  async function setup() {
    const directory = path.resolve("scripts", `.classifier-test-${randomUUID()}`);
    directories.push(directory);
    await mkdir(directory);
    const outputPath = path.join(directory, "videos.json");
    const cachePath = path.join(directory, "cache.local");
    const groups = [{ feature: legacyFeature, videos: [video] }];
    const original = JSON.stringify(groups);
    await writeFile(outputPath, original);
    const reviewPath = path.join(directory, "review.local");
    return { options: { outputPath, cachePath, reviewPath }, groups, original };
  }

  async function approveReview(reviewPath: string) {
    const review = JSON.parse(await readFile(reviewPath, "utf8"));
    for (const entry of review.videos) entry.approved = true;
    await writeFile(reviewPath, JSON.stringify(review));
  }

  it.each([false, true])("previews the catalog and writes only when requested: %s", async (write) => {
    const { options, original } = await setup();
    vi.stubEnv("OPENAI_API_KEY", "openai-key");
    vi.stubEnv("OSMNAMES_API_KEY", "osm-key");
    vi.stubEnv("YOUTUBE_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(openAiResponse(world)));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await runReclassification([], options);
    if (write) {
      await approveReview(options.reviewPath);
      await runReclassification(["--write"], options);
    }
    expect(log).toHaveBeenCalledWith(expect.stringContaining(video.id));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("world"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Welt"));
    if (write) {
      expect(JSON.parse(await readFile(options.outputPath, "utf8"))).toEqual(
        [{ feature: { level: "world", name: "Welt" }, videos: [video] }]
      );
    } else expect(await readFile(options.outputPath, "utf8")).toBe(original);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("resolves mapped locations using OSMNames before writing", async () => {
    const { options } = await setup();
    vi.stubEnv("OPENAI_API_KEY", "openai-key");
    vi.stubEnv("OSMNAMES_API_KEY", "osm-key");
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(openAiResponse(city))
      .mockResolvedValueOnce(new Response(JSON.stringify([{
        osm_id: 456, osm_type: "relation", name: "Berlin",
        class: "place", type: "city", country_code: "de",
        lon: 13.4, lat: 52.5,
      }])));
    vi.stubGlobal("fetch", fetchImpl);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await runReclassification([], options);
    await approveReview(options.reviewPath);
    await runReclassification(["--write"], options);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0][0])).toBe("https://api.openai.com/v1/chat/completions");
    expect(String(fetchImpl.mock.calls[1][0])).toContain("/DE/q/Berlin%2C%20Germany.js");
    expect(JSON.parse(await readFile(options.outputPath, "utf8"))).toEqual(
      [{
        feature: {
          level: "city", name: "Berlin", osmId: "456", osmType: "relation",
          center: [13.4, 52.5], continent: "Europe", countryIso3: "DEU",
        },
        videos: [video],
      }],
    );
  });

  it("does not write when OSM resolution fails", async () => {
    const { options, original } = await setup();
    vi.stubEnv("OPENAI_API_KEY", "openai-key");
    vi.stubEnv("OSMNAMES_API_KEY", "osm-key");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>()
      .mockResolvedValueOnce(openAiResponse(city))
      .mockResolvedValueOnce(new Response("[]")));
    await expect(runReclassification([], options)).rejects.toThrow(video.id);
    expect(await readFile(options.outputPath, "utf8")).toBe(original);
  });

  it("rejects unexpected arguments before accessing data or services", async () => {
    await expect(runReclassification(["--wrong"])).rejects.toThrow("Unexpected argument");
  });

  it("requires keys when a service must be called", async () => {
    const { options } = await setup();
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OSMNAMES_API_KEY", "osm-key");
    await expect(runReclassification([], options)).rejects.toThrow("OPENAI_API_KEY");
    vi.stubEnv("OPENAI_API_KEY", "openai-key");
    vi.stubEnv("OSMNAMES_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(openAiResponse(city)));
    await expect(runReclassification([], options)).rejects.toThrow("OSMNAMES_API_KEY");
  });
});
