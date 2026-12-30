import { standing, type Event, type State } from '../machine';
import { search, type Match } from '../search';
import type { List } from '../types';
import { listIcon, PLUS, SEARCH, svg } from './icons';
import { css } from './styles';
import { failureText, isolate, WHY } from './words';

export interface Picker {
  render(state: State): void;
  destroy(): void;
}

const PAGE = 7;

const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** Attributes, or just the class. */
type Attributes = string | Readonly<Record<string, string>>;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  const all = typeof attributes === 'string' ? { class: attributes } : attributes;
  for (const [name, value] of Object.entries(all)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const field = (label: string, more: Readonly<Record<string, string>>) =>
  el('input', { 'aria-label': label, placeholder: label, autocomplete: 'off', spellcheck: 'false', ...more });

// Writing even an equal value would reset the caret, restart announcements or cost a layout.
function text(node: Element, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}
function value(node: HTMLInputElement, next: string): void {
  if (node.value !== next) node.value = next;
}
function attr(node: Element, name: string, next: string | boolean): void {
  if (node.getAttribute(name) !== String(next)) node.setAttribute(name, String(next));
}

interface RowView {
  readonly node: HTMLElement;
  draw(marks: Match['marks'], state: State): void;
}

function createRow(list: List, send: (event: Event) => void): RowView {
  const name = el('div', { class: 'name', dir: 'auto' });
  const sub = el('div', 'sub');
  const word = el('div', 'state');
  const node = el('div', { id: `list-${list.key}`, role: 'option' }, listIcon(list), el('div', 'text', name, sub), word);
  node.addEventListener('click', (e) => send({ t: 'activate', key: list.key, newTab: e.ctrlKey || e.metaKey }));
  let drawn: string | undefined;
  return {
    node,
    draw(marks, { mode, rows, cursor, confirm }) {
      if (drawn !== (drawn = marks.join())) {
        let at = 0;
        const parts = marks.flatMap(([start, end]) => {
          const before = list.name.slice(at, start);
          at = end;
          return [before, el('mark', {}, list.name.slice(start, end))];
        });
        name.replaceChildren(...parts, list.name.slice(at));
      }
      const { want, original, writing, failed } = rows.get(list.key)!;
      const busy = writing !== null;
      const failure = busy ? null : failed;
      // Google counted before we changed anything.
      const count = list.count === null ? '' : ` · ${plural(list.count + Number(want) - Number(original), 'place')}`;
      text(sub, failure
        ? `Couldn't ${want ? 'remove' : 'save'}: ${WHY[failure]}. Click to try again.`
        : `${list.shared ? 'Shared' : 'Private'}${count}`);
      attr(sub, 'class', failure ? 'sub error' : 'sub');
      text(word, confirm === list.key ? 'Remove?' : busy ? (want ? 'Saving…' : 'Removing…') : want ? 'Saved' : '');
      attr(node, 'class', `row${want ? ' saved' : ''}${cursor === list.key ? ' cursor' : ''}`);
      attr(node, 'aria-selected', mode.tag === 'save' ? want : cursor === list.key);
      attr(node, 'aria-busy', busy);
    },
  };
}

/** What just happened, for the line beside Undo. An undo on its way to Google is not itself undoable. */
function change(state: State): string {
  const last = standing(state);
  if (!last) return state.undo.length ? 'Undoing…' : '';
  const name = isolate(state.lists.find(({ key }) => key === last.key)!.name);
  const busy = state.rows.get(last.key)!.writing !== null;
  return last.to ? `${busy ? 'Removing' : 'Removed'} from ${name}` : `${busy ? 'Saving' : 'Saved'} to ${name}`;
}

export function createPicker(send: (event: Event) => void): Picker {
  const button = (label: string, event: Event, className = '') => {
    const node = el('button', { type: 'button', class: className }, label);
    node.addEventListener('click', () => send(event));
    return node;
  };

  const title = el('h2', { dir: 'auto' });
  const query = field('Search your lists', { role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'lists' });
  query.addEventListener('input', () => send({ t: 'query', text: query.value }));
  const total = el('span');

  const trouble = el('p', 'error');
  const troubleBox = el('div', 'trouble', trouble, button('Try again', { t: 'reload' }));
  const note = el('p', 'note');
  // Without a tabindex, Chrome gives a scrolling box a Tab stop of its own.
  const list = el('div', { id: 'lists', class: 'list', role: 'listbox', 'aria-label': 'Your lists', tabindex: '-1' });

  const changed = el('p');
  const undo = button('Undo', { t: 'undo' }, 'undo');
  const undoLine = el('div', 'line', changed, undo);

  const question = el('p', { id: 'question' });
  const keep = button('Cancel', { t: 'back' });
  const ask = el('div', { class: 'ask', role: 'alertdialog', 'aria-labelledby': 'question' },
    question, el('div', 'line', keep, button('Remove', { t: 'confirm' }, 'danger')));

  const name = field('List name', { dir: 'auto', maxlength: '40' });
  name.addEventListener('input', () => send({ t: 'compose-name', text: name.value }));
  const length = el('span', 'count');
  const createError = el('p', 'error');
  const discard = button('Cancel', { t: 'back' });
  const create = button('', { t: 'compose-submit' }, 'fill');
  const form = el('div', 'form', el('div', 'line', el('p', {}, 'New private list'), length), name, createError,
    el('div', 'line', discard, create));

  const newLabel = el('span');
  const newList = button('', { t: 'compose' }, 'fill new');
  newList.append(svg(PLUS), newLabel);
  const google = button("Use Google's menu", { t: 'google' }, 'google');
  google.title = 'For your Starred places';
  const start = el('div', 'line', newList, google);

  const missed = el('p', 'error missed');
  const foot = el('div', 'foot', missed, undoLine, ask, form, start);
  const live = el('div', { class: 'sr', role: 'status', 'aria-atomic': 'false' }, el('p'), el('p'), el('p'));

  const dialog = el('dialog', {}, el('div', 'sheet',
    title, el('label', 'field', svg(SEARCH), query, total), troubleBox, note, list, foot, live));

  // Focus stays in the field it is in, whatever else is pressed.
  let pressed: EventTarget | null = null;
  dialog.addEventListener('mousedown', (e) => {
    pressed = e.target;
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
  // The sheet fills the dialog, so only the backdrop is the dialog itself. A drag that began
  // inside and ended outside also clicks the dialog, but was not pressed there.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && pressed === dialog) send({ t: 'close' });
  });
  // A double click is one decision: its second half must not take back the first, or hit
  // whatever appeared under the pointer. Only Undo is pressed several times in a row.
  let clicked: EventTarget | null = null;
  dialog.addEventListener('click', (e) => {
    if (e.detail > 1 && !(e.target === undo && clicked === undo)) e.stopPropagation();
    clicked = e.target;
  }, true);

  const host = el('div');
  host.style.cssText = 'all: initial';
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];
  shadow.append(dialog);

  // Google's page listens for single keys on the document, where a key typed here seems to come
  // from a plain <div>. So every key is taken on the window, before the page can see it; the
  // browser still types and presses buttons.
  let held: string | null = null;
  let destroyed = false;
  const KEYS = ['keydown', 'keypress', 'keyup'] as const;
  const release = () => KEYS.forEach((type) => window.removeEventListener(type, onKey, true));

  function onKey(e: KeyboardEvent): void {
    // The key that closed the picker may still be down. Its repeats and its release are not for Google either.
    if (destroyed && (e.code !== held || (e.type === 'keydown' && !e.repeat))) return release();
    e.stopImmediatePropagation();
    held = e.type === 'keyup' ? null : e.code;
    if (destroyed) e.preventDefault();
    else if (e.type === 'keydown') press(e);
  }

  function press(e: KeyboardEvent): void {
    // Otherwise the browser closes the dialog by itself.
    if (e.key === 'Escape') e.preventDefault();
    if (e.isComposing) return;
    const act = (event: Event) => {
      e.preventDefault();
      send(event);
    };
    const command = e.ctrlKey || e.metaKey;
    const plain = !command && !e.altKey;
    const at = shadow.activeElement;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE }[e.key];
    if (e.key === 'Escape') act({ t: 'back' });
    else if (e.key === 'Enter') {
      if (e.repeat) e.preventDefault();
      else if (at === name) act({ t: 'compose-submit' });
      else if (!(at instanceof HTMLButtonElement)) act({ t: 'activate', newTab: command });
    } else if (at === name) return;
    else if (step && plain && !e.shiftKey) {
      query.focus();
      act({ t: 'move', by: step });
    } else if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !query.value) act({ t: 'undo' });
    else if (plain && e.key.length === 1 && e.key !== ' ') query.focus();
  }

  KEYS.forEach((type) => window.addEventListener(type, onKey, true));
  document.documentElement.append(host);
  dialog.showModal();

  const views = new Map<List, RowView>();
  let shown: State | undefined;
  let aimed: HTMLElement | undefined;

  function drawRows(state: State, matches: readonly Match[]): void {
    const nodes = matches.map(({ list, marks }) => {
      let view = views.get(list);
      if (!view) views.set(list, (view = createRow(list, send)));
      view.draw(marks, state);
      return view.node;
    });
    const wanted = new Set<Element>(nodes);
    for (const node of [...list.children]) if (!wanted.has(node)) node.remove();
    let at = list.firstElementChild;
    for (const node of nodes) {
      if (node === at) at = at.nextElementSibling;
      else list.insertBefore(node, at);
    }
  }

  function render(state: State): void {
    const { mode, load, lists, rows, cursor, confirm, compose } = state;
    const saving = mode.tag === 'save';
    const matches = search(lists, (key) => rows.get(key)!.original, state.query);
    const typed = isolate(state.query.trim());
    const none = lists.length > 0 && !matches.length;

    attr(dialog, 'aria-label', saving ? 'Save in your lists' : 'Find a list');
    text(title, saving ? mode.place.name : 'Your lists');
    value(query, state.query);
    attr(query, 'aria-expanded', matches.length > 0);
    attr(query, 'aria-activedescendant', cursor === null ? '' : `list-${cursor}`);
    text(total, lists.length ? plural(matches.length, 'list') : '');
    text(trouble, load.tag === 'failed' ? `Couldn't ${lists.length ? 'check' : 'load'} your lists: ${WHY[load.why]}.` : '');
    troubleBox.hidden = load.tag !== 'failed';
    text(note, none ? `No list matches “${typed}”.`
      : lists.length || load.tag === 'failed' ? ''
      : load.tag === 'loading' ? 'Loading your lists…' : "You don't have any lists yet.");
    drawRows(state, matches);
    attr(list, 'aria-busy', load.tag === 'loading');
    attr(list, 'aria-multiselectable', saving);

    foot.hidden = !saving;
    text(changed, change(state));
    undoLine.hidden = confirm !== null || !state.undo.length;
    text(question, confirm === null ? ''
      : `Remove this place from ${isolate(lists.find(({ key }) => key === confirm)!.name)}? Any note you wrote on it in that list is deleted too.`);
    ask.hidden = confirm === null;
    const draft = compose ?? { name: '', busy: false, failed: null };
    value(name, draft.name);
    name.readOnly = draft.busy;
    text(length, `${draft.name.length}/${name.maxLength}`);
    text(createError, !draft.failed ? ''
      : draft.failed === 'refused' ? `Couldn't create the list: ${WHY.refused}.`
      : `Couldn't confirm the new list: ${WHY[draft.failed]}. Check that it doesn't exist yet before you try again.`);
    discard.hidden = draft.busy;
    text(create, draft.busy ? 'Creating…' : 'Create');
    attr(create, 'aria-disabled', draft.busy || !draft.name.trim());
    form.hidden = !compose || confirm !== null;
    text(newLabel, none && load.tag === 'ready' && state.query.trim() ? `Create “${typed}”` : 'New list');
    start.hidden = !!compose || confirm !== null;

    const failures = lists.flatMap(({ key, name }) => {
      const { want, writing, failed } = rows.get(key)!;
      return failed && writing === null ? { key, says: failureText(name, !want, failed) } : [];
    });
    // A visible row says it itself.
    const seen = new Set(matches.map(({ list }) => list.key));
    text(missed, failures.filter(({ key }) => !seen.has(key)).map(({ says }) => says).join(' '));
    [trouble.textContent || note.textContent || total.textContent, changed.textContent, [createError.textContent, ...failures.map(({ says }) => says)].join(' ').trim()]
      .forEach((line, i) => text(live.children[i]!, line ?? ''));

    const target = confirm !== null ? keep : compose ? name : query;
    const at = shadow.activeElement;
    if (target !== aimed || !at || at.closest('[hidden]')) target.focus();
    aimed = target;

    const typedNow = state.query !== shown?.query;
    if (typedNow) list.scrollTop = 0;
    const row = confirm ?? cursor;
    if (row !== null && (typedNow || row !== (shown?.confirm ?? shown?.cursor))) {
      shadow.getElementById(`list-${row}`)?.scrollIntoView({ block: 'nearest' });
    }
    shown = state;
  }

  return {
    render,
    destroy() {
      destroyed = true;
      if (held === null) release();
      dialog.close();
      host.remove();
    },
  };
}
