// Sizes, colors and fonts were measured on Google's own Save menu: architecture/maps-api.md.
export const css = `
dialog {
  position: fixed; inset: 72px auto auto; inset-inline-start: clamp(16px, 100vw - 416px, 80px);
  width: min(400px, 100vw - 32px); margin: 0; padding: 0; border: 0; border-radius: 4px; overflow: hidden;
  background: #fff; color: #1f1f1f; color-scheme: light;
  font: 14px/20px "Google Sans Text", "Google Sans", Roboto, Arial, sans-serif;
  box-shadow: rgba(60,64,67,.3) 0 1px 2px 0, rgba(60,64,67,.15) 0 2px 6px 2px;
}
dialog::backdrop { background: rgb(32 33 36 / 8%); }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.sheet { display: flex; flex-direction: column; max-height: min(640px, 100dvh - 88px); overflow-y: auto; direction: ltr; text-align: left; }
.sheet > * { flex: none; }
p, h2 { margin: 0; overflow-wrap: anywhere; }
p:empty { display: none; }
h2 {
  margin: 16px 16px 12px; font-size: 16px; font-weight: 500; text-align: left; overflow: hidden;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
}
.field {
  display: flex; align-items: center; gap: 10px; height: 40px; margin: 0 16px 8px; padding: 0 12px;
  border: 1px solid #747775; border-radius: 4px; color: #5e5e5e; font-size: 12px; cursor: text;
}
.field:focus-within { border-color: rgb(1,79,90); box-shadow: inset 0 0 0 1px rgb(1,79,90); }
.field svg { flex: none; width: 18px; height: 18px; }
input {
  flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; background: none;
  color: #1f1f1f; font: inherit; font-size: 16px;
}
input::placeholder { color: #5e5e5e; opacity: 1; }
.note { padding: 12px 16px 16px; color: #5e5e5e; }
.error { color: rgb(179,38,30); }
.trouble { display: flex; align-items: center; gap: 12px; padding: 4px 8px 8px 16px; }

.list { flex: 0 1 auto; overflow-y: auto; overscroll-behavior: contain; scroll-padding: 8px 0; }
.list:not(:empty) { min-height: 56px; }
.row { display: flex; gap: 18px; min-height: 56px; padding: 8px 16px; cursor: pointer; }
.row > * { pointer-events: none; }
.row:hover, .row.cursor { background: #f1f3f4; }
.row.saved { background: rgb(211,247,255); }
.row.saved:hover, .row.saved.cursor { background: rgb(190,239,250); }
.row.cursor { box-shadow: inset 4px 0 rgb(1,79,90); }
@media (forced-colors: active) { .row.cursor { outline: 2px solid; outline-offset: -2px; } }
.icon { position: relative; flex: none; width: 18px; height: 18px; margin-top: 11px; font-size: 16px; line-height: 18px; text-align: center; }
.icon svg { display: block; width: 18px; height: 18px; }
.icon .badge {
  position: absolute; right: -5px; bottom: -5px; width: 12px; height: 12px; padding: 1.5px; border-radius: 50%;
  background: rgb(1,79,90); color: #fff; box-shadow: 0 0 0 1.5px rgb(211,247,255); opacity: 0;
}
.saved .badge { opacity: 1; }
.text { flex: 1; min-width: 0; }
.name {
  font-size: 16px; line-height: 24px; letter-spacing: .1px; text-align: left; overflow: hidden; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
}
mark { background: rgb(254,223,137); color: inherit; border-radius: 2px; }
.sub { font-size: 12px; line-height: 16px; letter-spacing: .2px; color: #5e5e5e; }
.saved .sub { color: #1f1f1f; }
.row .sub.error { color: rgb(179,38,30); }
.state { flex: none; margin-top: 10px; font-size: 12px; font-weight: 500; color: rgb(1,79,90); }

.foot { padding: 8px 16px 12px; border-top: 1px solid #e3e3e3; }
.line { display: flex; align-items: center; justify-content: flex-end; gap: 8px; min-height: 40px; }
.line p, .trouble p { flex: 1; min-width: 0; }
.ask, .form { padding-top: 4px; }
.form .line:first-child { min-height: 20px; }
.form input {
  display: block; width: 100%; height: 40px; margin: 6px 0; padding: 0 12px; border: 1px solid #747775; border-radius: 4px;
}
.form input:focus { border-color: rgb(1,79,90); box-shadow: inset 0 0 0 1px rgb(1,79,90); }
.form input:read-only { color: #5e5e5e; }
.count { flex: none; font-size: 12px; color: #5e5e5e; }
button {
  flex: none; height: 36px; padding: 0 12px; border: 0; border-radius: 18px; background: none;
  color: rgb(1,79,90); font: inherit; font-weight: 500; cursor: pointer;
}
button:hover { background: rgb(1 79 90 / 8%); }
button:focus-visible { outline: 2px solid rgb(1,79,90); outline-offset: 1px; }
button.fill { background: rgb(211,247,255); }
button.fill:hover { background: rgb(190,239,250); }
button.danger { background: rgb(179,38,30); color: #fff; }
button.danger:hover { background: rgb(150,30,24); }
button[aria-disabled=true] { opacity: .5; cursor: default; }
button.new { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center; gap: 8px; height: 40px; border-radius: 20px; }
.new svg { flex: none; width: 18px; height: 18px; }
.new span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.undo { padding: 0 8px; margin-right: -8px; }
/* Leaving under the pointer would put a list row where Undo was. */
.seen:not(:hover, :focus-within) { display: none; opacity: 0; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

@media (prefers-reduced-motion: no-preference) {
  dialog, dialog::backdrop { transition: opacity .12s; }
  @starting-style { dialog, dialog::backdrop { opacity: 0; } }
  .row { transition: background-color .12s; }
  .badge { transition: opacity .12s; }
  .seen { transition: opacity .2s, display .2s allow-discrete; }
}
`;
