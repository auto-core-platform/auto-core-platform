import { z } from 'zod'

/** Format check of the vendor e-mail before it is sent; an empty value is left to the server. */
export function vendorEmailSchema(message: string): z.ZodType<string> {
  return z.string().refine((value) => value.trim() === '' || z.string().email().safeParse(value.trim()).success, {
    message,
  })
}
