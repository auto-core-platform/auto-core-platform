import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { fetchCreditDiscountProposal, type InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import type { InvoiceItem } from '@/api/types'
import { useAmountCreditLines } from '@/components/finance/use-amount-credit-lines'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import {
  discountInUnit,
  readDiscountInput,
  toInputDecimal,
  type DiscountProposal,
  type DiscountRequest,
  type DiscountUnit,
} from '@/lib/credit-note-discount'
import type { AmountCreditLine } from '@/lib/credit-note-net-amount'
import { getErrorMessage } from '@/lib/error-utils'

const DEBOUNCE_MS = 300

type DiscountState = {
  unit: DiscountUnit
  text: string
  /** The last usable total; it stays the source when only the shown unit changes. */
  request: DiscountRequest | null
  cleared: boolean
}

const EMPTY: DiscountState = { unit: 'GROSS', text: '', request: null, cleared: false }

/** Server proposal for the requested total, only once typing has settled. */
function useProposal(
  invoiceId: string,
  request: DiscountRequest | null,
  quantityLines: Array<{ originalItemId: string; quantity: string }>,
) {
  const settled = useDebouncedValue(request, DEBOUNCE_MS)
  const query = useQuery({
    queryKey: ['creditNotes', 'discountProposal', invoiceId, settled, quantityLines],
    queryFn: () => fetchCreditDiscountProposal(invoiceId, { ...settled!, quantityLines }),
    enabled: settled !== null && settled === request,
    retry: false,
    gcTime: 0,
  })
  const pending = request !== null && (settled !== request || query.isFetching)
  return {
    pending,
    data: request && !pending ? query.data : undefined,
    error: request && !pending ? query.error : null,
  }
}

function shownText(state: DiscountState, proposal: DiscountProposal | undefined, language: string) {
  if (!state.request || state.request.unit === state.unit) return state.text
  return proposal ? toInputDecimal(discountInUnit(proposal, state.unit), language) : ''
}

/** Writes the proposed shares into the rows; rows with a returned quantity keep theirs. */
function withShares(lines: AmountCreditLine[], shares: DiscountProposal['lines'], language: string) {
  const byId = new Map(shares.map((share) => [share.originalItemId, share.netAmount]))
  return lines.map((line) => ({
    ...line,
    value: line.quantity.trim() ? '' : toInputDecimal(byId.get(line.originalItemId) ?? '', language),
  }))
}

/** The total field: typed text, the unit it is shown in, and the request it stands for. */
function useDiscountTotal(open: boolean) {
  const [state, setState] = React.useState(EMPTY)
  React.useEffect(() => {
    if (open) setState(EMPTY)
  }, [open])

  /** Returns false when the text is no usable total, so the rows filled from the last one are stale. */
  const type = (text: string) => {
    const next = readDiscountInput(text, state.unit)
    const request = next && 'request' in next ? next.request : null
    setState({ unit: state.unit, text, request, cleared: false })
    return request !== null || state.request === null
  }

  /**
   * Converts the shown total; without a proposal to convert from, the field is cleared and says so.
   * Returns false when that drops a total, so the rows filled from an earlier one are stale.
   */
  const changeUnit = (unit: DiscountUnit, proposal: DiscountProposal | undefined) => {
    const convertible = state.request !== null && proposal !== undefined
    const kept = convertible || !state.text
    setState(kept ? { ...state, unit, cleared: false } : { unit, text: '', request: null, cleared: true })
    return kept || state.request === null
  }

  const forget = () => setState((current) => ({ ...current, text: '', request: null, cleared: false }))

  return { state, type, changeUnit, forget }
}

/** Why the draft cannot be created yet: the rows would not match the total. */
function useBlockReason(pending: boolean, errorText: string | null) {
  const { t } = useTranslation('finance')
  if (pending) return t('creditNotes.createDialog.discountPending')
  return errorText ? t('creditNotes.createDialog.discountBlocked') : null
}

/** The message at the total field: unusable text first, else what the server refused. */
function useTotalError(state: DiscountState, error: unknown) {
  const { t } = useTranslation('finance')
  // A usable total needs no check, and its text may be in another unit than the one now shown.
  const input = state.request ? null : readDiscountInput(state.text, state.unit)
  if (input && 'error' in input) return t(input.error)
  return error ? getErrorMessage(error, t('creditNotes.validation.invalidAmount')) : null
}

/** The entered gross and the gross actually credited, when a cent value cannot be hit. */
function inexactGross(request: DiscountRequest | null, proposal: DiscountProposal | undefined) {
  if (request?.unit !== 'GROSS' || !proposal || proposal.discountGross === request.value) return null
  return Number(proposal.discountGross)
}

/**
 * The price-reduction part of the credit-note dialog: the rows plus "one total discount", which the server
 * spreads over them.
 */
export function useCreditDiscount(
  invoiceId: string,
  open: boolean,
  enabled: boolean,
  context: InvoiceCreditContextResponseDto | undefined,
  items: readonly InvoiceItem[],
  marginScheme: boolean,
) {
  const { i18n } = useTranslation('finance')
  const rows = useAmountCreditLines(open, enabled, context, items, marginScheme)
  const { setLines, quantityLines } = rows
  const total = useDiscountTotal(open)
  const { state } = total
  const proposal = useProposal(invoiceId, enabled ? state.request : null, quantityLines)

  const { data, error } = proposal
  // A quantity empties its row; without a valid one the proposal stays the same, so write the shares again.
  const typedQuantities = rows.lines.map((line) => line.quantity).join('|')
  React.useEffect(() => {
    if (!data && !error) return
    setLines((current) => withShares(current, data?.lines ?? [], i18n.language))
  }, [context, data, enabled, error, i18n.language, setLines, typedQuantities])

  const errorText = useTotalError(state, error)
  const blockReason = useBlockReason(proposal.pending, errorText)

  const type = (text: string) => {
    if (!total.type(text)) setLines((current) => withShares(current, [], i18n.language))
  }

  const changeUnit = (unit: DiscountUnit) => {
    if (!total.changeUnit(unit, data)) setLines((current) => withShares(current, [], i18n.language))
  }

  /** A row typed by hand: the total no longer describes the rows. */
  const editLine = (originalItemId: string, patch: Partial<Pick<AmountCreditLine, 'value' | 'quantity'>>) => {
    // A row holds either a reduction or a returned quantity.
    const row = 'value' in patch ? { ...patch, quantity: '' } : { ...patch, value: '' }
    setLines((current) =>
      current.map((line) => (line.originalItemId === originalItemId ? { ...line, ...row } : line)),
    )
    // A returned quantity keeps the total, which is then spread over the other rows.
    if ('value' in patch) total.forget()
  }

  return {
    ...rows,
    editLine,
    previewGross: data ? Number(data.totalGross) : rows.previewGross,
    total: {
      unit: state.unit,
      text: shownText(state, data, i18n.language),
      cleared: state.cleared,
      error: errorText,
      inexactGross: inexactGross(state.request, data),
      type,
      changeUnit,
    },
    blockReason: enabled ? blockReason : null,
  }
}
