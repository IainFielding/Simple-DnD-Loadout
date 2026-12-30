/**
 * The Loadout tab on dnd5e's own character sheet.
 *
 * Three pieces, all through extension points dnd5e provides:
 *
 * 1. `injectTab` adds a TABS entry and a PARTS entry to `CharacterActorSheet` at init.
 * 2. `dnd5e.prepareSheetContext` — the hook dnd5e fires while preparing each part — supplies our
 *    part's context, so the tab renders with the rest of the sheet.
 * 3. `renderCharacterActorSheet` binds the freshly rendered loadout after each render.
 *
 * dnd5e re-renders every part on each change to the actor, tabs nobody is looking at included. While
 * the Loadout tab is hidden, `preRenderCharacterActorSheet` takes our part out of the render: the
 * sheet keeps the tab's last HTML, and the tab is brought up to date the moment it is shown again.
 * The old HTML stays in place meanwhile, so a missed way of showing the tab costs a stale tab, never an
 * empty one. While the tab is shown, it sits out the changes it does not draw anyway — hit points, spell
 * slots, a feature's uses — as the dock does (see data/render-filter.mjs).
 *
 * This is the system's own character sheet. Tidy 5e gets the same tab through its API
 * (sheet/tidy-tab.mjs); any other character sheet still gets the docked loadout through the header
 * button, which works with any framed sheet.
 */

import { MODULE_ID, SETTINGS, log, setting, tpl } from "../config.mjs";
import { affectsLoadout } from "../data/render-filter.mjs";
import { buildLoadoutContext } from "../loadout/context.mjs";
import { bindLoadout } from "../loadout/controller.mjs";
import { PortraitConfig } from "../app/portrait-config.mjs";
import { injectTab } from "./tab-inject.mjs";
import { isTidySheet, sheetMode } from "./sheet-mode.mjs";

/** The tab's id, on the sheet and in `sheet.changeTab`. */
export const TAB_ID = "sogromLoadout";

/**
 * Install the tab. Safe to call once at init; a no-op when dnd5e's sheet class is missing.
 * @returns {boolean}  Whether the tab is installed.
 */
export function installSheetTab() {
  const Sheet = globalThis.dnd5e?.applications?.actor?.CharacterActorSheet;
  if ( !Sheet ) {
    log("dnd5e CharacterActorSheet not found; no sheet tab");
    return false;
  }

  injectTab(Sheet, {
    id: TAB_ID,
    after: "inventory",
    part: {
      container: { classes: ["tab-body"], id: "tabs" },
      template: tpl("sheet-tab.hbs"),
      scrollable: [""]
    },
    tab: { label: `${MODULE_ID}.title`, icon: "fa-solid fa-person" }
  });

  Hooks.on("dnd5e.prepareSheetContext", (sheet, partId, context) => {
    if ( partId !== TAB_ID ) return;
    context.loadout = buildLoadoutContext(sheet.document, { surface: "tab", editable: sheet.isEditable });
  });

  Hooks.on("preRenderCharacterActorSheet", (sheet, _context, options) => {
    if ( !canSkipTab(sheet, options) ) return;
    const shown = sheet.tabGroups?.primary === TAB_ID;
    const matters = affectsLoadout(options, id => sheet.document.items.get(id)?.type);
    // A shown tab that is behind already is drawn whatever the change.
    if ( shown && (matters || STALE.has(sheet)) ) return;
    options.parts.splice(options.parts.indexOf(TAB_ID), 1);
    if ( matters ) STALE.add(sheet);
  });

  Hooks.on("renderCharacterActorSheet", (sheet, element, _context, options) => {
    // A render that left the tab alone leaves its loadout bound already.
    if ( options?.parts && !options.parts.includes(TAB_ID) ) return;
    STALE.delete(sheet);
    const section = element?.querySelector?.(`.tab[data-tab="${TAB_ID}"]`);
    if ( section ) watchShown(sheet, section);
    const root = section?.querySelector(".sogrom-loadout");
    if ( !root ) return;
    bindLoadout(root, {
      actor: sheet.document,
      editable: sheet.isEditable,
      mode: () => sheetMode(sheet),
      onPortrait: () => new PortraitConfig({ document: sheet.document }).render({ force: true })
    });
  });

  return true;
}

/** Sheets whose hidden Loadout tab sat out a change it shows, and so is behind the actor. */
const STALE = new WeakSet();

/** The observer watching each sheet's tab section for being shown. */
const WATCHERS = new WeakMap();

/**
 * Whether a render can leave the Loadout tab out: it is already drawn once, so there is HTML to keep.
 * @param {ApplicationV2} sheet
 * @param {object} options  The render options, once configured.
 * @returns {boolean}
 */
function canSkipTab(sheet, options) {
  if ( options.isFirstRender || !Array.isArray(options.parts) || !options.parts.includes(TAB_ID) ) return false;
  return !!sheet.element?.querySelector(`.tab[data-tab="${TAB_ID}"] .sogrom-loadout`);
}

/**
 * Bring a stale tab up to date when it is shown. dnd5e's tab switching (`changeTab`) emits no event,
 * but it always marks the shown section `active`; watching the class catches every way in — a click,
 * the API, a keyboard shortcut, another module.
 * @param {ApplicationV2} sheet
 * @param {HTMLElement} section  The tab's section, as just rendered.
 */
function watchShown(sheet, section) {
  WATCHERS.get(sheet)?.disconnect();
  const observer = new MutationObserver(() => {
    if ( !section.classList.contains("active") || !STALE.has(sheet) ) return;
    STALE.delete(sheet);
    sheet.render({ parts: [TAB_ID] });
  });
  observer.observe(section, { attributes: true, attributeFilter: ["class"] });
  WATCHERS.set(sheet, observer);
}

/**
 * Whether a sheet has the Loadout tab. dnd5e's has it on the class; Tidy's gets it through Tidy's API,
 * and either only when the GM has the tab switched on.
 * @param {ApplicationV2} sheet
 * @returns {boolean}
 */
function hasTab(sheet) {
  if ( isTidySheet(sheet) ) return !!setting(SETTINGS.sheetTab);
  return TAB_ID in (sheet.constructor.PARTS ?? {});
}

/**
 * Show a character's loadout tab: switch an open sheet to it, or open the sheet on it. A sheet without
 * the tab (switched off by the GM, or another module's sheet) is just opened or brought forward: asking
 * it for a tab it does not have would leave it showing none.
 * @param {Actor} actor
 * @returns {Promise<void>}
 */
export async function showTab(actor) {
  const sheet = actor?.sheet;
  if ( !sheet ) return;
  if ( !hasTab(sheet) ) {
    if ( !sheet.rendered ) await sheet.render({ force: true });
    sheet.bringToFront?.();
    return;
  }
  // Tidy 5e draws and switches its own tabs; ApplicationV2's changeTab does nothing there.
  if ( isTidySheet(sheet) ) {
    if ( !sheet.rendered ) await sheet.render({ force: true });
    sheet.selectTab(TAB_ID);
    sheet.bringToFront?.();
    return;
  }
  if ( sheet.rendered ) {
    sheet.changeTab?.(TAB_ID, "primary");
    sheet.bringToFront?.();
    return;
  }
  await sheet.render({ force: true, tab: TAB_ID });
}
