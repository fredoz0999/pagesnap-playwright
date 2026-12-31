/**
 * Browser-backed batch capture test. Runs when a browser is configured, same switch as live.test.ts:
 * PS_CHROMIUM=<chrome path> or PS_BROWSER=bundled. Skipped otherwise.
 */
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runBatch } from "../src/batch.js";
import { SnapshotCapture } from "../src/capture.js";

const hasBrowser = !!(process.env.PS_CHROMIUM || process.env.PS_BROWSER);

describe.skipIf(!hasBrowser)("live: batch capture from a URL list", () => {
  let server: http.Server;
  let origin = "";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/article") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end('<html><head><title>Article</title></head><body><main><h1>Fuse basics</h1><a href="/faq">FAQ</a><button>Expand</button></main></body></html>');
      } else if (req.url === "/faq") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end('<html><head><title>FAQ</title></head><body><main><h1>Questions</h1><label>Search <input name="q"></label></main></body></html>');
      } else {
        res.writeHead(404, { "content-type": "text/html" });
        res.end("<h1>Not found</h1>");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("writes one YAML per good URL, reports the bad one, and returns the failure count", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ps-batch-"));
    const list = path.join(dir, "urls.txt");
    await writeFile(list, ["# pages", origin + "/article", origin + "/missing", origin + "/faq"].join("\n"), "utf8");

    const failed = await runBatch(new SnapshotCapture(), ["--urls-file=" + list, "--output=" + path.join(dir, "out")]);
    expect(failed).toBe(1);

    const sessions = await readdir(path.join(dir, "out"));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatch(/^session-batch-/);
    const session = path.join(dir, "out", sessions[0]);
    const files = await readdir(session);

    const yaml = files.filter((f) => f.endsWith(".yaml")).sort();
    expect(yaml).toHaveLength(2);
    expect(files.some((f) => f.endsWith("_diff.md"))).toBe(false);
    expect(files.some((f) => f.endsWith(".actions.json"))).toBe(false);

    const article = await readFile(path.join(session, yaml[0]), "utf8");
    expect(article).toContain("# Title: Article");
    expect(article).toContain("Fuse basics");
    expect(article).toContain("Expand");

    const report = await readFile(path.join(session, "batch-report.md"), "utf8");
    expect(report).toContain("- Captured: 2 of 3");
    expect(report).toContain(origin + "/missing (HTTP 404)");

    expect(await readFile(path.join(session, "flow.md"), "utf8")).toContain("- Steps captured: 2");
    expect(existsSync(path.join(session, "lean"))).toBe(true);
  }, 60_000);
});
