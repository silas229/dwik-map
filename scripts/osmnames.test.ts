import { describe, expect, it, vi } from "vitest";

import { createOsmFeatureResolver } from "./osmnames";

const cityResult = {
  osm_id: 1,
  osm_type: "relation",
  name: "Paris",
  country_code: "fr",
  lon: 2.35,
  lat: 48.86,
  class: "place",
  type: "city",
};

const query = {
  searchQuery: "Paris, France",
  name: "Paris",
  level: "city" as const,
  countryCode: "fr",
};

describe("createOsmFeatureResolver", () => {
  it("strips a query-parameter prefix from the search text", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify([cityResult]))
    );
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl,
    });

    await resolve({ ...query, searchQuery: "q=Paris" });
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.pathname).toBe("/FR/q/Paris.js");
  });

  it("uses the global search endpoint when no country code is supplied", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify([cityResult]))
    );
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl,
    });

    await resolve({ ...query, countryCode: undefined });
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.pathname).toBe("/q/Paris%2C%20France.js");
  });

  it("resolves the best matching OSMNames result", async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(JSON.stringify([cityResult]))
    );
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test/",
      fetchImpl,
    });

    await expect(resolve(query)).resolves.toEqual({
      osmId: "1",
      osmType: "relation",
      level: "city",
      name: "Paris",
      center: [2.35, 48.86],
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(String(fetchImpl.mock.calls[0][0])).toContain(
      "https://osmnames.test/FR/q/Paris%2C%20France.js"
    );
  });

  it("resolves a matching result without valid coordinates", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify([{ ...cityResult, lon: null, lat: null }]))
    );
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl,
    });

    await expect(resolve(query)).resolves.toEqual({
      osmId: "1",
      osmType: "relation",
      level: "city",
      name: "Paris",
    });
  });

  it("returns null when OSMNames has no results", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify([])));
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl,
    });

    await expect(resolve(query)).resolves.toBeNull();
  });

  it.each([
    ["country", { ...cityResult, country_code: "de" }],
    ["level", { ...cityResult, type: "country" }],
  ])("returns null for a conflicting %s", async (_constraint, result) => {
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl: async () => new Response(JSON.stringify([result])),
    });

    await expect(resolve(query)).resolves.toBeNull();
  });

  it("accepts a result with unknown country and level", async () => {
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl: async () =>
        new Response(
          JSON.stringify([{ ...cityResult, country_code: null, type: null }])
        ),
    });

    await expect(resolve(query)).resolves.toMatchObject({
      osmId: "1",
      level: "city",
    });
  });

  it("throws an explicit error for an HTTP failure", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("unavailable", { status: 503, statusText: "Down" })
    );
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl,
    });

    await expect(resolve(query)).rejects.toThrow(
      "OSMNames request failed: 503 Down"
    );
  });

  it("throws an explicit error for a malformed payload", async () => {
    const fetchImpl = vi.fn(async () => new Response("not JSON"));
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl,
    });

    await expect(resolve(query)).rejects.toThrow(
      "Failed to parse OSMNames response"
    );
  });
});
