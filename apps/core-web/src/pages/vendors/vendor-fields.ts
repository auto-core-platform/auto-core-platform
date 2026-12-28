import { z } from 'zod'

/** Same limits as the API (`create-vendor.dto.ts`). */
export const VENDOR_NAME_MAX_LENGTH = 200
export const VENDOR_ACCOUNT_NUMBER_MAX_LENGTH = 50
export const VENDOR_PHONE_MAX_LENGTH = 40

/** Trimmed text that must not be blank or longer than `max`; the messages are shown at the field. */
export function vendorTextSchema(max: number, messages: { required: string; tooLong: string }) {
  return z.string().trim().min(1, messages.required).max(max, messages.tooLong)
}
