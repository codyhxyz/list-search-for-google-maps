let stack: HTMLElement | undefined;

/** A short message at the bottom of the page, for when no picker is open to say it. */
export function toast(text: string): void {
  if (!stack) {
    const host = document.createElement('div');
    host.popover = 'manual';
    host.style.cssText = 'all: initial; position: fixed; inset: auto 72px 24px auto; pointer-events: none';
    stack = document.createElement('div');
    stack.setAttribute('role', 'status');
    stack.style.cssText = 'display: grid; gap: 8px; width: min(400px, calc(100vw - 96px)); font: 14px/20px Roboto, Arial, sans-serif';
    host.attachShadow({ mode: 'closed' }).append(stack);
    document.documentElement.append(host);
  }
  const host = (stack.getRootNode() as ShadowRoot).host as HTMLElement;
  // Shown again each time, or a picker opened since the last message would cover it.
  host.hidePopover();
  host.showPopover();
  const message = document.createElement('div');
  message.style.cssText =
    'padding: 14px 16px; border-radius: 8px; background: #202124; color: #fff; overflow-wrap: anywhere; box-shadow: 0 2px 8px rgb(0 0 0 / 40%)';
  message.textContent = text;
  stack.append(message);
  setTimeout(() => {
    message.remove();
    if (stack?.childElementCount) return;
    host.remove();
    stack = undefined;
  }, 8000);
}
