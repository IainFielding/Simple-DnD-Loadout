# Changelog

All notable changes to Simple D&D Loadout.

## 1.1.1

### Fixed

- **The portrait preview no longer repeats itself.** In the **Portrait** window, every redraw of the
  window added another copy of the live preview's update, so each change you made refreshed the
  preview once for every redraw so far. It now refreshes once per change.
- **Dragging an item off its slot no longer duplicates it.** Letting go between two slots, or over the
  D&D 5e sheet's inventory, added a second copy to the character.
- **Delete no longer reaches the scene behind the sheet.** Pressing **Delete** or **Backspace** on the
  loadout could also trigger Foundry's own shortcut, which deletes the selected tokens. Holding the
  key down no longer repeats either.
- **An open drawer stays open.** The item picker and the saved sets closed, losing what you had typed,
  whenever anything about the character changed. They now stay, text and all.
- **The Portrait window keeps unsaved choices** when the character changes while it's open.
- **Swapping a two-handed weapon** into a main hand whose off hand is in use now takes the weapon off.
  It used to end up gripped together with the shield.
- **Items from elsewhere arrive clean.** An item dropped on a slot from another character or a
  compendium is no longer attuned already, or filed in a container this character doesn't have. If
  another module refuses the equip, no copy is left in the inventory.
- **Items find their way back to their slots.** An item you unequip from the inventory returns to its
  old slot when you equip it again, even if you changed other gear in between. Changing the number of
  ring, trinket or ranged slots to or from one no longer moves the item in the first of them, or stops
  a saved set from being recognised.
- **Natural weapons stay out of the hands.** Claws, bites and unarmed strikes no longer take up a
  hand slot or show under Also Worn.
- **Only real changes are announced.** Chat cards and hooks no longer report an item as equipped when
  another module cancelled it or when it was already in that slot, nor as removed when putting on a
  saved set left it on. A double click makes a change once.
- **The docked loadout** is now read-only for a character in a locked compendium, and closes when you
  move its sheet to a separate browser window instead of staying behind.
- **`api.openTab`** on a sheet with no Loadout tab now just opens the sheet, instead of asking it for a
  tab it doesn't have.

### Changed

- **A cover picture** for the module in Foundry's setup screen.
- **Less redrawing in combat, on the tab too.** The Loadout tab on the D&D 5e sheet no longer redraws
  for hit points, spell slots and other changes it doesn't show, as the docked loadout already did.

## 1.1.0 — Speed update

Verified with Foundry VTT 14.370 and D&D 5e 6.1.2.

### Changed

- **Instant feedback when you equip.** Dropping an item on a slot, choosing one from the picker,
  pressing **Delete** or choosing **Unequip** now shows the change straight away, slightly dimmed
  until Foundry has saved it. It used to wait for the save, about a tenth of a second. If the
  change can't be saved, the loadout goes back to what is really worn.
- **Equipping saves in one trip instead of two.** Which slot an item is in and whether it's
  equipped are now sent to Foundry together, and every player's screen redraws once when both have
  arrived.
- **Less redrawing in combat.** The docked loadout no longer redraws for changes it doesn't show:
  hit points, death saves, spell slots, resources, and the uses of spells and features. In a fight
  that's most changes. Over 40 typical combat updates it went from 34 redraws to none.
- **A hidden Loadout tab stays out of the way.** While you're on another tab of the character
  sheet, the Loadout tab is no longer redrawn with the rest of the sheet. It catches up the moment
  you switch to it.
- **Smoother dragging.** The docked loadout follows its sheet at most once per screen frame, and
  the glow on the slots that would take a dragged item is cheaper to draw.

## 1.0.0

First release. A Baldur's Gate 3-style equipment loadout for D&D 5e characters, in its own tab on
the D&D 5e or Tidy 5e character sheet, or docked beside any character sheet. See the
[README](README.md) for everything it does.
