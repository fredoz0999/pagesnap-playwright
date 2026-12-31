# PageSnap Playwright

Manual page snapshot tool using **TypeScript + Playwright** as the browser driver only.

Captures rich YAML snapshots so an LLM can generate tests with better locators and flow context.

Playwright counterpart of [pagesnap-selenium](https://github.com/fredoz0999/pagesnap-selenium).

By default it does **not** auto-capture on navigation: you capture when you press **Ctrl+M** (Cmd+M on Mac).
Add `--auto` to save each new page as you browse, or `--urls-file=` for an unattended list.

This is **not** a spec.ts emitter and **not** Playwright `ariaSnapshot()`.

## Demo

```
npm install
npm run capture -- https://example.com
```

Then walk the app. Ctrl+M capture, Ctrl+Shift+M note, Ctrl+Q end. Uses your installed Chrome (no browser download).

```
npm run capture -- https://example.com --framework=playwright --goal='Register a user'
npm run capture -- --help
```

Lean YAML is the default (one locator per control, no hint footer, `/url:` stripped). Use `--full` for the verbose dump.

## Tutorial

Full cheatsheet: **[Tutorial.md](Tutorial.md)**

## Controls

| Control | Action |
|---------|--------|
| **Toolbar** | Capture · Note · End · dock L/M/R · minimize |
| **Ctrl+M / Cmd+M** | Capture snapshot (no note) |
| **Ctrl+Shift+M / Cmd+Shift+M** | Capture with note (`action:` / `assert:` / `data:` prefixes welcome) |
| **Ctrl+Q / Cmd+Q** | End session |

Never Ctrl+K. No auto-capture on navigation unless `--auto` is on. Toast: Saved snapshot #N. `data-snapshot-tool` is excluded from YAML.

## Auto capture (you browse, it captures)

```
npm run capture -- https://example.com --auto
```

Browse normally; each new page is saved once it settles, and a toast confirms it. Press Ctrl+Q to end.

- Each URL is saved once per session. In-page anchors (`#section`) do not count as new pages; client-side routes do.
- A changed state on the same URL (open accordion, filled form, second tab) is not detected. Press Ctrl+M for those.
- Only the start URL's host is saved, so SSO and third-party pages you pass through are not. Ctrl+M still works there.
- Stay on a page until the toast appears. Leaving sooner means it is not saved.
- `auto=true` in `capture.config.properties` makes it the default.

## Batch capture (URL list)

For many pages that need no interaction, skip the toolbar and capture a list unattended:

```
npm run capture -- --urls-file=urls.txt
```

`urls.txt` has one URL per line; blank lines and `#` comments are skipped. Batch runs headless (add `--headed` to watch) and writes a normal session folder, `pageSnapshots/session-batch-<ts>/`: one YAML per URL, `flow.md`, prompts and the `lean/` pack, plus `batch-report.md` listing what was captured and what failed. A URL that fails to load or answers 4xx/5xx is recorded and the run continues; the exit code is 1 if any URL failed. No diffs or action recordings are written, since consecutive pages are unrelated.

Batch captures each page as it loads. For states behind a click (open accordion, second tab), use a manual session or `ScriptedSession`. `--load-storage=` works for signed-in pages; `--load-cookies=` is manual mode only.

## Attach to Chrome

Pass `--connect=` or `--cdp=` with a Chrome DevTools debugging-port URL (for example `http://127.0.0.1:9222`). Start Chrome with a remote-debugging port, then attach. The start URL is optional if a tab is already open.

## Framework-agnostic locators

YAML `by` values: `testid | role | placeholder | label | alt | text | title | id | name | linkText | css | xpath`.

### How locators are chosen (Playwright's own rules)

Every candidate is verified in the live DOM (exactly one **visible** match) and ranked the way
Playwright's codegen ranks them ([locator guide](https://playwright.dev/docs/locators), [best practices](https://playwright.dev/docs/best-practices)):

| rank | strategy | emitted as |
|---|---|---|
| 1 | test id (`data-testid`, `data-test`, …) | `getByTestId('x')` |
| 2 | role + accessible name | `getByRole('button', { name: 'Save', exact: true })` |
| 3 | placeholder / label / alt / text / title | `getByPlaceholder` `getByLabel` `getByAltText` `getByText` `getByTitle` (all `exact: true`) |
| 4 | stable `id` / `name` | `locator('#id')` `locator('input[name="q"]')` |
| 5 | structural css, xpath | last resort, flagged in the pack |

Also applied:

- **Strict mode** - a locator that matches several elements is never "fixed" with `.first()` / `.nth()`. The element is
  **scoped** to the nearest ancestor with its own unique locator, or to a repeated container narrowed by its distinguishing
  text: `getByRole('listitem').filter({ hasText: 'Sauce Labs Backpack' }).getByRole('button', { name: 'Add to cart' })`.
  Headings, links and labels are preferred as the distinguishing text; prices and dates are avoided.
- **Accessible name** computed per the accname spec (aria-label/labelledby, `<label>`, button text, `input[type=submit]` value,
  `alt`, `title`). An input with no label gets no role locator - Playwright would not match it either - and the role
  rows are re-checked with Playwright itself after capture.
- **Generated ids rejected** - per-render ids (`:r3:`, `ember123`, `mat-input-7`, uuids) and record-id test ids
  (`product-01M5…`, `row-4812`) are never used as locators or scopes, so the page objects survive a reload.
- **Iframes** - elements inside frames carry `frame=…` and are emitted as `page.frameLocator('#f').getByRole(...)`.
- **Visible only** - a hidden copy (inactive wizard step, closed menu) never counts as a match.

`--framework=` swaps PROMPT.md, Reading-Snapshots.md, and footer hints only. `--style=` and `--waits=` copy into the prompt.

## Options

Flags beat `capture.config.properties`. Lean defaults: `--no-urls`, no hints, `maxTableRows=3`. Run `npm run capture -- --help` for the full list. Also: `--goal=` `--output=` `--flat` `--full` `--lean` `--hints` `--urls` plus cookie/storage, timezone, toolbar, headless.

## Output

`pageSnapshots/session-<ts>/` with `flow.md`, `01_<host_path>.yaml`, `NN_diff.md`, `PROMPT.md`, `Reading-Snapshots.md`.

## LLM workflow

1. Walk the app. Press Ctrl+M on each UI state you care about.
2. Hand the session folder to the agent: read PROMPT.md, Reading-Snapshots.md, flow.md, YAML.
3. The agent should emit ONE complete runnable test covering every flow.md step. Do not invent elements. Native select: one snapshot (`options:`). Custom dropdown: closed then open.

Cookie/storage files are secrets. No screenshots. Not ariaSnapshot().

## Token-lean pack (compact + retrieval)

At session end PageSnap also writes `lean/`: compact snapshots, a chunk index and `lean/PACK.md`.
Coding agents (Copilot agent mode, Claude Code) then fetch only the UI each step needs instead of every YAML.

```
npm run pack -- build    latest                     # rebuild lean/ (also runs automatically at Ctrl+Q; --no-pack to skip)
npm run pack -- query    latest "add the Fleece Jacket to the cart" [--step=2] [--diff] [--k=4]
npm run pack -- pom      latest --out=tests/pages   # page objects from verified locators, no LLM
npm run pack -- validate latest tests/cart.spec.ts  # exit 1 if a locator is not in any snapshot
npm run pack -- heal     latest tests/cart.spec.ts [--log=pw-output.txt] [--write]
npm run pack -- verify   latest [--vars=vars.json]   # live drift check by replaying the flow; exit 1 on drift
npm run pack -- bench    latest [--md]               # tokens per approach for the whole flow
npm run pack -- stats    latest
npm run mcp                                          # same tools as an MCP server (stdio)
```

`latest` is the newest `pageSnapshots/session-*`; any session folder path works too.

What it does:

- **Compact**: one line per node, one inline locator (implied when it equals role + name), no stability/score noise,
  structural `nth-child` css dropped from non-actionable wrappers, nameless wrappers flattened,
  repeated same-shape siblings (product cards, rows) collapsed to two examples + a name list.
- **Chunk**: split by UI region with a breadcrumb; collapsed items stay retrievable as their own small chunks;
  identical chunks across steps (header, footer) are stored once.
- **Query**: hybrid ranking = BM25 keywords + vector cosine + exact accessible-name bonus, with a small UI synonym
  table (sign in/login, basket/cart, ...). Returns the page outline plus the top chunks. A weak match falls back to the
  whole compact page instead of guessing.
- **Diff** (`--diff` with `--step`): regions unchanged since the previous step on the same page become a one-line
  reference; regions that changed are added even when they rank lower, since that is usually what the step asserts.
- **All locators kept**: the YAML still shows one locator per control, but every verified unique locator is written
  to `NN_<host>.locators.json`. `validate`, `heal` and `verify` accept any of them, so `#checkout` validates even when
  the YAML shows `testid=checkout`.
- **Page objects** (`pom`): one class per URL path plus a `BasePage` for controls on 2+ pages, every getter backed by a
  verified locator, and `PAGES.md` (member map) for the agent. The agent writes only the flow.
- **Validate**: checks every `getByTestId / getByRole / getByLabel / getByPlaceholder / getByText / locator()` in a spec
  against the snapshots. No LLM tokens. Reports ok / missing / ambiguous / unverified.
- **Heal**: for missing / ambiguous locators, or ones a Playwright run reported (`--log`), ranks the closest captured
  controls (word overlap weighted by rarity, plus character bigrams for respellings like `user_name` -> `username`).
  `--write` replaces a call only when the winner is clear (confidence >= 0.75 and 0.15 ahead of the runner-up).
- **Verify** (drift check): capture records the clicks, typing and selections between snapshots
  (`NN_<host>.actions.json`). `verify` replays that flow in one headless browser and, at each step, counts matches
  for every recorded locator in the state the step was captured in: signed in, cart filled, wizard step 3, search
  results. ok / gone / ambiguous, and where the replay stopped if an action no longer works.
  - Passwords are never recorded. A typed password matching a declared secret becomes `{{secret:password}}`
    (supplied at verify time with `--vars=file.json` or `PAGESNAP_VAR_PASSWORD`); a deliberately wrong one becomes
    `{{wrong-secret}}` and replays as some other wrong value.
  - Data that must be unique per run (sign-up username) is declared fresh: `snap.vars({ username: { value, fresh:
    "ps{ts}" } })`, or edit `replay.json` after a manual capture.
  - Selects fall back from the recorded value to the label, then the position (ids that differ per run).
  - Replay types like a person: it leaves each field after typing (blur validation) and retypes when a late
    prefill overwrote the value.
  - `--by-url` opens each captured URL instead (also used when a session has no recording); steps in another state
    are then reported as such, not as drift.
- **Site chrome**: top-level blocks repeated on at least half the pages (nav, header, footer) are written once to
  `lean/CHROME.txt`, chunked separately and ranked lower, so per-step answers carry the page content, not the menu.
- **Capture fidelity** (found on live apps): role locators are re-checked with Playwright's own `getByRole` right
  after capture and replaced by the next verified locator when they do not resolve to exactly one element; any
  element with a test id gets locators whatever its role (a cart-total `<td>`); visible free text that no named
  element carries (an order confirmation) is captured as `text "..."`; table footers (totals) are kept.
- **Scripted capture**: `ScriptedSession` (`src/scripted.ts`) captures from your own Playwright code, same output as
  Ctrl+M, for CI smoke runs or regenerating fixtures.

### Measured: `npm run pack -- bench <session>` (~4 chars/token, whole flow)

| Approach | Sauce Demo fixture (4 steps) | Parabank, live (13 steps) | Toolshop Angular SPA, live (13 steps) |
|---|---|---|---|
| raw YAML | 7,910 | 17,543 | 46,318 |
| compact lean | 916 (-88%) | 2,580 (-85%) | 8,292 (-82%) |
| query per step | 1,341 (-83%) | 3,570 (-80%) | 5,201 (-89%) |
| query --diff per step | 1,150 (-85%) | 3,696 (-79%) | 5,954 (-87%) |
| PAGES.md once + query --diff | 1,783 (-77%) | 4,749 (-73%) | 7,141 (-85%) |
| Playwright ariaSnapshot, one per step (MCP-style floor) | 1,600 (-80%) | 8,532 (-51%) | 12,815 (-72%) |

On the two live apps the per-step queries are 40-60% of the ariaSnapshot floor and carry verified ids/test ids that
ariaSnapshot does not. A live MCP browser re-sends a snapshot after most actions, so its real total is above that
floor. `--diff` helps when steps stay on one page (Sauce Demo) and is neutral or slightly worse when every step
changes the main content. These are estimates, not billed tokens; run `bench` on your own app before quoting numbers.

Live examples, each with scripted capture, generated page objects, a UI + REST API E2E spec, validate, verify, heal:

- [examples/parabank](examples/parabank) - server-rendered bank: register, accounts, transfer, bill pay (6 tests)
- [examples/toolshop](examples/toolshop) - Angular SPA store: search, sort, cart, checkout, invoice (5 tests)

Embedders: `hash` (default) is offline, dependency-free feature hashing. `--embedder=minilm` uses all-MiniLM-L6-v2
through the optional `@huggingface/transformers` package (`npm i -D @huggingface/transformers`, ~23 MB model download on
first use). The MiniLM path is optional and has not been exercised in CI yet.

### Ready-made prompts

Every build writes two prompts into the session, with paths and spec name filled in:

- `lean/AUTOMATE_PROMPT.md` - query each flow step, write one Playwright spec, validate, run, fix (max 3 tries)
- `lean/TESTCASES_PROMPT.md` - manual test cases table (happy, negative, edge) from the captured screens only

Print one to paste into Copilot agent mode or Claude Code:

```
npm run pack -- prompt latest --name=checkout-flow        # automate
npm run pack -- prompt latest --cases                     # manual test cases
```

Or install them once as slash commands in your test repo:

```
npm run pack -- install-prompts /path/to/your/test-repo
```

| Tool | Command |
|---|---|
| Copilot (VS Code, agent mode) | `/pagesnap-automate`, `/pagesnap-testcases` (asks for the session folder and spec name) |
| Claude Code | `/pagesnap-automate <session-folder> <spec-name>`, `/pagesnap-testcases <session-folder> <name>` |

The prompts call this tool with `npm --prefix <this repo> run -s pack -- ...`, so they work from any test repo.
`install-prompts` also writes `.vscode/mcp.json` (if absent) so Copilot agent mode gets the `pagesnap_*` tools.

### MCP server

`npm run mcp` serves `pagesnap_overview`, `pagesnap_query`, `pagesnap_pom`, `pagesnap_validate`, `pagesnap_heal`,
`pagesnap_verify` and `pagesnap_build` over stdio (no extra dependencies). Relative paths resolve against
`PAGESNAP_CWD` (your test repo).

```
claude mcp add pagesnap -e PAGESNAP_CWD="$PWD" -- npm --prefix /path/to/pagesnap-playwright run -s mcp
```

### Browser for verify / live tests

Installed Google Chrome by default. `PS_CHROMIUM=/path/to/chrome` uses that executable; `PS_BROWSER=bundled` uses
Playwright's own Chromium (CI). `test/live.test.ts` runs only when one of those is set.

## Sibling

Selenium / Java capture: https://github.com/fredoz0999/pagesnap-selenium


