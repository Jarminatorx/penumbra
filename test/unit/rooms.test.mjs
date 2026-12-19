// Rooms (0.50.37): closed rooms come from the whole level's walls, cut where they meet (splitAtCrossings), so a room
// drawn with a T-junction, or bigger than any one light's reach, still counts as closed; a light outside it is sealed out.
// Run: node test/unit/rooms.test.mjs
import { buildWallGraph, locateLight, splitAtCrossings } from "../../scripts/soft-geometry.js";
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const seg = (ax, ay, bx, by) => ({ ax, ay, bx, by });
// A long hall 0..4000 x 0..1000 split into two rooms by a wall that meets the long walls mid-span (T-junctions).
const walls = [seg(0, 0, 4000, 0), seg(4000, 0, 4000, 1000), seg(4000, 1000, 0, 1000), seg(0, 1000, 0, 0), seg(2000, 0, 2000, 1000)];
const raw = buildWallGraph(walls), cut = buildWallGraph(splitAtCrossings(walls));
check(cut.faces.length >= 2, `T-junction hall makes two rooms (${cut.faces.length})`);
const out = locateLight(cut, 2000, -300), a = locateLight(cut, 500, 500), b = locateLight(cut, 3500, 500);
check(!out.face, "a light outside is in no room");
check(a.face && b.face && a.face !== b.face, "the two halves are different rooms");
// Only the walls in a 600 px reach of the outside light: the far side is missing, so nothing closes (the old leak).
const reach = walls.filter(w => Math.min(Math.hypot(w.ax - 2000, w.ay + 300), Math.hypot(w.bx - 2000, w.by + 300), Math.abs(w.ay + 300)) < 600 && w.ay === w.by && w.ay === 0);
check(buildWallGraph(splitAtCrossings(reach)).faces.length === 0, "walls in reach alone close nothing");
check(raw.faces.length <= cut.faces.length, "cutting at junctions never loses rooms");
console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
