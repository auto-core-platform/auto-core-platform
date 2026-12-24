import type { CreateLaborOperationPayload, LaborOperation } from '@/api/labor'

export type OperationFormState = {
  code: string
  description: string
  aw: string
  rate: string
  categoryId: string
  isActive: boolean
  /** Only filled for members who may see costs. */
  internalCost?: string
}

export const EMPTY_OPERATION_FORM: OperationFormState = {
  code: '',
  description: '',
  aw: '',
  rate: '',
  categoryId: '',
  isActive: true,
  internalCost: '',
}

const toInput = (value: number) => String(value).replace('.', ',')

export function operationToForm(operation: LaborOperation): OperationFormState {
  return {
    code: operation.code,
    description: operation.description,
    aw: toInput(operation.standardAw),
    rate: toInput(operation.hourlyRate),
    categoryId: typeof operation.categoryId === 'string' ? operation.categoryId : '',
    isActive: operation.isActive,
    internalCost: typeof operation.internalCost === 'number' ? toInput(operation.internalCost) : '',
  }
}

/** Parses "95,5" or "95.5" into a number with at most two decimals; null otherwise. */
export function parseOperationNumber(input: string): number | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  return Number(normalized)
}

export type OperationFormResult =
  | { ok: true; payload: CreateLaborOperationPayload }
  | { ok: false; field: 'code' | 'description' | 'aw' | 'rate' | 'internalCost' }

/** undefined: unreadable. An empty field clears a stored cost and is otherwise not sent. */
function internalCostPart(input: string, hadCost: boolean): Pick<CreateLaborOperationPayload, 'internalCost'> | undefined {
  if (!input.trim()) return hadCost ? { internalCost: null } : {}
  const cost = parseOperationNumber(input)
  return cost === null ? undefined : { internalCost: cost }
}

export function buildOperationPayload(form: OperationFormState, hadCost = false): OperationFormResult {
  const code = form.code.trim()
  const description = form.description.trim()
  const aw = parseOperationNumber(form.aw)
  const rate = parseOperationNumber(form.rate)
  if (!code) return { ok: false, field: 'code' }
  if (!description) return { ok: false, field: 'description' }
  if (aw === null) return { ok: false, field: 'aw' }
  if (rate === null || rate <= 0) return { ok: false, field: 'rate' }
  const cost = internalCostPart(form.internalCost ?? '', hadCost)
  if (!cost) return { ok: false, field: 'internalCost' }
  return {
    ok: true,
    payload: {
      code,
      description,
      standardAw: aw,
      hourlyRate: rate,
      categoryId: form.categoryId || undefined,
      isActive: form.isActive,
      ...cost,
    },
  }
}
