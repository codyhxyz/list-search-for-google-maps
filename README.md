# List Search for Google Maps

Google Maps' Save menu has no search box. If you keep a lot of lists, saving a place means scrolling until you spot the right one.

This Chrome extension opens a searchable picker in its place. Type a few letters, pick the list, done.

## What it does

- **Opens when you press Save** on a place on desktop Google Maps, instead of Google's own menu.
- **Searches by words, in any order,** ignoring accents.
- **Saves to several lists in a row.** The picker stays open while you click.
- **Shows where the place already is.** Those lists come first. Click one to remove the place.
- **Undoes** a save or a removal. A note deleted by a removal doesn't come back, though.
- **Creates a list** with the name you typed, if nothing matches.

| To do this | Use |
|---|---|
| Save the current place | Google's Save button, `Alt`+`S` (`Option`+`S` on Mac), or the toolbar icon |
| Find a list and open it | `Alt`+`P` (`Option`+`P` on Mac) |

If another extension already uses these keys, Chrome leaves ours unset. Choose your own at `chrome://extensions/shortcuts`.

## What it can't do

- **Save to Starred places.** The picker has a "Use Google's menu" link for that list.
- **Update Google's Save button.** After you save, the button can keep saying "Save" until you click the place again. The picker shows the right state.
- **Handle dropped pins.** Pressing Save on one opens Google's own menu, as before.
- **Search the places inside a list,** or run anywhere but Chrome on desktop.

Removing a place from a list also deletes the note you wrote on it there. That is how Google Maps works, so the picker asks first, unless you added the place there a moment ago in the same picker.

## When Google changes something

The extension uses the same private requests Google's own page uses. They aren't a public API, so a change on Google's side can break it.

When that happens, the picker says so and does nothing else. It never shows a place as saved unless Google confirmed it, and it doesn't fall back to reading lists off the page. You can still get to Google's own menu with the "Use Google's menu" link, or by turning the extension off.

## Install from source

```bash
git clone https://github.com/codyhxyz/list-search-for-google-maps.git
cd list-search-for-google-maps
npm install
npm run build
```

Then in Chrome 123 or later:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. Reload any Google Maps tabs that were already open.

## Privacy

No analytics, no storage, no third-party code and no server. Its requests go only to Google Maps, from your own tab, using the session you're already signed in with.

It asks for nothing beyond running on `www.google.com/maps`. Chrome words that as access to all of `www.google.com`, because it grants access by site. The script itself only runs on Maps pages.

The full policy is in [PRIVACY.md](PRIVACY.md).

## Development

Start with [CLAUDE.md](CLAUDE.md) for the layers, rules and checks. Design notes are in [`architecture/`](architecture/).

## License

[AGPL-3.0](LICENSE)

Google Maps is a trademark of Google LLC. This project isn't affiliated with or endorsed by Google.
