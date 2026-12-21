#!/bin/sh
# Runs every Penumbra test from the module folder. Needs Node 22, and for the
# browser tests playwright (PLAYWRIGHT_PATH to override), pixi.js@7,
# clipper-lib@6.4.2 and earcut (npm install in this folder).
cd "$(dirname "$0")/.." || exit 1
fail=0
run() { echo "== $*"; node "$@" > /tmp/penumbra-test.log 2>&1 || { cat /tmp/penumbra-test.log; fail=1; }; tail -1 /tmp/penumbra-test.log; }
run test/entry.test.mjs
run test/entry.test.mjs off
run test/entry.test.mjs libwrapper
run test/entry.test.mjs broken
run test/migration.test.mjs
run test/soft-geometry.test.mjs
run test/soft-heights.test.mjs
run test/spot-geometry.test.mjs
for m in configure layers none; do run test/spot-mock.test.mjs $m; done
run test/directional-mock.test.mjs
run test/soft-shader.test.mjs
run test/light-blend.test.mjs
run test/exposure.test.mjs
run test/sealed.test.mjs
run test/rooms.test.mjs
run test/spot-shader.test.mjs
run test/projection.test.mjs
run test/elevated.test.mjs
run test/brightness-off.test.mjs
run test/gobo.test.mjs
run test/gobo-bulb.test.mjs
run test/motion.test.mjs
run test/live.test.mjs
run test/follow.test.mjs
run test/presets.test.mjs
run test/bounce-big.test.mjs
run test/soft-pixi.test.mjs
run test/light-config.test.mjs
run test/live-colors.test.mjs
run test/light-keys.test.mjs
run test/wall-height-rebuild.test.mjs
run test/sight-pace.test.mjs
run test/fog-pace.test.mjs
run test/field-defaults.test.mjs
run test/drop-source.test.mjs
run test/volume-geometry.test.mjs
run test/volume-render.mjs
run test/volume-walls.test.mjs
run test/volume-pixi.test.mjs
run test/bounce-geometry.test.mjs
run test/bounce-mock.test.mjs
run test/bounce-field.test.mjs
run test/bounce-simple.test.mjs
run test/bounce-simple-look.mjs
[ $fail = 0 ] && echo "ALL PASSED" || echo "SOME FAILED"
exit $fail
