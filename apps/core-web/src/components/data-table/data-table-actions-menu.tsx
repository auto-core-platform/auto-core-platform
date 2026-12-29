import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// Dialogs and popovers opened from an entry are portaled: working in them does not leave the menu.
const PORTALED = '[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]'

function isOutside(root: HTMLElement | null, target: EventTarget | null) {
  if (!(target instanceof Element) || !root || root.contains(target)) return false
  return !target.closest(PORTALED) && !document.querySelector('[role="dialog"], [role="alertdialog"]')
}

/**
 * The "…" menu of a list toolbar. Its entries stay mounted while it is closed, so their Strg+K actions and
 * dialogs keep working.
 */
export function DataTableActionsMenu({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelId = useId()

  useEffect(() => {
    const root = rootRef.current
    if (!open || !root) return
    const onOutside = (target: EventTarget | null) => {
      if (isOutside(root, target)) setOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => onOutside(event.target)
    const onFocusOut = (event: FocusEvent) => onOutside(event.relatedTarget)
    const onKeyDown = (event: KeyboardEvent) => {
      // A nested menu or dialog handles its own Escape first; it is portaled, so it never reaches this element.
      if (event.key !== 'Escape' || event.defaultPrevented) return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    root.addEventListener('focusout', onFocusOut)
    root.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      root.removeEventListener('focusout', onFocusOut)
      root.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        size="icon"
        className="size-11 md:size-8"
        aria-label={t('peek.moreActions')}
        aria-expanded={open}
        aria-controls={panelId}
        data-action-exempt="ui-state"
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>
      <div
        id={panelId}
        role="group"
        aria-label={t('peek.moreActions')}
        className={cn(
          'absolute right-0 top-full z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-md border bg-popover p-2 text-popover-foreground shadow-md',
          '[&>*]:w-full [&_button]:w-full [&_button]:justify-start [&_span.inline-flex]:w-full',
          open ? 'flex' : 'hidden',
        )}
      >
        {children}
      </div>
    </div>
  )
}
