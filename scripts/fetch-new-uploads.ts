import type { VideoEntry } from "../src/types";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid YouTube API response");
  }
  return value as JsonRecord;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export async function fetchNewUploads(options: {
  apiKey: string;
  channelId: string;
  existingIds: Set<string>;
  fetchImpl?: typeof fetch;
}): Promise<VideoEntry[]> {
  const request = async (endpoint: string, params: Record<string, string>) => {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
    for (const [key, value] of Object.entries({ ...params, key: options.apiKey })) {
      url.searchParams.set(key, value);
    }
    let response: Response;
    try {
      response = await (options.fetchImpl ?? fetch)(url);
    } catch {
      throw new Error("YouTube API network request failed");
    }
    if (!response.ok) throw new Error(`YouTube API request failed: ${response.status}`);
    return record(await response.json());
  };
  const channel = await request("channels", {
    part: "contentDetails", id: options.channelId,
  });
  if (!Array.isArray(channel.items) || channel.items.length !== 1) {
    throw new Error("YouTube channel not found or ambiguous");
  }
  const details = record(record(channel.items[0]).contentDetails);
  const playlist = text(record(details.relatedPlaylists).uploads);
  if (!playlist) throw new Error("YouTube channel has no uploads playlist");

  const result: VideoEntry[] = [];
  const seen = new Set(options.existingIds);
  const tokens = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await request("playlistItems", {
      part: "snippet,contentDetails", playlistId: playlist, maxResults: "50",
      ...(pageToken ? { pageToken } : {}),
    });
    if (!Array.isArray(page.items)) throw new Error("Invalid YouTube uploads page");
    for (const raw of page.items) {
      const item = record(raw);
      const details = record(item.contentDetails);
      const id = text(details.videoId);
      if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
        throw new Error("Invalid YouTube upload ID");
      }
      if (seen.has(id)) continue;
      const snippet = record(item.snippet);
      const title = text(snippet.title);
      const publishedAt = text(details.videoPublishedAt);
      if (!title || !publishedAt || typeof snippet.description !== "string" ||
          !snippet.thumbnails || typeof snippet.thumbnails !== "object") {
        throw new Error(`Invalid upload metadata for ${id}`);
      }
      const thumbnails = record(snippet.thumbnails);
      const image = thumbnails.high ?? thumbnails.medium ?? thumbnails.default;
      if (!image || typeof image !== "object") throw new Error(`Invalid upload metadata for ${id}`);
      const thumbnail = text(record(image).url);
      if (!thumbnail) {
        throw new Error(`Invalid upload metadata for ${id}`);
      }
      result.push({
        id, title, description: snippet.description, publishedAt, thumbnail,
        videoUrl: `https://www.youtube.com/watch?v=${id}`,
      });
      seen.add(id);
    }
    pageToken = text(page.nextPageToken);
    if (pageToken && tokens.has(pageToken)) throw new Error("Repeated YouTube page token");
    if (pageToken) tokens.add(pageToken);
  } while (pageToken);
  return result;
}
