# Privacy Policy

**Last updated:** December 30, 2026

List Search for Google Maps is a Chrome extension that opens a searchable picker over your Google Maps lists when you save a place.

## The short version

The developer receives nothing. There is no server to send anything to, no analytics and no third-party code. The extension talks only to Google Maps, and it stores nothing.

## What it uses

To show your lists and save to them, the extension handles:

- **The place you're saving**, which it reads from the address of the Maps page.
- **Your lists**: their names and details, and which of them contain that place. Google Maps sends these when the picker opens, along with other details of the place, including any note you wrote on it. The extension ignores those.
- **Codes from the Maps page.** Every change to a list has to include a code that Google puts in the Maps page. The extension downloads a copy of the Maps page from Google when the picker opens and reads the codes from it. It also reads which of your signed-in Google accounts the tab is using, as a number such as 0 or 1. Both are sent only to Google Maps, as Google's own page does.
- **The contents of a list you change.** Before a save, after a removal, and when you reopen the picker soon after a change, the extension asks Google Maps for that list to check whether the place is in it. The answer also includes the list's other places, your notes on them, and its owner's name and photo address. The extension looks only for the one place and discards the rest.
- **The address of a place you star.** Starred places works differently from other lists: each change has to include the place's name and address. The extension asks Google Maps for them and sends them back with the change.
- **What you type.** Searching happens inside your tab. If you create a list, its name is sent to Google Maps, because that is where the list is made.

## Where requests go

Requests go only to Google Maps, from your own Maps tab, using the Google session you're already signed in with. They are the same private requests Google's own page uses to load your lists, save or remove a place, and create a list. When you use the list finder, the request names a public landmark, because Google only sends your lists together with a place. The extension never asks for your password.

Google receives those requests as it does when you use Maps without the extension, and handles them under [its own privacy policy](https://policies.google.com/privacy).

## What it stores

Nothing. It doesn't use Chrome's extension storage. Your lists and searches are held in the tab while the extension is working and are never written to disk. Changes you make to your lists are saved by Google, in your Google account.

## Access

The extension has no permissions beyond running on `www.google.com/maps`.

Chrome describes this as access to all of `www.google.com`, because it grants access by site. The script itself only runs on Maps pages, not on Search or anything else at that address.

You can restrict or remove this access at any time at `chrome://extensions`.

## Changes and questions

If this policy changes, the date at the top changes with it. Questions are welcome in the [issue tracker](https://github.com/codyhxyz/list-search-for-google-maps/issues).

Google Maps is a trademark of Google LLC. This extension isn't affiliated with or endorsed by Google.
