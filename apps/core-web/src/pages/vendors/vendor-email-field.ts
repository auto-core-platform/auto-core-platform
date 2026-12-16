import { z } from 'zod'

import { normalizeApiError } from '@/api/api-error'
import { getErrorStatus } from '@/lib/error-utils'

/** Format check of the vendor e-mail before it is sent; an empty value is left to the server. */
export function vendorEmailSchema(message: string): z.ZodType<string> {
  return z.string().refine((value) => value.trim() === '' || z.string().email().safeParse(value.trim()).success, {
    message,
  })
}

/** A server 400 whose `field_issues` name the vendor's own `email` (not `contacts.N.email`). */
export function isVendorEmailRefused(error: unknown): boolean {
  if (getErrorStatus(error) !== 400) return false
  return normalizeApiError(error)?.violations.some((violation) => violation.field === 'email') ?? false
}
