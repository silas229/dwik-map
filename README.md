# dwik-map

Curated video explorer layered on top of an interactive MapLibre map. Countries, regions, and cities unlock playlists that play inline inside a reusable modal component.

## Quick start

```bash
npm install
npm run dev
```

The dev server serves the static JSON dataset from `data/videos.json`. Vite copies it into the build automatically via `new URL(..., import.meta.url)` imports.

Sync the dataset from the YouTube channel feed with OSMNames-backed geometry when needed:

```bash
npm run data:sync
```

## Project layout

```text
├── data/
│   ├── videos.json           # Primary dataset (OSM references + metadata)
│   └── country-iso-codes.json # OSM country relation IDs mapped to ISO-3
├── public/
│   └── icons/               # Marker and UI assets surfaced to the map
├── src/
│   ├── data/videos.ts       # Fetch helper + Map-compatible grouping utilities
│   ├── map/
│   │   ├── layers.ts        # Layer/source registration + zoom toggles
│   │   └── style.json       # Minimal vector base style (water, land, borders)
│   ├── ui/
│   │   ├── markers.ts       # DOM-backed region and city markers
│   │   ├── video-list.ts    # Searchable and sortable video library
│   │   └── video-modal.ts   # Native dialog modal with playlist swapping
│   ├── types.ts             # Shared TypeScript types (VideoEntry, FeatureKey, etc.)
│   └── main.ts              # Bootstraps MapLibre, wires data + UI interactions
└── README.md
```

## Data model

`data/videos.json` is the single source of truth. It contains groups with a
`feature` and a `videos` array. The migrated catalog includes country and
continent metadata for mapped groups; the loader also accepts older groups
without it.

| Field | Type | Notes |
| ----- | ---- | ----- |
| `id` | string | Unique YouTube video ID |
| `title` | string | Display name in modal and marker tooltips |
| `description` | string? | Optional short copy rendered under the player |
| `videoUrl` | string | YouTube watch URL for the video |
| `thumbnail` | string | Image URL used for modal playlist |
| `osmId` | string? | OpenStreetMap element ID for mapped features |
| `osmType` | relation • way • node? | OSM element type for mapped features |
| `level` | world • continent • country • region • city | Geographic scope |
| `countryIso3` | string? | ISO 3166-1 alpha-3 country code for mapped features |
| `continent` | string? | Canonical continent for mapped and continent features |
| `language` | string? | ISO 639-1 preferred |
| `tags` | string[]? | Arbitrary taxonomy; used for future filtering |
| `center` | `[lon, lat]?` | Optional representative location if geometry lookup is pending |
| `publishedAt` | ISO datetime? | Channel publish timestamp; optional for UI sorting |

Mapped entries with a shared `${osmType}:${osmId}` key become a playlist inside
the modal. World and continent groups have no OSM identifiers and are not
rendered on the map.

### Data sourcing

- `data/country-iso-codes.json` maps country-level OSM relation IDs to ISO 3166-1 alpha-3 codes. The bundled vector source exposes these as `ADM0_A3`; add a verified mapping for each new country-level entry. The app does not match countries by name.
- `scripts/generate-videos.ts` fetches the latest uploads via the YouTube Data API and uses OpenAI and OSMNames to classify new videos. Existing entries are retained, including videos absent from the latest feed and list-only groups. If a new video's classification or lookup fails, the sync exits without writing a partial update.
- OSMNames responses are cached in-memory during a single run to minimise duplicate lookups.
- OSMNames candidates must match the requested place name or an exact alternative name; an address mentioning the place alone is not sufficient. Unresolved names stop the update for review.

### Historical reclassification

The existing catalog can be reclassified with `gpt-5-nano` without fetching
the YouTube feed. Set `OPENAI_API_KEY` and `OSMNAMES_API_KEY`, then run:

```bash
npm run data:reclassify           # Preview; does not write
npm run data:reclassify -- --write # Write the validated preview, without API calls
```

Successful classifications and OSM resolutions are saved incrementally in
the Git-ignored `data/reclassification-cache.local` (owner-only permissions).
The cache stores geographic results and hashes, not API keys or raw video
metadata. Input, model, schema, prompt, resolver and endpoint changes invalidate
the relevant entries. A preview reports every failed video and exits nonzero
without changing the catalog; rerun it to retry failures while reusing successes.
Corrupt or unreadable cache files cause an explicit error and are not replaced.

After a successful preview, `data/reclassification-review.local` contains one
entry per video, including its title and complete proposed feature. Check each
actual location and set its `approved` field to `true` only after review.
Unresolved or ambiguous entries must remain blocked. An existing review file
is never overwritten; if a new preview changes, move or remove the stale review
file and run the preview again to create a fresh, unapproved review.

The write requires that every reviewed feature exactly matches the successful
preview for the current source, reconstructs the result from the cache without
calling services, and checks the source again immediately before atomic
replacement. Do not edit the catalog or run concurrent reclassification
processes during a write; the final check and filesystem rename cannot be an
indivisible compare-and-swap.

For individual incorrect classifications, use the optional, Git-ignored
`data/reclassification-overrides.local`: a JSON object mapping video IDs to
classification objects (`level`, `name`, and, for mapped places, `searchQuery`,
`countryIso3`, `continent`, and optional `countryCode`). Overrides do not
delete cached classifications; they still require resolution and review in a
new preview. Do not assume the model's description, search query, or country
code is correct. Cross-border topics should be classified as `world`.

For a verified resolution that the geocoder cannot supply, the optional,
Git-ignored `data/reclassification-resolutions.local` maps video IDs to objects
with the exact `classification`, an OSM `feature` (`osmId`, `osmType`, `level`,
`name`, and optional `[longitude, latitude]` `center`), and an HTTPS `evidence`
URL. A changed classification invalidates its resolution. The URL is a
reference for a human reviewer, not automated proof or approval; every video
still requires individual review.

Before writing, the command validates video IDs and preserves non-redundant video
metadata while removing the duplicate `youtubeVideoId`. Each mapped result requires an ISO-3
country code and one of `Africa`, `Antarctica`, `Asia`, `Europe`,
`North America`, `Oceania`, or `South America`; `world` and `continent`
results have no OSM identifiers. Every country must have a matching verified
relation/ISO mapping in `data/country-iso-codes.json` or migration stops. The historical
command does not require `YOUTUBE_API_KEY`.

The country-level continent field uses the UN M49 Asia grouping for Georgia and
Türkiye; a city such as Istanbul can have a different geographic continent.

The USA and Russia entries were checked against OSM relation histories
([148838](https://www.openstreetmap.org/relation/148838/history/907),
[60189](https://www.openstreetmap.org/relation/60189/history/1396)).
For Norway, OSM identifies relation
[2978650](https://www.openstreetmap.org/way/765228629) as Norge;
an [OSM extract analysis](https://github.com/osmcode/osmium-tool/issues/186)
identifies it as an admin-level-2 Norwegian relation.
OSM assigns `NLD` to the [Kingdom relation 2323309](https://api.openstreetmap.org/api/0.6/relation/2323309),
not the constituent-country relation 47796. Older catalogs still using relation
47796 will not receive a country fill.

## Map behavior

- Base style lives in `src/map/style.json` and renders MapLibre's demo vector tiles with water (#589ED5), land (#808080), and highlighted borders (#CBC9CA).
- `layers.ts` renders country-level entries as pastel fills on the bundled `countries` vector layer, joined through `ADM0_A3` and the explicit `data/country-iso-codes.json` mapping. The fill uses the same geometry as the basemap. The glow sits beneath the opaque land layer so it appears only along the sea; border and glow widths grow with zoom up to a fixed maximum.
- Zoom thresholds (`<4` countries only, `4–6.99` adds regions, `≥7` unlocks cities) control DOM markers. Region names appear on hover, keyboard focus or selection; cities use pins.
- The collapsible video library searches individual videos and sorts by country, continent or upload date. Its filter shows videos without a map location, including world and continent videos.
- Geographic names and map controls are shown in German; ISO country aliases in `src/ui/iso3-regions.json` are derived from [Unicode CLDR](https://github.com/unicode-org/cldr-json/blob/main/cldr-json/cldr-core/supplemental/aliases.json) ([Unicode License](public/UNICODE-LICENSE.txt)).
- `VideoModal` relies on the native `<dialog>` element. YouTube embeds and thumbnails load only after a click on "Video laden". Consent is stored in the browser's local storage and can be revoked in the video dialog. Embeds use `youtube-nocookie.com`.
- The video library's expanded state and sort order are also stored in local storage. Clearing website data resets these settings and the YouTube consent.

## Testing

Vitest is installed. Add suites under `src/**/*.test.ts` to cover grouping logic and layer visibility helpers. Run tests with:

```bash
npm run test
```

## GitHub Pages

The Vite build uses relative asset paths, so it works at both the domain root
and a repository subdirectory. Push the repository to GitHub and select
**Settings → Pages → Build and deployment → GitHub Actions**. The Pages
workflow deploys pushes to the default branch and can also be run manually.

## Environment

The default tile style uses public OSM raster endpoints. If you switch to a provider that requires credentials, surface keys in `.env`, document them here, and consume them via Vite's `import.meta.env`. Avoid hardcoding secrets in the repo.

- `VITE_MAP_STYLE_URL` — optional override for the bundled `src/map/style.json`. Useful when pointing at hosted MapLibre styles or when rate limiting requires self-hosted tiles. Ensure the replacement style provides land, border, and water layers comparable to the bundled demo tiles.

## API credentials

The local dataset sync script (`npm run data:sync`) contacts YouTube, OpenAI,
and OSMNames. The scheduled GitHub workflow instead uses YouTube and Copilot.

### YouTube Data API v3

1. Visit the [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. From **APIs & Services → Library**, enable [**YouTube Data API v3**](https://console.cloud.google.com/apis/library/youtube.googleapis.com) for that project.
3. Navigate to [**APIs & Services → Credentials**](https://console.cloud.google.com/apis/credentials) and create an **API key**. Store the generated key somewhere secure.
4. (Recommended) Use the **API restrictions** panel to allow only the YouTube Data API and lock the key to known domains or IPs as appropriate.

Set the key as the `YOUTUBE_API_KEY` environment variable. The workflow also accepts an optional `YOUTUBE_CHANNEL_ID`; if omitted, it defaults to the main `@dieweltinkarten` channel (`UCpowGd5wTdcU3a926YehtUg`).

### OpenAI API access

1. Sign in at [platform.openai.com](https://platform.openai.com/).
2. Create a [new API key](https://platform.openai.com/account/api-keys) with permission to call the Chat Completions API.
3. Copy the key and store it securely; the UI only shows it once.

Expose the value as `OPENAI_API_KEY`. You can optionally override the model (`OPENAI_MODEL`, default `gpt-5-nano`) or the base URL (`OPENAI_API_URL`, default `https://api.openai.com/v1/chat/completions`) when pointing at compatible gateways.

### OSMNames access

1. Request an API key from the [OSMNames search service](https://search.osmnames.org/).
2. Store the key as `OSMNAMES_API_KEY`.
3. (Optional) Override the base URL via `OSMNAMES_BASE_URL` if you operate a private mirror.

### Local development

Export the credentials before running the sync:

```bash
export YOUTUBE_API_KEY=your-google-cloud-key
export OPENAI_API_KEY=your-openai-key
# Optional overrides
# export YOUTUBE_CHANNEL_ID=custom-channel-id
# export OPENAI_MODEL=gpt-5-nano
# export OPENAI_API_URL=https://api.openai.com/v1/chat/completions
# export OSMNAMES_API_KEY=your-osmnames-key
# export OSMNAMES_BASE_URL=https://search.osmnames.org

npm run data:sync
```

Alternatively, prefix the command with the variables in a single line. Avoid committing `.env` files that contain secrets.

### GitHub Actions secrets

The weekly Copilot workflow runs Sunday at 18:00 Europe/Berlin (including
daylight-saving time), and can also be started manually. It fetches all upload
pages, classifies new entries, and proposes a **draft** pull request. It never
merges automatically. Review the geographic assignments, references and
country mappings before merging; automated validation checks data preservation
and structure, not the truth of a classification.

Under **Settings → Secrets and variables → Actions**, configure:

- Repository secret `YOUTUBE_API_KEY` (required).
- Repository variable `YOUTUBE_CHANNEL_ID` (optional).
- `COPILOT_GITHUB_TOKEN` secret with Copilot access, unless organization
  policy permits Actions-token inference; see the
  [Agentic Workflows engine setup](https://github.github.com/gh-aw/reference/engines/).

Enable Actions to create pull requests in repository settings. The workflow
uses the compiler-generated `weekly-videos.lock.yml`; after changing its
Markdown source, regenerate it with `gh aw compile weekly-videos` using
`gh-aw` v1.2.2. The YouTube key is provided only to the fetching step, not
the Copilot prompt. PRs made with the default Actions token do not normally
trigger other workflows; check them manually or configure a suitable GitHub
App token if automatic PR checks are required. The actual Actions run and
Copilot access must be verified after publishing the repository.

## Contributing

- Update `data/videos.json` whenever you add or remove playable content.
- Keep modal/marker styles aligned with the CSS variables declared in `:root`.
- If you introduce new MapLibre sources or layers, extend `layers.ts` so zoom toggles stay centralized.
- Refresh `.github/copilot-instructions.md` when the architecture diverges from the outline.
