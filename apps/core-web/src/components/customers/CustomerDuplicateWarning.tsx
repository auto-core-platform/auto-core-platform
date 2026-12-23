import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { Customer } from '@/api/types'
import type { CustomerDuplicate } from '@/api/customer-duplicates'
import { duplicateProbe, type CustomerDuplicateWarningState } from './use-customer-duplicate-guard'
import type { CustomerSubmitMode } from './use-customer-dialog-submit'

type Props = {
    control: Control<Partial<Customer>>
    warning: CustomerDuplicateWarningState<CustomerSubmitMode> | null
    isPending: boolean
    onCreateAnyway: () => void
}

const matchedValue = (hit: CustomerDuplicate) => (hit.match_reasons.includes('phone') ? hit.phone : hit.vat_id)

/** "Name, number gibt es schon" with the way to that customer and the deliberate second create. */
export function CustomerDuplicateWarning({ control, warning, isPending, onCreateAnyway }: Props) {
    const { t } = useTranslation('customers')
    const [phone, vatId] = useWatch({ control, name: ['phone', 'vat_id'] })
    const current = duplicateProbe({ phone: phone ?? '', vat_id: vatId ?? '' })
    if (!warning || current.phone !== warning.phone || current.vatId !== warning.vatId) return null
    return (
        <div
            ref={(node) => node?.scrollIntoView?.({ block: 'nearest' })}
            role="alert"
            data-testid="customer-duplicate-warning"
            className="space-y-2 rounded-md border border-warning/50 p-3 text-sm"
        >
            {warning.hits.map((hit) => (
                <div key={hit.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="min-w-0 break-words font-medium">
                        {t('dialog.duplicate.exists', { customer: [hit.display_name, matchedValue(hit)].filter(Boolean).join(', ') })}
                    </p>
                    <Button asChild variant="outline" className="min-h-11 shrink-0">
                        <Link to={`/customers/${hit.id}`}>{t('dialog.duplicate.open')}</Link>
                    </Button>
                </div>
            ))}
            <Button type="button" variant="outline" className="min-h-11 w-full" data-action-id="customer.create" disabled={isPending} onClick={onCreateAnyway}>
                {t('dialog.duplicate.createAnyway')}
            </Button>
        </div>
    )
}
