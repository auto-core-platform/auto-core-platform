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
  /** The header of a loaded record page. Loading and error states have none. */
  readonly header: Locator

  constructor(page: Page) {
    this.page = page
    this.header = page.getByTestId('record-page-header')
  }

  /**
   * The control of the step, to check its text or size. It stays on screen: a menu that holds it is left open, until
   * the next call or `close()`.
   */
  async step(actionId: string): Promise<Locator> {
    return (await this.locate(actionId)).control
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

  private async find(actionId: string): Promise<Found | null> {
    await this.close()
    const selector = `[data-action-id="${actionId}"]`
    const button = this.header
      .locator(selector)
      .or(this.page.getByTestId('document-totals').locator(selector))
      .filter({ visible: true })
    if ((await button.count()) > 0) return { control: button.first() }
    const triggers = this.header.locator('button[aria-haspopup="menu"]').filter({ visible: true })
    for (let index = 0; index < (await triggers.count()); index += 1) {
      const trigger = triggers.nth(index)
      await trigger.click()
      const menu = this.page.getByRole('menu')
      await expect(menu).toBeVisible()
      const control = menu.locator(selector)
      if ((await control.count()) > 0) return { control, trigger }
      await this.close()
    }
    return null
  }
}
