# Changelog

All notable changes to Simple D&D Loadout.

## 1.1.1

### Fixed

- **The portrait preview no longer repeats itself.** In the **Portrait** window, every redraw of the
  window added another copy of the live preview's update, so each change you made refreshed the
  preview once for every redraw so far. It now refreshes once per change.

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
