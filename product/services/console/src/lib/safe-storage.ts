/* Browser storage for preferences and progress, none of which the console
   needs to start. Storage can be blocked (strict cookie settings, sandboxed
   frames, some private modes) and then throws on access, so every read and
   write here falls back quietly: reads see nothing, writes are dropped. */

export const storageGet = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const storageSet = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Unavailable: the preference lasts for this page only.
  }
};

export const storageRemove = (key: string) => {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Unavailable: nothing was stored.
  }
};
