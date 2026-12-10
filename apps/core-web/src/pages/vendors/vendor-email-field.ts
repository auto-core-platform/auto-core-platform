import { z } from 'zod'

import { getErrorBody, getErrorStatus } from '@/lib/error-utils'

/** Format check of the vendor e-mail before it is sent; an empty value is left to the server. */
export function vendorEmailSchema(message: string): z.ZodType<string> {
  return z.string().refine((value) => value.trim() === '' || z.string().email().safeParse(value.trim()).success, {
    message,
  })
}

/** A server 400 whose validation message names the vendor's own `email` (not `contacts.N.email`). */
export function isVendorEmailRefused(error: unknown): boolean {
  if (getErrorStatus(error) !== 400) return false
  const message = getErrorBody(error)?.message
  const messages = Array.isArray(message) ? message : message ? [message] : []
  return messages.some((entry) => /^email\b/.test(entry))
}
