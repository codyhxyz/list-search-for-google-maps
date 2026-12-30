# List Search for Google Maps

<!-- CCE:publishing-directive:begin v1 -->
@.claude/publishing-directive.md
<!-- CCE:publishing-directive:end -->

When someone saves a place on desktop Google Maps, this opens a searchable picker over all their lists in place of Google's menu.

## Layers

| File | Job | May not |
|---|---|---|
| `lib/types.ts` | The contract between layers | contain logic |
| `lib/machine.ts` | All behavior, as one pure `update(state, event)` | touch DOM, network, clock |
| `lib/search.ts` | Matching, ranking, highlight ranges | know about places or saving |
| `lib/page.ts` | Reads the place from the URL; catches the Save click | read list data from the page |
| `lib/maps/api.ts` | The only code that talks to Google | be guessed from memory: follow `architecture/maps-api.md` |
| `lib/maps/protocol.ts` | How Google spells requests and answers, as pure functions | send anything |
| `lib/ui/picker.ts` | Draws `State`, sends `Event`s | hold state that matters or make decisions |
| `lib/ui/toast.ts` | Messages for when no picker is open | be used while the picker can say it |
| `lib/ui/words.ts` | The wording of failures | be repeated elsewhere |
| `lib/run.ts` | Runs effects against the API and feeds answers back | decide anything |
| `entrypoints/content.ts` | Connects the above | contain logic worth testing |

## Rules

1. **Never read lists from Google's page, never add a node to Google's app.** Reading them from the page is what broke version 1 of the YouTube extension this descends from.
2. **No fallbacks.** If a request breaks or an answer has an unknown shape, say so on screen and stop. If the Save button is not recognized, Google's own menu opens, which is what happens without us.
3. **Never test against live Google Maps.** The contract and fixtures in `architecture/` and `tests/fixtures/` came from one live session. Prove behavior in code.
4. **Prefer proof to examples.** The state machine is explored exhaustively; parsers and search use property tests. Add an example test only for something those cannot express.
5. **Less code wins.** No runtime dependencies, no options nobody asked for, no comments that restate the code. Comment only what a reader could not work out.
6. **Nodes, never HTML strings.** `createElement` and `textContent` only.
7. Fixtures and docs contain invented names and IDs only.

## Checks

`npm run compile` · `npm test` · `npm run check:cws` · `npm run test:e2e` (the built extension in Chromium on `tests/fake-google.ts`; needs `npx playwright install chromium`)
