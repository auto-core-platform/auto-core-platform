import type { CreateWorkshopOrderPayload } from '@/api/types'

export const STOCK_PREP_SCOPES = ['prep', 'service', 'pickerl', 'repairs'] as const
export type StockPrepScope = (typeof STOCK_PREP_SCOPES)[number]

export type StockPrepForm = {
  scopes: StockPrepScope[]
  budget: string
  dueDate: string
  note: string
}

export const EMPTY_STOCK_PREP_FORM: StockPrepForm = { scopes: [], budget: '', dueDate: '', note: '' }

function localDay(dueDate: string, hours: number, minutes: number): Date | null {
  const [year, month, day] = dueDate.split('-').map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day, hours, minutes, 0, 0)
}

function endOfLocalDay(dueDate: string): Date | null {
  return localDay(dueDate, 23, 59)
}

export function isStockPrepFormValid(form: StockPrepForm, now: Date): boolean {
  if (form.scopes.length === 0) return false
  if (form.budget.trim() !== '' && !(Number(form.budget.replace(',', '.')) >= 0)) return false
  if (form.dueDate === '') return true
  const end = endOfLocalDay(form.dueDate)
  return end !== null && end > now
}

/**
 * Order payload for a stock prep. The fuel level is never sent: nobody measured it, so it is not invented.
 * The due date becomes the order's promised day: the window spans that local day, so the order header shows it; the budget has no field of its own and goes into the notes.
 */
export function buildStockPrepPayload(
  vehicle: { id: string; mileage?: number | null },
  form: StockPrepForm,
  budgetNote: (budget: string) => string,
): CreateWorkshopOrderPayload {
  const start = form.dueDate ? localDay(form.dueDate, 0, 0) : null
  const end = form.dueDate ? endOfLocalDay(form.dueDate) : null
  const budget = form.budget.trim()
  const notes = [budget ? budgetNote(budget) : '', form.note.trim()].filter(Boolean).join('\n')
  return {
    vehicleId: vehicle.id,
    purpose: 'STOCK_PREP',
    odometer: vehicle.mileage ?? 0,
    ...(notes ? { notes } : {}),
    ...(start && end ? { scheduledStartAt: start.toISOString(), scheduledEndAt: end.toISOString() } : {}),
  }
}
