---
name: e2e-screenshots
description: How to write Playwright screenshot attachments in apps/core-web/e2e so the PR review accepts them. Use when a UI PR touches apps/core-web/src/**/*.tsx or when you add or change testInfo.attach screenshots.
---

# Screenshots in Playwright e2e tests

The orchestrator reviewer only sees screenshots that a test attaches with `testInfo.attach(...)` and that the PR body names. Missing or unusable screenshots are the most common reason for an extra "Changes requested" round. Roughly half of the recent blocking reviews cite them.

## Rules

When a scenario needs a browser test or a screenshot, and when its component test is enough, is defined in "Browser test or component test" in `agents.md`.

1. **Screenshots only for flows across pages, layout, browser-only behaviour, and once per new screen.** New screen = a new page, dialog, drawer or tab, or a visible redesign of one: one screenshot of its normal state. Every other scenario is proven by its component test; name that test in the DoD table. Every Playwright test you add or change attaches one named screenshot of its THEN state (CI fails a WHEN/THEN test without one).
2. **Attach with a stable, descriptive name:** `<feature>-<state>-de-<width>`, for example `planner-mechanic-reassigned-de-375`. One locale and one width: 375, unless the scenario is about another width.
3. **The PR body line must match the code.** `Screenshots: Playwright attachments – name1, name2, ...` lists every attachment name of the tests you added or changed; name attachments of unchanged tests only in the DoD table. Template literals such as `` `${name}-${width}` `` are allowed, but the body must list the resulting names. `.github/scripts/ui-screenshots-check.mjs` checks this. Run its test after you change names: `node --test .github/scripts/ui-screenshots-check.test.mjs`.
4. **The screenshot must show the evidence.** `page.screenshot()` only captures the viewport. If the THEN text is below the fold, use `{ fullPage: true }`, or screenshot the container with `locator.screenshot()`, or scroll the element into view first. Assert the text in the same test, then capture.
5. **Capture after the state is reached.** Await the assertion for the THEN state, and for open menus and dialogs await them being visible, before you take the screenshot. Do not capture the same page twice under two names. Reviewers compare images and reject identical ones.
6. **Error and loading states need the visible message** (toast, inline error). Take the screenshot while it is visible, before it times out.
7. **The test must run in CI.** It must not be excluded by `testIgnore` in `apps/core-web/playwright.config.ts`, must not be `skip`ped, and must pass on the first attempt. A retry or a failing shard can leave the report without attachments.
8. **Do not commit screenshots.** They come from the Playwright report artifact of the PR head.

## Before you push

- List every `testInfo.attach` name in the touched specs and compare it with the PR body "Screenshots:" line.
- Open the images locally (`npx playwright test <spec> --project=chromium`, then the HTML report) and confirm each shows the WHEN/THEN state it is named for.
- If CI still stages `"screenshots": []`, check the merged HTML report of the PR head for your attachment names before you ask for a re-review.
- UI change that needs no screenshot: `Screenshots: n/a – component tests only, no flow across pages, layout change or new screen`.
- Backend-only or non-visual changes: use `Screenshots: n/a – <reason>`.
