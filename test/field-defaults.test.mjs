// Right-click "Reset to default" values (scripts/field-menu.js defaultFor). Run: node test/field-defaults.test.mjs
const { _test } = await import("../scripts/field-menu.js");
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const d = n => _test.defaultFor(null, n)?.value;
check(d("config.dim") === 50 && d("config.bright") === 20, `Light Radius resets to Dim 50, Bright 20 (0.53.5; core's 0 left no light) (${d("config.dim")}, ${d("config.bright")})`);
check(d("config.luminosity") === 0.5, "other Foundry fields keep their own default");
console.log(fails ? `${fails} FAILED` : "field defaults passed");
process.exit(fails ? 1 : 0);
