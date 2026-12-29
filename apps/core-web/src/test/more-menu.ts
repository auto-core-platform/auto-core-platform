import { fireEvent, screen } from '@testing-library/react'

/** Opens a `DocumentMoreMenu` by its button; its entries are then on the page. */
export function openMoreMenu(name: string | RegExp) {
  fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'ArrowDown' })
}

/** Opens the menu and chooses an entry. The step runs once the menu has closed: wait for its effect. */
export async function chooseFromMoreMenu(name: string | RegExp, entry: string | RegExp) {
  openMoreMenu(name)
  fireEvent.click(await screen.findByRole('menuitem', { name: entry }))
}
