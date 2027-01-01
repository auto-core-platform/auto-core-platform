import { expect, type Locator, type Page } from '@playwright/test'

/** A step on screen; `trigger` is the button of the menu that holds it. */
type Found = { control: Locator; trigger?: Locator }

/**
 * The steps of a record page (order, invoice, customer …), found by their `data-action-id` and not by their place or
 * label: main button in the header or in the bar at the end, status, documents, new and "⋯" menu. A step that moves
 * between those places needs no change in a spec.
 */
export class RecordPagePOM {
  private readonly page: Page
  /** Customer, vehicle, dates … below the title. */
  readonly facts: Locator
  /** The header of a loaded record page. Loading and error states have none. */
  readonly header: Locator
  /** The way back to the list. On a phone it is the only one: the breadcrumb is hidden there. */
  readonly back: Locator
  /** The one button that comes next, in the header or in the bar at the end. */
  readonly mainAction: Locator

  constructor(page: Page) {
    this.page = page
    this.header = page.getByTestId('record-page-header')
    this.facts = page.getByTestId('document-facts')
    this.back = this.header.getByRole('link').first()
    this.mainAction = page.getByTestId('page-main-action').getByRole('button')
  }

  /** On a phone only the important facts stand there; "Mehr" opens the others. A wide screen has no such button. */
  async showAllFacts() {
    // "Ändern" has the state too, but controls no list.
    const more = this.facts.locator('button[aria-controls][aria-expanded="false"]')
    await more.click()
    await expect(more).toHaveCount(0)
  }

  /**
   * The control of the step, to check its text or size. It stays on screen: a menu that holds it is left open, until
   * the next call or `close()`.
   */
  async step(actionId: string): Promise<Locator> {
    return (await this.locate(actionId)).control
  }

  /** What stands on the page for the step: the button of its menu, or the step itself. The menu is closed again. */
  async opener(actionId: string): Promise<Locator> {
    const { control, trigger } = await this.locate(actionId)
    await this.close()
    return trigger ?? control
  }

  async run(actionId: string) {
    await (await this.step(actionId)).click()
  }

  /**
   * Opens the menu of the step with the keyboard. `opener` gets the focus back after the step: the menu button, or the
   * button of the step itself.
   */
  async openByKeyboard(actionId: string): Promise<{ control: Locator; opener: Locator }> {
    const { control, trigger } = await this.locate(actionId)
    if (!trigger) return { control, opener: control }
    await this.close()
    await trigger.focus()
    await this.page.keyboard.press('Enter')
    await expect(control).toBeVisible()
    return { control, opener: trigger }
  }

  /** Runs the step with the keyboard alone and returns where the focus belongs afterwards. */
  async runByKeyboard(actionId: string): Promise<Locator> {
    const { control, opener } = await this.openByKeyboard(actionId)
    await control.press('Enter')
    return opener
  }

  async expectOffered(actionId: string) {
    await expect(await this.step(actionId)).toBeVisible()
    await this.close()
  }

  /** Fails on a page that did not load: without its header nothing proves that the step is left out. */
  async expectNotOffered(actionId: string) {
    await expect(this.header, 'the record page is loaded').toBeVisible()
    await expect
      .poll(async () => {
        const found = await this.find(actionId)
        await this.close()
        return found === null
      }, { message: `step "${actionId}" is not offered` })
      .toBe(true)
  }

  /** Exactly these steps and no other, blocked ones included, e.g. for a role that only reads. */
  async expectOnlyOffered(actionIds: readonly string[]) {
    await expect(this.header, 'the record page is loaded').toBeVisible()
    await expect.poll(() => this.offered(), { message: 'steps of the page' }).toEqual([...actionIds].sort())
  }

  /** The step is there, cannot run and says why. */
  async expectBlocked(actionId: string, reason: string | RegExp) {
    const control = await this.step(actionId)
    await expect(control).toBeDisabled()
    // A button points to its reason line, a menu entry usually carries it as its second line.
    if (await control.getAttribute('aria-describedby')) await expect(control).toHaveAccessibleDescription(reason)
    else await expect(control).toContainText(reason)
    await this.close()
  }

  /** Closes a menu that `step` left open. */
  async close() {
    const menu = this.page.getByRole('menu')
    if ((await menu.count()) === 0) return
    await this.page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }

  private async locate(actionId: string): Promise<Found> {
    let found: Found | null = null
    await expect(async () => {
      found = await this.find(actionId)
      expect(found, `step "${actionId}" is offered`).not.toBeNull()
    }).toPass({ timeout: 10_000 })
    return found!
  }

  /** Every step on screen, one place after the other: the buttons first, then the content of each menu, left open. */
  private async *places(): AsyncGenerator<{ steps: Locator; trigger?: Locator }> {
    await this.close()
    const steps = '[data-action-id]'
    yield { steps: this.header.locator(steps).or(this.page.getByTestId('document-totals').locator(steps)).filter({ visible: true }) }
    const triggers = this.header.locator('button[aria-haspopup="menu"]').filter({ visible: true })
    for (let index = 0; index < (await triggers.count()); index += 1) {
      const trigger = triggers.nth(index)
      if (!(await this.openMenu(trigger))) {
        // The page has changed since the count, so look at all places again.
        yield* this.places()
        return
      }
      const menu = this.page.getByRole('menu')
      await expect(menu).toBeVisible()
      yield { steps: menu.locator(steps), trigger }
      await this.close()
    }
  }

  /** False when the button left the page before the click, e.g. the "⋯" of a page that was still loading. */
  private async openMenu(trigger: Locator): Promise<boolean> {
    try {
      await trigger.click({ timeout: 2_000 })
    } catch {
      if ((await trigger.count()) === 0) return false
      await trigger.click()
    }
    return true
  }

  private async find(actionId: string): Promise<Found | null> {
    for await (const { steps, trigger } of this.places()) {
      const control = steps.and(this.page.locator(`[data-action-id="${actionId}"]`))
      if ((await control.count()) > 0) return { control: trigger ? control : control.first(), trigger }
    }
    return null
  }

  private async offered(): Promise<string[]> {
    const ids: string[] = []
    for await (const { steps } of this.places()) {
      ids.push(...(await steps.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-action-id') ?? ''))))
    }
    return ids.sort()
  }
}
