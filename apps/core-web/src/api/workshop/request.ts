import { parseHttpError } from '@/lib/error-utils'
import type { ApiErrorBody } from '../api-error'

export const WORKSHOP_API = '/api/workshop'

export type WorkshopApiError = Error & {
  status?: number
  data?: ApiErrorBody
}

export async function parseErrorResponse(response: Response, fallbackMessage: string): Promise<WorkshopApiError> {
  return parseHttpError(response, fallbackMessage)
}
