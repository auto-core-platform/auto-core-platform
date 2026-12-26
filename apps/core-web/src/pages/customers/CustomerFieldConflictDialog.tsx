import { useEffect, useSyncExternalStore, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { customerConflictStore, type CustomerConflict } from '@/api/customer-conflict'
import { useCustomFieldDefinitions } from '@/api/custom-fields'
import { formatCustomerValue } from '@/components/customers/customer-values'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatCustomerName } from '@/lib/format-customer-name'
import { AUDIT_FIELD_LABEL_KEYS, type AuditFieldName } from './customer-activity-fields'

const CUSTOM_PREFIX = 'custom_fields.'

function ConflictRows({ conflict }: { conflict: CustomerConflict }) {
    const { t, i18n } = useTranslation('customers')
    const hasCustom = conflict.rows.some((row) => row.field.startsWith(CUSTOM_PREFIX))
    const { data: definitions = [] } = useCustomFieldDefinitions('CUSTOMER', { enabled: hasCustom })
    const label = (field: string) => {
        if (field.startsWith(CUSTOM_PREFIX)) {
            const key = field.slice(CUSTOM_PREFIX.length)
            return definitions.find((def) => def.key === key)?.label ?? key
        }
        const labelKey = AUDIT_FIELD_LABEL_KEYS[field as AuditFieldName]
        return labelKey ? t(labelKey) : field
    }
    const text = (field: string, value: unknown) => formatCustomerValue(field, value, t, i18n.language)
    const payer = conflict.current.default_bill_to_customer as Parameters<typeof formatCustomerName>[0] | null | undefined
    const theirs = (field: string, value: unknown) =>
        field === 'default_bill_to_customer_id' && payer ? formatCustomerName(payer) : text(field, value)

    return (
        <ul className="space-y-3 text-sm">
            {conflict.rows.map((row) => (
                <li key={row.field} className="min-w-0 break-words">
                    <p className="font-medium">{label(row.field)}</p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3">
                        <dt className="text-muted-foreground">{t('conflict.theirs')}</dt>
                        <dd className="min-w-0 break-words">{theirs(row.field, row.theirs)}</dd>
                        <dt className="text-muted-foreground">{t('conflict.mine')}</dt>
                        <dd className="min-w-0 break-words">{conflict.shown[row.field] ?? text(row.field, row.mine)}</dd>
                    </dl>
                </li>
            ))}
        </ul>
    )
}

/** AUT-4447: asks which value stays when somebody else saved the same field meanwhile. */
export function CustomerFieldConflictDialog() {
    const { t } = useTranslation('customers')
    useEffect(() => customerConflictStore.registerHost(), [])
    const conflict = useSyncExternalStore(customerConflictStore.subscribe, customerConflictStore.get)
    if (!conflict) return null

    const saveMine = (event: FormEvent) => {
        event.preventDefault()
        // The question may sit inside another form (the address block); its submit must not run again.
        event.stopPropagation()
        conflict.resolve('mine')
    }

    return (
        <Dialog open onOpenChange={(open) => !open && conflict.resolve(null)}>
            <DialogContent aria-describedby={undefined} data-testid="customer-field-conflict">
                <DialogHeader>
                    <DialogTitle>{t('conflict.title')}</DialogTitle>
                </DialogHeader>
                <form onSubmit={saveMine} className="space-y-4">
                    <ConflictRows conflict={conflict} />
                    <DialogFooter className="gap-2 sm:space-x-0">
                        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => conflict.resolve('theirs')}>
                            {t('conflict.keepTheirs')}
                        </Button>
                        <Button type="submit" className="min-h-11">
                            {t('conflict.keepMine')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
