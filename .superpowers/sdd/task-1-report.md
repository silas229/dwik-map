# Task 1: Typed geographic scopes and list-only keys

## Result

Implemented Task 1 while leaving the pre-existing edits in `data/videos.json`
and `docs/superpowers/plans/2026-11-22-video-geography-catalog.md` untouched.

The strict post-migration model now distinguishes mapped features, continents,
and world scope. Legacy mapped input has its own transitional types, allowing
the current dataset to load without fabricating `continent` values. At load
time, country polygons use `countryIso3` when supplied, compare it against the
verified relation mapping when available, and fall back to that mapping for
legacy records. Unmapped countries retain the existing warning-and-skip
behavior.

## Red/green test evidence

- **RED:** Before implementation, `npm run test -- --run
  src/data/videos.test.ts` failed on the missing `scope:world` and
  `scope:continent:Europe` keys, the missing Germany `DEU` fallback, the
  absent mismatch rejection, and the outdated ISO property use in map and
  country-click tests.
- **GREEN:** After implementation, the focused command passed: 1 test file,
  9 tests, 0 failures.
- The legacy-dataset test loads the actual `data/videos.json` and
  `data/country-iso-codes.json`, verifies Germany relation `51477` resolves to
  `DEU` without adding a continent, and confirms that the map country filter
  receives `DEU`.
- Other focused coverage verifies stable synthetic scope keys, rejection of a
  conflicting country ISO-3 value, and that world/continent groups do not
  enter region GeoJSON or country polygon filters.

## Files changed

- `src/types.ts` — geographic types, strict and legacy group models.
- `src/data/feature-key.ts` — shared key derivation for mapped and broad scopes.
- `src/data/videos.ts` — shared lookup keys and verified country-code fallback
  and consistency check.
- `src/data/videos.test.ts` — scope, legacy Germany, mismatch, and map tests.
- `src/map/layers.ts` — country fill matching now uses `countryIso3`.
- `src/ui/markers.ts`, `src/ui/video-modal.ts` — runtime-loaded feature group
  types updated for transitional input.
- `.superpowers/sdd/task-1-report.md` — this report.

## Validation

- `npm run test -- --run src/data/videos.test.ts` — passed, 9/9 tests.
- `npm run build` — passed; TypeScript and Vite completed successfully.
- Build emitted Vite's bundle-size warning: the main JavaScript chunk is
  950.81 kB, above the 500 kB advisory threshold.
- `git diff --check` — passed.

## Concerns

No brief/preservation incompatibility remains: strict post-migration types are
separate from transitional legacy input, and no continent metadata was
invented. The Vite bundle-size warning is unrelated to Task 1 and remains
unaddressed.
