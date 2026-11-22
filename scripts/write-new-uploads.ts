import { readFile, writeFile } from "node:fs/promises";
import type { VideoDatasetGroup } from "../src/types";
import { fetchNewUploads } from "./fetch-new-uploads";

const apiKey = process.env.YOUTUBE_API_KEY;
const outputPath = process.argv[2];
if (!apiKey || !outputPath) {
  throw new Error("YOUTUBE_API_KEY and an output path are required");
}

const catalog: VideoDatasetGroup[] = JSON.parse(await readFile("data/videos.json", "utf8"));
const existingIds = new Set(catalog.flatMap((group) => group.videos.map((video) => video.id)));
const videos = await fetchNewUploads({
  apiKey,
  channelId: process.env.YOUTUBE_CHANNEL_ID || "UCpowGd5wTdcU3a926YehtUg",
  existingIds,
});
await writeFile(outputPath, `${JSON.stringify(videos, null, 2)}\n`, { mode: 0o600 });
console.log(`Found ${videos.length} new uploads`);
