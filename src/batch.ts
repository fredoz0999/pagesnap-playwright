import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { openBrowser } from "./browser-session.js";
import type { SnapshotCapture } from "./capture.js";
import { evalNamed, loadInjected } from "./eval-scripts.js";
import type { HintRec } from "./hints.js";
import { sessionFolderTs } from "./session.js";
import { isoNow, refreshFlow, writePromptPack, type StepRecord } from "./session-pack.js";
import { persistSnapshot } from "./snapshot-write.js";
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

/**
 * Batch capture: visit every URL in `--urls-file`, write one YAML per page, no toolbar and no keypresses.
 * A failed URL is recorded and the run moves on. Returns the number of failed URLs.
 */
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

  // Consecutive pages in a batch are unrelated, so a diff between them is noise.
  cap.writeDiff = false;
  cap.sessionStartUrl = urls[0];

  const sessionStart = new Date();
  fs.mkdirSync(cap.outputRoot, { recursive: true });
  cap.sessionDir = cap.sessionSubdir
    ? path.join(cap.outputRoot, "session-batch-" + sessionFolderTs(sessionStart, cap.timezone))
    : cap.outputRoot;
  fs.mkdirSync(cap.sessionDir, { recursive: true });
  writePromptPack(cap, sessionStart);

  const captureTreeJs = loadInjected("capture-tree.js");
  const waitReadyJs = loadInjected("wait-ready.js");
  const steps: StepRecord[] = [];
  const results: BatchResult[] = [];

  console.log("Batch session: " + path.resolve(cap.sessionDir));
  console.log(urls.length + " URL(s) from " + listPath);

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let attached = false;
  try {
    const storage = cap.loadStoragePath && fs.existsSync(cap.loadStoragePath) && !cap.connectUrl ? cap.loadStoragePath : null;
    const opened = await openBrowser({ headless: !cap.headed, connectUrl: cap.connectUrl, loadStoragePath: storage });
    browser = opened.browser;
    context = opened.context;
    attached = opened.attached;
    const page = await context.newPage();

    let step = 0;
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
        const captured = await captureTree(page, cap, captureTreeJs, waitReadyJs);
        if (!captured.tree.trim()) {
          results.push({ url, ok: false, status, error: "empty tree" });
          console.error("  Failed: empty tree");
          continue;
        }
        step++;
        const saved = persistSnapshot(cap, steps, {
          url: page.url(),
          note: "",
          tree: captured.tree,
          hints: captured.hints,
          hintsTruncated: captured.hintsTruncated,
          lastTreeBody: "",
          lastCaptureUrl: "",
          step,
          title: captured.title,
          viewport: captured.viewport,
          trigger: "batch",
        });
        results.push({ url, ok: true, status, file: saved.filename });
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

  refreshFlow(cap, steps, false);
  fs.writeFileSync(path.join(cap.sessionDir, "batch-report.md"), buildBatchReport(results, listPath), "utf8");

  const failed = results.filter((r) => !r.ok).length;
  console.log("\nDone! " + (results.length - failed) + " captured, " + failed + " failed. " + path.resolve(cap.sessionDir));
  return failed;
}

async function captureTree(
  page: Page,
  cap: SnapshotCapture,
  captureTreeJs: string,
  waitReadyJs: string
): Promise<{ tree: string; hints: HintRec[]; hintsTruncated: number; title: string; viewport?: { w: number; h: number } }> {
  await evalNamed(page, ["stable", "max"], "return new Promise((callback) => { " + waitReadyJs + " });", SETTLE);
  const result = await evalNamed<{ tree?: string; hints?: HintRec[]; hintsTruncated?: number } | string | null>(
    page,
    ["opts"],
    captureTreeJs,
    [{ maxTableRows: cap.maxTableRows, redactPasswords: cap.redactPasswords, redactEmails: cap.redactEmails, lean: cap.lean, includeHints: cap.includeHints }]
  );
  let tree = "";
  let hints: HintRec[] = [];
  let hintsTruncated = 0;
  if (result && typeof result === "object") {
    tree = result.tree != null ? String(result.tree) : "";
    if (Array.isArray(result.hints)) hints = result.hints.filter(Boolean) as HintRec[];
    hintsTruncated = Number(result.hintsTruncated ?? 0);
  } else if (result != null) {
    tree = String(result);
  }
  const title = await page.title();
  const inner = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  return { tree, hints, hintsTruncated, title, viewport: inner && inner.w ? inner : undefined };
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
