import { describe, expect, it } from "vitest";
import { buildYouTubeEmbedUrl } from "./youtube-embed";

describe("buildYouTubeEmbedUrl", () => {
  it("builds the current YouTube embed URL from the canonical video ID", () => {
    expect(buildYouTubeEmbedUrl("dQw4w9WgXcQ")).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&rel=0"
    );
  });
});
