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

  it("prefers the requested city over a suburb mentioning it in its address", async () => {
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl: async () => new Response(JSON.stringify([
        {
          osm_id: 62422, osm_type: "relation", name: "Berlin",
          display_name: "Berlin, Germany", class: "boundary",
          type: "administrative", country_code: "de", importance: 0.82,
        },
        {
          osm_id: 110126, osm_type: "relation", name: "Charlottenburg",
          display_name: "Charlottenburg, Berlin, Germany", class: "place",
          type: "suburb", country_code: "de", importance: 0.55,
        },
      ])),
    });

    await expect(resolve({
      searchQuery: "Berlin", name: "Berlin", level: "city", countryCode: "de",
    })).resolves.toMatchObject({ osmId: "62422", name: "Berlin" });
  });

  it("does not resolve an unrelated place whose address mentions the requested city", async () => {
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl: async () => new Response(JSON.stringify([{
        osm_id: 110126, osm_type: "relation", name: "Charlottenburg",
        display_name: "Charlottenburg, Berlin, Germany", class: "place",
        type: "suburb", country_code: "de",
      }])),
    });

    await expect(resolve({
      searchQuery: "Berlin", name: "Berlin", level: "city", countryCode: "de",
    })).resolves.toBeNull();
  });

  it("recognizes an exact alternative name", async () => {
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl: async () => new Response(JSON.stringify([
        {
          osm_id: 109166, osm_type: "relation", name: "Vienna",
          alternative_names: "Wien,Vienne", class: "boundary",
          type: "administrative", country_code: "at",
        },
        {
          osm_id: 240034347, osm_type: "node", name: "Innere Stadt",
          display_name: "Innere Stadt, Wien, Austria", class: "place",
          type: "suburb", country_code: "at",
        },
      ])),
    });

    await expect(resolve({
      searchQuery: "Wien", name: "Wien", level: "city", countryCode: "at",
    })).resolves.toMatchObject({ osmId: "109166", name: "Vienna" });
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

  it("does not reuse a result for a different requested name", async () => {
    const resolve = createOsmFeatureResolver({
      apiKey: "test-key",
      baseUrl: "https://osmnames.test",
      fetchImpl: async () => new Response(JSON.stringify([
        cityResult,
        { ...cityResult, osm_id: 2, name: "Lyon" },
      ])),
    });

    await expect(resolve(query)).resolves.toMatchObject({ name: "Paris" });
    await expect(resolve({ ...query, name: "Lyon" })).resolves.toMatchObject({
      name: "Lyon",
    });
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
