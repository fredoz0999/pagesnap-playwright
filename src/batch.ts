/**
 * Batch capture: visit every URL in `--urls-file` and snapshot it, unattended.
 * No toolbar, no keypresses. Built on ScriptedSession, so the output is the same
 * session folder a manual walk produces (YAML, flow.md, prompts, lean/ pack),
 * plus batch-report.md.
 */
import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { openBrowser } from "./browser-session.js";
import type { SnapshotCapture } from "./capture.js";
import { evalNamed, loadInjected } from "./eval-scripts.js";
import { ScriptedSession } from "./scripted.js";
import { sessionFolderTs } from "./session.js";
import { isoNow } from "./session-pack.js";
import { parseUrlList } from "./util-parse.js";

export interface BatchResult {
  url: string;
  ok: boolean;
  file?: string;
  status?: number;
  error?: string;
}

/** Settle budget per page: [ms without DOM mutations, hard cap ms]. Longer than manual capture, nobody is watching. */
const SETTLE: [number, number] = [500, 8000];

/** Flags that belong to the batch runner, not to the capture settings ScriptedSession re-parses. */
const BATCH_ONLY = /^--(urls-file=|headed$|headless$|output=|flat$|connect=|cdp=|load-|save-|config=)/;

/** Returns the number of URLs that failed. A failed URL is recorded and the run moves on. */
export async function runBatch(cap: SnapshotCapture, args: string[]): Promise<number> {
  cap.loadConfigFile(path.resolve("capture.config.properties"));
  cap.parseArgs(args);
  if (!cap.urlsFile) {
    console.error("--urls-file needs a path.");
    return 1;
  }
  const listPath = path.resolve(cap.urlsFile);
  if (!fs.existsSync(listPath)) {
    console.error("URL list not found: " + listPath);
    return 1;
  }
  const { urls, rejected } = parseUrlList(fs.readFileSync(listPath, "utf8"));
  for (const r of rejected) console.error("Skipping (not an http/https URL): " + r);
  if (urls.length === 0) {
    console.error("No URLs to capture in " + listPath);
    return 1;
  }

  const outputDir = cap.sessionSubdir
    ? path.join(cap.outputRoot, "session-batch-" + sessionFolderTs(new Date(), cap.timezone))
    : cap.outputRoot;
  // Consecutive pages in a batch are unrelated: no diff between them and no action replay.
  const flags = args.filter((a) => a.startsWith("--") && !BATCH_ONLY.test(a));
  flags.push("--no-diff");
  const session = new ScriptedSession({ outputDir, goal: cap.goal || undefined, flags, record: false });
  const waitReadyJs = loadInjected("wait-ready.js");
  const results: BatchResult[] = [];

  console.log("Batch session: " + session.dir);
  console.log(urls.length + " URL(s) from " + listPath);

  let browser: Browser | null = null;
  let attached = false;
  try {
    const storage = cap.loadStoragePath && fs.existsSync(cap.loadStoragePath) && !cap.connectUrl ? cap.loadStoragePath : null;
    const opened = await openBrowser({ headless: !cap.headed, connectUrl: cap.connectUrl, loadStoragePath: storage });
    browser = opened.browser;
    attached = opened.attached;
    const page = await opened.context.newPage();

    for (const url of urls) {
      console.log("[" + (results.length + 1) + "/" + urls.length + "] " + url);
      try {
        const response = await page.goto(url, { waitUntil: "domcontentloaded" });
        const status = response?.status();
        if (status != null && status >= 400) {
          results.push({ url, ok: false, status, error: "HTTP " + status });
          console.error("  Failed: HTTP " + status);
          continue;
        }
        await evalNamed(page, ["stable", "max"], "return new Promise((callback) => { " + waitReadyJs + " });", SETTLE);
        const file = await session.capture(page);
        results.push({ url, ok: true, status, file });
      } catch (e) {
        const error = e instanceof Error ? e.message.split("\n")[0] : String(e);
        results.push({ url, ok: false, error });
        console.error("  Failed: " + error);
      }
    }
    await page.close();
  } finally {
    if (browser && !attached) {
      try { await browser.close(); } catch { /* already closed */ }
    }
  }

  await session.finish();
  fs.writeFileSync(path.join(session.dir, "batch-report.md"), buildBatchReport(results, listPath), "utf8");

  const failed = results.filter((r) => !r.ok).length;
  console.log("\nDone! " + (results.length - failed) + " captured, " + failed + " failed. " + session.dir);
  return failed;
}

export function buildBatchReport(results: BatchResult[], listPath: string): string {
  const failed = results.filter((r) => !r.ok);
  const lines: string[] = [];
  lines.push("# Batch capture report");
  lines.push("");
  lines.push("- Generated: " + isoNow());
  lines.push("- URL list: " + listPath);
  lines.push("- Captured: " + (results.length - failed.length) + " of " + results.length);
  lines.push("- Failed: " + failed.length);
  lines.push("");
  if (failed.length) {
    lines.push("## Failed");
    lines.push("");
    for (const r of failed) lines.push("- " + r.url + " (" + (r.error ?? "unknown error") + ")");
    lines.push("");
  }
  lines.push("## Captured");
  lines.push("");
  const ok = results.filter((r) => r.ok);
  if (ok.length === 0) lines.push("_None._");
  for (const r of ok) lines.push("- `" + r.file + "` " + r.url);
  lines.push("");
  return lines.join("\n");
}
