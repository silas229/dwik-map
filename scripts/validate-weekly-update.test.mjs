// @vitest-environment node
import { describe, expect, it } from "vitest";
import { validateWeeklyUpdate } from "./validate-weekly-update.mjs";

const originalVideo = { id: "original001", title: "Original" };
const newVideo = { id: "new00000001", title: "New" };
const feature = { level: "world", name: "World" };
const original = [{ feature, videos: [originalVideo] }];
const mapping = { "51477": "DEU" };

describe("validateWeeklyUpdate", () => {
  it("accepts exactly the new videos without changing existing records", () => {
    expect(() => validateWeeklyUpdate(original, [{ feature, videos: [originalVideo, newVideo] }], [newVideo], mapping, mapping)).not.toThrow();
  });

  it("rejects changes to old records or an incomplete batch", () => {
    expect(() => validateWeeklyUpdate(original, [{ feature, videos: [{ ...originalVideo, title: "Changed" }, newVideo] }], [newVideo], mapping, mapping)).toThrow();
    expect(() => validateWeeklyUpdate(original, original, [newVideo], mapping, mapping)).toThrow();
  });

  it("rejects duplicate videos and changed country mappings", () => {
    expect(() => validateWeeklyUpdate(original, [{ feature, videos: [originalVideo, newVideo, newVideo] }], [newVideo], mapping, mapping)).toThrow();
    expect(() => validateWeeklyUpdate(original, [{ feature, videos: [originalVideo, newVideo] }], [newVideo], mapping, { "51477": "FRA" })).toThrow();
  });

  it("rejects a second group with the same map identity", () => {
    expect(() => validateWeeklyUpdate(original, [...original, { feature, videos: [newVideo] }], [newVideo], mapping, mapping)).toThrow();
  });

  it("rejects unrenderable mapped features and invalid country joins", () => {
    const invalid = { level: "city", name: "City", osmType: "node", osmId: "123", continent: "Europe", countryIso3: "DEU" };
    expect(() => validateWeeklyUpdate(original, [...original, { feature: invalid, videos: [newVideo] }], [newVideo], mapping, mapping)).toThrow();
    const country = { ...invalid, level: "country", osmType: "relation", osmId: "51477", countryIso3: "FRA" };
    expect(() => validateWeeklyUpdate(original, [...original, { feature: country, videos: [newVideo] }], [newVideo], mapping, mapping)).toThrow();
  });
});
