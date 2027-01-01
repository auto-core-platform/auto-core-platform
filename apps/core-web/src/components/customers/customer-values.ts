import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { isDiscardedUpdate } from '@/api/customer-conflict'
import { formatCountryName } from '@/pages/customers/customer-country'
import { formatCurrency } from '@/lib/utils'
import { i18n } from '@/lib/i18n'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { phoneDetails } from './customer-phone-text'
import { SALUTATION_OPTION_KEYS, type CustomerSalutationValue } from './customer-salutation-options'

type CustomerT = TFunction<'customers'>

const commonT = (language: string): TFunction<'common'> => i18n.getFixedT(language, 'common')

/** "0664 1 (Mobil, ab 17 Uhr), 0316 2"; empty without numbers. */
function formatPhones(phones: CustomerPhoneNumber[], language: string): string {
    return phones
        .map((entry) => {
            const details = phoneDetails(entry, commonT(language))
            return details ? `${entry.phone} (${details})` : entry.phone
        })
        .join(', ')
}

/** Stored codes with their own words; every other value is shown as it is. */
const CODE_TEXT: Readonly<Record<string, (value: string, t: CustomerT, language: string) => string>> = {
    type: (value, t) => t(value === 'COMPANY' ? 'dialog.company' : 'dialog.private'),
    salutation: (value, t) => t(SALUTATION_OPTION_KEYS[value as CustomerSalutationValue]),
    payment_mode: (value, t) => t(`dialog.paymentTerms.mode.${value as 'IMMEDIATE' | 'ON_ACCOUNT'}`),
    block_level: (value, t) => t(`block.levels.${value as 'NONE' | 'INVOICING' | 'ALL'}`),
    phone_kind: (value, _t, language) => commonT(language)(`customerPhones.kind.${value as 'MOBILE' | 'HOME' | 'WORK' | 'OTHER'}`),
    address_country: (value, _t, language) => formatCountryName(value, language),
    credit_limit: (value) => formatCurrency(Number(value)),
    parts_discount_percent: (value) => `${Number(value)} %`,
}

/** A customer value as people read it, in the conflict question and in the history. */
export function formatCustomerValue(field: string, value: unknown, t: CustomerT, language: string): string {
    if (value === null || value === undefined || value === '') return '—'
    if (typeof value === 'boolean') return t(value ? 'conflict.yes' : 'conflict.no')
    // Only the phone lists hold entries.
    if (Array.isArray(value)) return formatPhones(value as CustomerPhoneNumber[], language) || '—'
    const code = CODE_TEXT[field]
    return code ? code(String(value), t, language) : String(value)
}

/** The toast after a customer save; keeping the stored value is no save. */
export function toastCustomerSaved(result: unknown, savedText: string, keptText: string) {
    if (isDiscardedUpdate(result)) toast.info(keptText)
    else toast.success(savedText)
}
