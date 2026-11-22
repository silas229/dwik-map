// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { fetchNewUploads } from "./fetch-new-uploads";

const item = (id: string, title: string) => ({
  snippet: {
    title,
    description: `About ${title}`,
    publishedAt: "2026-01-01T10:00:00Z",
    thumbnails: { high: { url: `https://img.example/${id}` } },
  },
  contentDetails: { videoId: id, videoPublishedAt: "2025-12-31T10:00:00Z" },
});

describe("fetchNewUploads", () => {
  it("fetches every upload page and returns only new videos once", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{ contentDetails: { relatedPlaylists: { uploads: "uploads" } } }],
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [item("old00000001", "Old"), item("new00000001", "New")],
        nextPageToken: "second",
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [item("new00000001", "New"), item("new00000002", "Another")],
      })));

    const videos = await fetchNewUploads({
      apiKey: "test-key", channelId: "channel",
      existingIds: new Set(["old00000001"]), fetchImpl,
    });

    expect(videos).toEqual([
      {
        id: "new00000001", title: "New", description: "About New",
        videoUrl: "https://www.youtube.com/watch?v=new00000001",
        thumbnail: "https://img.example/new00000001", publishedAt: "2025-12-31T10:00:00Z",
      },
      {
        id: "new00000002", title: "Another", description: "About Another",
        videoUrl: "https://www.youtube.com/watch?v=new00000002",
        thumbnail: "https://img.example/new00000002", publishedAt: "2025-12-31T10:00:00Z",
      },
    ]);
    expect(new URL(String(fetchImpl.mock.calls[2][0])).searchParams.get("pageToken")).toBe("second");
  });

  it("fails explicitly on YouTube errors without exposing the API key", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 403 }));
    await expect(fetchNewUploads({
      apiKey: "secret-key", channelId: "channel", existingIds: new Set(), fetchImpl,
    })).rejects.toThrow("YouTube API request failed: 403");
  });

  it("rejects incomplete upload metadata rather than silently dropping a video", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{ contentDetails: { relatedPlaylists: { uploads: "uploads" } } }],
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{ contentDetails: { videoId: "new00000001" }, snippet: {} }],
      })));
    await expect(fetchNewUploads({
      apiKey: "key", channelId: "channel", existingIds: new Set(), fetchImpl,
    })).rejects.toThrow("Invalid upload metadata");
  });
});
