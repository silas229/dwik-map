// @vitest-environment node
import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { writeCatalogAtomic } from "./generate-videos";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: vi.fn(actual.writeFile),
    rename: vi.fn(actual.rename),
  };
});

const directory = path.resolve("scripts", `.atomic-test-${randomUUID()}`);
const target = path.join(directory, "videos.json");
const original = "original catalog bytes\n";

afterEach(async () => {
  vi.mocked(writeFile).mockReset();
  vi.mocked(rename).mockReset();
  await rm(directory, { recursive: true, force: true });
});

describe("writeCatalogAtomic", () => {
  it.each(["write", "rename"] as const)(
    "preserves the original and cleans up after a %s failure",
    async (failure) => {
      const actual =
        await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      await mkdir(directory, { recursive: true });
      await actual.writeFile(target, original);
      vi.mocked(writeFile).mockImplementation(async (...args) => {
        await actual.writeFile(...args);
        if (failure === "write") throw new Error("write failed");
      });
      vi.mocked(rename).mockImplementation(async (...args) => {
        if (failure === "rename") {
          throw Object.assign(new Error("rename failed"), { code: "EEXIST" });
        }
        await actual.rename(...args);
      });

      await expect(writeCatalogAtomic(target, [])).rejects.toThrow(
        `${failure} failed`
      );
      expect(await readFile(target, "utf8")).toBe(original);
      expect(await readdir(directory)).toEqual(["videos.json"]);
    }
  );

  it("replaces the catalog after a successful write", async () => {
    const actual =
      await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    await mkdir(directory, { recursive: true });
    await actual.writeFile(target, original);
    vi.mocked(writeFile).mockImplementation(actual.writeFile);
    vi.mocked(rename).mockImplementation(actual.rename);

    await writeCatalogAtomic(target, []);
    expect(await readFile(target, "utf8")).toBe("[]\n");
    expect(await readdir(directory)).toEqual(["videos.json"]);
  });
});
