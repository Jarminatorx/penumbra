# Penumbra

Improved light and shadow for Foundry VTT v14: real soft shadows (penumbrae) and finite wall shadows for every light, a 3D spotlight that aims at a target and lands as an oval pool, directional lights (suns, moons) with truly parallel shadows, an altitude, optional orbits and every level at once, and volumetrics (rays, motes and mist in the air, cut by walls). Per-light options live in a compact Ambient Light panel.

## Installing

In Foundry VTT (v14), go to **Add-on Modules → Install Module**, paste this into **Manifest URL** and click **Install**:

```
https://github.com/Jarminatorx/penumbra/releases/latest/download/module.json
```

## Development

Run `npm install` after cloning: Penumbra loads the panel kit from `node_modules/panel-kit/`.

- `npm test` runs the unit tests (`test/unit`, Node) and the render tests (`test/render`, PIXI in Chromium; `npx playwright install chromium` once).
- `npm run test:e2e` runs `test/e2e` against a headless Foundry v14 through `foundry-test`. It needs a licensed Foundry and a test world: `TEST_WORLD=<world> npm run test:e2e`.
- `node tools/release.mjs` builds the release zip.

## Licence

MIT. See [LICENSE](LICENSE).
