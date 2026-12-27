// Light window – Live editing guided test: Penumbra's own light sheet on the panel kit.
(async () => {
  const test = "Light window – Live editing", ID = "penumbra", NEEDS = [ID, "wall-profile"];
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test"), missing = NEEDS.filter(id => !game.modules.get(id));
  if (!guided?.active || missing.length) return ui.notifications.error(`${test}: needs ${["guided-test", ...missing].join(", ")}.`);
  const off = NEEDS.filter(id => !game.modules.get(id).active);
  if (off.length) {
    await game.settings.set("core", "moduleConfiguration", { ...game.settings.get("core", "moduleConfiguration"), ...Object.fromEntries(off.map(id => [id, true])) });
    return { reload: true };
  }

  const flag = key => `flags.${ID}.${key}`;
  const open = { do: "sheet", type: "AmbientLight", id: "lamp", position: { left: 960, top: 40 } }, close = { do: "close" };
  const field = (name, value) => ({ do: "field", name, value });
  // The subject stands in the gap between the checks panel and the light's window.
  const pan = { do: "pan", x: 900, y: 800, scale: 0.6 };
  const settings = ["softShadows", "spot", "bounce", "volumes"].map(key => `${ID}.${key}.enabled`);
  const features = settings.map(key => ({ do: "setting", key, value: true, reload: true }));
  const data = {
    width: 2000, height: 1600, padding: 0, grid: { size: 100, distance: 5, units: "ft" }, tokenVision: false, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
    environment: { darknessLevel: 1, globalLight: { enabled: false } }, background: { color: "#8a8a8a" }
  };
  const pillar = [[920, 650, 1000, 650], [1000, 650, 1000, 730], [1000, 730, 920, 730], [920, 730, 920, 650]];
  const mark = { "guided-test": { id: "lamp" } };

  const lamp = {
    key: "lamp", title: "A lamp's window", data,
    make: async scene => {
      await scene.createEmbeddedDocuments("Wall", pillar.map(c => ({ c, flags: { "wall-profile": { bottom: 0, top: 10 } } })));
      await scene.createEmbeddedDocuments("AmbientLight", [{ x: 960, y: 1000, elevation: 15, config: { dim: 40, bright: 20, color: "#ffffff", alpha: 0.4 }, flags: mark }]);
    },
    baseline: [close, ...features, { do: "update", type: "AmbientLight", id: "lamp", changes: { x: 960, y: 1000, elevation: 15, "config.dim": 40, "config.bright": 20, "config.color": "#ffffff", [flag("shadows.bulb")]: null, [flag("volumes")]: null } }, pan],
    steps: [
      {
        title: "The shadow follows a drag", conditions: "The lamp's window is open. A square pillar throws a shadow up the map from the lamp.", you: "In Soft Shadows, drag the Bulb size slider from side to side.",
        expect: "The edges of the pillar's shadow blur and sharpen while the slider moves.", pass: "The edges change with the slider.", fail: "They change only on release, or stall.",
        setup: [open]
      },
      {
        title: "The air follows a drag", conditions: "The lamp's window is open and its Volumetrics are on, with their own values.", you: "Open the Volumetrics tab. Drag the first Brightness slider from side to side.",
        expect: "The haze around the lamp brightens and fades while the slider moves.", pass: "The haze changes with the slider.", fail: "It changes only on release, or stalls.",
        setup: [{ do: "update", type: "AmbientLight", id: "lamp", changes: { [flag("volumes")]: { enabled: true, useDefaults: false } } }, open]
      },
      {
        title: "Preview off shows the saved lamp", conditions: "Color was set to red in the open window, so the light is red.", you: "Click Preview at the foot of the window to switch it off, then on again.",
        expect: "The light is white while Preview is off and red while it is on.", pass: "White, then red.", fail: "The color of the light stays the same.",
        setup: [open, field("config.color", "#ff0000")]
      },
      {
        title: "Closing restores the lamp", conditions: "Color was set to red in the open window, so the light is red.", you: "Close the window with its X.",
        expect: "The light turns white as the window closes.", pass: "The light is white.", fail: "The light stays red.",
        setup: [open, field("config.color", "#ff0000")]
      }
    ]
  };

  const spot = {
    key: "spot", title: "A spotlight's window", data,
    make: async scene => {
      const target = foundry.utils.randomID();
      await scene.createEmbeddedDocuments("AmbientLight", [
        { _id: target, x: 960, y: 900, name: "Aim", config: { dim: 1, bright: 0 }, flags: { "guided-test": { id: "aim" }, [ID]: { spot: { role: "target" } } } },
        { x: 960, y: 500, elevation: 20, name: "Lamp", config: { dim: 40, bright: 20, color: "#ffffff", alpha: 0.5 }, flags: { ...mark, [ID]: { spot: { role: "source", targetId: target, cone: 40, range: 60 } } } }
      ], { keepId: true });
    },
    baseline: [close, ...features, { do: "update", type: "AmbientLight", id: "aim", changes: { x: 960, y: 900 } }, { do: "update", type: "AmbientLight", id: "lamp", changes: { x: 960, y: 500 } }, pan],
    steps: [
      {
        title: "The beam follows its target", conditions: "The spotlight's window is open. Its pool, the oval of light on the floor, lies below the lamp on the map.", you: "First look at Light Type, at the top of the light's window: Spotlight is highlighted. If it is not, stop and press Fail. Then choose Lighting Controls. Drag the target's icon, in the pool, down the map.",
        expect: "The spotlight's pool moves down the map with the icon, and the window stays open.", pass: "The pool follows the icon.", fail: "The pool stays, jumps on release only, the window closes, or Light Type is not Spotlight.",
        setup: [open]
      },
      {
        title: "The fields follow the lamp", conditions: "The spotlight's window is open. Its Y coordinate reads 500.", you: "First look at Light Type, at the top of the light's window: Spotlight is highlighted. If it is not, stop and press Fail. Then choose Lighting Controls. Drag the lamp's icon up the map, let go, and look at the coordinates under Light Placement.",
        expect: "The Y coordinate is lower than 500.", pass: "Y is lower than 500.", fail: "Y still reads 500, or Light Type is not Spotlight.",
        setup: [open]
      }
    ]
  };

  return guided.api.build({ test, report: { modules: NEEDS, settings, calls: [`${ID}:status`] }, scenes: [lamp, spot] });
})();
