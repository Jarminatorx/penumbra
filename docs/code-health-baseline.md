# Code Health baseline

CodeScene Code Health of every file in `scripts/`, recorded 2026-12-20 at commit `7a28982` (module 0.54.0, after the merge of Jar's 0.53.2 to 0.53.8) with `cs` 1.0.63. No restructuring step had started.

Scores run from 10.0 (best) to 1.0. A score below 4 is red, 4 to 8.9 yellow, 9 and above green. Each step of `docs/architecture.md`, Part 4, compares its files with this table before its pull request.

A file's score comes from `cs review scripts/<file> --output-format json`, field `score`.

| File | Lines | Code Health |
|---|---|---|
| `soft-shadows.js` | 2,943 | 1.19 |
| `bounce.js` | 2,060 | 1.57 |
| `volumes.js` | 1,562 | 1.97 |
| `light-config.js` | 1,323 | 2.31 |
| `gobo.js` | 1,143 | 2.54 |
| `bounce-geometry.js` | 1,095 | 2.93 |
| `soft-geometry.js` | 1,086 | 3.30 |
| `spot.js` | 1,379 | 3.66 |
| `bounce-field.js` | 1,606 | 4.01 |
| `bounce-simple.js` | 768 | 4.87 |
| `directional.js` | 950 | 4.96 |
| `follow.js` | 351 | 5.16 |
| `gobo-preview.js` | 442 | 5.51 |
| `shared.js` | 659 | 5.76 |
| `volume-geometry.js` | 471 | 6.00 |
| `carrier.js` | 373 | 6.06 |
| `exposure.js` | 213 | 6.39 |
| `projection.js` | 440 | 6.52 |
| `presets.js` | 378 | 6.69 |
| `directional-geometry.js` | 174 | 6.99 |
| `migration.js` | 309 | 7.02 |
| `field-menu.js` | 196 | 7.33 |
| `volume-shader.js` | 471 | 7.67 |
| `macros.js` | 215 | 8.24 |
| `spot-geometry.js` | 199 | 8.28 |
| `light-keys.js` | 78 | 9.09 |
| `live.js` | 158 | 9.09 |
| `motion.js` | 234 | 9.09 |
| `penumbra.js` | 148 | 9.13 |
| `brightness-off.js` | 29 | 9.24 |
| `scene-config.js` | 60 | 9.38 |
| `elevated.js` | 88 | 9.60 |
| `compat/wall-profile.js` | 77 | 9.68 |
| `live-colors.js` | 45 | 9.68 |
| `panel.js` | 16 | 10.00 |
| `report.js` | 12 | 10.00 |

36 files, 21,751 lines. Eight files are red, seventeen yellow and eleven green.

This table supersedes the Code Health column of `docs/architecture.md`, Part 1, which was taken at `0ce6936`. The upstream merge accounts for `soft-shadows.js` (1.27 to 1.19), `shared.js` (5.99 to 5.76), `light-config.js` (2.22 to 2.31) and `spot.js` (3.60 to 3.66). Three figures there differ from what `cs` returns for `0ce6936` itself: `bounce-field.js` (4.92 there, 4.01 here), `directional.js` (4.58 there, 4.95 at that commit) and `soft-geometry.js` (3.64 there, 3.30 here). `bounce-field.js` and `soft-geometry.js` did not change in the merge.
