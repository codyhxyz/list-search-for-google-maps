# List Search for Google Maps

A search box for the Google Maps Save menu. For Chrome on desktop.

![A city map being dragged. Then the pointer reaches a window in it, and Google Maps’ colors flood the whole map](docs/demo.gif)

| Press | Get |
|---|---|
| **Save**, or `Alt`+`S` | Your lists, with a search box |
| `Alt`+`P` | Find one of your lists |

On a Mac, `Alt` is `Option`.

## Install

```bash
git clone https://github.com/codyhxyz/list-search-for-google-maps.git
cd list-search-for-google-maps
npm install
npm run build
```

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `.output/chrome-mv3`. Reload any Google Maps tabs you already had open.

## Limits

- Starred places isn't in the picker: how Google saves to it isn't known yet.
- Dropped pins open Google's own menu.
- It uses the same private requests as Google's page. If Google changes them, the picker says so and stops.

## Privacy

No server, no analytics, no storage. [Full policy](PRIVACY.md).

## License

[AGPL-3.0](LICENSE). Not affiliated with Google. Google Maps is a trademark of Google LLC.
