/** Shares one browser between the reads a reply runs together, and stops it when the last of them ends. */

/** How a browser is started, what one read does with it, and how it is stopped. */
interface Steps<B, R> {
  /** Starts the browser; runs once for all the reads that share it. */
  start: () => Promise<B>;
  /** One read's work. */
  use: (browser: B) => Promise<R>;
  /** Stops it, after the last read. */
  stop: (browser: B) => Promise<unknown>;
}
/** A browser in use and how many reads still need it. */
interface Held {
  /** The browser once started; a failed start fails every read waiting on it. */
  browser: Promise<unknown>;
  /** Reads not finished yet. */
  readers: number;
}

/** Browsers in use by key. Keys name one contact's turn, so two contacts never meet in one browser. */
export class SharedBrowsers {
  /** The browsers in use. */
  private readonly held = new Map<string, Held>();

  /** Runs one read on the key's browser, starting it for the first reader and stopping it after the last. */
  async using<B, R>(key: string, { start, use, stop }: Steps<B, R>): Promise<R> {
    const entry = this.join(key, start);
    try {
      return await use((await entry.browser) as B);
    } finally {
      if (this.leave(key, entry)) await entry.browser.then((b) => stop(b as B)).catch(() => {});
    }
  }

  /** Joins the key's browser, starting it when there is none. */
  private join(key: string, start: () => Promise<unknown>): Held {
    const entry = this.held.get(key) ?? { browser: start(), readers: 0 };
    entry.readers++;
    this.held.set(key, entry);
    return entry;
  }

  /** Leaves it; true for the last reader. The key is forgotten before the stop, so a later read starts afresh. */
  private leave(key: string, entry: Held): boolean {
    if (--entry.readers > 0) return false;
    return this.held.delete(key);
  }
}
