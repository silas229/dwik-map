// @vitest-environment node
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("resolves the Copilot SDK driver's undici dependency from the workspace", () => {
  const output = execFileSync(process.execPath, [
    "-e",
    `const { createRequire } = require("node:module");
     const driverRequire = createRequire(${JSON.stringify(path.join(tmpdir(), "copilot_sdk_web_fetch.cjs"))});
     console.log(typeof driverRequire("undici").fetch);`,
  ], {
    env: { ...process.env, NODE_PATH: path.join(process.cwd(), "node_modules") },
    encoding: "utf8",
  });
  expect(output.trim()).toBe("function");
});
