import { defineConfig } from 'wxt';

// No permissions and no host_permissions: the content script's own match pattern is the
// only access this extension has, and its requests are same-origin from the Maps tab.
export default defineConfig({
  modules: ['@wxt-dev/auto-icons'],
  autoIcons: { baseIconPath: 'assets/icon.svg' },
  manifest: {
    name: 'List Search for Google Maps',
    description:
      'Adds a search box to the Google Maps Save menu, so you can find the right list without scrolling.',
    minimum_chrome_version: '123',
    action: { default_title: 'Save this place to a list' },
    commands: {
      save: { suggested_key: { default: 'Alt+S' }, description: 'Save the current place to a list' },
      find: { suggested_key: { default: 'Alt+P' }, description: 'Find and open one of your lists' },
    },
  },
});
