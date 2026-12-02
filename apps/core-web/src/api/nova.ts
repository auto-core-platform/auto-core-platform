import { useMutation } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components, operations } from './generated/openapi'

export type NovaCalculateRequest =
  operations['VehicleController_calculateNova']['requestBody']['content']['application/json']
export type NovaCalculateResponse = components['schemas']['NovaCalculateResponseDto']
export type NovaCalculationErrorCode = components['schemas']['NovaCalculationErrorResponseDto']['code']
export type NovaCalculationError = Error & { code?: NovaCalculationErrorCode }

export const novaKeys = {
  all: ['nova'] as const,
  calculate: () => [...novaKeys.all, 'calculate'] as const,
}

async function calculateNova(
  input: NovaCalculateRequest,
): Promise<NovaCalculateResponse> {
  const response = await fetchWithAuth('/api/vehicles/nova/calculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    const err = await parseHttpError(response, i18n.t('common:apiErrors.nova.calculateFailed'))
    const code = (err.data as { code?: NovaCalculationErrorCode } | undefined)?.code
    throw Object.assign(err, { code }) as NovaCalculationError
  }
  return (await response.json()) as NovaCalculateResponse
}

export function useNovaCalculate() {
  return useMutation({
    mutationKey: novaKeys.calculate(),
    mutationFn: calculateNova,
  })
}
