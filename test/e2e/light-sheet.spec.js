import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_sheet';

async function openScene(gmPage) {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({ name, width: 2000, height: 1500, padding: 0, grid: { size: 100 }, lights: [{ x: 700, y: 500, config: { dim: 6, bright: 3 } }] });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  // A notification from the scene change before must not take a click meant for the sheet.
  await gmPage.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
  await gmPage.evaluate(async () => {
    const lights = await import('/modules/penumbra/scripts/host/scene/lights.js');
    const saves = [];
    const hook = Hooks.on('updateAmbientLight', (doc, changes, options) => { saves.push({ keys: Object.keys(foundry.utils.flattenObject(changes)).filter((k) => k !== '_id'), sheet: !!options.penumbraSheet }); });
    const shown = (el) => !!el && getComputedStyle(el).display !== 'none' && el.offsetParent !== null;
    const text = (el) => el?.textContent.trim().replace(/\s+/g, ' ') ?? null;
    globalThis.e2e = {
      lights, saves, hook, shown, text,
      light: canvas.scene.lights.contents[0],
      root: () => e2e.light.sheet.element,
      field: (name) => e2e.root().querySelector(`[name="${name}"]`),
      sections: () => [...e2e.root().querySelectorAll('.pn-section, fieldset')].filter(shown).map((s) => text(s.querySelector('legend')) ?? [...s.classList].find((c) => c.startsWith('pn-') && c !== 'pn-section' && c !== 'pn-plain')),
      rows: () => [...e2e.root().querySelectorAll('.tab.active [name]')].filter(shown).map((f) => f.name),
      labels: () => [...e2e.root().querySelectorAll('.tab.active .form-group')].filter(shown).map((g) => text(g.querySelector('label'))),
      menu: () => [...document.querySelectorAll('nav.pn-field-menu button')].map((b) => [text(b), !b.disabled])
    };
  });
  return openSheet(gmPage);
}

async function openSheet(gmPage) {
  const id = await gmPage.evaluate(async () => { await e2e.light.sheet.render({ force: true }); return e2e.light.sheet.id; });
  const sheet = gmPage.locator(`[id="${id}"]`);
  await expect(sheet.locator('.pn-section').first()).toBeVisible();
  return sheet;
}

const setField = async (sheet, name, value) => {
  const named = sheet.locator(`[name="${name}"]`).first();
  // Foundry's range-picker carries the name; its number box takes the typing.
  const inner = named.locator('input[type="number"]');
  const field = (await inner.count()) ? inner.first() : named;
  await field.fill(String(value));
  await field.press('Tab');
};

const pick = async (gmPage, label) => {
  await gmPage.locator('nav.pn-field-menu button', { hasText: label }).click();
  await gmPage.waitForTimeout(300);
};

const setType = async (gmPage, sheet, label, type) => {
  await sheet.locator('.pn-type button', { hasText: label }).click();
  await gmPage.waitForFunction((want) => e2e.lights.lightType(e2e.light) === want && e2e.light.sheet.rendered, type);
  await gmPage.waitForTimeout(600);
};

test.beforeEach(async ({ gmPage }) => { await openScene(gmPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    document.querySelectorAll('nav.pn-field-menu').forEach((el) => el.remove());
    if (globalThis.e2e) Hooks.off('updateAmbientLight', e2e.hook);
    delete globalThis.e2e;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test("the sheet keeps Foundry's tabs, with Light type pinned above them and Penumbra's sections in the Basic tab", async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  const first = await gmPage.evaluate(() => {
    const root = e2e.root(), type = root.querySelector('.pn-type');
    return {
      classes: ['pn-compact', 'pn-pinned-footer', 'pn-pinned-top'].every((c) => root.classList.contains(c)),
      tabs: [...root.querySelectorAll('nav [data-tab]')].filter(e2e.shown).map((a) => a.dataset.tab),
      open: [...root.querySelectorAll('.tab[data-tab]')].filter(e2e.shown).map((t) => t.dataset.tab),
      sections: e2e.sections(),
      typeAboveTabs: !type.closest('.tab') && !!(type.compareDocumentPosition(root.querySelector('nav [data-tab]')) & Node.DOCUMENT_POSITION_FOLLOWING),
      types: [...type.querySelectorAll('button')].filter((b) => /Point|Spotlight|Directional/.test(b.textContent)).map((b) => [e2e.text(b), b.classList.contains('pn-active')]),
      softFields: [...root.querySelectorAll('.pn-soft-shadows [name]')].map((f) => f.name),
      tintIn: e2e.text(e2e.field('flags.penumbra.shadows.tint').closest('fieldset').querySelector('legend')),
      preview: root.querySelector('footer .pn-footer-switch input').checked,
      resetAdvanced: e2e.shown([...root.querySelectorAll('footer button')].find((b) => /Reset Advanced/.test(b.textContent))),
      hints: [...root.querySelectorAll('.tab.active p.hint')].filter(e2e.shown).length,
      help: root.querySelectorAll('.tab.active .pn-help[data-tooltip]').length
    };
  });
  await sheet.locator('nav [data-tab="animation"]').click();
  const animation = await gmPage.evaluate(() => ({ open: [...e2e.root().querySelectorAll('.tab[data-tab]')].filter(e2e.shown).map((t) => t.dataset.tab), sections: e2e.sections() }));
  await sheet.locator('nav [data-tab="gobo"]').click();
  const gobo = await gmPage.evaluate(() => e2e.sections());
  await sheet.locator('nav [data-tab="basic"]').click();
  await sheet.locator('.pn-bounce legend').click();
  const collapsed = await gmPage.evaluate(() => e2e.shown(e2e.field('flags.penumbra.bounce.strength')));
  await gmPage.evaluate(() => e2e.light.sheet.close());
  await openSheet(gmPage);
  const reopened = await gmPage.evaluate(() => e2e.shown(e2e.field('flags.penumbra.bounce.strength')));
  await gmPage.locator('form.ambient-light-config .pn-bounce legend').click();
  const expanded = await gmPage.evaluate(() => e2e.shown(e2e.field('flags.penumbra.bounce.strength')));

  expect(first.classes).toBe(true);
  expect(first.tabs, 'Advanced Options has no tab of its own').toEqual(['basic', 'animation', 'volumes', 'gobo']);
  expect(first.open).toEqual(['basic']);
  expect(first.sections).toEqual(['pn-type', 'Light Placement', 'Light Appearance', 'Light Grading', 'Soft Shadows', 'Bounce', 'pn-macro-section']);
  expect(first.typeAboveTabs).toBe(true);
  expect(first.types).toEqual([['Point', true], ['Spotlight', false], ['Directional', false]]);
  expect(first.softFields).toEqual(['flags.penumbra.shadows.mode', 'flags.penumbra.shadows.bulb']);
  expect(first.tintIn).toBe('Light Appearance');
  expect(first).toMatchObject({ preview: true, resetAdvanced: false, hints: 0 });
  expect(first.help, "core's hints are (?) tooltips").toBeGreaterThan(5);
  expect(animation.open).toEqual(['animation']);
  expect(animation.sections, 'Light type stays above the tabs').toContain('pn-type');
  expect(animation.sections).not.toContain('Bounce');
  expect(gobo).toEqual(expect.arrayContaining(['pn-type', 'Gobo']));
  expect(collapsed, 'a legend collapses its section').toBe(false);
  expect(reopened, 'remembered').toBe(false);
  expect(expanded).toBe(true);
});

test('a field saves as it changes, a drag shows on this client alone, and closing without saving puts the light back', async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  await setField(sheet, 'config.dim', 8);
  await setField(sheet, 'flags.penumbra.bounce.strength', 0.8);
  await gmPage.waitForFunction(() => e2e.saves.length >= 2);
  const typed = await gmPage.evaluate(() => ({ dim: e2e.light.config.dim, strength: e2e.light.flags.penumbra.bounce.strength, saves: e2e.saves.splice(0), still: e2e.light.sheet.rendered }));

  const dragged = await gmPage.evaluate(async () => {
    const slider = e2e.field('config.alpha');
    const range = slider.querySelector?.('input[type="range"]') ?? slider;
    range.value = 0.9;
    range.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    const during = { alpha: e2e.light.config.alpha, shown: e2e.light.object.lightSource.data.alpha, saves: e2e.saves.length };
    range.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { during, after: { alpha: e2e.light.config.alpha, saves: e2e.saves.splice(0) } };
  });

  await gmPage.evaluate(async () => { await e2e.light.update({ x: 900 }); await e2e.light.sheet.close(); });
  await gmPage.waitForFunction(() => e2e.light.config.dim === 6);
  const closed = await gmPage.evaluate(() => ({ dim: e2e.light.config.dim, alpha: e2e.light.config.alpha, strength: e2e.light.flags.penumbra?.bounce?.strength ?? null, x: e2e.light.x }));

  const again = await openSheet(gmPage);
  await setField(again, 'config.dim', 9);
  await again.locator('button[type="submit"]').click();
  await gmPage.waitForFunction(() => !e2e.light.sheet.rendered);
  const submitted = await gmPage.evaluate(() => e2e.light.config.dim);

  expect(typed).toMatchObject({ dim: 8, strength: 0.8, still: true });
  expect(typed.saves.map((s) => s.sheet), 'one save per field, marked as the sheet\'s').toEqual([true, true]);
  expect(dragged.during, 'shown at once, nothing saved').toEqual({ alpha: 0.9, shown: 0.9, saves: 0 });
  expect(dragged.after.alpha).toBe(0.9);
  expect(dragged.after.saves, 'one save on release').toHaveLength(1);
  expect(closed, "back as it was, but a move made outside the sheet stays").toEqual({ dim: 6, alpha: 0.5, strength: null, x: 900 });
  expect(submitted, 'Update Ambient Light keeps the change').toBe(9);
});

test('with Preview off the light shows as it was when the sheet opened, and the changed fields are marked', async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  await setField(sheet, 'config.dim', 8);
  await gmPage.waitForFunction(() => e2e.light.config.dim === 8);
  const preview = sheet.locator('footer .pn-footer-switch input');
  await preview.uncheck();
  await gmPage.waitForFunction(() => e2e.light.config.dim === 6);
  const marks = () => gmPage.evaluate(() => [...e2e.root().querySelectorAll('[name].pn-changed')].map((f) => f.name));
  const off = await marks();
  await gmPage.waitForTimeout(400);
  const held = await gmPage.evaluate(() => e2e.field('config.dim').value);
  await setField(sheet, 'config.bright', 4);
  await gmPage.waitForTimeout(300);
  const edited = { marks: await marks(), bright: await gmPage.evaluate(() => e2e.light.config.bright) };
  await preview.check();
  await gmPage.waitForFunction(() => e2e.light.config.dim === 8 && e2e.light.config.bright === 4);
  const on = await marks();

  expect(off).toEqual(['config.dim']);
  expect(held, 'the box keeps the edit while the light shows the old radius').toBe('8');
  expect(edited, 'an edit with Preview off only marks the field').toEqual({ marks: ['config.dim', 'config.bright'], bright: 3 });
  expect(on).toEqual([]);
});

test('the Light type buttons make the light a spotlight, a directional light and a point light again, and the sheet follows', async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  const read = () => gmPage.evaluate(() => ({
    title: e2e.light.sheet.title, lights: canvas.scene.lights.size, sections: e2e.sections(), rows: e2e.rows(), labels: e2e.labels(),
    active: [...e2e.root().querySelectorAll('.pn-type button.pn-active')].map((b) => e2e.text(b)),
    submit: e2e.text(e2e.root().querySelector('button[type="submit"]'))
  }));
  await setType(gmPage, sheet, 'Spotlight', 'spot');
  const spot = await read();
  const target = await gmPage.evaluate(async () => {
    const doc = canvas.scene.lights.contents.find((l) => l !== e2e.light);
    await doc.sheet.render({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 800));
    const root = doc.sheet.element;
    const out = { labels: [...root.querySelectorAll('.form-group')].filter(e2e.shown).map((g) => e2e.text(g.querySelector('label'))), title: doc.sheet.title, tabs: [...root.querySelectorAll('nav [data-tab]')].filter(e2e.shown).length, fields: [...root.querySelectorAll('[name]')].filter(e2e.shown).map((f) => f.name) };
    await doc.sheet.close();
    return out;
  });
  await setType(gmPage, sheet, 'Directional', 'directional');
  const directional = await read();
  await setType(gmPage, sheet, 'Point', 'point');
  const point = await read();
  const flags = await gmPage.evaluate(() => ({ spot: e2e.light.flags.penumbra.spot, directional: e2e.light.flags.penumbra.directional }));

  expect(spot).toMatchObject({ lights: 2, active: ['Spotlight'] });
  expect(spot.title).toContain('Spotlight');
  expect(spot.sections).toEqual(['pn-type', 'Light Placement', 'Light Appearance', 'Light Grading', 'Spotlight', 'Soft Shadows', 'Bounce', 'pn-macro-section']);
  expect(spot.rows).toEqual(expect.arrayContaining(['flags.penumbra.spot.cone', 'flags.penumbra.spot.penumbra', 'flags.penumbra.spot.range']));
  for (const hidden of ['config.dim', 'config.angle', 'rotation', 'config.attenuation']) expect(spot.rows, `a spotlight ignores ${hidden}`).not.toContain(hidden);
  expect(target.tabs, 'a target has no tabs').toBe(0);
  expect(target.labels, 'name, place, height and its link to a token').toEqual(['Name', 'Levels', 'Coordinates (Pixels)', 'Elevation (Grid Units)', 'Linked To']);
  expect(target.title).toContain('Spotlight target');
  expect(directional).toMatchObject({ lights: 1, active: ['Directional'] });
  expect(directional.title).toContain('Directional light');
  expect(directional.sections).toContain('Directional');
  expect(directional.rows).toEqual(expect.arrayContaining(['rotation', 'flags.penumbra.directional.altitude', 'flags.penumbra.directional.orbit', 'flags.penumbra.shadows.size']));
  for (const hidden of ['config.dim', 'config.angle', 'config.attenuation', 'flags.penumbra.shadows.bulb']) expect(directional.rows, `a directional light has no ${hidden}`).not.toContain(hidden);
  expect(directional.labels, 'nor an elevation').not.toContain('Elevation (Grid Units)');
  expect(point).toMatchObject({ lights: 1, active: ['Point'] });
  expect(point.sections).toEqual(['pn-type', 'Light Placement', 'Light Appearance', 'Light Grading', 'Soft Shadows', 'Bounce', 'pn-macro-section']);
  expect(point.rows).toEqual(expect.arrayContaining(['config.dim', 'config.angle', 'config.attenuation']));
  expect(point.labels).toContain('Elevation (Grid Units)');
  expect(flags).toEqual({ spot: null, directional: null });
});

test('Brightness drives Luminosity, a slider and its number box move together, and Rotation is greyed for a full circle', async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  const row = sheet.locator('.form-group, .pn-row', { has: gmPage.locator('label', { hasText: /^Brightness/ }) }).first();
  const box = row.locator('input[type="number"]').first();
  await box.fill('0.8');
  await box.press('Tab');
  await gmPage.waitForFunction(() => e2e.light.config.luminosity !== 0.5);
  const bright = await gmPage.evaluate(() => {
    const group = [...e2e.root().querySelectorAll('.form-group, .pn-row')].find((g) => /^Brightness/.test(e2e.text(g.querySelector('label'))));
    return { luminosity: e2e.light.config.luminosity, named: [...group.querySelectorAll('[name]')].length, slider: Number(group.querySelector('input[type="range"]').value), min: Number(group.querySelector('input[type="range"]').min) };
  });
  await setField(sheet, 'flags.penumbra.bounce.spread', 0.9);
  const linked = await gmPage.evaluate(() => {
    const group = e2e.field('flags.penumbra.bounce.spread').closest('.form-group, .pn-row');
    return [...group.querySelectorAll('input[type="range"], input[type="number"]')].map((i) => Number(i.value));
  });
  const rotation = () => gmPage.evaluate(() => { const g = e2e.field('rotation').closest('.form-group'); return g.classList.contains('pn-dimmed') || g.classList.contains('pn-disabled') || getComputedStyle(g).opacity !== '1'; });
  const full = await rotation();
  await setField(sheet, 'config.angle', 90);
  await gmPage.waitForFunction(() => e2e.light.config.angle === 90);
  const cone = await rotation();

  expect(bright).toMatchObject({ luminosity: 0.8, named: 0, slider: 0.8, min: 0 });
  expect(linked.length).toBeGreaterThanOrEqual(2);
  expect(new Set(linked), 'the slider and the box hold one value').toEqual(new Set([0.9]));
  expect(full, 'greyed at 360°').toBe(true);
  expect(cone, 'live again for a cone').toBe(false);
});

test("a right-click on a row offers its resets, and each choice lands", async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  await setField(sheet, 'config.bright', 5);
  await gmPage.waitForFunction(() => e2e.light.config.bright === 5);
  await sheet.locator('[name="config.bright"]').click({ button: 'right' });
  const offered = await gmPage.evaluate(() => e2e.menu());
  await pick(gmPage, 'Reset to previous value');
  await gmPage.waitForFunction(() => e2e.light.config.bright === 3);
  await sheet.locator('[name="config.bright"]').click({ button: 'right' });
  const second = await gmPage.evaluate(() => e2e.menu());
  await pick(gmPage, 'Copy value');
  await setField(sheet, 'flags.penumbra.bounce.strength', 0.9);
  await setField(sheet, 'flags.penumbra.bounce.spread', 0.9);
  await gmPage.waitForFunction(() => e2e.light.flags.penumbra?.bounce?.spread === 0.9);
  await sheet.locator('.pn-bounce legend').click({ button: 'right' });
  const section = await gmPage.evaluate(() => e2e.menu());
  await pick(gmPage, 'Reset section to previous values');
  await gmPage.waitForTimeout(500);
  const bounce = await gmPage.evaluate(() => ({ strength: Number(e2e.field('flags.penumbra.bounce.strength').value), spread: Number(e2e.field('flags.penumbra.bounce.spread').value), bright: e2e.light.config.bright }));

  expect(offered.map(([label]) => label.replace(/ \(.*\)$/, ''))).toEqual(['Reset to previous value', 'Reset to default value', 'Reset to preset value', 'Update preset with this value', 'Set as world default', 'Copy value', 'Paste value', 'Apply to selected lights']);
  expect(Object.fromEntries(offered.map(([label, on]) => [label.replace(/ \(.*\)$/, ''), on]))).toMatchObject({ 'Reset to previous value': true, 'Reset to preset value': false, 'Set as world default': false, 'Copy value': true });
  expect(offered[0][0]).toBe('Reset to previous value (3)');
  expect(second.find(([label]) => label.startsWith('Reset to previous value'))[1], 'nothing to reset after the reset').toBe(false);
  expect(section.map(([label]) => label)).toEqual(['Reset section to previous values', 'Reset section to default values']);
  expect(section[0][1]).toBe(true);
  expect(bounce.bright).toBe(3);
  expect(bounce.strength, 'the section is back as it was').not.toBe(0.9);
  expect(bounce.spread).not.toBe(0.9);
});

test('choosing a preset applies it to the light, and the row menu then offers the preset value', async ({ gmPage }) => {
  const sheet = gmPage.locator('form.ambient-light-config');
  const listed = await gmPage.evaluate(() => [...e2e.root().querySelectorAll('.pn-preset-select option')].map((o) => e2e.text(o)));
  await sheet.locator('.pn-preset-select').selectOption({ label: 'Torch' });
  await gmPage.waitForFunction(() => e2e.saves.length > 0 && e2e.light.sheet.rendered);
  await gmPage.waitForTimeout(800);
  const torch = await gmPage.evaluate(() => ({
    dim: e2e.light.config.dim, bright: e2e.light.config.bright, animation: e2e.light.config.animation.type, color: String(e2e.light.config.color),
    fields: [e2e.field('config.dim').value, e2e.field('config.bright').value], macro: e2e.text(e2e.root().querySelector('.pn-macro-slot'))
  }));
  await setField(sheet, 'config.bright', 1);
  await gmPage.waitForFunction(() => e2e.light.config.bright === 1);
  await sheet.locator('[name="config.bright"]').click({ button: 'right' });
  const offered = await gmPage.evaluate(() => e2e.menu());
  await pick(gmPage, 'Reset to preset value');
  await gmPage.waitForFunction((bright) => e2e.light.config.bright === bright, torch.bright);

  expect(listed.slice(0, 4)).toEqual(['Choose a preset…', 'Candle', 'Torch', 'Campfire']);
  expect(torch.dim, "the preset's radius replaces the light's").not.toBe(6);
  expect(torch.animation).toBe('torch');
  expect(torch.color).toMatch(/^#/);
  expect(torch.fields.map(Number)).toEqual([torch.dim, torch.bright]);
  expect(torch.macro).toBe('Drop a macro here');
  expect(offered.find(([label]) => label.startsWith('Reset to preset value'))).toEqual([`Reset to preset value (${torch.bright})`, true]);
  expect(offered.find(([label]) => label.startsWith('Update preset')), 'a built-in preset takes no update').toEqual(['Update preset ("Torch" is built-in)', false]);
});

test("the settings window groups Penumbra's settings under a heading per feature, and a right-click resets one", async ({ gmPage }) => {
  await gmPage.evaluate(async () => { await e2e.light.sheet.close(); await game.settings.sheet.render({ force: true }); });
  const tab = gmPage.locator('.application .tab[data-tab="penumbra"], .application section[data-category="penumbra"]').first();
  await gmPage.locator('.application nav [data-tab="penumbra"]').first().click();
  await expect(tab.locator('.pn-settings-head').first()).toBeVisible();
  const read = () => gmPage.evaluate(() => {
    const tab = game.settings.sheet.element.querySelector('.tab[data-tab="penumbra"], section[data-category="penumbra"]');
    const row = (name) => tab.querySelector(`[name="penumbra.${name}"]`).closest('.form-group');
    return {
      headings: [...tab.querySelectorAll('.pn-settings-head')].map((h) => e2e.text(h)),
      compact: [...tab.querySelectorAll('.form-group.pn-setting')].length,
      types: [...row('bounce.point').querySelectorAll('input[type="checkbox"]')].map((i) => [i.name.replace('penumbra.', ''), i.checked]),
      order: [...tab.querySelectorAll('.form-group')].map((g) => g.querySelector('[name]')?.name.replace('penumbra.', '')).filter(Boolean),
      tokens: tab.querySelector('[name="penumbra.bounce.tokens"]').checked,
      softShown: e2e.shown(row('softShadows.bulbSize'))
    };
  });
  const first = await read();
  await tab.locator('.pn-settings-head', { hasText: 'Soft Shadows' }).click();
  const collapsed = await read();
  await tab.locator('.pn-settings-head', { hasText: 'Soft Shadows' }).click();
  await tab.locator('[name="penumbra.bounce.tokens"]').check();
  await tab.locator('.form-group', { has: gmPage.locator('[name="penumbra.bounce.tokens"]') }).locator('label').first().click({ button: 'right' });
  const offered = await gmPage.evaluate(() => e2e.menu());
  await pick(gmPage, 'Reset to default');
  const reset = await read();
  await gmPage.evaluate(() => game.settings.sheet.close());

  expect(first.headings).toEqual(['Penumbra', 'Soft Shadows', 'Volumetrics', 'Bounce light']);
  expect(first.compact).toBeGreaterThan(15);
  expect(first.types, 'the three bounce types share a row').toEqual([['bounce.directional', true], ['bounce.spot', true], ['bounce.point', true]]);
  expect(first.order.indexOf('lightConfig.dragSnap') - first.order.indexOf('spot.enabled'), 'Spotlights and Directional lights sit just above Light snapping').toBe(2);
  expect(first.softShown).toBe(true);
  expect(collapsed.softShown, 'a heading collapses its settings').toBe(false);
  expect(offered.some(([label, on]) => label.startsWith('Reset to default') && on)).toBe(true);
  expect(reset.tokens, 'back to off, the default').toBe(false);
});

test("the scene sheet holds Bounce's overrides, blank for the world's, and its unsaved values show until it closes", async ({ gmPage }) => {
  await gmPage.evaluate(async () => { await e2e.light.sheet.close(); await canvas.scene.sheet.render({ force: true }); });
  const sheet = gmPage.locator(`[id="${await gmPage.evaluate(() => canvas.scene.sheet.id)}"]`);
  await sheet.locator('nav [data-tab="environment"]').first().click();
  const strength = sheet.locator('[name="flags.penumbra.bounce.strength"]');
  await expect(strength).toBeVisible();
  const first = await gmPage.evaluate(async () => {
    const config = await import('/modules/penumbra/scripts/effects/bounce/config.js');
    globalThis.e2e.config = config;
    const root = canvas.scene.sheet.element;
    const fields = [...root.querySelectorAll('[name^="flags.penumbra.bounce"]')];
    return {
      names: fields.map((f) => f.name.replace('flags.penumbra.bounce.', '')), legend: e2e.text(fields[0].closest('fieldset').querySelector('legend')),
      once: root.querySelectorAll('[name="flags.penumbra.bounce.strength"]').length,
      blank: fields.every((f) => f.value === ''), placeholder: Number(root.querySelector('[name="flags.penumbra.bounce.strength"]').placeholder),
      world: game.settings.get('penumbra', 'bounce.strength'), look: config.sceneLook().strength, point: config.typeBounces('point')
    };
  });
  await strength.fill('0.9');
  await strength.press('Tab');
  await sheet.locator('[name="flags.penumbra.bounce.point"]').selectOption({ index: 2 });
  await gmPage.waitForTimeout(400);
  const typed = await gmPage.evaluate(() => ({ look: e2e.config.sceneLook().strength, saved: canvas.scene.flags.penumbra?.bounce?.strength ?? null, point: e2e.config.typeBounces('point'), choice: canvas.scene.sheet.element.querySelector('[name="flags.penumbra.bounce.point"]').value }));
  await gmPage.evaluate(() => canvas.scene.sheet.close());
  await gmPage.waitForTimeout(400);
  const closed = await gmPage.evaluate(() => ({ look: e2e.config.sceneLook().strength, point: e2e.config.typeBounces('point') }));

  expect(first.names).toEqual(['directional', 'spot', 'point', 'tokens', 'strength', 'spread']);
  expect(first).toMatchObject({ legend: 'Penumbra', once: 1, blank: true, point: true });
  expect(first.placeholder, "a blank box shows the world's value").toBe(first.world);
  expect(first.look).toBe(first.world);
  expect(typed, 'shown before it is saved').toMatchObject({ look: 0.9, saved: null });
  expect(typed.point, `the scene's choice (${typed.choice}) stands over the world's`).toBe(typed.choice === 'on');
  expect(closed, 'closed without saving').toEqual({ look: first.world, point: true });
});

test("a token's sheet has the Soft Shadows section, and the Lighting controls gain the two Add tools for a GM alone", async ({ gmPage, playerPage }) => {
  const tools = () => Object.values(ui.controls.controls.lighting?.tools ?? {}).map((t) => t.name).filter((n) => /spot|directional/i.test(n));
  const gm = await gmPage.evaluate(async () => {
    await e2e.light.sheet.close();
    // Foundry's token sheet needs the token's actor.
    const actor = await Actor.create({ name: '__e2e_penumbra_sheet', type: game.documentTypes.Actor.find((t) => t !== 'base') });
    const [token] = await canvas.scene.createEmbeddedDocuments('Token', [{ name: 'Ann', actorId: actor.id, x: 300, y: 300, light: { dim: 4, bright: 2 } }]);
    await token.sheet.render({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const root = token.sheet.element;
    const fields = [...root.querySelectorAll('[name^="flags.penumbra"]')];
    const out = { names: fields.map((f) => f.name), legend: e2e.text(fields[0]?.closest('fieldset')?.querySelector('legend')), tab: fields[0]?.closest('.tab')?.dataset.tab ?? null };
    await token.sheet.close();
    await actor.delete();
    return out;
  });
  const gmTools = await gmPage.evaluate(tools);
  await playerPage.waitForFunction(() => globalThis.game?.ready && !!ui.controls?.controls);
  const playerTools = await playerPage.evaluate(tools);

  expect(gm.names).toEqual(expect.arrayContaining(['flags.penumbra.shadows.mode', 'flags.penumbra.shadows.bulb']));
  expect(gm.legend).toBe('Soft Shadows');
  expect(gm.tab).toBe('light');
  expect(gmTools).toHaveLength(2);
  expect(playerTools).toEqual([]);
});
