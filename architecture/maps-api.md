# Google Maps saved lists: the API contract

From one signed-in desktop session on 2026-12-29 (one account, English, US). Every write went to one private test list, since deleted. On 2026-12-30, in the same account, Google's own menu starred one place and took the star away again, while we read what it sent: [Starred places](#starred-places).

**[V]** verified live. **[I]** inferred, not tested. Shapes use `_` for null.

## What the builders must know first

1. **Take the place from the right part of the URL.** After clicking a second place on the map, the first ID in the URL is the *previous* place. See [Place from the URL](#place-from-the-url). [V]
2. **HTTP 200 does not mean saved.** A save worked only if `body[0]` is not null. A removal always looks successful, even for a list that does not exist. [V]
3. **Membership is out of date for up to 16 s after a write.** For 30 s after our write, ask `getlist` about that list on every load, including after the picker is closed and reopened. Rely on memory only where `getlist` cannot tell. [V]
4. **A wrong account number is not refused.** Google silently uses the default account. [V] So it probably does the same once the tab's account has signed out. [I] Before writing, compare the `QrtxK` of a `GET /maps?authuser=<n>` at most 5 minutes old with the open page's.
5. **Ask `getlist` before every write.** If nothing is left to do, send nothing: saving again might wipe the note, and an undo would remove what we never added. [I]
6. **Writing to a built-in list has never been tested**, and neither has our own form of the request for [Starred places](#starred-places).

## Every request

`GET https://www.google.com/maps/preview/<path>?authuser=<n>&hl=<lang>&gl=us&pb=<pb>` with cookies. [V with `hl=en`]

- `hl` decides the names of the built-in lists. Send the page's own `<html lang>`, such as `de-US`, `zh-TW`, `pt-BR` or `iw-US`: it gives the same names as the user's original setting. [V, signed out, 2026-12-29]
- The body is `)]}'`, a newline, then JSON. [V]
- `pb` is fields joined by `!`. In `!4m6`, the 6 counts all fields inside the group, nested ones included. [V]
- In text: space is `+`, and other reserved characters are percent-encoded [V]. `*` is `*2A` and `!` is `*21` [I].
- IDs are sent as unsigned 64-bit decimals and come back signed: `BigInt.asUintN(64, BigInt(s))`. [V]
- Google's own calls add a session block (`!3m3!1s<kEI>!7e81!28e2` or similar) and an `x-maps-diversion-context-bin` header. Save and remove work without either. [V]

## Tokens

Each write needs its own token: 48 characters, 34 then `:` then a 13-digit time in ms. It goes at the **top level** of `pb`, not inside a group, except for a star. [V]

| Action | Index | Field |
|---|---|---|
| `createitem` | 28 | `!4s` |
| `deleteitem` | 26 | `!4s` |
| `create` | 27 | `!9s` |
| `delete` (list) | 25 | `!3s` |
| `updateitem` (note) | 30 | `!4s` |
| `writeaction` (star) | 2 | `!1m1!1s` |

- **Where:** an inline script contains `APP_OPTIONS=[…]`, valid JSON with 104 entries. The tokens are in `[28][index]`. A content script can read this from the script's text. [V] We do not: always take tokens from `GET /maps`, never from the open page.
- Cut the array out by matching brackets while skipping strings, then `JSON.parse` it. [V]
- `GET /maps?authuser=<n>` (223 KB) carries the same array with new tokens, and those work too. [V] Ask for them with every load, check their `QrtxK`, use them for 5 minutes at most, and drop them after a 400. A new list and a star always need new ones: they carry no list ID that a wrong account would refuse.
- Unknown: whether a token works for only one account. Do not count on it.
- A missing, made-up or wrong-action token gives **400** with an HTML page. The 48-character strings in the place response are not write tokens. [V]
- Lifetime is unknown; 7 minutes old still worked. Maps rarely reloads, so tokens can get old. The indexes may change when Google ships a new build. [I]

## Account

- The session index is `"QrtxK":"<n>"` in the page's inline script text. Send it as `authuser`. [V for 0; I for others]
- No `authuser`: the default account, for reads and writes. [V]
- `authuser=7` with no such account: the default account, for reads **and writes**. [V]
- `authuser=1` here, and requests without cookies: 200 with the built-in rows only, **none with an ID**. That is what signed out looks like. [V] Signed-out pages say `"QrtxK":"0"`. [V, 2026-12-29]
- `/maps/u/<n>/` pages were not tested.

## Place from the URL

The current place is the `!3m` group directly inside the top-level `!4m` group. Skip `!1m` and `!2m` groups beside it: they describe where the user came from. In that `!3m` group, `!1s` is the feature ID and `!8m2!3d!4d` the coordinates. [V]

```
…!4m14 !1m7!3m6!1s<PREVIOUS>!2s…!8m2!3d…!4d…!16s…  !3m5!1s<CURRENT>!8m2!3d<lat>!4d<lng>!16s…
```

- "First ID" is wrong for a place clicked on the map while another is open. [V]
- "Last ID" is wrong for a dropped pin reached that way: the pin has no ID, so the only one belongs to the previous place. [I]
- `tests/fixtures/urls.json` has ten cases. The rule above passes all ten.
- `!5s0x…` and `!3s0x…` also hold IDs. They are not the open place. [V]

## Read: lists and membership

`place`, `pb=!1m1!1s<fid>`. About 50 KB, 360 ms. [V]

| Position | Meaning |
|---|---|
| `[6][9]` | `[_,_,lat,lng]` |
| `[6][10]`, `[6][11]` | feature ID, name |
| `[6][18]` | name and address in one text, such as `Lantern Street Books, 12 Lantern St, …`; a star repeats it |
| `[6][25][18]` | every list |
| `[6][25][15]` | lists holding this place, or null |

The lists do not depend on the place, so any known feature ID loads them when no place is open. [V]

**A made-up ID or `0x0:0x0`** gives 200 and a short body with no `[6][25]`. [V]

### List row

18 long, except Starred. [V]

| Index | Meaning |
|---|---|
| `[0]` | `[type, id]` |
| `[1]` | name |
| `[3]` | 1 Private, 2 Shared (matched against Google's menu) |
| `[5]` | place count; 0 for an empty list |
| `[10]` | time in ms, probably last change [I] |
| `[11]` | 48 or 49 characters, not a write token |
| `[16]` | emoji, or `""` |
| `[17]` | link for reporting the list; not useful |

| Type | List | ID length | Icon (Google Symbols) | Icon colour |
|---|---|---|---|---|
| 1 | Favorites | 28 | `e87d` filled | `rgb(179,38,30)` |
| 2 | Want to go | 28 | `f40f` filled | `rgb(20,108,46)` |
| 7 | Travel plans | 30 | `f110` | `rgb(0,104,118)` |
| 4 | Starred places | none | `e838` filled | `rgb(148,87,0)` |
| 8 | Saved places | 30 | `e866` | `rgb(0,104,118)` |
| 3 | your own lists | 22 or 30 | `e896` | `rgb(38,103,114)` |

- Starred is 12 long: `[[4],name,_,1,_,_,_,_,_,_,_,token]`. No ID, count or time. [V]
- **Google's menu order:** `[10]` descending, Starred last. The response order differs. [V]
- All 52 lists came in one response. [V]
- Unknown: how followed lists look, whether they appear, and whether we may edit a shared list. This account had none to check, and no field was identified.

### Membership entry

`[<full list row>, <22 characters>]`, plus the note as `[2]` if the entry has one. [V] Seen with one list at a time; several entries, and entries for built-in lists, are inferred.

## Read: one list

`entitylist/getlist`, `pb=!1m4!1s<listId>!2e1!3m1!1e1!2e2!3e2!4i500`. [V]

- `[0][4]` name, `[0][8]` places (null or empty when none). For each: `[2]` name, `[3]` note, `[8][1]` the ID pair.
- **Correct on the first read after a write** (0.5 s), so this is the way to confirm a removal.
- `!4i500` looks like a page size. A list with more than 500 places was not tested. [I] If the answer holds 500 places and ours is not among them, it proves nothing.
- `[0][3]` and each place hold the owner's name, photo and account number. Never log them.
- `[0][0][1]` is a second type number: own lists 1, Favorites 2, Want to go 3, Travel plans 5, Saved places 6. [V]
- Favorites is called "Favorite places" here. [V]

## Write: save and remove

```
list    !1m4!1s<listId>!2e<kind>!3m1!1e1
place   !2m14!2m6!6m2!3d<lat>!4d<lng>!7m2!1y<hi>!2y<cid>!3s<name>!9m5!1m1!1e1!2m2!1y<hi>!2y<cid>
save    entitylist/createitem   pb = list + place + !4s<token 28>
remove  entitylist/deleteitem   pb = list + place + !4s<token 26>
```

Both verified, built from nothing but the URL and the list ID. 200 to 540 ms.

**`<kind>`:** Google sends 1 for an own list. On the test list 1, 2, 3 and leaving it out all worked [V]. For built-in lists use the second type number above [I]; [published code](https://github.com/johannesmutter/organise-google-maps) also sends 2 for Favorites.

**Smaller forms:**

| Form | Result |
|---|---|
| list as `!1m2!1s<id>!2e1` | works for both [V] |
| place without coordinates, `!2m11!2m3!7m2<ids>!3s<name>!9m5…` | saves; Google fills in its own coordinates [V] |
| place without coordinates or name, `!2m6!9m5…` | **200, not saved** [V] |

Send the full form. It is what Google sends.

### Answers

| Case | Status | Body |
|---|---|---|
| saved | 200 | `[[[_,[…],name,"",…]]]` |
| saved again | 200 | same; still one entry |
| save, list does not exist | 200 | `[null,[4,"<listId>"]]` |
| save, place incomplete | 200 | `[null,[2,"<22 characters>"]]` |
| removed | 200 | `[[[_,[…],name,_,…]]]` |
| removed again, or from a list that does not exist | 200 | same as removed |
| token refused | 400 | HTML |

All verified. To prove a removal, read `getlist`; if that proves nothing, take a normal answer to `deleteitem` as proof. Not tested: whether saving an entry again keeps its note.

No 429, CAPTCHA or "unusual traffic" page appeared, so their form is unknown.

### Delay before `place` shows a write

| Write | Seconds until membership was right |
|---|---|
| save | 1.2, 1.9, 10.8, 10.8, 15.9, 16.3 |
| remove | 0.4, 15.9 |
| note | 12.9 |
| list deleted | 12.6 |

The place count catches up sooner, about 1.2 s. Extra URL parameters do not help. [V]

## Starred places

Not a list to the requests above: it has no ID, so `getlist` and `createitem` cannot name it. A star is a GET to `/maps/preview/placeactions/writeaction`. The page's inline scripts name that path too. As Google sends it: [V]

```
!1m1!1s<token 2>
!2m5!1e1!3m2!1s<fid>!2s<text at [6][18]>!8e<0 star, 2 take the star away>
!3m5!1s<kEI>:<n>!2s<click log>!4m1!2i<n>!7e81
```

- **We send `!3m2!1s<kEI>!7e81` as the last group**, without the click log, which only Google's page has. Not tested. [I] The list requests work without their session block.
- Answer, the same for both: `[0,_,["http://maps.google.com/?cid=<second half of the ID, in decimal>"]]`. [V] No refusal was seen, so anything but a 0 and a link is an unknown answer.
- Membership: `[6][25][15]` holds `[<the Starred row>,"STARRED"]`. [V] It was right at the first look, about 3.5 s after each write. [V] Longer delays, as for lists, were not ruled out.
- So nothing can confirm a star at once. We take Google's normal answer as proof, and remember it for 30 s, as for a list too long for `getlist`.
- Starring a starred place again was not tested.

## Notes

- Removing a place **destroys its note**. Saving it again gives an empty note. [V]
- Membership entry `[2]` tells us a note exists, and its text. [V]
- Google saves a note with `entitylist/updateitem`: `list + !2m7!1m5!1m1!1e1!2m2!1y<hi>!2y<cid>!2s<note>` + session block + `!4s<token 30>`. Answer `[]`. [V]

## Create a list

`entitylist/create`, as Google sends it:

```
!3s<name>!5m3!1s<kEI>!7e81!28e2!9s<token 27>
```

- Answer: `[[[id,0,_,1,1],0,_,_,"","",_,_,_,[],_,_,0]]`. The new ID is `[0][0][0]`. The name is not repeated. [V]
- `kEI` is in an inline script as `kEI='…'`. [V] It may not be needed [I]: **we have not sent this request ourselves**, because only one test list was allowed. Send it exactly as above.
- Names are limited to 40 characters in Google's form. [V]
- Creating does not save the place. Google sends `createitem` next. [V]
- **To show the new list without reloading:** type 3, the new ID, the name we sent, count 0, no emoji, private. That matched its later row. [V]

**Known limit:** creating is a GET, and Chrome sends a GET again by itself if a reused connection breaks before the answer starts. If Google had already created the list, that makes a second, empty one. Seen in Chromium over HTTP/1.1 against our fake server, not at Google. A page cannot switch this off, and Google's own page sends the same GET.

Deleting a list: `entitylist/delete`, `list + !2m3!1s<kEI>!7e81!28e2 + !3s<token 25>`. Answer `[[id,1,[[1]]]]`. The extension should never send it. [V]

## Opening a list

| List | URL |
|---|---|
| any list with an ID | `https://www.google.com/maps/placelists/list/<listId>` |
| Starred | `https://www.google.com/maps/@/data=!4m2!11m1!3e4` |

Verified for types 1, 2, 3, 7, 8 and Starred. The type is not needed. `/maps/@/data=!4m2!11m1!2s<listId>` works too (checked on an own list).

## Dropped pins

- The URL has no feature ID, and `place` returns nothing for one. [V]
- Google identifies a pin by its exact coordinates: `!2m11!2m3!6m2!3d<lat>!4d<lng>!3s<name>!9m5!1m1!1e1!3m2!3d<lat>!4d<lng>`. [V]
- Saving this way works, but we could not always remove what we saved: coordinates that Google stored as `37.796119999999995` matched no form we sent. [V]
- **Leave pins to Google's menu.** `placeFromUrl` should return null.

## Google's Save button after our write

It does not change by itself, and **nothing we found updates it reliably**. [V]

Dispatching `popstate` on `window` makes Maps fetch the place again, but only once per place. After that it reuses its first answer:

| Step | Button |
|---|---|
| our save, wait for membership, `popstate` | Saved, correct, 1.2 s |
| our removal, wait, `popstate` | still Saved, **wrong**; no request sent |
| click another result, then this one | Save, correct |
| `popstate` again | back to Saved, **wrong** |

Changing the event's state or the URL did not help. The one time it did follow a removal, Google's own page had written to the list in between. It also scrolled the results list to the top and moved keyboard focus. **Do not use it.** Clicking the place again is what refreshes the button.

A stale button does no harm to us: both states open our picker.

## The Save button

- `button[jslog]` starting `13535;` (Save) or `279285;` (Saved). [V]
- The same in the plain place panel, beside search results, beside a list, and for dropped pins. [V]
- Search result cards have no Save button. [V]

## Google's Save menu, measured

| Part | Value |
|---|---|
| Box | 320px wide, radius 4px, white, padding 8px 0 |
| Shadow | `rgba(60,64,67,.3) 0 1px 2px 0, rgba(60,64,67,.15) 0 2px 6px 2px` |
| Font | `"Google Sans Text","Google Sans",Roboto,Arial,sans-serif` |
| Header "Save in your lists" | 16/20px, 500, `#1f1f1f`; 32px high, padding 0 16px |
| Row | 56px high, padding 8px 16px; icon 18px at x 16; text at x 52 |
| Name | 16/24px, 400, spacing .1px, `#1f1f1f` |
| Subtitle | 12/16px, 400, spacing .2px, `#5e5e5e`: "Private · 6 places" |
| Saved row | background `rgb(211,247,255)`, white 12px check badge on the icon, subtitle `#1f1f1f` |
| Hover | light grey; exact value not measured |
| New list | pill 288×40px, background `rgb(211,247,255)`; label 14px, 500, `rgb(1,79,90)`; icon 18px |
| Emoji icon | `https://fonts.gstatic.com/s/e/notoemoji/latest/<hex codepoints joined by _>/emoji.svg` |
| Roles | `menu`, rows `menuitemradio` with `aria-checked` |

No dark theme found: the only dark rule belongs to the account bar. This browser was in light mode, so that is inferred.

## Fixtures

In `tests/fixtures/`. Array positions are real. Names, IDs, tokens and places are invented, and unused fields are null. Except for the last three, each file is the parsed body, so add `)]}'` and a newline to imitate the network.

| File | What |
|---|---|
| `place-unsaved`, `place-saved-in-two` | second one has a note on "Want to go"; two entries at once is inferred |
| `place-unknown`, `place-signed-out` | no list block; rows without IDs (the fifth row is inferred) |
| `create`, `createitem`, `deleteitem`, `writeaction` | success |
| `createitem-unknown-list`, `createitem-incomplete-item` | 200, but not saved |
| `getlist-with-place`, `getlist-without-place`, `getlist-unknown-list` | for confirming; the empty form is partly inferred |
| `error-refused-token` | status and body; only the opening tags are real |
| `page-scripts` | script texts to find tokens and session in; the code around them is invented |
| `urls` | URLs and the expected place; `seen: false` is inferred |
