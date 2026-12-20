# Edge-bounds contract: changes to Penumbra

Written 2026-12-20 for the session that carries on the restructuring in `docs/architecture.md`. Three commits landed on `main` after `657da68` (`3041aa0`, `9b34f4b`, `d02b21e`). Read this before resuming step 3 and correct `docs/architecture.md` where the two disagree.

The plan the work followed is `../wall-profile/docs/plans/edge-bounds-contract.md`.

## Summary

Half of step 3 is done: `scripts/host/heights.js` exists and is the only file that asks Wall Profile. Wall Profile and libWrapper are required modules. Penumbra no longer reads `edge.heightBounds`; it asks Wall Profile for an edge's role and bounds.

## Changes

| Area | Before (`657da68`) | Now |
|---|---|---|
| `module.json` | `wall-profile` and `lib-wrapper` under `recommends` | Both under `requires`, Wall Profile 0.8.0 minimum |
| `scripts/compat/wall-profile.js` | Optional adapter with `isActive`, `baseElevation`, `from: "full height"` | Deleted |
| `scripts/compat/wall-profile-adapter.js` | absent | Wall Profile's client adapter, vendored unchanged. `test/unit/wall-profile-adapter.test.js` compares it with `../wall-profile/client/wall-profile-adapter.js` and skips where that checkout is absent |
| `scripts/host/heights.js` | planned | `wallBounds`, `edgeBounds`, `lightEdgeBounds`, `lightHeights`, `tokenHeight`, `floorOf`, `floorElevation`, `onDefaultWallHeightChanged`. Code Health 8.36 |
| `scripts/host/canvas.js` | — | Gains `wallDocumentOf(edge)` |
| Light-only edges | `edge.heightBounds` read at four sites | `lightEdgeBounds(edge)`: the edge's bounds where Wall Profile gives it the role `light`, else null |
| `tokenHeight` | In `follow.js` | In `host/heights.js`; `follow.js` no longer exports it |
| `floorElevation` | In `elevated.js` | In `host/heights.js`; `elevated.js` no longer exports it |
| `wallBounds`, `edgeHeightBounds`, `lightHeights`, `wallDocument` | In `soft-shadows.js`, two on `_test` | In `host/heights.js` and `host/canvas.js`; gone from `_test` |
| `directional.js` | — | Exports `_test = { collectSegments }` for the characterisation tests |
| Dependency rule 7 | Names `compat/wall-profile.js`; six recorded breaches | Names `compat/wall-profile-adapter.js`; no breaches |
| Tests | 782 unit | 787 unit, 1,201 with the render tier. `test/unit/wall-profile-stub.js` stands in for Wall Profile in both tiers |
| Code Health | `directional.js` 4.96, `follow.js` 5.16, `elevated.js` 9.6 | 5.03, 5.33, 10.0. `soft-shadows.js`, `bounce.js` and `volumes.js` unchanged |

## Behaviour changes

- A level whose `elevation` is a bare number has its floor at 0. The deleted `baseElevation` accepted that form; Wall Profile's `floorAt` does not.
- A light-only edge with a missing or non-numeric bottom has no lower limit. Penumbra used to ignore such an edge.
- An error inside Wall Profile's API surfaces. The old adapter logged it once and returned full height.
- The `from` strings in diagnostics are `wall-profile edge`, `wall-profile` and `no wall document`.

## Corrections to `docs/architecture.md`

- **Stated rule and actual coupling.** The row "`soft-shadows`, `volumes` → `follow` (`tokenHeight`)" is resolved. Line 56 names `compat/wall-profile.js` as the single contact; the contact is now `host/heights.js` over the vendored adapter.
- **Constraint 15.** Wall Profile is a hard dependency. Every "Wall Profile is absent" branch and test is gone.
- **Step 3.** `host/heights.js` is done. What remains:
  - `host/edge-clock.js`: `wallEpoch` and `edgeMotion` in Soft Shadows and `wallsMoving` in Bounce.
  - The `softHooks.wallBounds` slot. It still exists as `(edge, floor, level) => edgeBounds(edge, level)`, so Directional, Bounce and Volumetrics get edge bounds only while Soft Shadows runs. Calling `host/heights.js` directly would give them heights with Soft Shadows off, which changes what they draw. Decide that before removing the slot.
- **`host/edge-clock.js` and Slow Doors.** `bounce.js:512` still listens for `slowDoors.edgesChanged`, the one thing Penumbra knows about Slow Doors. Wall Profile advances an edge epoch on every `registerEdge` and `unregisterEdge`, and exposes no way to hear it yet. A hook or `onEdgesChanged` on Wall Profile's API would let the edge clock drop the Slow Doors hook; that needs a new public name in Wall Profile.
- **Step 4, `host/occluders.js`.** The collectors now tell edges apart by Wall Profile's `edgeRole`: `light` (a light-only copy with its own heights, kept out of Foundry's sweeps), `piece` and `lintel` (door edges with no Wall behind them), `other` (an edge its owner handles whole, with its wall's bounds), and null for a wall's edge. The characterisation tests for the directional collector are in `test/unit/soft-heights.test.js`.
- **Planned features.** Heightmap integration lands in `host/heights.js`, which now exists.

## Shared layout

Decided 2026-12-20, recorded in `../wall-profile/docs/plans/wall-profile-restructuring.md` under Decisions. Slow Doors, Wall Profile and Penumbra share one layout:

- Penumbra's source already sits under `scripts/`.
- All source sits under `scripts/`: `core/`, `host/`, `ui/`, and the entry file with the API at the top. The layers between `host/` and `ui/` are each module's own.
- `host/` is everything the module can rely on being there: Foundry, PIXI and the required modules. An optional module is outside it.
- No module has a `compat/` directory or an adapter file. A required module is called through its API from the one `host/` file that needs it; an optional module is asked from the one file that uses the answer.
- The vendored `wall-profile-adapter.js` goes: `host/heights.js` calls `game.modules.get("wall-profile").api` directly. Wall Profile deletes `client/wall-profile-adapter.js` once both clients have released without their copy, and the adapter comparison test goes with it.

Wall Profile moved to this layout on its `scripts-layout` branch (`a2110db`).

For Penumbra this means `scripts/compat/wall-profile-adapter.js` goes and dependency rule 7 changes to name the API call in `host/heights.js`.

## Open points

- Slow Doors names Penumbra 0.56.0 as its minimum, since older Penumbra reads a marker Slow Doors no longer writes. `module.json` here still says 0.55.0, and this work sits under "Unreleased" in the changelog. The next release needs that number, or Slow Doors' entry needs changing.
- Wall Profile's checkout says 0.9.0. Foundry keeps Penumbra off while Wall Profile's version is below 0.8.0.
- `HANDOFF.md` line 29 still describes Slow Doors as writing `edge.heightBounds`.
