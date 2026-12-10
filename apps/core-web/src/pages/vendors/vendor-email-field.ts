import { z } from 'zod'

import { getErrorStatus } from '@/lib/error-utils'

/** Format check of the vendor e-mail before it is sent; an empty value is left to the server. */
export function vendorEmailSchema(message: string): z.ZodType<string> {
  return z.string().refine((value) => value.trim() === '' || z.string().email().safeParse(value.trim()).success, {
    message,
  })
}

/** Text at the e-mail field for a server 400 (invalid format); other failures stay with the toast. */
export function describeVendorEmailError(message: string) {
  return (error: unknown) => (getErrorStatus(error) === 400 ? message : null)
}

/** The e-mail editor stays open on a refusal, so the server reason is shown at the field and not as a toast. */
export const isVendorEmailRefused = (error: unknown) => getErrorStatus(error) === 400
