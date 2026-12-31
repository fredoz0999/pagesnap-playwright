/**
 * `--auto`: decide when a page the user walked to should be captured without a keypress.
 *
 * - Each distinct page is captured once per session. A state change on the same URL
 *   (open accordion, filled form) still needs Ctrl+M.
 * - Only the start URL's host is captured, so SSO and third-party pages passed through are not saved.
 * - The URL has to hold still for a moment first, so redirect hops are skipped.
 */
export const AUTO_QUIET_MS = 500;
const MAX_TRIES = 3;

/** Identity of a page. In-page anchors are ignored; hash routes (`#/x`, `#!x`) are pages. */
export function autoKey(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const hash = /^#[/!]/.test(u.hash) ? u.hash : "";
    return u.origin + u.pathname + u.search + hash;
  } catch {
    return null;
  }
}

/** Host including port, without a leading `www.` (sites often redirect between the two). */
function hostOf(url: string): string | null {
  try { return new URL(url).host.replace(/^www\./, "") || null; }
  catch { return null; }
}

export class AutoTracker<Tab extends object> {
  private readonly host: string | null;
  private readonly done = new Set<string>();
  private readonly tries = new Map<string, number>();
  private readonly skippedHosts = new Set<string>();
  private readonly current = new WeakMap<Tab, { key: string; since: number }>();

  constructor(startUrl: string, private readonly log: (msg: string) => void = console.log) {
    this.host = hostOf(startUrl);
  }

  /** Poll once per tab. True when this tab now shows a new page that is ready to capture. */
  due(tab: Tab, url: string, now: number): boolean {
    const key = autoKey(url);
    if (!key) return false;
    const seen = this.current.get(tab);
    if (!seen || seen.key !== key) {
      this.current.set(tab, { key, since: now });
      return false;
    }
    if (this.done.has(key) || now - seen.since < AUTO_QUIET_MS) return false;
    const host = hostOf(url);
    if (host !== this.host) {
      if (host && !this.skippedHosts.has(host)) {
        this.skippedHosts.add(host);
        this.log("[auto] not capturing " + host + " (different host; Ctrl+M still works)");
      }
      return false;
    }
    return true;
  }

  /** Any saved capture counts, manual ones too. */
  saved(url: string): void {
    const key = autoKey(url);
    if (key) this.done.add(key);
  }

  /** A capture did not work (usually the user moved on). Give up on the page after a few tries. */
  failed(url: string): void {
    const key = autoKey(url);
    if (!key) return;
    const n = (this.tries.get(key) ?? 0) + 1;
    this.tries.set(key, n);
    if (n >= MAX_TRIES) {
      this.done.add(key);
      this.log("[auto] could not capture " + key + " (use Ctrl+M to retry)");
    }
  }
}
