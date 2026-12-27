import type { ShipStockTransferPayload, StockTransfer } from '@/api/stock-transfers'
import { quantityIssue } from '@/components/inventory/quantity-field'
import { formatQuantityInput } from '@/lib/format'
import { normalizeGermanQuantity, parseGermanQuantity } from '@/lib/german-quantity'
import type { SplitRow } from './ship-source-options'
import { buildShipLines } from './stock-transfer-detail-logic'

type TransferLine = StockTransfer['lines'][number]

export type ShipRemainder = 'LATER' | 'DROP'

/** Pre-filled ship quantity: everything that was approved (AUT-3553). */
export function shipQtyText(line: TransferLine, shipQtyByLine: Record<string, string>) {
  return shipQtyByLine[line.id] ?? formatQuantityInput(line.approvedQty)
}

/** Why a typed ship quantity is refused: 0 up to the approved quantity, whole for piece parts. */
export function shipQtyIssue(text: string, line: TransferLine) {
  const issue = quantityIssue(normalizeGermanQuantity(text), { unit: line.unit, rule: 'nonNegative' })
  if (issue) return issue
  return parseGermanQuantity(text) > Number(line.approvedQty) ? ('aboveRequested' as const) : null
}

export function hasInvalidShipQty(transfer: StockTransfer, shipQtyByLine: Record<string, string>) {
  return transfer.lines.some(
    (line) => Number(line.approvedQty) > 0 && shipQtyIssue(shipQtyText(line, shipQtyByLine), line) !== null,
  )
}

/** The line as it ships now: bin choice and bin split work on this quantity. */
export function toShipLine(line: TransferLine, shipQtyByLine: Record<string, string>): TransferLine {
  const text = shipQtyByLine[line.id]
  if (text === undefined || shipQtyIssue(text, line)) return line
  return { ...line, approvedQty: String(parseGermanQuantity(text)) }
}

export function toShipTransfer(transfer: StockTransfer, shipQtyByLine: Record<string, string>): StockTransfer {
  return { ...transfer, lines: transfer.lines.map((line) => toShipLine(line, shipQtyByLine)) }
}

/** What is approved but stays behind with the typed quantity. */
export function shipRest(line: TransferLine, shipQtyByLine: Record<string, string>) {
  const rest = Number(line.approvedQty) - Number(toShipLine(line, shipQtyByLine).approvedQty)
  return Math.round(rest * 1000) / 1000
}

/** Ship request lines; a position with less than approved also says what happens with the rest. */
export function buildShipPayload(
  transfer: StockTransfer,
  input: {
    sourceLocationByLine: Record<string, string>
    splitByLine: Record<string, SplitRow[]>
    shipQtyByLine: Record<string, string>
    remainderByLine: Record<string, ShipRemainder>
  },
): ShipStockTransferPayload['lines'] {
  const { shipQtyByLine, remainderByLine } = input
  const shipped = new Map(
    buildShipLines(toShipTransfer(transfer, shipQtyByLine), input.sourceLocationByLine, input.splitByLine).map(
      (line) => [line.id, line],
    ),
  )
  return transfer.lines
    .filter((line) => Number(line.approvedQty) > 0)
    .map((line) => {
      const request = shipped.get(line.id) ?? { id: line.id }
      if (shipRest(line, shipQtyByLine) <= 0) return request
      return {
        ...request,
        quantity: Number(toShipLine(line, shipQtyByLine).approvedQty),
        remainder: remainderByLine[line.id] ?? 'LATER',
      }
    })
}
