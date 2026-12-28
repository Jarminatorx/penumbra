# Behaviour notes for Jeremy

Calls about how Penumbra's light behaves that Claude made, or recommends, during the restructuring. Jeremy answered them on 2026-12-28. He confirmed 1, 2, 4 to 6, 10, 11 and 13 to 26, and asked for a change to 9, which is made. He weighs 3, 12 and question 22 in `follow-up.md` by their scenes. 7 and 8 are not built, and wait.

Each recommendation weighs three things: how it looks, how light behaves on a stage or a film set, and what it costs a frame.

A note is **Made** when the code already does it and **Proposed** when it does not yet.

The scenes are in the guided test **Penumbra – Judgment Calls**, which ships in Penumbra Test Scenes beside the other tests and lands in a scene folder of its own. `test/scenes/judgment-calls-check-macro.js` builds it. A new note comes with its scene in the same commit. In each check, Pass means the recommended behaviour is right; Fail, with a note, means it should be otherwise.

A confirmed note needs no scene. Where one says its scene is owed, that is what a scene would need if the call came up again.

## 1. A flagged spotlight in a world with Spotlights off gets a lamp's gobo

- **State:** Made in step 9 (`5e841ab`). Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** With the Spot feature off, Foundry draws a spotlight as a round lamp. Its gobo (the patterned image it throws) was left out altogether. It now shows as a lamp's gobo would. The same holds for a directional light with Directional off.
- **Why:** A lamp with a gobo in front of it throws the pattern in every direction; a light that has become a lamp should do the same. Showing nothing read as a bug. No cost: one gobo, drawn the way a lamp's already is.
- **Scene:** "Notes 1 and 2: a spotlight's gobo with Spotlights off", checks 1 and 2.

## 2. Such a light's sheet shows a lamp's controls throughout

- **State:** Made in step 9 (`bdc8f7e`). Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** With Spot off, the sheet showed a lamp's sections but the Gobo preview showed a spotlight's rows, and the Volumetrics tab forgot values typed and unsaved each time the sheet redrew. All of it now treats the light as the lamp Foundry draws.
- **Why:** The sheet should describe the light on the canvas. No cost.
- **Scene:** the same scene, check 3.

## 3. Shadow Tint starts from the floor the lamp lights

- **State:** Made in step 10. Jeremy weighs it by its scene.
- **In plain terms:** Shadow Tint puts a colour into a light's shadows. It spreads from the floor the lamp lights, round walls, out to the lamp's radius. It used to take "the floor the lamp lights" from the lamp's radius and the full-height walls alone, so it missed short walls and a door module's moving panels. It now takes it from the soft shadow mask, as Bounce does.
- **What changes on the canvas:** A short wall's shadow is blue as before: the tint reaches it from the lit floor on either side. Two cases differ. A space closed off by a shut door's panels gets no tint; before, the tint passed through the panels. A space enclosed by walls as tall as the lamp, or with no Top, gets no tint either.
- **Why:** On a set, the colour in a shadow comes from fill light, and fill is judged against where the key light falls. One answer to "where does this lamp's light fall" keeps the tint, the bounce and the shadow itself in agreement: Bounce leaves a closed room unlifted. A set's fill reaches over a 3 ft wall, which the light spill below covers. Cost: 0.3 ms a plan for forty tinted lamps (3.2 to 3.5 ms in the hall of forty lamps), paid when a light or wall changes and not each frame; a lamp that also bounces shares the work.
- **Light spill, changed on 2026-12-28 at Jeremy's request:** A box with walls lower than the lamp, with none of its floor lit, was black inside. The Shadow Tint and the Bounce just outside its walls now fall in, evenly over the floor: nearly all of them over very low walls, less the taller the walls are against the lamp (`SPILL_CURVE` in `core/bounce/spill.js`), and none once they reach it or with no Top. Each side counts by its length. It is one step: a low box inside a low box stays black, which Jeremy confirmed. Tokens inside follow the Dim light boxes, as elsewhere. A directional light has no height, so the length of a wall's shadow is held against the box's width: a wide, shallow box gets most of it, a deep one or a light near the horizon little. A roof between the light and the floor keeps it out.
- **Scene:** "Note 3: Shadow Tint behind a short wall", checks 2 and 3. Still owed: a door module's shut door, which needs Slow Doors in the test world.

## 4. A token counts as in shadow when it sees under 2% of the bulb

- **State:** Made in step 7; recommendation is to keep it. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** A soft shadow has a dark middle and a blurred edge. For the rules (can this token be seen, is it lit), a point counts as in shadow only in the dark middle, where under 2% of the lamp's bulb is visible.
- **Why:** Anything standing in the blurred edge is visibly lit on screen, so the rules agree with the picture. A higher figure would make tokens that look lit count as hidden.
- **For a whole token, since 2026-12-28 (Jeremy's figure):** The detection shape is one outline without holes, so a solid shadow with light all round it, as a pillar casts from a wide bulb, counted as lit throughout, its middle too (measured in Foundry on the Question 22 scene). A token must now see 3% of the bulb, averaged over the part of its space within the light's radius (`LIT_SHARE` in `effects/soft-shadows/token-light.js`, 64 points). Softened lights' shares add up. How bright the light is there plays no part, so a token in the blurry edge is lit however far from the lamp. Lights with hard shadows and the scene's own light answer as Foundry has them, and Bounce and Shadow Tint reveal tokens by their own boxes.
- **What else it changes:** a token that sees less than 3% is hidden wherever it stands. Against a rough stand-in for Foundry's five test points (the middle and four points a quarter of the way out), in random cramped rooms, that was 2% of the lit tokens with a small bulb and 4% with a wide one.
- **Dim light status, since 2026-12-28 (Jeremy):** With the world setting "Mark tokens in dim light" on, a lit token that isn't brightly lit carries a "Dim light" effect (`effects/dim-status.js`). It goes by the circles: a light counts 1 in its Bright circle and 0.25 past it, times the share of its bulb the token sees, averaged over the token's space. Lights add up, and from 0.6 the token is brightly lit. The scene's own light counts as bright, and a token in darkness has no status. Only the active GM's client writes, in one request, once everything has been still for half a second. It is a saved effect because other rules are to read it, an exception to writing only on someone's action, so it is off by default.

## 5. Ground bounces light when it sees at least half the bulb

- **State:** Made in step 7; recommendation is to keep it. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Bounce lifts the shade near lit ground. Ground counts as lit, and so as a source of bounce, when at least half the bulb is visible from it.
- **Why:** Half is the middle of the blurred edge, so the bounce starts where the eye puts the edge of the light. A real floor bounces in proportion to the light on it; one cut at the half-way point is the cheap stand-in, since Bounce plans by grid cell.
- **Scene owed.** It needs the Bounce test's "Low wall in daylight" layout at 0.25, 0.5 and 0.75. The figure is a constant in the code today, so the comparison needs a debug switch first.

## 6. The ceiling on shadow mask memory

- **State:** Made on 2026-12-21; the figures are untested on Jeremy's machine. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** All the lamps' shadow masks together may use 32 MB at Quality 1 and 2, 64 MB at 3 and 4, and 128 MB at 5. Past that, every mask gets coarser by the same amount.
- **Why:** A scene with many lamps took memory without limit. Coarser masks soften shadow edges slightly, which a soft shadow hides well.
- **Scene owed.** The Lights and shadows test's "Forty lamps" scene serves until then: step through it at each Quality, zoomed in on a shadow edge, with the performance panel open for the memory figure.

## 7. Vision and detection read the soft shadow mask

- **State:** Proposed, to be decided after step 12. Jeremy left it for later.
- **In plain terms:** What a token can see and whether it is detected are worked out from separate shapes, swept nine times per light. The soft shadow mask already holds how lit every point is. The proposal is that vision and detection ask the mask.
- **Why:** One source of truth, and nine sweeps fewer per light. The risk is the threshold in note 4: today any sight of the bulb counts as lit.
- **Measured on 2026-12-28 in Jeremy's Foundry (2.9.0):** the nine sweeps take 1 ms of the 3.7 ms one light's refresh takes with 44 walls, 1 to 3 of 5 to 9 ms with 105 walls, and 15 of 64 ms with 3,000. They already run at most ten times a second for each light, and not at all for a light and walls that stand still. Soft vision uses the same shape, so nothing is saved until it moves over too.
- **Scene owed** when the change is made: a pf2e scene with rules-based vision, before and after, and the frame cost.

## 8. One live preview for the light sheet

- **State:** Proposed, as its own piece of work. Jeremy left it for later.
- **In plain terms:** Dragging a slider on a light's sheet changes the canvas before you save. Three mechanisms do this at once for Soft Shadows and Volumetrics fields; two are older than the third and were never removed.
- **Why:** Less work per drag and one behaviour to reason about. The risk is that a slider stops previewing.
- **Scene owed** when the change is made. The Volumetrics test's two slider checks cover half of it today.

## 9. Shadow Tint shows in the shadows alone

- **State:** Changed on 2026-12-28 at Jeremy's request. Before, a strong tint drew a ring of its colour round the lamp's pool.
- **In plain terms:** At each point the tint is held to the brightness of the lamp's own light at that distance, so the lit floor never shows it. In a shadow it shows at its own strength, or at the lamp's where that is less, and it ends where the lamp's light ends.
- **How strong it is:** The proposal Jeremy agreed to made every tint half as strong in the Dim part. Foundry's Dim light is a quarter of its Bright, so half would have left a ring under a strong tint. A tint brighter than the lamp's light at a point is brought down to it, so a strong one falls below half in the Dim part. A tint darker than the lamp's light keeps its full strength out to where the light starts to fade.
- **Spotlights and directional lights:** The same rule holds. A spotlight's tint, dark ones included, also fades with the beam's Dropoff and Falloff.
- **Brightness and the Lighting Multiplier:** The tint follows both, as the lamp does. At the Multiplier's default of 0.5, a bright tint is darker than it was close to the lamp too.
- **Lights add up:** The tint no longer joins in. It was added over the lit floor, which coloured it.
- **What the rules see:** With "Shadow tint is dim light" on, a token is judged by the tint as it now shows, so with "Dim light from" set high, a token far from the lamp can drop below it.
- **Limits:** The hold follows the lamp's saved settings. An animation that dims the lamp for a moment, or a Brightness or Attenuation slider still being dragged, can let a strong tint show on the lit floor until it settles.
- **Scene:** "Note 3: Shadow Tint behind a short wall", check 4. `test/e2e/shadow-tint.spec.js` checks that the lit floor is the same with the tint on and off.

## 10. A Shadow Tint reveals a token only when its light says so

- **State:** Made in 0.52.0, before the restructuring; found in step 10. The recommendation is to keep it. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Players see the floor of a tinted shadow, in its tint, as the GM does. A token standing in that shadow stays hidden from a viewer with no darkvision, as it would in a black shadow. A light's bounce works the same way when its Dim light box is off: the lifted floor shows and tokens on it stay hidden.
- **Why keep it:** Shadow Tint is a colour control. A GM who picks a deep blue for a lamp's shadows expects the mood to change and the game to stay as it was; a token that appeared because of a colour choice would be a surprise. Hiding the tinted floor from players instead would give the GM and the players two different maps. No cost either way.
- **Since 2.5.0:** The light's "Shadow tint is dim light" box, off by default, makes its tint reveal tokens as Bounce does with its Dim light box on. For both, the world setting "Dim light from" says how bright the shade must be, as a share of full brightness: a tint's own brightness is its strongest colour channel. The look is the same either way.
- **Scene:** "Note 10: a token in tinted shade". The Dim light half is the "Lamps" scene of Penumbra – Bounce.

## 11. A dimmed lamp's air dims with it

- **State:** Made in step 10. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Volumetrics draws the air a light shines through: mist, rays and motes. Its strength came from the Volumetrics tab alone, so a lamp turned down to Brightness 0.15 kept air as bright as at 0.5, round a pool of light a fraction as strong. Bounce has followed a light's Brightness since 0.50.11, and a gobo since 0.50.13. The air now fades with Brightness below 0.5, by the same curve as a gobo, down to nothing at 0.
- **What changes on the canvas:** Lights at Brightness 0.5 or more look as they did. A light below 0.5 has fainter air. Above 0.5 the air keeps the strength its own tab gives it, so no scene tuned today gets brighter.
- **Why:** Haze on a set glows in proportion to the light passing through it: dim the lamp and its beam in the haze dims too. Air brighter than the pool it hangs over reads as fog lit from somewhere else. No frame cost: the figure is worked out when the light changes.
- **Scene:** "Note 11: the air round a dimmed lamp".

## 12. A sliding token's sight is worked out 30 times a second at every Quality

- **State:** Made on 2026-12-22, from Jeremy's 0.53.14 to 0.53.17, with two differences from his version. Jeremy weighs it by its scene.
- **In plain terms:** While a token slides, Foundry works out what it sees in every frame. Penumbra now does it about 30 times a second, and once more when the token stops. Jeremy's version did the same at Quality 5 and slowed to 10 times a second at Quality 1. It also saved explored areas less often at lower Quality, down to twice a second, and at a lower resolution. Here the pace is 30 at every Quality, and explored areas are left to Foundry.
- **Why:** Foundry explores only what the token saw at the moments it looked. A token that slides past an open doorway between two looks never explores the room behind it, and the final look, from where it stops, does not bring that room back. Two players making the same move would then get different maps from their Quality settings. At 30 a second the gaps are those of a machine that runs Foundry at 30 frames a second. Each look saved is worth 5.6 ms in a scene of 1500 walls.
- **Scene:** "Note 12: how often a sliding token looks": nine rooms behind narrow slits, with the token slid past them at 30 looks a second and at 10. In a trial run, 30 explored all nine rooms both times, and 10 explored five, then four.
- **The switch:** "Debug: sight while a token slides" in Penumbra's settings, for this client, sets 30 or 10 in any scene. It goes once Jeremy has chosen.

## 13. A directional light's altitude runs from 1° to 89°

- **State:** Made on 2026-12-22, in stage 1 of the Code Health pass. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** A directional light's altitude is its height above the horizon. The slider and the Q / E keys used to stop at 90°, straight down. Its shadows already stopped at 89°, its gobo and its marker at 90°, and the tooltip of a light with no altitude stored read 0° while the light shone from 45°. Every part now reads one figure: 45° where none is stored, held between 1° and 89°. The slider and the keys stop at 89°. A light saved at 90° draws as 89°.
- **Why:** A light straight overhead casts no shadow at all, so a wall under it would lose its shadow the moment the slider reached the top. At 89° a wall ten feet tall casts a shadow two inches long, which reads as noon. No cost.
- **Scene owed.** It needs a directional light over one tall wall, set to 89°, and a check that the shadow is a thin line and the tooltip reads 89°.

## 14. A lit test reads the elevation it was asked about

- **State:** Made on 2026-12-22, on Mark's ruling (follow-up item 31). Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Foundry asks whether a point on a token is lit, and gives the token's elevation. Behind a low wall the answer depends on the eye height: a token whose eyes are under the shadow's top is unlit, one whose eyes clear it is lit. Penumbra kept the elevation of the last question in one shared place and never cleared it, so a question asked without an elevation was answered for whichever token was tested last. Each question now carries its own elevation, and one asked without any is answered for the floor.
- **Why:** The old answer depended on the order of the tests, which no one chose. No cost: Foundry's own tests always give an elevation, and they answer as before.
- **Bounce is separate.** Bounce's light in a shadow counts as dim light, so a token in a low wall's shadow is still lit where Bounce lifts it. The light's "counts as dim light" box switches that off.
- **Scene owed.** It needs a directional light over a three-square wall with two tokens in its shadow, one on the ground and one five squares up, with Bounce's dim-light box off on the light.

## 15. Brightness and Lights add up no longer depend on Soft Shadows

- **State:** Made on 2026-12-22, on Mark's ruling (follow-up item 30). Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Three things change how bright lights look: the Lighting Multiplier (the Brightness curve), Lights add up, and overexposure above Brightness 0.5. All three were built into the shadow code, so a world with Soft Shadows switched off for everyone got none of them and its lights looked as Foundry draws them. They now work on their own. A world with Soft Shadows on looks the same as before.
- **Why:** The settings sit under General and say nothing about Soft Shadows. A GM who turned Soft Shadows off and moved the sliders saw nothing happen.
- **Cost:** A world that runs with Soft Shadows off changes its look on update if its Lighting Multiplier is below 1 or Lights add up is above 0: its lights start to follow those settings. Both are at Foundry's look by default.
- **Scene owed.** It needs two overlapping lights, one at Brightness 0.25 and one at 0.75, viewed with Soft Shadows off and Lights add up at 0 and at 1.

## 16. A door's glow counts for sight only as far as its lamps do

- **State:** Made after 2.0.0, with the Bounce spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** With Bounce on, some of a room's bounced light glows through an open door into the next room. Each lamp has a Dim light switch that says whether its bounce lets tokens be seen. The door's glow ignored that switch and always let tokens be seen. It now follows the lamps it comes from: if half the glow comes from lamps with Dim light on, it counts half.
- **Why:** A GM who switches Dim light off wants that lamp's bounce to be for looks only, on both sides of a door. No cost: one extra number per door glow.
- **Scene:** owed. A lamp with Dim light off in one room, an open door, and a token beside the door in the next room: the token stays hidden.

## 17. Bounce light and a beam's air pass the edge of a darkness source

- **State:** Made after 2.0.0, with the walls spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Foundry draws a ring of edges round every darkness source. Penumbra meant to leave that ring out and looked for it under a name Foundry no longer uses, so Bounce's glow and a spotlight's lit air stopped at the ring as at a wall. Both now cross it, and the darkness itself covers what lies inside. Bounce also stood in when Foundry asked whether a stronger light covers a darkness source; once the ring was gone its glow switched the darkness off, so Bounce now leaves that question to the lights.
- **Why:** A darkness source is a patch of dark, and nothing in the scene stands at its rim. No cost.
- **Scene:** owed. A lamp with Bounce on in a room, a darkness source in the far corner: the bounced light fades into the dark with no hard rim, and the dark stays.

## 18. Reset to default gives a light ten squares of Dim and four of Bright

- **State:** Made after 2.0.0, with the seams spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Right-clicking Light Radius and choosing Reset to default wrote Dim 50 and Bright 20 on every grid. Those are ten and four squares on a 5 ft grid. On a grid of 1 unit a square they were fifty and twenty squares. The reset now counts in squares, as the presets do, so a 5 ft grid is unchanged.
- **Why:** The figures were meant as a room-sized light. No cost.
- **Scene:** none needed; the light sheet shows the figure in the menu.

## 19. A token under a high lamp counts as lit

- **State:** Made after 2.0.0, with the Soft Shadows spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** A lamp raised above the floor lights a pool smaller than its radius: 4 units up with a reach of 4.5, the pool is about 2 units wide. Foundry decides whether a token is in a light partly by height, and it compared the token's height with the pool's radius. Once a lamp was higher than its pool was wide, a token standing in the pool was lit on screen and unlit for the rules, so a player without sight of their own could not see it. The height check now uses the lamp's own reach.
- **Why:** The picture and the rules should agree. No cost.
- **Scene:** owed. A lamp 4 units up with Dim 4.5 and a token under it, viewed by a player whose token has no vision range: the token shows.

## 20. A linked light moved in a scene out of view keeps its link, with no menu

- **State:** Made after 2.0.0, with the follow spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** A light linked to a token asks what to do when the GM drags it away: keep the link, link to another token, detach or cancel. The menu opens at the pointer. A macro or a second GM can move such a light in a scene this GM is not viewing, and a GM can change scene a moment after dropping one. In both cases the light now keeps its link at the place it was put, as a move from the light's sheet does, and no menu opens.
- **Why:** A menu about a light the GM cannot see asks a question with nothing on screen to answer it by. Keeping the link at the new offset loses nothing: the GM can still move or detach the light on its own scene. No cost.
- **Scene:** none needed; the behaviour shows only in a scene out of view. `test/e2e/follow.spec.js` checks it.

## 21. A light's marker draws over its icon

- **State:** Made after 2.0.0, with the directional spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** A directional light shows two things on the Lighting layer: its icon, a picture of arrows, and a thin yellow arc for its altitude. With Visualize on, the arc's layer also holds the outline of the light's shape and its walls. Which of the two drew on top depended on how the light was made. The arc and those lines now always draw over the icon, and Foundry's centre dot over both.
- **Why:** The arc and the outlines are thin lines that carry a reading; a picture over them hides the reading where they cross. A 2 px line over the picture hides almost none of it. No cost: the order is set when a light is refreshed.
- **Scene:** owed. A directional light made with the Add tool beside a point light converted on its sheet, both with Visualize on: the lines cross each icon the same way.

## 22. A spotlight with the old module's flags gets the same outline as any other

- **State:** Made after 2.0.0, with the spot spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** On the Lighting layer a selected spotlight shows the outline of its pool, and so does a spotlight whose target is selected or dragged. A spotlight made by the standalone Spot module, never saved by Penumbra, showed the outline for the lamp alone: selecting its target showed nothing. It now shows for the target too.
- **Why:** Penumbra treats such a light as a spotlight everywhere else: it aims, lights and takes a spotlight's sheet. The outline tells the GM where the pool falls while the target moves, and an old light needs that as much as a new one. No cost.
- **Scene:** owed. It needs a lamp and target that carry the old module's flags alone, which a macro can plant: select the target and the pool's outline shows.

## 23. A gobo's Tile, when none is saved, comes from the light's type

- **State:** Made after 2.0.0 on Mark's ruling of 2026-12-22, with the gobo Tile spec. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Tile says what a gobo does past the edge of its image: Off shows one image, Repeat lays copies side by side, Mirror flips every second copy. A gobo set by a preset, a macro or an older version can hold no Tile. Such a gobo takes a real mode from its light: Off on a spotlight and its target, Repeat on a Flat lamp, an Omni lamp and a directional light. Reset to default on the Tile field gives the same mode. An Omni lamp and a directional light have no edge for one image to stop at, so Off on them acts as Repeat.
- **What changes on the canvas:** Nothing. The lights already behaved this way; the rule was written in three places with two stored defaults, `false` and "off", that no reader used. One function now answers, and the stored defaults are gone. A gobo saved with the old `false` reads as one with no Tile, and an old `true` repeats.
- **Why:** A spotlight is a projector with one slide; a lamp or a sun with a patterned shade throws the pattern all round. One default could not be right for both. No cost.
- **Scene:** none needed; `test/e2e/gobo-tile.spec.js` checks each kind of light. Off stays on offer on Omni and directional lights, where it acts as Repeat, until the panel kit is reworked (follow-up item 49).

## 24. A door ajar passes less bounced light than an open one

- **State:** Made after 2.1.0, from Jeremy's note on the Bounce test's first check. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** With Bounce on, a doorway passes some of one side's bounced light to the other. A door that swings on a hinge counted as fully open from the moment it left its frame, so the glow stayed at full strength until the door was shut. The glow now follows the gap between the door's free edge and the frame: full from about 60° open, half at about 30°, none when shut. A sliding door already worked this way. A room's lift from a directional light now counts part-lit cells of floor too, so a thin beam through a door ajar gives a faint lift where it gave none.
- **What the rules see:** A token in bounced light counts as lit by the same threshold as before. Beside a door left ajar it can now drop below it, and in a room with a thin beam it can now pass it.
- **Why:** Less gap, less light, with no jump as the door moves. Cost: about 2 ms a plan for each directional light in a scene of 3000 walls and 57,600 cells, and nothing in a frame unless walls move.
- **Scene:** Penumbra – Bounce, "Shut door keeps the room black": press Open the door and Shut the door, and the light rises and falls with no jump.

## 25. Light through a hole in a roof meets walls no taller than the roof

- **State:** Made after 2.1.1, with roof shadows (Jeremy, 2026-12-22). Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** A wall with no top height reaches the sky, so a closed room of such walls gets no light from outside. A house's walls end at its roof in truth. Where a directional light, a lamp or a spotlight comes in through a hole in a Define Surface region, every wall that starts below that region counts as ending at its height, and the closed room is not sealed there. A wall that starts at the region or above it keeps its own height.
- **What the rules see:** A token's square is unlit in a roof's shadow unless its eyes are above that shadow, as for a low wall. A token whose elevation puts its eyes at or above the roof is clear of it. A token in the patch is lit, inside a sealed room too. Foundry's own test, a line from the light's icon to the token that no roof may cross, is kept level for a token below the bulb, because the rays of a directional light or a spotlight do not start at the icon, and a soft bulb may show past a roof's edge. A token above the bulb keeps Foundry's test, so a lamp under a roof lights no token on it. Whether a viewer sees a token is Foundry's answer alone: its picture is drawn over dark floor only when Foundry says it is seen. A token on a roof over dark floor shows and can be targeted, but its picture is as dark as the floor under it.
- **The edge:** A roof's shadow fades over the same width as that of a wall as tall as the roof. Where they meet, the two add up to full shadow. In a patch of light, a wall's shadow and the rim's each take their share of what the other leaves, so the corner between them is no darker than it should be.
- **Lamps:** As in Foundry's rules, a lamp level with a roof is above it. A light on a token shines on the floor the token stands on, so a torch on the roof lights the floor in the picture as before.
- **Several regions:** Those at the same height count as one roof, so a region laid over a hole covers it.
- **Bounce:** It starts from the floor each light reaches past the roofs, so a patch of moonlight lifts the shade of the room it falls in, and a room whose roof has no hole gets none.
- **Limits:** A gap that reaches the region's edge is not a hole: walls beside it need a top height to let light in. A tall wall outside the house that stands in the way of the light into the hole does not stop it.
- **Why:** Moonlight through a collapsed roof has to work in rooms drawn with Foundry's plain walls. No cost in a scene with no such region.
- **Scene:** Penumbra – Roofs.

## 26. A light slopes from Bright to Dim

- **State:** Made after 2.6.0, from Jeremy's note on the Judgment Calls test's last check. Confirmed by Jeremy on 2026-12-28.
- **In plain terms:** Foundry draws a light as two levels: Bright, a quick drop round the Bright radius, then one level Dim part until the light fades out. The eye reads the start of that level part as a dark ring. Penumbra now spreads a little over half of the drop out to where the light fades, so the level part slopes. The Bright radius still shows.
- **What the rules see:** Nothing changes: Bright and Dim end where they did.
- **Why:** The ring is a trick of the eye, and Attenuation hides it only by dimming the outer part of the light. A full slope hides it best and hides the Bright radius too. No cost.
- **Scene:** any light with a Dim radius well past its Bright one.
