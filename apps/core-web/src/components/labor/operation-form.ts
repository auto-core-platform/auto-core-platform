import type { CreateLaborOperationPayload, LaborOperation } from '@/api/labor'

export type OperationFormState = {
  code: string
  description: string
  aw: string
  rate: string
  categoryId: string
  isActive: boolean
}

export const EMPTY_OPERATION_FORM: OperationFormState = {
  code: '',
  description: '',
  aw: '',
  rate: '',
  categoryId: '',
  isActive: true,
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
  | { ok: false; field: 'code' | 'description' | 'aw' | 'rate' }

export function buildOperationPayload(form: OperationFormState): OperationFormResult {
  const code = form.code.trim()
  const description = form.description.trim()
  const aw = parseOperationNumber(form.aw)
  const rate = parseOperationNumber(form.rate)
  if (!code) return { ok: false, field: 'code' }
  if (!description) return { ok: false, field: 'description' }
  if (aw === null) return { ok: false, field: 'aw' }
  if (rate === null || rate <= 0) return { ok: false, field: 'rate' }
  return {
    ok: true,
    payload: {
      code,
      description,
      standardAw: aw,
      hourlyRate: rate,
      categoryId: form.categoryId || undefined,
      isActive: form.isActive,
    },
  }
}
