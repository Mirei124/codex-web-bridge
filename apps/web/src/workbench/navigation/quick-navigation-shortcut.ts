// Detached workspaces share the main workbench, but own their browser documents.
let focusedDocument: Document | undefined;

export function quickNavigationDocument() {
  return focusedDocument ?? document;
}

export function openQuickNavigation() {
  requestQuickNavigation(document);
}

function requestQuickNavigation(owner: Document) {
  window.dispatchEvent(new CustomEvent("cwb-quick-navigation", { detail: owner }));
}

export function registerQuickNavigationDocument(owner: Document) {
  const view = owner.defaultView;
  const remember = () => {
    focusedDocument = owner;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.shiftKey ||
      (!event.ctrlKey && !event.metaKey) ||
      event.key.toLowerCase() !== "k"
    )
      return;
    event.preventDefault();
    if (!event.repeat) requestQuickNavigation(owner);
  };
  let active = true;
  const unregister = () => {
    if (!active) return;
    active = false;
    owner.removeEventListener("focusin", remember);
    owner.removeEventListener("pointerdown", remember);
    view?.removeEventListener("focus", remember);
    view?.removeEventListener("keydown", onKeyDown);
    view?.removeEventListener("pagehide", unregister);
    if (focusedDocument === owner) focusedDocument = undefined;
    window.dispatchEvent(new CustomEvent("cwb-quick-navigation-window-closed", { detail: owner }));
  };
  owner.addEventListener("focusin", remember);
  owner.addEventListener("pointerdown", remember);
  view?.addEventListener("focus", remember);
  view?.addEventListener("keydown", onKeyDown);
  view?.addEventListener("pagehide", unregister, { once: true });
  return unregister;
}
