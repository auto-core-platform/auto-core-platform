/** AUT-3261: entering a stack of supplier bills by keyboard only. */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { format } from 'date-fns'
import type { Access } from '@/access/access'
import type { PurchaseInvoice } from '@/api/types'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { isComposingKeyEvent, isShortcutLayerSuspended } from '@/features/shortcuts/shortcut-guard'
import { registerShortcutHelpEntries } from '@/features/shortcuts/shortcut-help-entries'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { BillLine } from '../types'

export type BillNavigationState = { invoiceDate?: string; openPostDialog?: boolean }

export const postDraftState: BillNavigationState = { openPostDialog: true }

export const unitCostInputId = (lineId: string) => `unit-cost-${lineId}`

/** A new bill starts in its first empty required field: the supplier, or the number when the supplier is preset. */
export function useInitialBillFocus(isEdit: boolean, vendorId: string) {
  const [targetId] = useState(() => {
    if (isEdit) return null
    return vendorId ? 'vendorInvoiceNumber' : 'vendor-combobox'
  })
  useEffect(() => {
    if (!targetId) return
    const frame = requestAnimationFrame(() => document.getElementById(targetId)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [targetId])
}

/** Call the returned function when a free line is added: the focus then moves to its unit cost. */
export function useNewLineCostFocus(lines: BillLine[]) {
  const pending = useRef(false)
  useEffect(() => {
    const line = lines.at(-1)
    if (!pending.current || !line) return
    pending.current = false
    document.getElementById(unitCostInputId(line.tempId))?.focus()
  }, [lines])
  return useCallback(() => {
    pending.current = true
  }, [])
}

type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

/** Enter on its own: Ctrl/Cmd+Enter belongs to the submit shortcut of the form. */
export const isPlainEnter = ({ key, ctrlKey, metaKey }: Pick<KeyPress, 'key' | 'ctrlKey' | 'metaKey'>) =>
  key === 'Enter' && !ctrlKey && !metaKey

function isSubmitChord({ key, ctrlKey, metaKey, altKey, shiftKey }: KeyPress) {
  return key === 'Enter' && (ctrlKey || metaKey) && !altKey && !shiftKey
}

/** Enter in a unit cost goes back to the part search for the next line. */
export function returnToSearchOnEnter(event: ReactKeyboardEvent<HTMLInputElement>) {
  if (!isPlainEnter(event)) return
  event.preventDefault()
  document.getElementById('bill-item-search')?.focus()
}

/** Open state of the post dialog; a new draft reached with Ctrl+Enter starts with it open, once. */
export function usePostDialogState(canOpen: boolean) {
  const location = useLocation()
  const navigate = useNavigate()
  const requested = Boolean((location.state as BillNavigationState | null)?.openPostDialog)
  const [open, setOpen] = useState(requested && canOpen)
  useEffect(() => {
    // Reload and back must not open the dialog again.
    if (requested) navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
  }, [requested, navigate, location.pathname, location.search])
  return [open, setOpen] as const
}

/** After "post and next": an empty form with the invoice date of the posted bill. */
export function useOpenNextBill() {
  const navigate = useNavigate()
  return (posted: PurchaseInvoice) => {
    const state: BillNavigationState = posted.invoice_date
      ? { invoiceDate: format(new Date(posted.invoice_date), 'yyyy-MM-dd') }
      : {}
    navigate(APP_ROUTE_PATHS.purchaseBillNew, { state })
  }
}

type SubmitAction<TRecord> = {
  access: Access
  record: TRecord
}

type FormRecord = { id: string; enabled: boolean }
type FormContext = { run: () => void }
type PostRecord = { id: string; status: string }

type BillSubmitShortcut = {
  isEdit: boolean
  canPost: boolean
  createDraft: SubmitAction<FormRecord> & {
    createDraft: EntityActionDefinition<FormRecord, FormContext>
    context: FormContext
    createAndPost: EntityActionDefinition<FormRecord, FormContext>
    postContext: FormContext
  }
  post: SubmitAction<PostRecord> & {
    postDraft: EntityActionDefinition<PostRecord, FormContext>
    context: FormContext
  }
}

/** The label and effect of Ctrl/Cmd+Enter; null when the user may do neither. */
function billSubmitCommand({ isEdit, canPost, createDraft, post }: BillSubmitShortcut) {
  if (isEdit) {
    if (!canPost || !post.postDraft.isAllowed(post.access)) return null
    return { label: post.postDraft.label, run: () => post.postDraft.run?.(post.record, post.context) }
  }
  const { record, access } = createDraft
  const andPost = createDraft.createAndPost.isAllowed(access)
  const action = andPost ? createDraft.createAndPost : createDraft.createDraft
  if (!action.isAllowed(access)) return null
  const context = andPost ? createDraft.postContext : createDraft.context
  return {
    label: action.label,
    run: () => {
      if (record.enabled) action.run?.(record, context)
    },
  }
}

/** Ctrl/Cmd+Enter creates the draft and opens its post dialog; on a draft it opens the dialog. */
export function useBillSubmitShortcut(params: BillSubmitShortcut) {
  const command = billSubmitCommand(params)
  const latest = useRef(command)
  useEffect(() => {
    latest.current = command
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSubmitChord(event)) return
      if (event.repeat || event.defaultPrevented || isComposingKeyEvent(event) || isShortcutLayerSuspended()) return
      event.preventDefault()
      latest.current?.run()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const label = command?.label
  useEffect(() => {
    if (!label) return
    return registerShortcutHelpEntries([
      { id: 'purchase-bill-submit', keys: ['mod', 'Enter'], label, chord: true },
    ])
  }, [label])
}
