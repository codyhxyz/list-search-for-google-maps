// The contract between the layers. Nothing here touches the DOM or the network.
//
//   page.ts ──Place──▶ content.ts ──Event──▶ machine.ts ──State──▶ ui/picker.ts
//                          ▲                     │
//                          └──── maps/api.ts ◀───┘ Effect

/** Stable identity of a list. Built only by maps/api.ts, opaque everywhere else. */
export type ListKey = string & { readonly __brand: 'ListKey' };

/** A place as named by the page URL. Coordinates stay text so they are sent back exactly. */
export interface Place {
  /** Google's feature id, "0x<hex>:0x<hex>". */
  readonly fid: string;
  readonly lat: string;
  readonly lng: string;
  readonly name: string;
}

export interface List {
  readonly key: ListKey;
  readonly name: string;
  /** null when Google does not report one. */
  readonly count: number | null;
  readonly kind: 'favorites' | 'want-to-go' | 'travel-plans' | 'saved-places' | 'starred' | 'own';
  readonly emoji: string | null;
  readonly shared: boolean;
  /** Where the list opens on Google Maps. */
  readonly url: string;
}

/** One answer from Google: every list that can take the place, in Google's order. */
export interface Snapshot {
  readonly lists: readonly List[];
  readonly memberOf: ReadonlySet<ListKey>;
}

/** Why a request failed. `changed` means Google answered in a shape we do not know. */
export type Failure = 'signed-out' | 'offline' | 'rate-limited' | 'refused' | 'changed';

/** What every rejected MapsApi promise carries. */
export class MapsError extends Error {
  constructor(readonly failure: Failure, detail: string) {
    super(`${failure}: ${detail}`);
    this.name = 'MapsError';
  }
}

/** The only door to Google. Every method rejects with MapsError and never guesses. */
export interface MapsApi {
  /**
   * `place` null: just the lists, for finding one. The answer includes every write and create that
   * settled before this call, even though Google's own read lags them by up to 16 seconds.
   */
  load(place: Place | null): Promise<Snapshot>;
  /**
   * Resolves only once Google holds the change: true if it already did before we wrote, so the change
   * is not ours to undo unasked. A rejection may still have landed; load() finds out.
   */
  write(place: Place, key: ListKey, member: boolean): Promise<boolean>;
  /** Creates an empty private list. */
  create(name: string): Promise<List>;
}
