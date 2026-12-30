# Chrome Web Store listing

The fields that exist only in the dashboard. The name and short description come from `wxt.config.ts`.

## Detailed description

Save a place on Google Maps™ and your lists open with a search box, in place of the menu you scroll.

Type part of a name and press Enter. Words can be in any order, and accents don't matter.

• Several lists in one go: the picker stays open, and every save has an undo.
• No match? Create a private list, already named with what you typed.
• Any list, by name: Alt+P on Google Maps finds and opens one. On a Mac, Option+P.
• Alt+S saves the place you're looking at. On a Mac, Option+S.

It works on www.google.com/maps in Chrome on a computer. Starred places and dropped pins still use Google's own menu, which is always one click away.

There is no server, no analytics and no storage. The extension talks only to Google Maps, from your own tab. The source code is public: https://github.com/codyhxyz/list-search-for-google-maps

Not affiliated with Google. Google Maps is a trademark of Google LLC. Use of this trademark is subject to Google Permissions.

## Category and language

Tools. English.

## Single purpose

Search your Google Maps lists by name, to save a place to them or open them.

## Host permission justification

The extension runs only on https://www.google.com/maps. It opens its picker there when the user presses Save, reads the place from the page's address, and asks Google Maps for the user's lists and saves to them. It needs no other site and no other permission.

## Remote code

No. All code is in the package.

## Data usage

Website content: the user's lists and the place being saved. Personally identifiable information: Google's answers include a list owner's name, which is discarded. Nothing reaches the developer. See `PRIVACY.md`.

## Privacy policy

https://github.com/codyhxyz/list-search-for-google-maps/blob/main/PRIVACY.md
