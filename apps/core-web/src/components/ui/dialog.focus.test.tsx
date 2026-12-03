import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './alert-dialog'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from './dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'
import { InvoicePartSearchDialog } from '@/components/sales/InvoicePartSearchDialog'

afterEach(cleanup)

/** Tabbles every element Radix considers focusable, in DOM order, close button included. */
function tabbableElements(container: HTMLElement): HTMLElement[] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      const element = node as HTMLElement
      const isHiddenInput = element.tagName === 'INPUT' && element.getAttribute('type') === 'hidden'
      if (element.hasAttribute('disabled') || element.hasAttribute('hidden') || isHiddenInput) {
        return NodeFilter.FILTER_SKIP
      }
      return element.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    },
  })
  const nodes: HTMLElement[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as HTMLElement)
  return nodes
}

describe('DialogContent initial focus (AUT-1163)', () => {
  // Regression: the close X was the first DOM child, so Radix focused it and the first keystrokes were lost.
  it('focuses the first input when a dialog with a form opens', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New customer</DialogTitle>
          <input aria-label="Last name" />
          <input aria-label="E-Mail" />
        </DialogContent>
      </Dialog>,
    )

    expect(screen.getByLabelText('Last name')).toHaveFocus()
  })

  it('focuses the first input after a Radix select in a form', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New customer</DialogTitle>
          <form>
            <Select defaultValue="private">
              <SelectTrigger aria-label="Customer type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="private">Private</SelectItem>
              </SelectContent>
            </Select>
            <input aria-label="First name" />
          </form>
        </DialogContent>
      </Dialog>,
    )

    expect(screen.getByLabelText('First name')).toHaveFocus()
  })

  it('focuses a field marked as the autofocus target ahead of an earlier input', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Pick a position</DialogTitle>
          <input aria-label="Filter" />
          <input aria-label="Quantity" data-dialog-autofocus />
        </DialogContent>
      </Dialog>,
    )

    expect(screen.getByLabelText('Quantity')).toHaveFocus()
  })

  it('skips a hidden or disabled input and focuses the first editable field', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New work order</DialogTitle>
          <input aria-label="Internal id" type="hidden" />
          <input aria-label="Plate" readOnly />
          <input aria-label="Locked" disabled />
          <textarea aria-label="Notes" />
        </DialogContent>
      </Dialog>,
    )

    expect(screen.getByLabelText('Notes')).toHaveFocus()
  })

  // Scenario 4: WCAG 2.4.3 — the close affordance comes after the content in the focus order.
  it('places the close button last in the focus order', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New customer</DialogTitle>
          <input aria-label="Last name" />
          <DialogFooter>
            <button type="button">Cancel</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    )

    const content = screen.getByRole('dialog')
    const tabbable = tabbableElements(content)
    const close = screen.getByRole('button', { name: 'Schließen' })

    expect(tabbable.at(-1)).toBe(close)
    expect(tabbable[0]).toBe(screen.getByLabelText('Last name'))
    expect(content.contains(document.activeElement)).toBe(true)
  })

  // The invoice and global-search pickers are CommandDialogs; cmdk sets no autoFocus of its own.
  it('focuses the search input of a CommandDialog-based picker', () => {
    render(
      <InvoicePartSearchDialog
        open
        onOpenChange={() => {}}
        search=""
        onSearchChange={() => {}}
        items={[]}
        onSelect={() => {}}
      />,
    )
    const dialog = screen.getByRole('dialog')

    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.tagName).toBe('INPUT')
    expect(dialog.querySelectorAll('input')).toHaveLength(1)
  })

  // Anti-criterion: a dialog without a text input must not land on the destructive action.
  it('focuses the cancel button of a confirm dialog, never the destructive action', () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete customer?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    )

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Delete' })).not.toHaveFocus()
  })
})
