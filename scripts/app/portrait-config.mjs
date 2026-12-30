/**
 * Per-character portrait for the loadout: which picture, how it fills the frame, and which part of a
 * tall picture stays in view.
 *
 * A DocumentSheetV2, so Foundry handles the permission check (owners only), the form submission
 * and the re-render of everything showing the actor. The values live in one actor flag,
 * `flags[MODULE_ID].portrait`, read by `loadout/context.mjs#portraitFor`.
 */

import { FLAGS, MODULE_ID, t, tpl } from "../config.mjs";
import { portraitFor } from "../loadout/context.mjs";

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class PortraitConfig extends HandlebarsApplicationMixin(DocumentSheetV2) {

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["sogrom-lo-form", "sogrom-lo-portrait-config"],
    sheetConfig: false,
    position: { width: 420 },
    window: { icon: "fa-solid fa-image-portrait", contentClasses: ["standard-form"] },
    form: { submitOnChange: false, closeOnSubmit: true },
    actions: {
      resetPortrait: PortraitConfig.#onReset
    }
  };

  /** @override */
  static PARTS = {
    form: { template: tpl("portrait-config.hbs") },
    footer: { template: "templates/generic/form-footer.hbs" }
  };

  /** @override */
  get title() {
    return t("portrait.title", { actor: this.document.name });
  }

  /**
   * What the fields hold once the user has changed any of them. The window redraws whenever the character
   * changes, and must come back with their choices rather than the saved ones.
   * @type {{src?: string, fit?: string, focus?: number}|null}
   */
  #draft = null;

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const values = this.#draft ?? this.document.getFlag(MODULE_ID, FLAGS.portrait) ?? {};
    const effective = portraitFor(this.document, values);
    const base = `flags.${MODULE_ID}.${FLAGS.portrait}`;
    return {
      ...context,
      names: { src: `${base}.src`, fit: `${base}.fit`, focus: `${base}.focus` },
      src: values.src ?? "",
      actorImg: this.document.img,
      preview: effective,
      fitOptions: [
        { value: "cover", label: t("portrait.fitCover"), selected: effective.fit === "cover" },
        { value: "contain", label: t("portrait.fitContain"), selected: effective.fit === "contain" }
      ],
      focus: effective.focus,
      buttons: [
        { type: "button", action: "resetPortrait", icon: "fa-solid fa-rotate-left", label: `${MODULE_ID}.portrait.reset` },
        { type: "submit", icon: "fa-solid fa-floppy-disk", label: `${MODULE_ID}.portrait.save` }
      ]
    };
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    // Live preview: the frame below the fields follows every change before anything is saved. The form
    // is the window's own element and outlives re-renders, so this is bound once; the image is looked
    // up on each change because a re-render replaces it.
    const read = () => {
      const data = new foundry.applications.ux.FormDataExtended(this.form).object;
      this.#draft = foundry.utils.getProperty(foundry.utils.expandObject(data), `flags.${MODULE_ID}.${FLAGS.portrait}`) ?? {};
      const img = this.element?.querySelector(".lo-portrait-preview img");
      if ( !img ) return;
      const { src, fit, focus } = portraitFor(this.document, this.#draft);
      img.src = src;
      img.style.objectFit = fit;
      img.style.objectPosition = `50% ${focus}%`;
    };
    this.form.addEventListener("change", read);
    this.form.addEventListener("input", read);
  }

  /** Clear the override and fall back to the character's own portrait. */
  static async #onReset() {
    await this.document.unsetFlag(MODULE_ID, FLAGS.portrait);
    this.close();
  }
}
