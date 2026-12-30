import { welcomeConfig } from './config';

const keys = document.querySelectorAll<HTMLElement>('[data-command]');
for (const key of keys) key.onclick = () => browser.tabs.create({ url: 'chrome://extensions/shortcuts' });

// Chrome gives a shortcut to the first extension that asks for it, and the next one gets none.
async function label() {
  const commands = await browser.commands.getAll();
  for (const key of keys) key.textContent = commands.find(({ name }) => name === key.dataset.command)!.shortcut || 'Pick a key';
}
// Keys are changed in another tab, so look again on the way back.
addEventListener('focus', label);
await label();

for (const [name, url] of Object.entries(welcomeConfig.links)) {
  const link = document.querySelector<HTMLAnchorElement>(`[data-link="${name}"]`)!;
  // The privacy policy has no address until it is hosted.
  link.hidden = url === '';
  link.href = url;
}
