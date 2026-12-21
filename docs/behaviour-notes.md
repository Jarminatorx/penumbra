# Behaviour notes for Jeremy

Calls about how Penumbra's light behaves that Claude made, or recommends, during the restructuring. Mark has not ruled on them: each waits for Jeremy to confirm it by the test or comparison named.

Each recommendation weighs three things: how it looks, how light behaves on a stage or a film set, and what it costs a frame.

A note is **Made** when the code already does it and **Proposed** when it does not yet.

Every note has a scene in the guided test **Penumbra – Judgment Calls**, which ships in Penumbra Test Scenes beside the other tests and lands in a scene folder of its own. `test/scenes/judgment-calls-check-macro.js` builds it. A new note comes with its scene in the same commit. In each check, Pass means the recommended behaviour is right; Fail, with a note, means it should be otherwise.

Five notes have no scene yet; each says what its scene needs.

## 1. A flagged spotlight in a world with Spotlights off gets a lamp's gobo

- **State:** Made in step 9 (`5e841ab`).
- **In plain terms:** With the Spot feature off, Foundry draws a spotlight as a round lamp. Its gobo (the patterned image it throws) was left out altogether. It now shows as a lamp's gobo would. The same holds for a directional light with Directional off.
- **Why:** A lamp with a gobo in front of it throws the pattern in every direction; a light that has become a lamp should do the same. Showing nothing read as a bug. No cost: one gobo, drawn the way a lamp's already is.
- **Scene:** "Notes 1 and 2: a spotlight's gobo with Spotlights off", checks 1 and 2.

## 2. Such a light's sheet shows a lamp's controls throughout

- **State:** Made in step 9 (`bdc8f7e`).
- **In plain terms:** With Spot off, the sheet showed a lamp's sections but the Gobo preview showed a spotlight's rows, and the Volumetrics tab forgot values typed and unsaved each time the sheet redrew. All of it now treats the light as the lamp Foundry draws.
- **Why:** The sheet should describe the light on the canvas. No cost.
- **Scene:** the same scene, check 3.

## 3. Shadow Tint lands where the lamp's light lands

- **State:** Proposed, for step 10.
- **In plain terms:** Shadow Tint puts a colour into a light's shadows. To do that it needs to know which ground the lamp lights. Bounce already works this out from the soft shadow mask, so it knows about short walls and a door's moving panels. Shadow Tint works it out separately, from the lamp's radius and the full-height walls alone. The two can disagree: tint can appear behind a short wall or a door panel as though it were not there.
- **Recommendation:** Shadow Tint uses the same lit ground as Bounce.
- **Why:** On a set, the colour in a shadow comes from fill light, and fill is judged against where the key light falls. One answer to "where does this lamp's light fall" keeps the tint, the bounce and the shadow itself in agreement. Cost: the lit ground is already computed for a lamp that bounces; a lamp with a tint and Bounce off pays for it once per plan, which is the cost to measure.
- **Scene:** "Note 3: Shadow Tint behind a short wall". It shows today's behaviour, so its second check is expected to fail until the change is made. Still owed: a swinging door, and the frame cost with forty tinted lamps.

## 4. A token counts as in shadow when it sees under 2% of the bulb

- **State:** Made in step 7; recommendation is to keep it.
- **In plain terms:** A soft shadow has a dark middle and a blurred edge. For the rules (can this token be seen, is it lit), a point counts as in shadow only in the dark middle, where under 2% of the lamp's bulb is visible.
- **Why:** Anything standing in the blurred edge is visibly lit on screen, so the rules agree with the picture. A higher figure would make tokens that look lit count as hidden.
- **Scene owed.** It needs a token walked across a soft shadow edge and a button that reads whether the rules count it as lit, at 2% and at 10%. The figure is a constant in the code today, so the comparison needs a setting or a debug switch first.

## 5. Ground bounces light when it sees at least half the bulb

- **State:** Made in step 7; recommendation is to keep it.
- **In plain terms:** Bounce lifts the shade near lit ground. Ground counts as lit, and so as a source of bounce, when at least half the bulb is visible from it.
- **Why:** Half is the middle of the blurred edge, so the bounce starts where the eye puts the edge of the light. A real floor bounces in proportion to the light on it; one cut at the half-way point is the cheap stand-in, since Bounce plans by grid cell.
- **Scene owed.** It needs the Bounce test's "Low wall in daylight" layout at 0.25, 0.5 and 0.75. The figure is a constant in the code today, so the comparison needs a debug switch first.

## 6. The ceiling on shadow mask memory

- **State:** Made on 2026-12-21; the figures are untested on Jeremy's machine.
- **In plain terms:** All the lamps' shadow masks together may use 32 MB at Quality 1 and 2, 64 MB at 3 and 4, and 128 MB at 5. Past that, every mask gets coarser by the same amount.
- **Why:** A scene with many lamps took memory without limit. Coarser masks soften shadow edges slightly, which a soft shadow hides well.
- **Scene owed.** The Lights and shadows test's "Forty lamps" scene serves until then: step through it at each Quality, zoomed in on a shadow edge, with the performance panel open for the memory figure.

## 7. Vision and detection read the soft shadow mask

- **State:** Proposed, to be decided after step 12.
- **In plain terms:** What a token can see and whether it is detected are worked out from separate shapes, swept nine times per light. The soft shadow mask already holds how lit every point is. The proposal is that vision and detection ask the mask.
- **Why:** One source of truth, and nine sweeps fewer per light. The risk is the threshold in note 4: today any sight of the bulb counts as lit.
- **Scene owed** when the change is made: a pf2e scene with rules-based vision, before and after, and the frame cost.

## 8. One live preview for the light sheet

- **State:** Proposed, as its own piece of work.
- **In plain terms:** Dragging a slider on a light's sheet changes the canvas before you save. Three mechanisms do this at once for Soft Shadows and Volumetrics fields; two are older than the third and were never removed.
- **Why:** Less work per drag and one behaviour to reason about. The risk is that a slider stops previewing.
- **Scene owed** when the change is made. The Volumetrics test's two slider checks cover half of it today.
