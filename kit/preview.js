/**
 * Panel kit: the preview card and window (kit.preview, kit 1.7.0; 1.9.0: the window's divider and menu, the turning
 * point's mark, the note over the card, sharp drags).
 *
 * A module's sheet section shows a card (a canvas the module draws: its subject, e.g. a mural on its wall or a gobo
 * where its light lands) that is also a handle (drag, scroll, Shift + scroll, keys), and a pop-out window with a big
 * card, a toolbar and a side panel of the module's own rows. Both are views of one controller per open sheet
 * (CardControl): the sheet stays the one source of truth. The window and the card keep no values; every change goes
 * into the sheet's own fields by name, as if typed there (input while dragging, change once on release).
 *
 * The kit knows nothing about walls or lights. The module gives:
 * - draw(canvas, ctx): draws the card and returns the subject's box (and what it moves in);
 * - handle: how a gesture becomes its own field values (the kit hands it pointer deltas in the card's pixels, scene
 *   units and shares of the subject's box, measured in the same space as the pointer);
 * - its toolbar buttons, view switches, panel rows, texts.
 *
 *   const pv = kit.preview.define({ id, storeKey, draw, handle, panel, toolbar, views, text, … });
 *   // in the section's markup:   pv.cardHtml({ side: rowsHtml })
 *   // after the section is in the window, on every render:   const ctl = pv.bind(app, { root: section, name: k => … });
 *
 * See README.md, "Preview card and window".
 */

/** Longest side the window's card is drawn at (px), at rest and while something moves. */
export const FULL_MAX = 640, DRAFT_MAX = 320;
const SETTLE_MS = 150;   // after a draft, the full card this much later
const COMMIT_MS = 300;   // a scroll or key gesture fires change this long after its last step
const ANIM_MS = 66;      // playing: about 15 frames a second
const SNAP_PX = 6;       // how near counts for snapping, in screen pixels
const CHEAP_MS = 14;     // 1.9.0: a full draw quicker than this: drags and play stay full (no draft)
const PANEL_MIN = 220, CARD_MIN = 200;   // the window's divider keeps both sides at least this wide

const round = (v, d = 1000) => Math.round(v * d) / d;
const blank = v => v === null || v === undefined || v === "";
const isNum = v => !blank(v) && typeof v !== "boolean" && Number.isFinite(Number(v));

/**
 * One axis of a move, snapped: the subject's middle onto the box's middle (0), and, when it isn't turned or tiled,
 * its near edge onto the start and its far edge onto the end. v: the offset as a share of the box; half: half the
 * subject's size as a share of the box; thr: how near counts (a share). → { to, at, label } or null.
 */
export function snapAxis(v, half, rotated, thr, labels = ["middle", "start", "end"]) {
  const c = [{ to: 0, at: 0.5, label: labels[0] }];
  if (!rotated) c.push({ to: half - 0.5, at: 0, label: labels[1] }, { to: 0.5 - half, at: 1, label: labels[2] });
  let best = null;
  for (const t of c) { const dd = Math.abs(v - t.to); if (dd <= thr && (!best || dd < best.dd)) best = { ...t, dd }; }
  return best ? { to: round(best.to), at: best.at, label: best.label } : null;
}

/** A rotation turned by `by` degrees, kept within ±180; with snap, landing on multiples of `by`. */
export function turn(r, by, snap) {
  let n = snap ? Math.round((Number(r) + by) / Math.abs(by)) * Math.abs(by) : Number(r) + by;
  if (n > 180) n -= 360;
  if (n < -180) n += 360;
  return round(n);
}

/** A scale × f, its sign kept; with snap, landing on ±1 as it passes it. */
export function scaleStep(s, f, snap) {
  s = Number(s) || 0;
  let n = s * f;
  if (snap && (Math.abs(s) - 1) * (Math.abs(n) - 1) < 0) n = Math.sign(s || 1);
  return round(n);
}

/**
 * Snapping to steps (1.10.0): the nearest multiple of `step` (from `origin`) within `thr` of v, or null. For a drag in
 * shares of an image: step 0.25 (quarter images) divided by how big the image shows (its Scale), so a zoomed-in image
 * snaps in quarters of what you see, not of a whole frame.
 */
export function snapGrid(v, step, thr, origin = 0) {
  if (!(step > 0)) return null;
  const t = origin + Math.round((v - origin) / step) * step;
  return Math.abs(v - t) <= thr ? Math.round(t * 1e9) / 1e9 : null;
}

/** The nearest value in `targets` within `thr` of v (or null). */
export function snapTo(v, targets, thr) {
  let best = null;
  for (const t of targets ?? []) { const d = Math.abs(v - t); if (d <= thr && (best === null || d < Math.abs(v - best))) best = t; }
  return best;
}

const TEXT = {
  popOut: "Pop out", play: "Play", pause: "Pause", playHint: "Play the card's motion",
  following: "Following · {name}", pinned: "Pinned · {name}", pin: "Stay on this sheet", unpin: "Follow the sheet used last",
  empty: "No sheet is open.", emptyHint: "Open one and this window follows it.",
  tip: "Drag to move · scroll to scale · Shift + scroll to turn", cardTip: "", cardLabel: "Preview",
  split: "Drag to share the width · double-click: as it was"
};

const store = {
  get(key, dflt) {
    try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return v && typeof v === "object" ? { ...dflt, ...v } : { ...dflt }; }
    catch { return { ...dflt }; }
  },
  set(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not remembered */ } }
};

/** The preview part of a kit (kit.preview). `kit` is the kit object made by createKit. */
export function createPreview(kit) {
  const P = kit.prefix, c = kit.cls, esc = kit.escapeHtml, attr = kit.escapeAttr;
  const raf = fn => (globalThis.requestAnimationFrame ? requestAnimationFrame(fn) : setTimeout(() => fn(performance.now()), 16));
  const caf = id => (globalThis.cancelAnimationFrame ? cancelAnimationFrame(id) : clearTimeout(id));
  const icon = cls => (cls ? `<i class="${attr(cls)}" aria-hidden="true"></i>` : "");
  const cssName = n => (globalThis.CSS?.escape ? CSS.escape(n) : String(n).replace(/"/g, '\\"'));

  function define(def = {}) {
    const T = { ...TEXT, ...(def.text ?? {}) };
    const say = (k, vars = {}) => { const t = typeof T[k] === "function" ? T[k](vars) : String(T[k] ?? ""); return t.replace(/\{(\w+)\}/g, (_, v) => vars[v] ?? ""); };
    const storeKey = def.storeKey ?? `${P}.preview`;
    const POS_KEY = `${storeKey}.position`, VIEW_KEY = `${storeKey}.view`, SPLIT_KEY = `${storeKey}.panel`;
    const views = def.views ?? [];
    const viewDefaults = Object.fromEntries(views.map(v => [v.id, v.default ?? (v.options ? v.options[0]?.value : false)]));
    const cardView = () => ({ ...viewDefaults, ...Object.fromEntries(views.filter(v => "cardDefault" in v).map(v => [v.id, v.cardDefault])), snap: !!def.card?.snap });
    const handle = def.handle ?? {};
    /** The panel's width: as the user left the divider, else the module's panelWidth (340). */
    const panelWidth = () => { const v = store.get(SPLIT_KEY, {}).width; return Number.isFinite(v) && v > 0 ? v : Number(def.panelWidth) || 340; };
    const labelOf = ctl => { try { return String(def.label?.(ctl) ?? ctl?.doc?.name ?? ctl?.doc?.id ?? ""); } catch { return ""; } };

    /* ---------- the controller registry: one CardControl per open sheet ---------- */
    const controls = new Map();   // app -> CardControl
    const recent = [];            // least recently used first
    const watchers = new Set();

    class CardControl {
      constructor(app) {
        this.app = app;
        this.impl = null;
        this.subs = new Set();
        this._playing = def.playing !== false;
        this._touched = new Set();   // fields set with input during a gesture, still owed a change
        this._gesture = 0;
        this._commit = 0;
        this.card = null;            // the in-sheet card (a Stage)
      }
      get doc() { return this.impl?.doc ?? this.app?.document ?? null; }
      get root() { return this.impl?.root ?? null; }
      /** Bound to a section that's still on the page. */
      get alive() { return !!this.impl?.root?.isConnected; }
      /** Where fields are looked for: the whole sheet (every tab), not only the section. */
      get scope() {
        const r = this.impl?.root;
        return this.impl?.scope ?? (this.app?.element?.contains?.(r) ? this.app.element : null) ?? r?.closest?.(".application") ?? this.impl?.form ?? r ?? null;
      }
      /** A key's field name (the module's `name`; else the key is the name). */
      name(k) { return this.impl?.name?.(k) ?? k; }
      /** The sheet's field for a key or a full name, wherever it is in the sheet (another tab too). */
      field(k) {
        const own = this.impl?.field?.(k);
        if (own) return own;
        const scope = this.scope;
        if (!scope?.querySelector) return null;
        const find = n => scope.querySelector(`[name="${cssName(n)}"]`);
        return find(this.name(k)) ?? find(k);
      }
      /** A field's value typed for saving (kit.fieldValue), or the module's own reading. */
      value(k) { return this.impl?.value ? this.impl.value(k) : kit.fieldValue(this.field(k)); }
      /** A number field's value; blank: `dflt`, else the module's default for it, else its placeholder, else 0. */
      num(k, dflt) {
        if (this.impl?.num) return this.impl.num(k);
        const el = this.field(k);
        const v = el?.value;
        if (isNum(v)) return Number(v);
        const d = dflt ?? this.impl?.defaults?.[k] ?? (isNum(el?.placeholder) ? el.placeholder : 0);
        return Number(d) || 0;
      }
      /** Every value the card draws from (the module's own reading). */
      values() { return this.impl?.values?.() ?? {}; }
      /**
       * Set fields by key (→ the module's name for it): values as text, a boolean for a tick box, "" or null for blank.
       * During a gesture (a drag, a scroll, keys) only input fires; change comes once when it ends. Outside one, or
       * with commit: true, both fire at once.
       */
      set(patch, { commit } = {}) {
        for (const [k, v] of Object.entries(patch ?? {})) this.setRaw(this.name(k), v, "input");
        if (commit ?? !this._gesture) this.commit();
      }
      /** Set one sheet field by its full name, firing `type` ("input" or "change") as if typed there. */
      setRaw(name, value, type = "change") {
        const el = this.field(name);
        if (!el) return false;
        if (el.type === "checkbox") el.checked = value === true || value === "true";
        else {
          const text = blank(value) ? "" : String(value);
          try { el.value = text; } catch { /* read-only */ }
        }
        el.dispatchEvent(new Event(type, { bubbles: true }));
        if (type === "input") this._touched.add(el); else this._touched.delete(el);
        return true;
      }
      /** Fire change on every field set with input since the last commit (once each). */
      commit() {
        clearTimeout(this._commit); this._commit = 0;
        const els = [...this._touched];
        this._touched.clear();
        for (const el of els) if (el.isConnected) el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      commitSoon(ms = COMMIT_MS) { clearTimeout(this._commit); this._commit = setTimeout(() => this.commit(), ms); }
      /** Reset (the module's own, with its own confirm). */
      reset() { return this.impl?.reset?.(this); }
      /** Play the card's motion (per sheet, kept across re-renders). */
      get playing() { return this._playing; }
      set playing(v) { v = !!v; if (v === this._playing) return; this._playing = v; this.notify("play"); this.card?.request(); }
      /** Something outside the sheet's fields changed what the card shows (the document saved, a token selected). */
      changed() { pushValues(this, true); }
      subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
      /** kind: "values" (what the card shows changed), "bind" (the sheet re-rendered), "play", "close". */
      notify(kind) { for (const fn of [...this.subs]) { try { fn(kind, this); } catch (err) { console.error(`${P} | preview`, err); } } }
    }

    const controlFor = app => {
      let ctl = controls.get(app);
      if (!ctl) { ctl = new CardControl(app); controls.set(app, ctl); }
      return ctl;
    };
    const activeControl = () => { for (let i = recent.length - 1; i >= 0; i--) if (recent[i].alive) return recent[i]; return null; };
    const tell = () => { const ctl = activeControl(); for (const fn of [...watchers]) { try { fn(ctl); } catch (err) { console.error(`${P} | preview`, err); } } };
    /** This sheet was used (rendered, clicked, focused): the window follows it. */
    function touchControl(ctl) {
      if (!ctl) return;
      const was = activeControl();
      const i = recent.indexOf(ctl);
      if (i >= 0) recent.splice(i, 1);
      recent.push(ctl);
      if (was !== ctl) tell();
    }
    /** The sheet closed: its controller goes; the window moves to the sheet used before (or none). Idempotent. */
    function dropControl(app) {
      const ctl = controls.get(app);
      if (!ctl) return;
      controls.delete(app);
      const was = activeControl();
      const i = recent.indexOf(ctl);
      if (i >= 0) recent.splice(i, 1);
      ctl.commit();
      ctl.card?.destroy(); ctl.card = null;
      ctl._unbind?.(); ctl._unbind = null;
      ctl.notify("close");
      ctl.impl = null;
      ctl.subs.clear();
      if (was === ctl) tell();
    }
    const onActiveControl = fn => { watchers.add(fn); return () => watchers.delete(fn); };
    // Foundry fires close<Class> for every class up the chain, ApplicationV2 included: a closed sheet drops itself.
    try { globalThis.Hooks?.on?.("closeApplicationV2", app => dropControl(app)); } catch { /* no Hooks: the module drops */ }

    /** The sheet's values changed: the in-sheet card redraws, the window refreshes (once a frame). */
    function pushValues(ctl, outside = false) {
      if (!ctl.alive) return;
      if (outside && ctl.impl?.live && !ctl.impl.live()) return;
      if (ctl._push) return;
      ctl._push = raf(() => { ctl._push = 0; if (!ctl.alive) return; ctl.card?.request(); ctl.notify("values"); });
    }

    /* ---------- the stage: a canvas, its marks and snap chip, the handle, pacing ---------- */
    class Stage {
      /**
       * where: "card" | "window". el: { canvas, box (what sizes it), svg, chip, size, readout, note, play }.
       * getCtl(): the controller shown. view(): the view switches. visible(): extra check (the window minimised).
       */
      constructor({ where, el, getCtl, view, visible = () => true, onDrawn = null }) {
        Object.assign(this, { where, el, getCtl, view, visibleExtra: visible, onDrawn });
        this.ac = new AbortController();
        this.last = null; this.guides = null; this.snapText = "";
        this.dragging = false; this.dirty = false; this.inView = true;
        this._frame = 0; this._draft = false; this._settle = 0; this._anim = 0; this._lastAnim = 0;
        this.draws = { full: 0, draft: 0 };
        this.cost = 0;   // ms a full draw takes (smoothed): drafts only when drawing is slow
        this._wireHandle();
        const wake = () => { if (this.dirty && this.shown()) this.request(); };
        // Resized (1.9.0: the card too, at its new width; only when its width changed, so its own height can't loop).
        let lastW = -1;
        if (globalThis.ResizeObserver && el.box) { this._ro = new ResizeObserver(() => { const w = el.box.clientWidth; if (this.where === "window") this.request({ draft: true }); else if (w !== lastW) { lastW = w; this.request(); } else wake(); }); this._ro.observe(el.box); }
        if (globalThis.IntersectionObserver && el.canvas) {
          this._io = new IntersectionObserver(ents => { this.inView = ents.some(e => e.isIntersecting); if (this.inView) wake(); });
          this._io.observe(el.canvas);
        }
      }
      destroy() {
        this.ac.abort(); this._ro?.disconnect(); this._io?.disconnect();
        caf(this._frame); caf(this._anim); clearTimeout(this._settle);
        this._frame = this._anim = 0; this.destroyed = true;
      }
      /** On the page and laid out (not in a closed tab, a collapsed section or a minimised window). */
      shown() {
        const cv = this.el.canvas;
        return !this.destroyed && !!cv?.isConnected && cv.getClientRects().length > 0 && this.visibleExtra();
      }
      /** Draw on the next frame: a draft now and the full card SETTLE_MS later (window), when asked or dragging. */
      request({ draft = false } = {}) {
        if (this.destroyed) return;
        if (!this.shown()) { this.dirty = true; return; }
        draft = this.where === "window" && (draft || this.dragging) && this.cost >= CHEAP_MS;
        this._draft = this._frame ? this._draft && draft : draft;
        if (!this._frame) this._frame = raf(() => { this._frame = 0; this.draw(null, this._draft); });
        clearTimeout(this._settle);
        if (draft) this._settle = setTimeout(() => this.request(), SETTLE_MS);
      }
      /** Draw now. `now`: an animation frame's time (playing); `draft`: at DRAFT_MAX (window). */
      draw(now = null, draft = false) {
        const ctl = this.getCtl(), cv = this.el.canvas;
        if (!ctl?.alive || !def.draw) return null;
        if (!this.shown()) { this.dirty = true; return null; }
        const box = this.el.box;
        let width, height, s = 1, display, frame;
        if (this.where === "window") {
          const aw = box.clientWidth, ah = box.clientHeight;
          if (aw < 24 || ah < 24) { this.dirty = true; return null; }
          if (this.cost < CHEAP_MS) draft = false;
          s = Math.min(1, (draft ? DRAFT_MAX : FULL_MAX) / Math.max(aw, ah));
          width = Math.max(24, Math.floor(aw * s)); height = Math.max(24, Math.floor(ah * s));
          display = { width: aw, height: ah };
          frame = Math.round(Math.max(40, Math.min(aw, ah) * 0.08) * s);
        } else {
          const aw = box.clientWidth;
          if (aw < 24) { this.dirty = true; return null; }
          width = Math.floor(Math.min(aw, def.card?.width ?? aw)); height = Math.floor(def.card?.height ?? 320);
          display = { width, height };
          frame = Math.round(def.card?.frame ?? 12);
        }
        this.dirty = false;
        // The canvas at the size asked for (a module that draws without resizing it still lands right).
        if (cv.width !== width) cv.width = width;
        if (cv.height !== height) cv.height = height;
        const t0 = globalThis.performance?.now?.() ?? Date.now();
        const playing = ctl.playing;
        const t = playing ? (now ?? globalThis.performance?.now?.() ?? Date.now()) : null;
        let r;
        try {
          r = def.draw(cv, { where: this.where, width, height, draft, now: t, playing, view: this.view(), ctl, guides: this.guides, px: 1 / s, display, frame }) ?? {};
        } catch (err) { console.error(`${P} | preview draw`, err); return null; }
        // The canvas on screen: the window scales its drawing up to the area; the card keeps it, narrowed to fit.
        const cw = cv.width || width, ch = cv.height || height;
        let dw = cw / s, dh = ch / s;
        if (this.where === "card" && dw > box.clientWidth) { const f = box.clientWidth / dw; dw *= f; dh *= f; }
        cv.style.width = `${Math.round(dw)}px`; cv.style.height = `${Math.round(dh)}px`;
        const px = dw / cw;   // display px per canvas px
        this.last = { ...r, w: cw, h: ch, px, scale: Number(r.scale) > 0 ? Number(r.scale) : 1 };
        this.draws[draft ? "draft" : "full"]++;
        if (!draft) { const ms = (globalThis.performance?.now?.() ?? Date.now()) - t0; this.cost = this.cost ? this.cost * 0.6 + ms * 0.4 : ms; }
        this._marks(r, px, dw, dh);
        const text = (el, v) => { if (el && el.textContent !== (v ?? "")) el.textContent = v ?? ""; };
        text(this.el.size, r.size);
        text(this.el.readout, r.readout);
        // The note sits over the card (1.9.0): showing it moves nothing below.
        if (this.el.note) { text(this.el.note, r.note); this.el.note.hidden = !r.note; }
        if (this.el.play) { this.el.play.hidden = !r.moving; this.el.play.setAttribute("aria-pressed", String(playing)); }
        this.moving = !!r.moving;
        if (this.moving && playing && !this._anim) this._anim = raf(time => this._tick(time));
        this.onDrawn?.(this.last);
        return this.last;
      }
      _marks(r, px, W, H) {
        const chip = this.el.chip;
        if (chip) { const t = this.snapText || ""; if (chip.textContent !== t) chip.textContent = t; chip.hidden = !t; }
        const svg = this.el.svg;
        if (!svg) return;
        let out = "";
        try { out = typeof r.marks === "function" ? String(r.marks({ px, W, H }) ?? "") : String(r.marks ?? ""); } catch (err) { console.error(`${P} | preview marks`, err); }
        // A string mark is in canvas pixels unless the module drew it with ctx.px / the function's px (display pixels).
        const vb = typeof r.marks === "function" || r.marksIn === "display" ? `0 0 ${Math.round(W)} ${Math.round(H)}` : `0 0 ${r.w ?? this.el.canvas.width} ${r.h ?? this.el.canvas.height}`;
        out += this._axis(r, px, W, H, typeof r.marks === "function" || r.marksIn === "display");
        svg.setAttribute("width", String(Math.round(W))); svg.setAttribute("height", String(Math.round(H)));
        svg.setAttribute("viewBox", vb);
        if (svg.innerHTML !== out) svg.innerHTML = out;
      }
      /**
       * The image's turning point (1.9.0: draw's `axis`, canvas pixels): a small cross where Spin and Rotation turn it;
       * off the card, an arrow at the card's edge pointing to it. In the marks' own units.
       */
      _axis(r, px, W, H, inDisplay) {
        const a = r.axis;
        if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return "";
        const k = inDisplay ? px : 1, w = inDisplay ? W : (r.w ?? W), h = inDisplay ? H : (r.h ?? H), u = inDisplay ? 1 : 1 / px;
        const x = a.x * k, y = a.y * k, col = "#5ad1ff", sw = 1.5 * u;
        const m = 10 * u;
        if (x >= 0 && y >= 0 && x <= w && y <= h) {
          const d = 7 * u;
          return `<g class="${c("pv-axis")}" stroke="${col}" stroke-width="${sw}" fill="none"><circle cx="${x}" cy="${y}" r="${d * 0.55}" stroke="#000" stroke-width="${sw * 2.2}" opacity="0.5"/><circle cx="${x}" cy="${y}" r="${d * 0.55}"/><line x1="${x - d}" y1="${y}" x2="${x + d}" y2="${y}"/><line x1="${x}" y1="${y - d}" x2="${x}" y2="${y + d}"/></g>`;
        }
        // Off the card: an arrow on the edge, towards it.
        const cx = w / 2, cy = h / 2, dx = x - cx, dy = y - cy;
        const f = Math.min((cx - m) / Math.max(Math.abs(dx), 1e-6), (cy - m) / Math.max(Math.abs(dy), 1e-6));
        const ex = cx + dx * f, ey = cy + dy * f, ang = Math.atan2(dy, dx) * 180 / Math.PI, L = 9 * u;
        return `<g class="${c("pv-axis")} ${c("pv-axis-off")}" transform="translate(${ex} ${ey}) rotate(${ang})"><path d="M ${L} 0 L ${-L * 0.6} ${-L * 0.7} L ${-L * 0.6} ${L * 0.7} Z" fill="${col}" stroke="#000" stroke-width="${u}"/></g>`;
      }
      _tick(time) {
        this._anim = 0;
        const ctl = this.getCtl();
        if (!ctl?.alive || !this.moving || !ctl.playing || this.destroyed) return;
        // One animated card at a time: the sheet's card waits while the window shows its sheet.
        const busy = this.where === "card" && windowTarget() === ctl;
        if (!busy && this.shown() && this.inView && !this.dragging && time - this._lastAnim >= ANIM_MS) {
          this._lastAnim = time; this.draw(time, true); return;
        }
        if (busy || !this.shown()) { this.dirty = true; return; }   // resumes on the next request (shown, or an edit)
        this._anim = raf(t => this._tick(t));
      }

      /**
       * The card as a handle. Each pointer move is measured in the same space as the pointer: the canvas's box on
       * screen (getBoundingClientRect, which includes any CSS zoom or transform: Foundry's interface scale, a scaled
       * window) and the latest drawing, read at that move, not at the start (a draft redraw changes the drawing's
       * size mid-drag).
       */
      _geom() {
        const d = this.last, cv = this.el.canvas;
        if (!d?.inner) return null;
        const rect = cv.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return { d, rect, kx: cv.width / rect.width, ky: cv.height / rect.height };
      }
      _point(g, ev) {
        const x = (ev.clientX - g.rect.left) * g.kx - (g.d.inner.x + g.d.inner.w / 2);
        const y = (ev.clientY - g.rect.top) * g.ky - (g.d.inner.y + g.d.inner.h / 2);
        return { x: x / g.d.scale, y: y / g.d.scale, sx: x / g.d.inner.w, sy: y / g.d.inner.h, px: x, py: y };
      }
      _snapOn(ev) { return !!this.view().snap && !ev.altKey; }
      _wireHandle() {
        const cv = this.el.canvas, sig = { signal: this.ac.signal };
        if (!cv) return;
        let drag = null;
        const chip = (res) => {
          this.guides = res?.guides ?? null;
          this.snapText = res?.snapText ?? "";
          if (this.el.chip) { this.el.chip.textContent = this.snapText; this.el.chip.hidden = !this.snapText; }
        };
        cv.addEventListener("pointerdown", ev => {
          if (ev.button !== 0 || !handle.drag) return;
          const ctl = this.getCtl(), g = this._geom();
          if (!ctl?.alive || !g) return;
          ev.preventDefault();
          cv.focus?.({ preventScroll: true });
          try { cv.setPointerCapture?.(ev.pointerId); } catch { /* a synthetic event */ }
          const start = this._point(g, ev);
          ctl._gesture++;
          drag = { ctl, lx: ev.clientX, ly: ev.clientY, tx: 0, ty: 0, sx: 0, sy: 0, start, state: null, id: ev.pointerId };
          try { drag.state = handle.begin?.(ctl, { where: this.where, point: start, scale: g.d.scale, inner: g.d.inner, draw: g.d }) ?? null; }
          catch (err) { console.error(`${P} | preview handle`, err); }
          this.dragging = true;
        }, sig);
        cv.addEventListener("pointermove", ev => {
          if (!drag || (drag.id !== undefined && ev.pointerId !== undefined && ev.pointerId !== drag.id)) return;
          const g = this._geom();
          if (!g) return;
          const px = (ev.clientX - drag.lx) * g.kx, py = (ev.clientY - drag.ly) * g.ky;
          drag.lx = ev.clientX; drag.ly = ev.clientY;
          const dx = px / g.d.scale, dy = py / g.d.scale;
          drag.tx += dx; drag.ty += dy; drag.sx += px / g.d.inner.w; drag.sy += py / g.d.inner.h;
          const near = SNAP_PX * g.kx;
          let res = null;
          try {
            res = handle.drag(drag.ctl, {
              where: this.where, state: drag.state, dx, dy, tx: drag.tx, ty: drag.ty, sx: drag.sx, sy: drag.sy, px, py,
              point: this._point(g, ev), start: drag.start, scale: g.d.scale, inner: g.d.inner, draw: g.d,
              near: { px: near, scene: near / g.d.scale, x: near / g.d.inner.w, y: near / g.d.inner.h },
              snap: this._snapOn(ev), alt: ev.altKey, shift: ev.shiftKey
            });
          } catch (err) { console.error(`${P} | preview handle`, err); }
          chip(res);
          this.request({ draft: true });
        }, sig);
        const end = () => {
          if (!drag) return;
          const { ctl, state } = drag;
          drag = null; this.dragging = false;
          try { handle.end?.(ctl, { where: this.where, state }); } catch (err) { console.error(`${P} | preview handle`, err); }
          ctl._gesture = Math.max(0, ctl._gesture - 1);
          ctl.commit();
          chip(null);
          this.request();
        };
        cv.addEventListener("pointerup", end, sig);
        cv.addEventListener("pointercancel", end, sig);
        cv.addEventListener("lostpointercapture", end, sig);
        // Scroll and keys: steps; change fires once they stop (COMMIT_MS).
        const step = (fn, info) => {
          const ctl = this.getCtl();
          if (!fn || !ctl?.alive) return false;
          ctl._gesture++;
          let res;
          try { res = fn(ctl, { where: this.where, draw: this.last, ...info }); }
          catch (err) { console.error(`${P} | preview handle`, err); }
          finally { ctl._gesture = Math.max(0, ctl._gesture - 1); }
          ctl.commitSoon();
          chip(res);
          this.request({ draft: true });
          return res !== false;
        };
        cv.addEventListener("wheel", ev => {
          const delta = ev.deltaY || ev.deltaX;
          if (!delta || (!handle.scale && !handle.turn)) return;
          ev.preventDefault();
          const dir = delta < 0 ? 1 : -1, snap = this._snapOn(ev);
          if (ev.shiftKey) step(handle.turn, { dir, by: dir * (ev.altKey ? 1 : this.view().snap ? 15 : 5), snap, source: "wheel" });
          else step(handle.scale, { dir, factor: dir > 0 ? 1.05 : 1 / 1.05, snap, source: "wheel" });
        }, { ...sig, passive: false });
        cv.addEventListener("keydown", ev => {
          const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
          let done = false;
          if (move) done = step(handle.nudge, { x: move[0], y: move[1], shift: ev.shiftKey, snap: false, source: "key" });
          else if (ev.key === "+" || ev.key === "=") done = step(handle.scale, { dir: 1, factor: 1.05, snap: false, source: "key" });
          else if (ev.key === "-" || ev.key === "_") done = step(handle.scale, { dir: -1, factor: 1 / 1.05, snap: false, source: "key" });
          else if ("[]{}".includes(ev.key) && ev.key) {
            const dir = ev.key === "]" || ev.key === "}" ? 1 : -1;
            done = step(handle.turn, { dir, by: dir * (ev.shiftKey ? 15 : 1), snap: ev.shiftKey, source: "key" });
          }
          if (done) { ev.preventDefault(); ev.stopPropagation(); }
        }, sig);
      }
    }

    /* ---------- the in-sheet card ---------- */
    /**
     * The card's markup for a sheet section: the card column (canvas, its bar, tip, note) and, beside it, `side` (the
     * module's own rows, as they are; `sideGrid: true` puts them in a kit grid). Stacks below `stackBelow` px.
     */
    function cardHtml({ side = "", sideGrid = false, tip, cls = "" } = {}) {
      const btn = (k, ic, hint, extra = "") => `<button type="button" class="${c("pv-card-btn")} ${c(`pv-${k}`)}" data-${P}-pv="${attr(k)}" aria-label="${attr(hint)}" data-tooltip="${attr(hint)}"${extra}>${icon(ic)}</button>`;
      const buttons = [
        def.popOut === false ? "" : btn("popout", "fa-solid fa-up-right-from-square", say("popOut")),
        ...(def.cardButtons ?? []).map(b => btn(b.id, b.icon, b.hint ?? b.label ?? b.id)),
        btn("play", "fa-solid fa-film", say("playHint"), ' aria-pressed="true" hidden')
      ].join("");
      const t = tip ?? say("cardTip") ?? "";
      const sideHtml = side ? (sideGrid ? `<div class="${c("pv-side")} ${c("grid")}">${side}</div>` : `<div class="${c("pv-side")}">${side}</div>`) : "";
      return `<div class="${c("pv-placewrap")}"><div class="${c("pv-place")}${side ? "" : ` ${c("pv-place-solo")}`}${cls ? ` ${cls}` : ""}">
        <div class="${c("pv-card")}">
          <div class="${c("pv-cardstage")}"><canvas class="${c("pv-card-canvas")}" tabindex="0" role="img" aria-label="${attr(say("cardLabel"))}"></canvas><svg class="${c("pv-dims")}" aria-hidden="true"></svg><div class="${c("pv-chip")}" hidden></div><p class="${c("pv-card-note")}" hidden></p></div>
          <div class="${c("pv-card-bar")}">${buttons}<span class="${c("pv-card-size")}"></span></div>
          ${t ? `<p class="${c("pv-card-tip")}">${esc(t)}</p>` : ""}
        </div>${sideHtml}
      </div></div>`;
    }

    /**
     * Bind a sheet's section on every render: `impl` says how to read the sheet. It wires the section's card (if it
     * has one), keeps the controller, and the window follows. Returns the controller.
     * impl: { root (the section: the card is found inside it; while it's on the page the sheet is open), doc?,
     *   name?(key) → field name, field?(key), value?(key), num?(key), defaults?, values?(), reset?(ctl),
     *   live?() (false: edits outside `root` don't redraw), scope? (where fields are looked for; default the window) }
     */
    function bind(app, impl = {}) {
      const ctl = controlFor(app);
      ctl._unbind?.();
      ctl.card?.destroy(); ctl.card = null;
      ctl.impl = impl;
      const ac = new AbortController(), sig = { signal: ac.signal };
      ctl._unbind = () => ac.abort();
      // The sheet's edits: the card redraws and the window follows (any field of the sheet, as typed).
      const win = ctl.scope;
      const onEdit = ev => { if (!ctl.alive) return; pushValues(ctl, !impl.root?.contains?.(ev.target)); };
      win?.addEventListener?.("input", onEdit, sig);
      win?.addEventListener?.("change", onEdit, sig);
      win?.addEventListener?.("pointerdown", () => touchControl(ctl), { ...sig, capture: true });
      win?.addEventListener?.("focusin", () => touchControl(ctl), sig);
      // The card, if the section has one.
      const cardEl = impl.root?.querySelector?.(`.${c("pv-card")}`);
      if (cardEl) {
        const q = s => cardEl.querySelector(s);
        const el = { canvas: q(`.${c("pv-card-canvas")}`), box: cardEl, svg: q(`.${c("pv-dims")}`), chip: q(`.${c("pv-chip")}`), size: q(`.${c("pv-card-size")}`), note: q(`.${c("pv-card-note")}`), play: q(`[data-${P}-pv="play"]`) };
        ctl.card = new Stage({ where: "card", el, getCtl: () => ctl, view: cardView });
        // Narrow: the card on top of the rows (below `card.stackBelow` px, 380), measured here (no container query).
        const place = cardEl.closest(`.${c("pv-place")}`);
        if (place) {
          const below = Number(def.card?.stackBelow) || 380;
          const fit = () => { const w = place.parentElement?.clientWidth || place.clientWidth; if (w > 0) place.classList.toggle(c("pv-narrow"), w < below); };
          fit();
          if (globalThis.ResizeObserver) { const ro = new ResizeObserver(fit); ro.observe(place.parentElement ?? place); ac.signal.addEventListener("abort", () => ro.disconnect()); }
        }
        cardEl.addEventListener("click", ev => {
          const b = ev.target.closest?.(`[data-${P}-pv]`);
          if (!b || !cardEl.contains(b)) return;
          ev.preventDefault();
          const k = b.dataset[`${P}Pv`];
          if (k === "popout") { touchControl(ctl); open(ctl); }
          else if (k === "play") ctl.playing = !ctl.playing;
          else { const spec = (def.cardButtons ?? []).find(x => x.id === k); try { spec?.run?.(ctl, ev); } catch (err) { console.error(`${P} | preview`, err); } }
        }, sig);
        ctl.card.request();
      }
      touchControl(ctl);
      ctl.notify("bind");
      return ctl;
    }

    /* ---------- the window ---------- */
    let instance = null;
    /** The sheet the open window shows (null: closed, minimised or none). */
    const windowTarget = () => (instance?.rendered && !instance.minimized ? instance.ctl : null);
    onActiveControl(ctl => { if (instance && !instance.pinned) instance.retarget(ctl); });

    let Cls = null;
    function windowClass() {
      if (Cls) return Cls;
      const AV2 = globalThis.foundry?.applications?.api?.ApplicationV2;
      if (!AV2) return null;
      Cls = class KitPreview extends AV2 {
        constructor(options = {}) {
          super(options);
          this.ctl = null; this.pinned = false;
          this.view = store.get(VIEW_KEY, viewDefaults);
          this.stage = null; this._posTimer = 0;
        }
        get title() {
          const ctl = this.ctl?.alive ? this.ctl : null;
          try { return String(def.title?.(ctl) ?? say("cardLabel")); } catch { return say("cardLabel"); }
        }
        /** Show another sheet (null: none). */
        retarget(ctl) {
          if (ctl === this.ctl) return;
          this._unsub?.();
          this.ctl = ctl ?? null;
          this._unsub = this.ctl?.subscribe(kind => this._onControl(kind)) ?? null;
          if (this.rendered) this.render();
        }
        _onControl(kind) {
          if (kind === "values") { this._refresh(); this.stage?.request(); }
          else if (kind === "play") { this.stage?.request(); }
          else if (kind === "bind") { if (this.rendered) this.render(); }
          else if (kind === "close") { this.pinned = false; this.ctl = null; this._unsub?.(); this._unsub = null; this.retarget(activeControl()); if (this.rendered && !this.ctl) this.render(); }
        }
        async _renderHTML() { return content(this); }
        _replaceHTML(result, el) { el.replaceChildren(result); }
        async _onRender(context, options) { await super._onRender?.(context, options); this._wire(); }
        _onPosition(position) {
          super._onPosition?.(position);
          clearTimeout(this._posTimer);
          this._posTimer = setTimeout(() => this._savePosition(), 300);
        }
        _savePosition() {
          const p = this.position ?? {}, out = {};
          for (const k of ["left", "top", "width", "height"]) if (Number.isFinite(p[k])) out[k] = p[k];
          if (Object.keys(out).length) store.set(POS_KEY, out);
        }
        async maximize(...a) { const r = await super.maximize?.(...a); this.stage?.request(); return r; }
        _onClose(options) {
          super._onClose?.(options);
          this._savePosition();
          this._teardown();
          this._unsub?.(); this._unsub = null;
          if (instance === this) instance = null;
          // The sheet's card plays again.
          this.ctl?.card?.request();
        }
        _teardown() { this._ac?.abort(); this._ac = null; this.stage?.destroy(); this.stage = null; clearTimeout(this._posTimer); }

        _wire() {
          this._teardown();
          const root = this.element?.querySelector(`.${c("pv")}`);
          const ctl = this.ctl;
          if (!root || !ctl?.alive) return;
          const ac = this._ac = new AbortController(), sig = { signal: ac.signal };
          const q = s => root.querySelector(s);
          const panel = q(`.${c("pv-panel")}`);
          // Kit wiring for the panel's rows (sliders, collapsing sub-groups); folding one doesn't resize the window.
          if (panel) kit.ui.finish({ element: this.element, setPosition() {} }, root, panel);
          this.stage = new Stage({
            where: "window",
            el: { canvas: q(`.${c("pv-canvas")}`), box: q(`.${c("pv-area")}`), svg: q(`.${c("pv-dims")}`), chip: q(`.${c("pv-chip")}`), note: q(`.${c("pv-note")}`), size: q(`.${c("pv-size")}`), readout: q(`.${c("pv-readout")}`), play: q(`[data-${P}-pv="play"]`) },
            getCtl: () => this.ctl, view: () => this.view, visible: () => !this.minimized
          });
          const press = (b, v) => b?.setAttribute("aria-pressed", String(!!v));
          root.querySelector(`.${c("pv-bar")}`)?.addEventListener("click", ev => {
            const b = ev.target.closest?.(`[data-${P}-pv]`);
            if (!b) return;
            ev.preventDefault();
            const k = b.dataset[`${P}Pv`];
            if (k === "pin") {
              this.pinned = !this.pinned;
              const a = activeControl();
              if (!this.pinned && a && a !== this.ctl) this.retarget(a); else this.render();
            } else if (k === "play") { ctl.playing = !ctl.playing; press(b, ctl.playing); }
            else if (k.startsWith("view:")) {
              const [, id, value] = k.split(":");
              const spec = views.find(v => v.id === id);
              if (!spec) return;
              const v = spec.options ? spec.options.find(o => String(o.value) === value)?.value ?? value : !this.view[id];
              this.view = { ...this.view, [id]: v };
              store.set(VIEW_KEY, this.view);
              for (const bb of root.querySelectorAll(`[data-${P}-pv^="view:${id}"]`)) press(bb, spec.options ? bb.dataset[`${P}Pv`] === `view:${id}:${v}` : v);
              this.stage?.request();
            } else {
              const spec = (def.toolbar ?? []).find(x => x.id === k);
              try { spec?.run?.(ctl, { window: this, event: ev }); } catch (err) { console.error(`${P} | preview`, err); }
            }
          }, sig);
          // The panel mirrors the sheet: a change here goes into the sheet's field of the same name, same event.
          if (panel) {
            const onField = ev => {
              if (this._syncing) return;
              const t = ev.target?.closest?.("[name]");
              if (!t || !panel.contains(t)) return;
              const name = t.getAttribute("name");
              if (def.mirror && !def.mirror(name)) return;
              ctl.setRaw(name, t.type === "checkbox" ? t.checked : t.value, ev.type);
            };
            panel.addEventListener("input", onField, sig);
            panel.addEventListener("change", onField, sig);
            // A pair's link button here works the sheet's (the sheet keeps it).
            panel.addEventListener("click", ev => {
              const b = ev.target.closest?.(`[data-${P}-link]`);
              if (!b) return;
              const src = ctl.scope?.querySelector?.(`[data-${P}-link="${cssName(b.dataset[`${P}Link`])}"]`);
              if (src) { src.setAttribute("aria-pressed", b.getAttribute("aria-pressed")); }
            }, sig);
            // 1.9.0: the same right-click menu as the sheet (Copy, Paste, Reset to default), through the mirror.
            if (def.menu !== false) {
              const m = typeof def.menu === "object" ? def.menu : {};
              try { kit.menu.basic(panel, { enabled: m.enabled ?? (() => globalThis.game?.user?.isGM ?? true), defaultOf: m.defaultOf ?? null, rows: m.rows ?? "", labels: m.labels ?? {} }); }
              catch (err) { console.error(`${P} | preview menu`, err); }
            }
            this._wireSplit(root, sig);
            try { def.panelWired?.(panel, ctl, this); } catch (err) { console.error(`${P} | preview panel`, err); }
          }
          this._refresh();
          this.stage.request();
        }

        /** The divider between the card and the panel: drag (or arrow keys) to share the width; remembered; double-click resets. */
        _wireSplit(root, sig) {
          const split = root.querySelector(`.${c("pv-split")}`), body = root.querySelector(`.${c("pv-body")}`);
          if (!split || !body) return;
          const set = w => {
            const max = Math.max(PANEL_MIN, body.clientWidth - CARD_MIN - 24);
            const v = Math.round(Math.min(max, Math.max(PANEL_MIN, w)));
            body.style.setProperty(`--${P}-pv-panel-w`, `${v}px`);
            store.set(SPLIT_KEY, { width: v });
            this.stage?.request({ draft: true });
            return v;
          };
          let drag = null;
          split.addEventListener("pointerdown", ev => {
            if (ev.button !== 0) return;
            ev.preventDefault();
            try { split.setPointerCapture?.(ev.pointerId); } catch { /* synthetic */ }
            const panel = root.querySelector(`.${c("pv-panel")}`);
            drag = { x: ev.clientX, w: panel?.getBoundingClientRect().width ?? panelWidth(), k: (panel?.offsetWidth || 1) / (panel?.getBoundingClientRect().width || 1) };
            split.classList.add(c("pv-split-on"));
          }, sig);
          split.addEventListener("pointermove", ev => { if (drag) set((drag.w - (ev.clientX - drag.x)) * drag.k); }, sig);
          const end = () => { if (!drag) return; drag = null; split.classList.remove(c("pv-split-on")); this.stage?.request(); };
          split.addEventListener("pointerup", end, sig);
          split.addEventListener("pointercancel", end, sig);
          split.addEventListener("dblclick", ev => { ev.preventDefault(); try { localStorage.removeItem(SPLIT_KEY); } catch { /* */ } body.style.setProperty(`--${P}-pv-panel-w`, `${panelWidth()}px`); this.stage?.request(); }, sig);
          split.addEventListener("keydown", ev => {
            const d = ev.key === "ArrowLeft" ? 20 : ev.key === "ArrowRight" ? -20 : 0;
            if (!d) return;
            ev.preventDefault();
            const panel = root.querySelector(`.${c("pv-panel")}`);
            set((panel?.offsetWidth ?? panelWidth()) + d * (ev.shiftKey ? 3 : 1));
          }, sig);
        }

        /** The panel's fields from the sheet's (all but the one being typed in), and what's dimmed or disabled there. */
        _refresh() {
          const panel = this.element?.querySelector(`.${c("pv-panel")}`);
          const ctl = this.ctl;
          if (!panel || !ctl?.alive) return;
          this._syncing = true;
          try {
            const active = document.activeElement;
            for (const el of panel.querySelectorAll("[name]")) {
              const name = el.getAttribute("name");
              const src = ctl.field(name);
              if (!src) continue;
              const row = el.closest(`.${c("row")}, .form-group`) ?? el.parentElement;
              const typing = active && (el === active || el.contains(active) || (row?.contains(active) && active !== document.body));
              if (!typing) {
                if (el.type === "checkbox") el.checked = !!src.checked;
                else if (String(el.value ?? "") !== String(src.value ?? "")) { try { el.value = src.value ?? ""; } catch { /* read-only */ } }
                kit.weightedOf(el)?.refresh();
                const slider = el.closest(`.${c("slide")}`)?.querySelector(`.${c("slider")}`);
                if (slider) slider.value = el.value !== "" ? el.value : (el.dataset?.[`${P}Rest`] ?? (isNum(el.placeholder) ? el.placeholder : slider.value));
              }
              el.disabled = !!src.disabled;
              // Dimmed in the sheet (a row or a whole sub-group that doesn't apply): dimmed here.
              const na = !!src.closest(`.${c("na")}`);
              row?.classList.toggle(c("na"), na);
            }
            for (const b of panel.querySelectorAll(`[data-${P}-link]`)) {
              const src = ctl.scope?.querySelector?.(`[data-${P}-link="${cssName(b.dataset[`${P}Link`])}"]`);
              if (src) b.setAttribute("aria-pressed", src.getAttribute("aria-pressed") ?? "false");
            }
            def.panelRefresh?.(panel, ctl, this);
          } catch (err) { console.error(`${P} | preview panel`, err); }
          finally { this._syncing = false; }
          const play = this.element?.querySelector(`[data-${P}-pv="play"]`);
          play?.setAttribute("aria-pressed", String(ctl.playing));
        }
      };
      return Cls;
    }

    /** The window's content for its controller (or the empty state). */
    function content(app) {
      const ctl = app.ctl?.alive ? app.ctl : null;
      const root = document.createElement("div");
      root.className = c("pv");
      if (!ctl) {
        root.innerHTML = `<div class="${c("pv-empty")}">${icon(def.emptyIcon ?? "fa-regular fa-square fa-2x")}<p>${esc(say("empty"))}</p><p class="${c("pv-tip")}">${esc(say("emptyHint"))}</p></div>`;
        return root;
      }
      const v = app.view;
      const btn = (k, label, hint, pressed = null, ic = "", hidden = false) => `<button type="button" data-${P}-pv="${attr(k)}"${pressed === null ? "" : ` aria-pressed="${!!pressed}"`}${label ? "" : ` aria-label="${attr(hint)}"`}${hint ? ` data-tooltip="${attr(hint)}"` : ""}${hidden ? " hidden" : ""}>${icon(ic)}${esc(label ?? "")}</button>`;
      const tools = (def.toolbar ?? []).map(b => btn(b.id, b.label ?? "", b.hint ?? "", null, b.icon)).join("");
      const viewHtml = views.map(s => s.options
        ? `<span class="${c("pv-seg")}" role="group"${s.label ? ` aria-label="${attr(s.label)}"` : ""}>${s.options.map(o => btn(`view:${s.id}:${o.value}`, o.label ?? "", o.hint ?? "", String(v[s.id]) === String(o.value), o.icon)).join("")}</span>`
        : btn(`view:${s.id}`, s.label ?? "", s.hint ?? "", !!v[s.id], s.icon)).join("");
      const panel = def.panel ? (() => { try { return String(def.panel(ctl) ?? ""); } catch (err) { console.error(`${P} | preview panel`, err); return ""; } })() : "";
      const name = labelOf(ctl);
      root.innerHTML = `
        <div class="${c("pv-bar")}">
          ${tools}${btn("play", say("play"), say("playHint"), ctl.playing, "fa-solid fa-film", true)}
          ${viewHtml ? `<span class="${c("pv-sep")}"></span>${viewHtml}` : ""}
          <span class="${c("pv-follow")}">${esc(say(app.pinned ? "pinned" : "following", { name }))}</span>
          ${btn("pin", "", say(app.pinned ? "unpin" : "pin"), app.pinned, "fa-solid fa-thumbtack")}
        </div>
        <div class="${c("pv-body")}${panel ? "" : ` ${c("pv-solo")}`}"${panel ? ` style="--${P}-pv-panel-w: ${panelWidth()}px"` : ""}>
          <div class="${c("pv-cardcol")}">
            <div class="${c("pv-area")}"><div class="${c("pv-stage")}"><canvas class="${c("pv-canvas")}" tabindex="0" role="img" aria-label="${attr(say("cardLabel"))}"></canvas><svg class="${c("pv-dims")}" aria-hidden="true"></svg><div class="${c("pv-chip")}" hidden></div></div><p class="${c("pv-note")}" hidden></p></div>
            <p class="${c("pv-line")}"><span class="${c("pv-tip")}">${esc(say("tip"))}</span><span class="${c("pv-readout")}"></span><span class="${c("pv-size")}"></span></p>
          </div>
          ${panel ? `<div class="${c("pv-split")}" role="separator" aria-orientation="vertical" tabindex="0" data-tooltip="${attr(say("split"))}"></div><div class="${c("section")} ${c("pv-panel")}">${panel}</div>` : ""}
        </div>`;
      return root;
    }

    /** Open the window on a sheet's controller (or bring it to the front, now showing that sheet). */
    async function open(ctl = activeControl()) {
      kit.installStyles();
      const W = windowClass();
      if (!W) { console.warn(`${P} | panel kit: the preview window needs Foundry's ApplicationV2`); return null; }
      if (instance) {
        instance.retarget(ctl);
        if (instance.minimized) await instance.maximize?.();
        instance.bringToFront?.();
        if (!instance.rendered) await instance.render({ force: true });
        return instance;
      }
      const pos = store.get(POS_KEY, {});
      const position = { width: def.size?.width ?? 820, height: def.size?.height ?? 520 };
      for (const k of ["left", "top", "width", "height"]) if (Number.isFinite(pos[k])) position[k] = pos[k];
      instance = new W({
        id: def.id ?? `${P}-preview`,
        classes: [c("preview-app"), ...(def.classes ?? [])],
        window: { title: say("cardLabel"), icon: def.icon ?? "fa-solid fa-image", resizable: true },
        position
      });
      instance.retarget(ctl);
      await instance.render({ force: true });
      return instance;
    }

    return {
      bind, cardHtml, open,
      control: controlFor, touch: touchControl, drop: dropControl, active: activeControl, onActive: onActiveControl,
      /** The open window (or null). */
      window: () => instance,
      /** The sheet the open window shows (null: closed, minimised or none). */
      target: windowTarget,
      _test: { controls, recent, Stage, POS_KEY, VIEW_KEY }
    };
  }

  return { define, snapAxis, turn, scaleStep, snapTo, snapGrid, FULL_MAX, DRAFT_MAX };
}

/** The preview's CSS for one prefix (part of kitCss). */
export function previewCss(p) {
  return `
/* Preview card and window (kit.preview). */
.${p}-pv-placewrap { display: block; min-width: 0; }
.${p}-pv-place { display: grid; grid-template-columns: minmax(150px, 5fr) 7fr; gap: 10px; align-items: start; padding: 2px 0 4px; }
/* Narrow (1.9.0: set by the kit from the card's own width, not a container query: Murals 0.22.0 found Chromium
   sometimes left a container with no width, so the card never drew): the card on top, the rows under it. */
.${p}-pv-place.${p}-pv-place-solo, .${p}-pv-place.${p}-pv-narrow { grid-template-columns: minmax(0, 1fr); }
.${p}-pv-card { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.${p}-pv-side { min-width: 0; }
/* 1.10.1: rows beside the card: the labels' own width, the controls take the rest (the 45% label column left a wide
   gap there). The labels' column stays as wide as the longest label, so the controls still line up. */
.${p}-section .${p}-pv-side.${p}-grid { grid-template-columns: max-content minmax(0, 1fr); column-gap: 10px; }
.${p}-pv-cardstage { position: relative; line-height: 0; align-self: center; max-width: 100%; }
.${p}-pv-card-canvas { display: block; max-width: 100%; image-rendering: pixelated; border-radius: 4px; cursor: grab; touch-action: none; }
.${p}-pv-card-canvas:active, .${p}-pv-canvas:active { cursor: grabbing; }
.${p}-pv-card-canvas:focus-visible, .${p}-pv-canvas:focus-visible { outline: 2px solid var(--color-warm-2, #ee9b3a); outline-offset: -2px; }
.${p}-pv-card-bar { display: flex; align-items: center; gap: 6px; }
.${p}-pv-card-bar button { flex: 0 0 auto; width: 28px; height: 26px; padding: 0; line-height: 1; margin: 0; }
.${p}-pv-card-bar button[hidden] { display: none; }
.${p}-pv-card-bar button[aria-pressed="false"] { opacity: 0.45; }
.${p}-pv-card-size { margin-left: auto; font-size: var(--font-size-12, 12px); opacity: 0.75; white-space: nowrap; font-variant-numeric: tabular-nums; }
.${p}-pv-card-tip { margin: 0; font-size: var(--font-size-11, 11px); opacity: 0.55; line-height: 1.3; }
.${p}-pv-card-note, .${p}-pv-note { position: absolute; left: 6px; right: 6px; bottom: 6px; margin: 0; padding: 3px 7px; border-radius: 3px; background: rgba(0, 0, 0, 0.78); color: var(--color-level-warning, #ee9b3a); font-size: var(--font-size-11, 11px); line-height: 1.3; pointer-events: none; z-index: 2; }
.${p}-pv-card-note[hidden], .${p}-pv-note[hidden] { display: none; }
.${p}-pv-card-canvas { min-height: 48px; }
.${p}-pv-dims { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; font-family: var(--font-body, Signika, sans-serif); }
.${p}-pv-dims text { font-size: 14px; font-weight: 600; dominant-baseline: central; text-anchor: middle; }
.${p}-pv-chip { position: absolute; left: 6px; top: 6px; padding: 2px 7px; border-radius: 3px; background: rgba(0, 0, 0, 0.8); color: #fff; font-size: var(--font-size-12, 12px); line-height: 1.4; pointer-events: none; white-space: nowrap; z-index: 2; }
.${p}-pv-chip[hidden] { display: none; }
.${p}-preview-app .window-content { padding: 0; overflow: hidden; display: flex; flex-direction: column; }
.${p}-pv { flex: 1; min-height: 0; display: flex; flex-direction: column; container-type: inline-size; }
.${p}-pv-bar { display: flex; align-items: center; gap: 6px; padding: 6px 8px; flex-wrap: wrap; border-bottom: 1px solid var(--color-border, rgba(0,0,0,0.4)); }
.${p}-pv-bar button { flex: 0 0 auto; width: auto; height: 24px; line-height: 22px; margin: 0; padding: 0 7px; font-size: var(--font-size-12, 12px); display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.${p}-pv-bar button[hidden] { display: none; }
.${p}-pv-bar button[aria-pressed="true"] { box-shadow: inset 0 0 0 1px var(--color-warm-2, #ee9b3a); color: var(--color-warm-2, #ee9b3a); }
.${p}-pv-bar button[aria-pressed="false"] { opacity: 0.7; }
.${p}-pv-seg { display: inline-flex; }
.${p}-pv-seg > button:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
.${p}-pv-seg > button:last-child { border-top-left-radius: 0; border-bottom-left-radius: 0; margin-left: -1px; }
.${p}-pv-sep { width: 1px; height: 18px; background: currentColor; opacity: 0.25; }
.${p}-pv-follow { margin-left: auto; font-size: var(--font-size-12, 12px); opacity: 0.8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 45%; }
.${p}-pv-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 8px var(--${p}-pv-panel-w, 340px); gap: 0 4px; padding: 8px; }
.${p}-pv-split { cursor: col-resize; position: relative; touch-action: none; border-radius: 3px; }
.${p}-pv-split::before { content: ""; position: absolute; left: 3px; top: 0; bottom: 0; width: 2px; border-radius: 1px; background: currentColor; opacity: 0.18; transition: opacity 120ms; }
.${p}-pv-split:hover::before, .${p}-pv-split:focus-visible::before, .${p}-pv-split.${p}-pv-split-on::before { opacity: 0.6; background: var(--color-warm-2, #ee9b3a); }
.${p}-pv-split:focus-visible { outline: none; }
.${p}-pv-body.${p}-pv-solo { grid-template-columns: minmax(0, 1fr); }
.${p}-pv-cardcol { display: flex; flex-direction: column; gap: 4px; min-width: 0; min-height: 0; }
.${p}-pv-area { flex: 1; min-height: 120px; display: flex; align-items: center; justify-content: center; background: #000; border-radius: 4px; overflow: hidden; position: relative; }
.${p}-pv-stage { position: relative; line-height: 0; }
.${p}-pv-canvas { display: block; image-rendering: pixelated; cursor: grab; touch-action: none; }
.${p}-pv-line { display: flex; gap: 10px; align-items: baseline; margin: 0; font-size: var(--font-size-11, 11px); }
.${p}-pv-tip { opacity: 0.6; flex: 1; min-width: 0; }
.${p}-pv-readout, .${p}-pv-size { opacity: 0.8; white-space: nowrap; font-variant-numeric: tabular-nums; }
.${p}-section.${p}-pv-panel { overflow: auto; min-height: 0; margin: 0; padding: 0 2px 0 0; border: 0; --${p}-label-w: 40%;
  display: grid; grid-template-columns: var(--${p}-label-w) minmax(0, 1fr); align-content: start; align-items: center; gap: var(--${p}-row-gap) 0.5rem; }
/* Rows straight in the panel line up as in a kit grid; anything else (sub-groups, notes) spans it. */
.${p}-section.${p}-pv-panel > :not(.${p}-row) { grid-column: 1 / -1; }
.${p}-pv-panel .${p}-sub { margin-top: 6px; }
.${p}-pv-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; padding: 20px; }
.${p}-pv-empty p { margin: 0; max-width: 340px; }
.${p}-pv-empty .${p}-pv-tip { flex: 0 0 auto; }
@container (max-width: 560px) {
  .${p}-pv-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(160px, 1fr) auto; overflow: auto; }
  .${p}-pv-split { display: none; }
  .${p}-section.${p}-pv-panel { overflow: visible; }
}
`;
}
