import type { Invoice, InvoiceItem, WorkshopTask } from '@/api/types'
import { calculateDiscountAmount, parseDiscountValue } from '@/lib/discount'
import { lineNetBeforeGlobalDiscount, roundMoney } from '@/lib/money'
import { formatPercent } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

export type InvoiceDelivery = NonNullable<Invoice['collective_deliveries']>[number]

export interface InvoiceLineSummary {
  item: InvoiceItem
  discountAmount: number
  netAfterDiscount: number
}

interface TaskRenderGroup {
  key: string
  title: string
  /** A task of the order, not a collection of other lines. */
  isTask?: boolean
  /** The delivery note of a collective invoice (AUT-4537). */
  delivery?: InvoiceDelivery
  lines: InvoiceLineSummary[]
}

export function toNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function buildLineSignature(description: string, quantity: unknown, unitPrice: unknown) {
  return `${description.trim().toLowerCase()}|${toNumber(quantity).toFixed(4)}|${toNumber(unitPrice).toFixed(4)}`
}

function buildTaskGroups(
  tasks: WorkshopTask[],
  lineSummaries: InvoiceLineSummary[],
  additionalItemsTitle: string,
): TaskRenderGroup[] {
  const remainingBySignature = new Map<string, InvoiceLineSummary[]>()
  lineSummaries.forEach((line) => {
    const signature = buildLineSignature(
      line.item.description,
      line.item.quantity,
      line.item.unit_price,
    )
    const bucket = remainingBySignature.get(signature) ?? []
    bucket.push(line)
    remainingBySignature.set(signature, bucket)
  })

  const groups: TaskRenderGroup[] = []

  tasks.forEach((task) => {
    const taskLines = task.lineItems ?? []
    const matched: InvoiceLineSummary[] = []

    taskLines.forEach((line) => {
      const signature = buildLineSignature(line.description, line.qty, line.unitPrice)
      const bucket = remainingBySignature.get(signature)
      if (!bucket || bucket.length === 0) return

      const match = bucket.shift()
      if (!match) return
      if (bucket.length === 0) {
        remainingBySignature.delete(signature)
      } else {
        remainingBySignature.set(signature, bucket)
      }
      matched.push(match)
    })

    if (matched.length > 0) {
      groups.push({
        key: task.id,
        title: task.title,
        isTask: true,
        lines: matched,
      })
    }
  })

  const leftovers: InvoiceLineSummary[] = []
  remainingBySignature.forEach((bucket) => {
    leftovers.push(...bucket)
  })

  if (leftovers.length > 0) {
    groups.push({
      key: 'additional-items',
      title: additionalItemsTitle,
      lines: leftovers,
    })
  }

  return groups
}

export function formatLineDiscount(summary: InvoiceLineSummary) {
  if (summary.discountAmount <= 0) return '—'

  const rawDiscountValue = parseDiscountValue(summary.item.line_discount_value)
  if (summary.item.line_discount_type === 'PERCENTAGE' && rawDiscountValue !== null) {
    return formatPercent(Math.min(rawDiscountValue, 100), { maximumFractionDigits: 2 })
  }
  return `-${formatCurrency(summary.discountAmount)}`
}

function toMoneyLine(item: InvoiceItem) {
  return {
    id: item.id,
    quantity: toNumber(item.quantity),
    unitPrice: toNumber(item.unit_price),
    taxRate: toNumber(item.tax_rate),
    discountType: item.line_discount_type,
    discountValue: parseDiscountValue(item.line_discount_value),
  }
}

/**
 * The billed line amount is the server's `net_amount`. Only a response without it (never an issued
 * invoice) falls back to the shared `lib/money` calculation.
 */
export function summarizeInvoiceLine(item: InvoiceItem): InvoiceLineSummary {
  const moneyLine = toMoneyLine(item)
  const baseNet = moneyLine.quantity * moneyLine.unitPrice
  const lineDiscountAmount = roundMoney(
    calculateDiscountAmount(baseNet, item.line_discount_type, moneyLine.discountValue),
  )
  // AUT-3334: the invoice discount has its own row, so the line shows its net without it.
  const serverNet = item.net_before_invoice_discount ?? item.net_amount
  const netAfterDiscount =
    serverNet !== undefined && serverNet !== null
      ? toNumber(serverNet)
      : roundMoney(lineNetBeforeGlobalDiscount(moneyLine))
  return { item, discountAmount: lineDiscountAmount, netAfterDiscount }
}

/**
 * Line discounts plus the global discount (what the lines lost beyond their own discounts). None when the invoice
 * discount has its own row: a second discount figure below the net would read as another deduction.
 */
export function calculateTotalSavings(invoice: Invoice, lineSummaries: InvoiceLineSummary[]) {
  if (invoice.invoice_discount) return 0
  const lineDiscountTotal = lineSummaries.reduce((sum, line) => sum + line.discountAmount, 0)
  if (!invoice.global_discount_type) return lineDiscountTotal
  const beforeGlobal = lineSummaries.reduce(
    (sum, line) => sum + roundMoney(lineNetBeforeGlobalDiscount(toMoneyLine(line.item))),
    0,
  )
  const billed = lineSummaries.reduce((sum, line) => sum + line.netAfterDiscount, 0)
  return lineDiscountTotal + Math.max(0, roundMoney(beforeGlobal - billed))
}

/** The lines of a collective invoice under their delivery notes, in the order of the invoice. */
export function groupLinesByDelivery(deliveries: readonly InvoiceDelivery[], lineSummaries: InvoiceLineSummary[]): TaskRenderGroup[] {
  return deliveries.map((delivery) => ({
    key: delivery.id,
    title: delivery.number,
    delivery,
    lines: lineSummaries.filter(({ item }) => item.delivery_id === delivery.id),
  }))
}

/** Groups lines under the workshop tasks they match; without task matches, one fallback group holds all lines. */
export function groupLinesByTask(
  tasks: WorkshopTask[] | undefined,
  lineSummaries: InvoiceLineSummary[],
  titles: { additionalItems: string; workshopTasks: string },
): TaskRenderGroup[] {
  const groupsFromTasks =
    tasks && tasks.length > 0 ? buildTaskGroups(tasks, lineSummaries, titles.additionalItems) : []

  if (groupsFromTasks.length > 0) {
    return groupsFromTasks
  }

  return lineSummaries.length > 0
    ? [
        {
          key: 'workshop-fallback',
          title: titles.workshopTasks,
          lines: lineSummaries,
        },
      ]
    : []
}
