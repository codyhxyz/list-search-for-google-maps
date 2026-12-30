import type { Mode } from '../lib/machine';

export default defineBackground(() => {
  const welcome = () => browser.tabs.create({ url: browser.runtime.getURL('/welcome.html') });
  const ask = (id: number | undefined, t: Mode['tag']) =>
    id === undefined ? welcome() : browser.tabs.sendMessage(id, { t }).catch(welcome);

  browser.action.onClicked.addListener((tab) => void ask(tab.id, 'save'));
  // The manifest's commands are named after the modes.
  browser.commands.onCommand.addListener((command, tab) => void ask(tab?.id, command as Mode['tag']));
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void welcome();
  });
});
