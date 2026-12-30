import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runBatch } from "../src/batch.js";
import { SnapshotCapture } from "../src/capture.js";

// Needs an installed Google Chrome, so it only runs when asked: PAGESNAP_E2E=1 npm test
const e2e = process.env.PAGESNAP_E2E === "1" ? describe : describe.skip;

e2e("batch capture against a local site", () => {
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
    const dir = await mkdtemp(path.join(tmpdir(), "ps-e2e-"));
    const list = path.join(dir, "urls.txt");
    await writeFile(list, ["# pages", origin + "/article", origin + "/missing", origin + "/faq"].join("\n"), "utf8");

    const cap = new SnapshotCapture();
    const failed = await runBatch(cap, ["--urls-file=" + list, "--output=" + path.join(dir, "out")]);

    expect(failed).toBe(1);
    const files = await readdir(cap.sessionDir);
    const yaml = files.filter((f) => f.endsWith(".yaml")).sort();
    expect(yaml).toHaveLength(2);
    expect(files.some((f) => f.endsWith("_diff.md"))).toBe(false);

    const article = await readFile(path.join(cap.sessionDir, yaml[0]), "utf8");
    expect(article).toContain("# Trigger: batch");
    expect(article).toContain("# Title: Article");
    expect(article).toContain("Fuse basics");
    expect(article).toContain("Expand");

    const report = await readFile(path.join(cap.sessionDir, "batch-report.md"), "utf8");
    expect(report).toContain("- Captured: 2 of 3");
    expect(report).toContain(origin + "/missing (HTTP 404)");

    const flow = await readFile(path.join(cap.sessionDir, "flow.md"), "utf8");
    expect(flow).toContain("- Steps captured: 2");
  }, 60_000);
});
