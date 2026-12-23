// @vitest-environment node
import path from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const webRoot = path.resolve(import.meta.dirname, '..')
const eslint = new ESLint({ cwd: webRoot, overrideConfigFile: path.join(webRoot, 'eslint-e2e-flake.config.js') })

const GEOMETRY = 'e2e-flake/no-one-off-geometry'
const CAPTURE = 'e2e-flake/no-one-off-capture'

async function rulesFor(code: string, file = 'e2e/example.spec.ts') {
  const [result] = await eslint.lintText(code, { filePath: path.join(webRoot, file) })
  expect(result.messages.filter((message) => message.fatal)).toEqual([])
  return result.messages.map((message) => message.ruleId)
}

const BRANCH = 'e2e-flake/no-one-off-branch'
const STRICT_TEST = 'e2e-flake/strict-test-import'

const inTest = (body: string) => `test('example', async ({ page }) => {\n${body}\n})`

describe(GEOMETRY, () => {
  it.each([
    ['the flaky check fixed in #3528', `expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)`],
    ['a box in a variable', `const box = await x.boundingBox(); expect(box!.height).toBe(44)`],
    ['a value derived from a box', `const box = (await x.boundingBox())!; const end = box.x + box.width; expect(end).toBeLessThan(375)`],
    ['a destructured box', `const { width } = (await x.boundingBox())!; expect(width).toBe(375)`],
    ['two boxes read together', `const [a, b] = await Promise.all([x.boundingBox(), y.boundingBox()]); expect(a!.y).toBe(b!.y)`],
  ])('reports %s', async (_name, body) => {
    expect(await rulesFor(inTest(body))).toEqual([GEOMETRY])
  })

  it('reports several checks of one read once', async () => {
    const body = `const box = await x.boundingBox(); expect(box!.x).toBe(0); expect(box!.width).toBe(375)`
    expect(await rulesFor(inTest(body))).toEqual([GEOMETRY])
  })

  it.each([
    ['expect.poll', `await expect.poll(async () => (await x.boundingBox())?.height).toBe(44)`],
    ['toPass', `await expect(async () => { const box = await x.boundingBox(); expect(box!.height).toBe(44) }).toPass()`],
    ['a null check', `const box = await x.boundingBox(); expect(box).not.toBeNull(); await page.mouse.move(box!.x, box!.y)`],
    ['other values', `const height = 44; expect(height).toBe(44)`],
  ])('accepts %s', async (_name, body) => {
    expect(await rulesFor(inTest(body))).toEqual([])
  })
})

describe(CAPTURE, () => {
  // Shortened from workshop-estimate-autosign.spec.ts before #3521: the handler sits two helper calls away.
  const autosign = (check: string) => `
    async function mockOrderPage(page: Page, state: MockState) {
      const route = (path: string, handler: Handler) => page.route(path, handler)
      await route('/requests', async (r) => {
        state.created.push(r.request().postDataJSON())
        await r.fulfill({})
      })
    }
    async function openCard(page: Page, state: MockState) {
      await mockOrderPage(page, state)
      return page.getByTestId('estimate-signature')
    }
    test('sends to the tablet', async ({ page }) => {
      const state = newState()
      const section = await openCard(page, state)
      await expect(section).toBeVisible()
      await dialog.getByRole('button', { name: 'send' }).click()
      ${check}
    })`

  // Shortened from mechanic-search.spec.ts before #3528: the checks on the search field say nothing about the request.
  const mechanicSearch = (check: string) => `
    test('type-ahead', async ({ page }, testInfo) => {
      const queries: string[] = []
      await page.route('/api/search/stream', (route) => {
        queries.push(route.request().postDataJSON().q)
        return route.fulfill({ status: 200 })
      })
      await test.step('type', async () => {
        await page.keyboard.type('Bremse')
        const input = page.getByPlaceholder('Aufgaben')
        await expect(input).toBeVisible({ timeout: 15_000 })
        await expect(input).toHaveValue('Bremse')
        await expect(input).toBeFocused()
        await testInfo.attach('shot', { body: await page.screenshot() })
      })
      ${check}
    })`

  it('reports the flaky checks fixed in #3521 and #3528, and accepts their fixes', async () => {
    expect(await rulesFor(autosign(`expect(state.created).toEqual([{ channel: 'TABLET' }])`))).toEqual([CAPTURE])
    expect(await rulesFor(autosign(`await expect.poll(() => state.created).toEqual([{ channel: 'TABLET' }])`))).toEqual([])
    expect(await rulesFor(mechanicSearch(`expect(queries).toContain('Bremse')`))).toEqual([CAPTURE])
    expect(await rulesFor(mechanicSearch(`await expect.poll(() => queries).toContain('Bremse')`))).toEqual([])
  })

  const captured = `let posted: unknown = null
    const posts: unknown[] = []
    await page.route('/api', (route) => { posted = route.request().postDataJSON(); posts.push(posted) })`

  it.each([
    ['a captured variable', `${captured}; await save.click(); expect(posted).toEqual({ a: 1 })`],
    ['a value computed from the captures', `${captured}; await save.click(); expect(posts.map((post) => post.id)).toEqual([1])`],
    ['a page listener', `const urls: string[] = []; page.on('request', (r) => urls.push(r.url())); await save.click(); expect(urls).toContain('/a')`],
    ['a named handler', `const seen = new Set(); const handler = (r) => { seen.add(r) }; page.on('request', handler); await save.click(); expect(seen.size).toBe(1)`],
    ['a second action after the poll', `${captured}; await save.click(); await expect.poll(() => posts).toHaveLength(1); await save.click(); expect(posts).toHaveLength(2)`],
    ['a second action after the network wait', `${captured}; const done = page.waitForResponse('/api'); await save.click(); await done; await save.click(); expect(posts).toHaveLength(2)`],
    ['an attribute of the element just used', `${captured}; await save.click(); await expect(save).toHaveAttribute('aria-pressed', 'true'); expect(posts).toHaveLength(1)`],
    ['a check after a wait that belongs to an earlier action', `${captured}; await expect(dialog).toBeVisible(); await save.click(); expect(posts).toHaveLength(1)`],
  ])('reports %s', async (_name, body) => {
    expect(await rulesFor(inTest(body))).toEqual([CAPTURE])
  })

  it('follows a helper that returns what its handler collects', async () => {
    const helper = `async function mockApi(page) { const sent = []; await page.route('/api', (r) => { sent.push(r) }); return { sent } }`
    const check = (binding: string, value: string) =>
      rulesFor(`${helper}\n${inTest(`const ${binding} = await mockApi(page); await save.click(); expect(${value}).toHaveLength(1)`)}`)
    expect(await check('api', 'api.sent')).toEqual([CAPTURE])
    expect(await check('{ sent }', 'sent')).toEqual([CAPTURE])
    expect(await check('api', 'api.other')).toEqual([])
  })

  it.each([
    ['no errors at the end', `const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message)); await save.click(); expect(errors).toEqual([])`],
    ['nothing sent', `${captured}; await save.click(); expect(posts).toHaveLength(0); expect(posted).toBeNull()`],
    ['nothing else sent', `${captured}; await save.click(); expect(posts.every((post) => post.ok)).toBe(true)`],
    ['a visible outcome first', `${captured}; await save.click(); await expect(toast).toBeVisible(); expect(posts).toHaveLength(1)`],
    ['a network wait first', `${captured}; const done = page.waitForResponse('/api'); await save.click(); await done; expect(posts).toHaveLength(1)`],
    ['a network wait around the action', `${captured}; await Promise.all([page.waitForResponse('/api'), save.click()]); expect(posts).toHaveLength(1)`],
    ['an attribute of another element first', `${captured}; await save.click(); await expect(toast).toHaveCSS('opacity', '1'); expect(posts).toHaveLength(1)`],
    ['a poll of the same value first', `${captured}; await save.click(); await expect.poll(() => posts.length).toBe(1); expect(posts[0]).toEqual({ a: 1 })`],
    ['a retry block', `${captured}; await save.click(); await expect(async () => { expect(posts).toHaveLength(1) }).toPass()`],
    ['a check inside the handler', `const seen = []; await page.route('/api', (r) => { seen.push(r); expect(seen).toHaveLength(1) })`],
    ['data the test fills itself', `const names: string[] = []; names.push(await x.innerText()); await save.click(); expect(names).toEqual(['a'])`],
  ])('accepts %s', async (_name, body) => {
    expect(await rulesFor(inTest(body))).toEqual([])
  })
})

it('turns on the four plugin rules', async () => {
  const body = `
    await page.waitForTimeout(500)
    await page.waitForLoadState('networkidle')
    expect(page.getByText('a')).toBeVisible()
    expect(await page.getByText('a').isVisible()).toBe(true)`
  expect((await rulesFor(inTest(body))).sort()).toEqual([
    'playwright/missing-playwright-await',
    'playwright/no-networkidle',
    'playwright/no-wait-for-timeout',
    'playwright/prefer-web-first-assertions',
  ])
})

describe(BRANCH, () => {
  // Shortened from hr-employee-account.spec.ts before #3627: the list is still loading, so a desktop takes the phone branch.
  const rowMenu = (open: string, imports = '') => `${imports}
    async function openRowMenu(page: Page, name: string) {
      const row = page.getByRole('row').filter({ hasText: name })
      if (await row.count()) {
        await row.click({ button: 'right' })
        return
      }
      await page.getByRole('listitem').filter({ hasText: name }).click()
    }
    test('deactivates', async ({ page }) => {
      ${open}
      await openRowMenu(page, 'Huber')
    })`
  const OPEN = `await page.goto('/hr/employees')`

  it.each([
    ['the helper fixed in #3627', rowMenu(OPEN)],
    ['a load state before it, which says nothing about the list', rowMenu(`${OPEN}; await page.waitForLoadState('domcontentloaded')`)],
    ['a mock helper before it', rowMenu(`${OPEN}; await mockSites(page)`, `import { mockSites } from './utils/sites'`)],
    ['a helper of the file that opens the page last', rowMenu('await openList(page)') + `\nasync function openList(page: Page) { ${OPEN} }`],
    ['a choice between two locators', inTest(`await open.click(); const field = (await a.count()) > 0 ? a : b; await field.fill('x')`)],
    ['a second click when the first one did not open it', inTest(`await page.keyboard.press('Escape'); if (!(await dialog.isVisible())) await open.click()`)],
  ])('reports %s', async (_name, code) => {
    expect(await rulesFor(code)).toEqual([BRANCH])
  })

  it.each([
    ['a caller that waited for the list', rowMenu(`${OPEN}; await expect(page.getByText('Huber').first()).toBeVisible()`)],
    ['a helper of the file that waits last', rowMenu('await openList(page)') + `\nasync function openList(page: Page) { ${OPEN}; await expect(page.getByRole('list')).toBeVisible() }`],
    ['an imported helper that may wait', rowMenu(`await openList(page)`, `import { openList } from './helpers/list'`)],
    ['a wait for the response', inTest(`await open.click(); await page.waitForResponse('/x'); if (await row.count()) await row.click()`)],
    ['a wait for either result', inTest(`${OPEN}; await expect(row.or(card).first()).toBeVisible(); if (await row.count()) await row.click(); else await card.click()`)],
    ['a retry', inTest(`${OPEN}; await expect(async () => { if (await next.isVisible()) await next.click(); await expect(cell).toBeVisible() }).toPass()`)],
    ['leaving a loop', inTest(`await next.click(); for (;;) { if (!(await next.isVisible())) break; await next.click() }`)],
    ['measuring only visible buttons', inTest(`await open.click(); if (await button.isVisible()) checked += 1`)],
    ['the viewport width', inTest(`${OPEN}; if (width < 768) await card.click(); else await row.click()`)],
  ])('accepts %s', async (_name, code) => {
    expect(await rulesFor(code)).toEqual([])
  })
})

describe(STRICT_TEST, () => {
  it.each([
    ['the named import', `import { expect, test, type Page } from '@playwright/test'`],
    ['a renamed import', `import { test as base } from '@playwright/test'`],
    ['a namespace import', `import * as playwright from '@playwright/test'`],
    ['a passed on test', `export { test, expect } from '@playwright/test'`],
    ['a passed on module', `export * from '@playwright/test'`],
    ['two imports, once', `import { test } from '@playwright/test'; import playwright from 'playwright/test'`],
  ])('reports %s', async (_name, code) => {
    expect(await rulesFor(code)).toEqual([STRICT_TEST])
  })

  it.each([
    ['the strict test', `import { expect, test, type Page } from './fixtures/test'`],
    ['types', `import type { Page } from '@playwright/test'; import { type test } from '@playwright/test'`],
    ['passed on types', `export type { Page } from '@playwright/test'; export { expect } from '@playwright/test'`],
    ['other values', `import { devices, expect } from '@playwright/test'`],
  ])('accepts %s', async (_name, code) => {
    expect(await rulesFor(code)).toEqual([])
  })

  it.each(['e2e/utils/helper.ts', 'e2e/a.test.ts'])('applies to %s', async (file) => {
    expect(await rulesFor(`export { test } from '@playwright/test'`, file)).toEqual([STRICT_TEST])
  })

  it.each(['e2e/fixtures/test.ts', 'e2e/visual/a.visual.spec.ts', 'e2e/perf/a.perf.spec.ts'])('does not apply to %s', async (file) => {
    expect(await rulesFor(`import { test } from '@playwright/test'`, file)).toEqual([])
  })

  it('reports only the module name, so that an older spec can change its import list', async () => {
    const code = `import { expect, test } from '@playwright/test'`
    const [result] = await eslint.lintText(code, { filePath: path.join(webRoot, 'e2e/example.spec.ts') })
    const [{ column, endColumn }] = result.messages
    expect(code.slice(column - 1, endColumn! - 1)).toBe(`'@playwright/test'`)
  })
})
