import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as React from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu'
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
import { Dialog, DialogContent, DialogFooter, DialogTitle, DialogTrigger } from './dialog'
import { Sheet, SheetContent, SheetTitle } from './sheet'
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

describe('SheetContent initial focus (AUT-2519)', () => {
  it('focuses the first input, not the close button, and keeps typed text', () => {
    render(
      <Sheet open>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Plan</SheetTitle>
          <input aria-label="Search" />
        </SheetContent>
      </Sheet>,
    )

    const search = screen.getByLabelText('Search')
    expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: 'W-QA' } })
    expect(search).toHaveValue('W-QA')
  })

  it('focuses a select trigger that comes before the first input', () => {
    render(
      <Sheet open>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Plan</SheetTitle>
          <Select>
            <SelectTrigger aria-label="Bay"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="a">A</SelectItem></SelectContent>
          </Select>
          <input aria-label="Notes" />
        </SheetContent>
      </Sheet>,
    )

    expect(screen.getByRole('combobox', { name: 'Bay' })).toHaveFocus()
  })

  it('renders the close button after the content so it is last in tab order', () => {
    render(
      <Sheet open>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Plan</SheetTitle>
          <input aria-label="Search" />
        </SheetContent>
      </Sheet>,
    )

    const order = tabbableElements(screen.getByRole('dialog'))
    expect(order[order.length - 1]).toHaveClass('sheet-close')
    expect(order[0]).toBe(screen.getByLabelText('Search'))
  })
})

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

describe('Focus return on close (AUT-2614)', () => {
  function StateDialog({ kind }: { kind: 'dialog' | 'sheet' | 'alert' }) {
    const [open, setOpen] = React.useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Opener</button>
        {kind === 'dialog' && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Title</DialogTitle>
              <input aria-label="First" />
            </DialogContent>
          </Dialog>
        )}
        {kind === 'sheet' && (
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent aria-describedby={undefined}>
              <SheetTitle>Title</SheetTitle>
              <input aria-label="First" />
            </SheetContent>
          </Sheet>
        )}
        {kind === 'alert' && (
          <AlertDialog open={open} onOpenChange={setOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Title</AlertDialogTitle>
                <AlertDialogDescription>Sure?</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction>OK</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </>
    )
  }

  it.each(['dialog', 'sheet', 'alert'] as const)('returns focus to the opener of a state-opened %s on Escape', async (kind) => {
    render(<StateDialog kind={kind} />)
    const opener = screen.getByText('Opener')
    opener.focus()
    fireEvent.click(opener)
    await screen.findByRole(kind === 'alert' ? 'alertdialog' : 'dialog')

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await act(async () => {})

    await waitFor(() => expect(opener).toHaveFocus())
    expect(document.body).not.toHaveFocus()
  })

  it('keeps the trigger behaviour for a real DialogTrigger', async () => {
    render(
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Title</DialogTitle>
          <input aria-label="First" />
        </DialogContent>
      </Dialog>,
    )
    const trigger = screen.getByText('Open')
    trigger.focus()
    fireEvent.click(trigger)
    expect(await screen.findByLabelText('First')).toHaveFocus()

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await act(async () => {})

    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('survives an opener that vanished with a DropdownMenu item and keeps focus on a live element', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => errors.mockRestore())
    function MenuOpenedDialog() {
      const [open, setOpen] = React.useState(false)
      const [itemAvailable, setItemAvailable] = React.useState(true)
      return (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
            <DropdownMenuContent>
              {itemAvailable && (
                <DropdownMenuItem
                  onSelect={() => {
                    setOpen(true)
                    setItemAvailable(false)
                  }}
                >
                  Edit
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Title</DialogTitle>
              <input aria-label="First" />
            </DialogContent>
          </Dialog>
        </>
      )
    }
    render(<MenuOpenedDialog />)
    const trigger = screen.getByText('Actions')
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter' })
    const item = await screen.findByText('Edit')
    item.focus()
    fireEvent.keyDown(item, { key: 'Enter' })
    expect(await screen.findByLabelText('First')).toHaveFocus()

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(item.isConnected).toBe(false)
    expect(document.activeElement?.isConnected).toBe(true)
    expect(document.activeElement).not.toBe(item)
    expect(errors).not.toHaveBeenCalled()
  })

  it('leaves the initial focus on the first field', async () => {
    render(<StateDialog kind="dialog" />)
    const opener = screen.getByText('Opener')
    opener.focus()
    fireEvent.click(opener)
    expect(await screen.findByLabelText('First')).toHaveFocus()
  })
})

describe('Alert dialog over a closing overlay', () => {
  function Question() {
    return (
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Finish</AlertDialogTitle>
          <AlertDialogDescription>Say why.</AlertDialogDescription>
        </AlertDialogHeader>
        <input aria-label="Reason" data-dialog-autofocus />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    )
  }

  it('focuses the marked field, not "Cancel"', async () => {
    render(
      <AlertDialog open>
        <Question />
      </AlertDialog>,
    )
    await waitFor(() => expect(screen.getByLabelText('Reason')).toHaveFocus())
  })

  it('keeps the focus when the sheet that asked closes behind it', async () => {
    function StatusSheet() {
      const [sheet, setSheet] = React.useState(false)
      const [asked, setAsked] = React.useState(false)
      return (
        <>
          <button type="button" onClick={() => setSheet(true)}>
            Status
          </button>
          <Sheet open={sheet} onOpenChange={setSheet}>
            <SheetContent aria-describedby={undefined}>
              <SheetTitle>Choose</SheetTitle>
              <button type="button" onClick={() => setAsked(true)}>
                Done
              </button>
            </SheetContent>
          </Sheet>
          <AlertDialog open={asked} onOpenChange={setAsked}>
            <Question />
          </AlertDialog>
          {/* The sheet closes a moment after the question is there. */}
          <SheetCloser when={asked && sheet} close={() => setSheet(false)} />
        </>
      )
    }
    function SheetCloser({ when, close }: { when: boolean; close: () => void }) {
      React.useEffect(() => {
        if (when) close()
      }, [when, close])
      return null
    }

    render(<StatusSheet />)
    const opener = screen.getByText('Status')
    opener.focus()
    fireEvent.click(opener)
    // jsdom hands the focus back to the question at once, a browser does not: so the call itself must not happen.
    const openerFocused = vi.spyOn(opener, 'focus')
    fireEvent.click(await screen.findByText('Done'))
    await waitFor(() => expect(screen.queryByText('Choose')).toBeNull())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(openerFocused).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Reason')).toHaveFocus()
  })
})
