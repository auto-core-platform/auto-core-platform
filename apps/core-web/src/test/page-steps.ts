import { fireEvent, screen, within } from '@testing-library/react'

const byId = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-action-id="${id}"]`)

/**
 * The control of a step of a record page by its action id, wherever it stands: the main button, a button of the title
 * line or an entry of a menu (`RecordPagePOM` does the same in the browser). A menu that holds it stays open.
 */
export async function findPageStep(id: string): Promise<HTMLElement | null> {
  const places = [screen.getByTestId('record-page-header'), screen.queryByTestId('document-totals')]
  const onPage = places.map((place) => place && byId(place, id)).find(Boolean)
  if (onPage) return onPage
  const triggers = screen.getByTestId('record-page-header').querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]')
  for (const trigger of triggers) {
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    const menu = await screen.findByRole('menu')
    const entry = byId(menu, id)
    if (entry) return entry
    fireEvent.keyDown(within(menu).getAllByRole('menuitem')[0] ?? menu, { key: 'Escape' })
  }
  return null
}

/** Runs the step; from a menu it runs once the menu has closed, so wait for its effect. */
export async function runPageStep(id: string) {
  const step = await findPageStep(id)
  if (!step) throw new Error(`step "${id}" is not offered`)
  fireEvent.click(step)
}
