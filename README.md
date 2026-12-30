# Simple D&D Loadout

![Foundry VTT v14](https://img.shields.io/badge/Foundry-v14-informational)
![D&D 5e 6.x](https://img.shields.io/badge/D%26D_5e-6.x-informational)
[![Latest release](https://img.shields.io/github/v/release/IainFielding/Simple-DnD-Loadout?label=Release)](https://github.com/IainFielding/Simple-DnD-Loadout/releases/latest)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-sogrom?logo=ko-fi&logoColor=white)](https://ko-fi.com/sogrom)

**Dress your character the way an RPG should let you.** Your portrait fills the frame, with a slot around
it for everything you wear and wield. Drag gear on and it's equipped, on the D&D 5e sheet you already use.

![A fighter's portrait surrounded by slots of equipped magic items, docked beside their D&D 5e character sheet](docs/screenshots/loadout.webp)

[Install](#install) · [Using it](#using-it) · [Features](#features) · [For GMs](#for-gms) · [Compatibility](#compatibility) · [For developers](#for-module-developers)

## Install

In Foundry, open **Add-on Modules → Install Module**, paste this into **Manifest URL** and click
**Install**:

```
https://github.com/IainFielding/Simple-DnD-Loadout/releases/latest/download/module.json
```

Then turn it on in your world under **Manage Modules**. You need **Foundry VTT 14** (14.359 or later) and
the **D&D 5e system 6.x**.

There's nothing to set up: whatever your characters have equipped is already in its slot.

## Using it

Open the loadout in either of two places:

- **The Loadout tab** on the character sheet.
- **Docked beside the sheet**, so you can drag straight from the inventory. Click **Loadout** in the
  sheet's header or press **Shift + L**. It follows the sheet around and closes with it.

<p align="center"><img width="560" src="docs/screenshots/tab.webp" alt="The Loadout tab inside the D&amp;D 5e character sheet"></p>

| To | Do this |
| --- | --- |
| Put something on | Drag it onto a slot, or click an empty slot and pick from what you're carrying |
| Move or swap | Drag from one slot to another |
| Use a weapon, wand or torch | Click it, with the sheet in play mode |
| Swap, unequip or attune | Right-click it, or click it with the sheet in edit mode |
| Take something off with the keyboard | Select the slot and press **Delete** |

While you drag, the slots that would take the item light up and the rest fade:

![Dragging plate armour from the inventory: the body slot glows and every other slot is dimmed](docs/screenshots/drag.webp)

## Features

### It knows boots from cloaks

D&D 5e files every wondrous item under one type. The loadout reads each item the way a player would, so
*Boots of Speed* go on the feet, a *Cloak of Protection* on the back and a *Circlet of Blasting* on the
head.

It's the same equipment as the rest of the sheet: AC, attunement and everything else that depends on what's
equipped updates as normal, and anything you equip from the inventory shows up here too.

### Choose with the numbers in front of you

<img align="right" width="380" src="docs/screenshots/picker.webp" alt="The item picker for the body slot, listing armour with its AC and how much better it is than what's worn">

Click an empty slot, or **Choose Another…** on a full one, to see everything you carry that fits. Each item
shows its armour class or damage, and how much its AC beats or falls short of what you're wearing now.

On the slots themselves:

- The frame's colour is the item's **rarity**.
- A **sun** marks an attuned item. A hollow sun and a dimmed picture mean it needs attunement to work.
- A **number** shows charges left, or how many you carry.
- An **amber mark** warns about gear you aren't proficient with, or armour that needs more Strength. It's
  only a warning; you can still wear it.

Your AC, attunement and carried weight sit along the bottom.

<br clear="both">

Hover over any item to read its details, including the reason for a warning:

<p align="center"><img width="560" src="docs/screenshots/warning.webp" alt="Splint armour with an amber warning mark, and its tooltip saying it needs Strength 15"></p>

### Change outfits in one click

<img align="right" width="380" src="docs/screenshots/sets.webp" alt="The saved sets drawer, with Court, Shield Wall and Battle sets">

Dress for battle and save it as "Battle". Dress for court and save that too. Then switch from the button
under the loadout.

A set puts its items back where you had them and takes everything else off. If you've sold or lost
something, it goes on without it and tells you what's missing.

<br clear="both">

### Two weapon sets, and hands that work

As in Baldur's Gate 3, you have a melee pair and a ranged pair. A greatsword takes both melee hands and a
longbow both ranged ones, without either getting in the other's way. Two hand crossbows fill both ranged
slots.

Below them, a light source, a musical instrument and a set of tools each have a slot, next to your
trinkets.

### Camp clothes

<img align="right" width="380" src="docs/screenshots/camp.webp" alt="The loadout with a Camp group holding an outfit, underwear and shoes">

If your GM turns them on, three more slots hold an outfit, underwear and footwear for downtime.

Camp clothes are packed rather than worn, so their armour and magic don't apply. Drag them onto a normal
slot to wear them.

<br clear="both">

### Your portrait, framed your way

<img align="right" width="380" src="docs/screenshots/portrait.webp" alt="The Portrait window, with image, fit and vertical focus settings above a live preview">

Use a different picture here from the one on your sheet, and choose how it fills the frame. Full-body art
works best. The portrait button appears at the top of the loadout when the sheet is in edit mode.

<br clear="both">

### Nothing lost, nothing spoiled

- Wearing more than fits, such as a third ring? It stays equipped and is listed under **Also Worn**.
- An unidentified item doesn't show players its rarity, attunement or magic bonus.

## For GMs

These are under **Configure Settings → Module Settings**.

| Setting | Default | What it does |
| --- | --- | --- |
| Loadout Tab | On | Adds the tab to the D&D 5e character sheet, and to Tidy 5e's when Tidy is active. Changing it reloads the world. |
| Docked Loadout Button | On | Adds a **Loadout** button to character sheet headers that opens the docked window. |
| Dock Side | Left | *Per player.* Which side of the sheet the dock prefers. If there isn't room, it uses the other side. |
| Open Docked Loadout With Sheets | Off | *Per player.* Opens the dock whenever a character sheet opens. |
| Strict Slot Matching | Off | When off, any worn accessory fits any accessory slot, so a player can put homebrew gear wherever it makes sense. When on, boots only go on feet, cloaks only on the back, and so on. Armour, shields, weapons and rings follow the rules either way. |
| Dropping New Items | Gamemaster only | Who may drop an item the character doesn't already carry, from a compendium or the Items sidebar, onto the loadout. It's added to the inventory and equipped. |
| Equipment Changes in Chat | Off | Posts a chat message when someone puts an item into a slot, takes one out, moves or swaps items, or puts on a saved set. **Everyone** posts it publicly; **Gamemaster only** whispers it to the GMs. |
| Configure Slots | 2 rings, 2 ranged, 4 trinkets, camp clothes off | How many ring slots (1–4), ranged weapon slots (0–2) and trinket slots (0–5) every loadout has, which optional slots (head, neck, back, wrists, hands, waist, feet, light source, instrument, tools) are shown, and whether the three camp clothes slots are on. |

**Hotkey:** **Shift + L** opens or closes the docked loadout for your selected token's character, or
your own character if no token is selected. You can change it under **Configure Controls**.

<p align="center"><img width="400" src="docs/screenshots/slots.webp" alt="The Loadout Slots window, with counts for rings, ranged weapons and trinkets, camp clothes, and a checkbox for each optional slot"></p>

## Compatibility

| Module | Works together? | What happens |
| --- | --- | --- |
| [Ember](https://foundryvtt.com/packages/ember) | Yes, automatic | Ember skin, and stays out of Ember's character builder. See [below](#ember-and-tidy-5e). |
| [Tidy 5e Sheet](https://foundryvtt.com/packages/tidy5e-sheet) | Yes, tab and docked | Tested with Tidy 5e 15.2.0. Tidy's character sheet gets its own **Loadout** tab, added through Tidy's tab API, so you can hide or reorder it in Tidy's tab settings like any other tab. The Loadout button also appears in Tidy's sheet header, and the docked loadout sits beside Tidy's sheet and follows it. With Ember active as well, Tidy's tab wears the Ember skin. |
| Other character sheets | Docked loadout | The docked loadout works beside any character sheet made the standard Foundry way. It is tested beside a bare ApplicationV2 character sheet with no tabs or modes, where clicking a worn item opens it. |
| Content modules (Player's Handbook, DMG, homebrew) | Yes | Anything using the standard D&D 5e item types can be worn or carried. Unusually named homebrew goes to a sensible slot, and in the default lenient mode can be moved wherever you like. |
| [Simple D&D Character Creator](https://foundryvtt.com/packages/sogrom-dnd5e-character-creator), [Simple D&D Magic Shop](https://foundryvtt.com/packages/sogrom-simple-dnd5e-magic-shop) | Yes | Same look, same Ember skin. |

### Ember and Tidy 5e

| Ember | Tidy 5e |
| :---: | :---: |
| <img src="docs/screenshots/ember.webp" alt="The docked loadout in Ember's colours and fonts"> | <img src="docs/screenshots/tidy.webp" alt="The Loadout tab on Tidy 5e's character sheet"> |

With [Ember](https://foundryvtt.com/packages/ember) active, the loadout wears Ember's dark ground, parchment
text and fonts. It also stays away from Ember's character builder: the tab and dock appear once Ember hands
the finished character to the normal sheet.

## For module developers

The module has a small API and six hooks.

```js
const api = game.modules.get("sogrom-simple-dnd5e-loadout").api;

api.classify(item);                     // { kind: "feet", source: "name" }
await api.equip(actor, item);           // into its natural slot
await api.equip(actor, item, "ring-2"); // or a named one
await api.unequip(actor, item);
api.layout(actor);                      // what the loadout shows right now
await api.saveSet(actor, "Battle");     // save what's worn now
await api.applySet(actor, "Battle");    // and put it back on later

// Refuse an equip
Hooks.on(api.HOOKS.preEquip, ({ actor, item, slot }) => slot !== "offHand" || !item.getFlag("my-module", "cursed"));
```

To send a homebrew item to a particular slot, set `flags["sogrom-simple-dnd5e-loadout"].slot` on
it to a slot kind such as `"neck"`.

📖 **[Full API reference](docs/API.md)**

## Support

Found a bug or have an idea? [Open an issue](https://github.com/IainFielding/Simple-DnD-Loadout/issues). See
the [changelog](CHANGELOG.md) for what's new.

If you enjoy the module, you can [buy me a coffee on Ko-fi](https://ko-fi.com/sogrom).

<sub>The character art and item icons in the screenshots are not part of this module. Character art is from
the official D&D Player's Handbook for Foundry VTT, © Wizards of the Coast; most item icons are from
Baldur's Gate 3, © Larian Studios. This module is not affiliated with or endorsed by either.</sub>
