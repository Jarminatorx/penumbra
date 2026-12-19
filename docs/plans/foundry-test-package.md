# Foundry testing package and skills plugin

## Goal
One shared repo, `rune-goblin/foundry-test`, holds the Playwright e2e harness as an npm dependency and the Foundry skills as a Claude Code plugin. Modules install it by git tag, as they install panel-kit, and keep no copies.

## Step 1: create `rune-goblin/foundry-test` (private, tag 0.1.0)
- Extract the generic template's harness into plain JavaScript with `.d.ts` types (Node won't strip types inside `node_modules`).
- Exports: `defineFoundryConfig()`, `globalSetup`, the `test` and `expect` fixtures with `gmPage`, `playerPage` and `joinAs`.
- The fixtures fail a spec on `pageerror` and on the module's `console.error`; global setup logs `game.release.build`.
- A `foundry-test setup | start` command replaces `setup-test-env.ts` and `start-test-env.sh`.
- The module id comes from `module.json`; port, world and system come from environment variables with defaults.
- The plugin goes in `.claude-plugin/marketplace.json` with three skills:
  - `foundry-module`: v14 APIs and the no-v1 rules; its TypeScript, Svelte and Vite rules apply only to template-built modules.
  - `foundry-testing`: the test tiers, the harness, the e2e conventions.
  - `foundry-pf2e`: an add-on for PF2e modules.

## Step 2: Penumbra and Slow Doors
- Move tests into `test/unit`, `test/render` (Penumbra's PIXI pages) and `test/e2e`.
- Add vitest and `@playwright/test` as devDependencies; `npm test` runs unit and render, `npm run test:e2e` runs e2e.
- The current suites keep running through one wrapper; new tests are written in vitest, and old ones move over when touched.
- Write one smoke spec per module: the module loads, its panel opens, no errors appear.
- Add a release script with an allowlist that also fails on `test/`, `package.json` or any `node_modules` entry other than `panel-kit`; Penumbra's zip stops shipping `test/`.
- Enable the plugin in each repo's `.claude/settings.json`; update HANDOFF, README and CHANGELOG.
- A GitHub Actions workflow runs unit and render tests on push.

## Step 3: shared test world
- Use Simple Worldbuilding with Penumbra, Slow Doors, Wall Profile, Wall Murals and libWrapper enabled, and a GM without a password.
- Document how to create it in the `foundry-testing` skill.

## Step 4: templates
- Point the generic and PF2e templates at the package and the plugin, and remove their harness files and `.claude/skills` copies.

## Later, not in this plan
- Migrate mothership-decagone and mothership-rpg once their unfinished work lands. The other 12 harness-copy modules moved to foundry-test 0.3.0 on 2026-12-19 (foundry-test's `docs/plans/module-migration.md`). Wall Profile moved in wall-profile#1.
- A Mothership preset for `create-world --system`. 0.3.0 builds `foundry-test` (Simple Worldbuilding) and `pf2e-test` (PF2e); kingmaker-cyclops-thresholders tests on `stolen-lands`, because it requires pf2e-kingmaker.

e2e stays local: run it before pushing a release, and CI runs the unit tests.

## Context for a new session
- Generic template: `/Users/mark/Documents/repos/runegoblin/modules/runegoblin-foundrytemplate-generic` (harness in `playwright.config.ts`, `src/tests/e2e/`, `scripts/setup-test-env.ts`, `scripts/start-test-env.sh`; skill in `.claude/skills/foundry-module/`, testing in `references/testing.md`).
- PF2e template: `/Users/mark/Documents/repos/runegoblin/modules/runegoblin-foundrytemplate` (skill `foundry-pf2e`).
- Modules with a harness copy, under `runegoblin/modules/`: chat-filters, flip-timer, kingmaker-cyclops-thresholders, marks-mods, mothership-decagone, mothership-rpg, pf2e-creature-crispr, pf2e-encounter-builder, pf2e-trooper, pitax, pitax-talent, points-of-interest, tatzleford-tempest, tears-of-stone. mothership-rpg, pitax and tatzleford-tempest have no specs.
- Target repos: `/Users/mark/Documents/repos/runegoblin/jarminatorx/{penumbra,slow-doors,wall-profile}`; plain JavaScript, no build step.
- Existing plugin marketplace to copy the shape of: `rune-goblin/mapping-tools` (plugin `battlemaps`).

## Before starting
- Confirm the repo name and that it stays private (Jar needs read access).
- Pushing the new repo and its tag needs your go-ahead.
