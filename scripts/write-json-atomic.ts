import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeJsonAtomic(
  outputPath: string,
  value: unknown
): Promise<void> {
  const content = `${JSON.stringify(value, null, 2)}\n`;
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
