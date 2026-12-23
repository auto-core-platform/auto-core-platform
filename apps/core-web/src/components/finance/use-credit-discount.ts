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
) {
  const { t, i18n } = useTranslation('finance')
  const rows = useAmountCreditLines(open, enabled, context, items)
  const { setLines, quantityLines } = rows
  const [state, setState] = React.useState(EMPTY)
  React.useEffect(() => {
    if (open) setState(EMPTY)
  }, [open])
  const proposal = useProposal(invoiceId, enabled ? state.request : null, quantityLines)

  const { data, error } = proposal
  React.useEffect(() => {
    if (!data && !error) return
    setLines((current) => withShares(current, data?.lines ?? [], i18n.language))
  }, [context, data, enabled, error, i18n.language, setLines])

  const input = readDiscountInput(state.text, state.unit)
  const inputError = input && 'error' in input ? t(input.error) : null
  const errorText = inputError ?? (error ? getErrorMessage(error, t('creditNotes.validation.invalidAmount')) : null)

  const type = (text: string) => {
    const next = readDiscountInput(text, state.unit)
    const request = next && 'request' in next ? next.request : null
    if (!request && state.request) setLines((current) => withShares(current, [], i18n.language))
    setState({ unit: state.unit, text, request, cleared: false })
  }

  const changeUnit = (unit: DiscountUnit) => {
    const convertible = state.request !== null && data !== undefined
    if (convertible || !state.text) setState({ ...state, unit, cleared: false })
    else setState({ unit, text: '', request: null, cleared: true })
  }

  /** A row typed by hand: the total no longer describes the rows. */
  const editLine = (originalItemId: string, patch: Partial<Pick<AmountCreditLine, 'value' | 'quantity'>>) => {
    // A row holds either a reduction or a returned quantity.
    const row = 'value' in patch ? { ...patch, quantity: '' } : { ...patch, value: '' }
    setLines((current) =>
      current.map((line) => (line.originalItemId === originalItemId ? { ...line, ...row } : line)),
    )
    // A returned quantity keeps the total, which is then spread over the other rows.
    if ('value' in patch) setState((current) => ({ ...current, text: '', request: null, cleared: false }))
  }

  const exact = state.request?.unit !== 'GROSS' || !data || data.discountGross === state.request.value
  return {
    ...rows,
    editLine,
    previewGross: data ? Number(data.totalGross) : rows.previewGross,
    total: {
      unit: state.unit,
      text: shownText(state, data, i18n.language),
      cleared: state.cleared,
      error: errorText,
      inexactGross: exact ? null : Number(data.discountGross),
      type,
      changeUnit,
    },
    /** Why the draft cannot be created yet; the rows would not match the total. */
    blockReason: !enabled
      ? null
      : proposal.pending
        ? t('creditNotes.createDialog.discountPending')
        : errorText
          ? t('creditNotes.createDialog.discountBlocked')
          : null,
  }
}
