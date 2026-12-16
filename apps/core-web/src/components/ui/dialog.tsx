import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { motionDurationClass } from "@/lib/motion-tokens"
import { FocusReturnRoot, useFocusReturnHandler } from "@/components/ui/focus-return"

const Dialog = (props: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>) => (
  <FocusReturnRoot props={props} render={(rootProps) => <DialogPrimitive.Root {...rootProps} />} />
)
Dialog.displayName = "Dialog"

const DialogTrigger = DialogPrimitive.Trigger

const DialogClose = DialogPrimitive.Close

const DialogPortal = DialogPrimitive.Portal

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none motion-reduce:duration-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

function isDialogHeaderElement(child: React.ReactNode): boolean {
  return (
    React.isValidElement(child) &&
    (child.type as { displayName?: string }).displayName === 'DialogHeader'
  )
}

function isDialogFooterElement(child: React.ReactNode): boolean {
  return (
    React.isValidElement(child) &&
    (child.type as { displayName?: string }).displayName === 'DialogFooter'
  )
}

const dialogBodyClassName =
  'dialog-body min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden pr-1'

type DialogLayoutParts = {
  header: React.ReactNode | null
  body: React.ReactNode
  footer: React.ReactNode | null
  formShell: React.ReactElement<React.FormHTMLAttributes<HTMLFormElement>> | null
}

function partitionDialogNodes(nodes: React.ReactNode): Omit<DialogLayoutParts, 'formShell'> {
  const items = React.Children.toArray(nodes)
  const header = items.find(isDialogHeaderElement) ?? null
  const footerNode = items.find(isDialogFooterElement) ?? null
  const bodyItems = items.filter((item) => item !== header && item !== footerNode)
  const body = bodyItems.length <= 1 ? (bodyItems[0] ?? null) : bodyItems

  return {
    header,
    body,
    footer: footerNode,
  }
}

function resolveDialogLayout(children: React.ReactNode): DialogLayoutParts {
  const topLevel = React.Children.toArray(children)
  if (
    topLevel.length === 1 &&
    React.isValidElement(topLevel[0]) &&
    topLevel[0].type === 'form'
  ) {
    const formShell = topLevel[0] as React.ReactElement<
      React.FormHTMLAttributes<HTMLFormElement>
    >
    const parts = partitionDialogNodes(formShell.props.children)
    return { ...parts, formShell }
  }

  const parts = partitionDialogNodes(children)
  return { ...parts, formShell: null }
}

function renderManagedDialogLayout(layout: DialogLayoutParts) {
  const { header, body, footer, formShell } = layout
  const hasPinnedRegions = header !== null || footer !== null

  const inner = hasPinnedRegions ? (
    <>
      {header ? <div className="shrink-0">{header}</div> : null}
      <div className={dialogBodyClassName}>{body}</div>
      {footer ? <div className="shrink-0">{footer}</div> : null}
    </>
  ) : (
    <div className={dialogBodyClassName}>{body}</div>
  )

  if (formShell) {
    return React.cloneElement(
      formShell,
      {
        className: cn(
          'flex min-h-0 min-w-0 flex-1 flex-col gap-4',
          formShell.props.className,
        ),
      },
      inner,
    )
  }

  return inner
}

/** Below sm the dialog fills the screen (safe-area aware, 44px controls); from sm it is the usual centred dialog. */
const fullScreenOnPhoneClassName = cn(
  'max-sm:left-0 max-sm:top-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0',
  'max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] max-sm:pt-[calc(1rem+env(safe-area-inset-top,0px))]',
  'max-sm:[&_button:not([role=checkbox])]:min-h-11 max-sm:[&_input:not([type=checkbox])]:min-h-11 max-sm:[&_summary]:min-h-11 max-sm:[&_summary]:py-2.5',
  // Same floor for every coarse pointer, also at tablet width (AUT-1262).
  'pointer-coarse:[&_button:not([role=checkbox])]:min-h-11 pointer-coarse:[&_input:not([type=checkbox])]:min-h-11',
  // The close button sits in the corner, above the title row and clear of the notch and the body scrollbar.
  'max-sm:[&>.dialog-close]:right-2 max-sm:[&>.dialog-close]:top-[calc(0.5rem+env(safe-area-inset-top,0px))]',
)

const dialogCloseClassName =
  'dialog-close absolute right-4 top-4 z-10 inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground'

const dialogEditableFieldSelector = [
  'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([disabled]):not([readonly])',
  'textarea:not([disabled]):not([readonly])',
  // Radix Select renders an aria-hidden native select for form integration.
  'select:not([disabled]):not([aria-hidden=true])',
  '[contenteditable=true]:not([disabled])',
].join(',')

/**
 * Radix focuses the first tabbable descendant on open, so a close button rendered first swallows the
 * first keystrokes. A dialog can opt out of the editable-field search with `data-dialog-autofocus`.
 */
function findDialogFocusTarget(content: HTMLElement): HTMLElement | null {
  return (
    content.querySelector<HTMLElement>('[data-dialog-autofocus]') ??
    content.querySelector<HTMLElement>(dialogEditableFieldSelector)
  )
}

function callerManagesDialogLayout(className: string) {
  return /\bflex-col\b/.test(className) && /\boverflow-hidden\b/.test(className)
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { fullScreenOnPhone?: boolean }
>(({ className, children, fullScreenOnPhone, onOpenAutoFocus, onCloseAutoFocus, ...props }, ref) => {
  const handleCloseAutoFocus = useFocusReturnHandler(onCloseAutoFocus)
  const { t } = useTranslation('common')
  const contentRef = React.useRef<React.ElementRef<typeof DialogPrimitive.Content> | null>(null)
  const setContentRef = React.useCallback(
    (node: React.ElementRef<typeof DialogPrimitive.Content> | null) => {
      contentRef.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )

  const contentClassName = cn(
    `fixed left-[50%] top-[50%] z-50 flex w-[calc(100%-1rem)] max-w-lg max-h-[90dvh] translate-x-[-50%] translate-y-[-50%] flex-col gap-4 overflow-hidden border bg-background p-6 shadow-lg ${motionDurationClass.overlay} data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:w-full sm:rounded-lg motion-reduce:animate-none motion-reduce:duration-0`,
    fullScreenOnPhone && fullScreenOnPhoneClassName,
    className,
  )
  const managedLayout = callerManagesDialogLayout(className ?? '')
  const layout = managedLayout ? null : resolveDialogLayout(children)

  function handleOpenAutoFocus(event: Event) {
    onOpenAutoFocus?.(event)
    if (event.defaultPrevented) return
    const content = contentRef.current
    if (!content) return
    const target = findDialogFocusTarget(content)
    if (!target) return
    target.focus()
    // Only claim the mount focus when it actually landed, so Radix still handles a hidden first field.
    if (document.activeElement === target) event.preventDefault()
  }

  return (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={setContentRef}
      className={contentClassName}
      onOpenAutoFocus={handleOpenAutoFocus}
      onCloseAutoFocus={handleCloseAutoFocus}
      {...props}
    >
      {managedLayout || !layout ? children : renderManagedDialogLayout(layout)}
      {/* Last in the DOM so the close affordance trails the form fields in the focus order (AUT-1163). */}
      <DialogPrimitive.Close className={dialogCloseClassName}>
        <X className="h-4 w-4" />
        <span className="sr-only">{t('actions.close')}</span>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      // Leaves the corner to the close button (44px at 16px from the edge), so a wrapping title or description never runs under it.
      "flex flex-col space-y-1.5 max-sm:px-10 sm:pr-10 text-center sm:text-left [&_[data-dialog-title]]:max-sm:px-0",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogBody = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(dialogBodyClassName, className)}
    {...props}
  />
)
DialogBody.displayName = "DialogBody"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    data-dialog-title=""
    className={cn(
      "text-lg font-semibold leading-none tracking-tight max-sm:px-12",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogBody,
  DialogTitle,
  DialogDescription,
}
