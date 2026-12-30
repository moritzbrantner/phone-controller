// A privacy screen for a game that already owns its authorized player view.
// Never store the secret data or the reveal state outside this page.
export function privateDisplay() {
  let covered = false;
  const listeners = new Set<() => void>();
  function set(value: boolean) {
    if (covered === value) {
      return;
    }
    covered = value;
    for (const listener of listeners) {
      listener();
    }
  }
  const cover = () => set(true);
  const visibility = () => {
    if (document.hidden) {
      cover();
    }
  };
  return {
    covered: () => covered,
    cover,
    reveal() {
      if (!document.hidden) {
        set(false);
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        window.addEventListener("pagehide", cover);
        document.addEventListener("visibilitychange", visibility);
        visibility();
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          window.removeEventListener("pagehide", cover);
          document.removeEventListener("visibilitychange", visibility);
        }
      };
    },
  };
}
