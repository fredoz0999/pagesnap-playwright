import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUTO_QUIET_MS, AutoTracker, autoKey } from "../src/auto.js";
import { SnapshotCapture } from "../src/capture.js";
import { runCapture } from "../src/runtime.js";

describe("auto capture rules", () => {
  const quiet = AUTO_QUIET_MS;

  it("ignores anchors, keeps hash routes and queries, rejects non-http", () => {
    expect(autoKey("https://a.test/p#sec")).toBe(autoKey("https://a.test/p"));
    expect(autoKey("https://a.test/#/x")).not.toBe(autoKey("https://a.test/#/y"));
    expect(autoKey("https://a.test/p?q=1")).not.toBe(autoKey("https://a.test/p?q=2"));
    expect(autoKey("about:blank")).toBeNull();
  });

  it("waits for the URL to settle, then captures a page once", () => {
    const t = new AutoTracker<object>("https://a.test/", () => {});
    const tab = {};
    expect(t.due(tab, "https://a.test/hop", 0)).toBe(false);
    expect(t.due(tab, "https://a.test/one", 100)).toBe(false);
    expect(t.due(tab, "https://a.test/one", 100 + quiet - 1)).toBe(false);
    expect(t.due(tab, "https://a.test/one", 100 + quiet)).toBe(true);
    t.saved("https://a.test/one");
    expect(t.due(tab, "https://a.test/one#faq", 9000)).toBe(false);
  });

  it("skips other hosts, says so once, and treats www as the same host", () => {
    const logs: string[] = [];
    const t = new AutoTracker<object>("https://a.test/", (m) => logs.push(m));
    const tab = {};
    for (const now of [0, quiet, quiet * 2]) expect(t.due(tab, "https://login.sso.test/", now)).toBe(false);
    expect(logs).toHaveLength(1);
    t.due(tab, "https://www.a.test/", 5000);
    expect(t.due(tab, "https://www.a.test/", 5000 + quiet)).toBe(true);
  });

  it("gives up after repeated failures", () => {
    const t = new AutoTracker<object>("https://a.test/", () => {});
    const tab = {};
    t.due(tab, "https://a.test/x", 0);
    for (let i = 0; i < 3; i++) {
      expect(t.due(tab, "https://a.test/x", quiet)).toBe(true);
      t.failed("https://a.test/x");
    }
    expect(t.due(tab, "https://a.test/x", quiet)).toBe(false);
  });

  it("is off by default", () => {
    const c = new SnapshotCapture();
    expect(c.auto).toBe(false);
    c.parseArgs(["https://a.test", "--auto"]);
    expect(c.auto).toBe(true);
  });
});

const hasBrowser = !!(process.env.PS_CHROMIUM || process.env.PS_BROWSER);

describe.skipIf(!hasBrowser)("live: --auto", () => {
  // The site walks itself: /one -> link navigation to /two -> pushState /three -> back to /one -> end session.
  const pages: Record<string, string> = {
    "/one": `<title>One</title><h1>Page one</h1><script>
      if (sessionStorage.back) setTimeout(() => { window.__snapshotEnd = true; }, 3000);
      else setTimeout(() => { location.href = "/two"; }, 4000);</script>`,
    "/two": `<title>Two</title><h1>Page two</h1><script>
      setTimeout(() => { history.pushState({}, "", "/three"); document.querySelector("h1").textContent = "Page three"; }, 4000);
      setTimeout(() => { sessionStorage.back = "1"; location.href = "/one"; }, 8000);</script>`,
  };

  async function walk(flags: string[]): Promise<string[]> {
    const server = http.createServer((req, res) => {
      const body = pages[req.url ?? ""];
      res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
      res.end(body ?? "");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const dir = await mkdtemp(path.join(tmpdir(), "ps-auto-"));
    try {
      const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/one";
      const cap = new SnapshotCapture();
      await runCapture(cap, [url, "--headless", "--output=" + dir, ...flags]);
      const files = (await readdir(cap.sessionDir)).filter((f) => /^\d+_.*\.yaml$/.test(f)).sort();
      return Promise.all(files.map((f) => readFile(path.join(cap.sessionDir, f), "utf8")));
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  }

  it("saves each page once, including a client-side route", async () => {
    const yaml = await walk(["--auto"]);
    expect(yaml).toHaveLength(3);
    ["Page one", "Page two", "Page three"].forEach((h, i) => expect(yaml[i]).toContain(h));
    for (const y of yaml) expect(y).toContain("# Trigger: auto");
  }, 60_000);

  it("saves nothing without the flag", async () => {
    expect(await walk([])).toHaveLength(0);
  }, 60_000);
});
