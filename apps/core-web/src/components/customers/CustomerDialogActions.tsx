import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

type Props = {
    isEdit: boolean
    /** List create: "Anlegen" (pending row) plus "Anlegen und öffnen" as the Enter default. */
    withOpen: boolean
    isPending: boolean
    /** Why "Anlegen" / "Speichern" is disabled (a required name is missing), or null. */
    reason: string | null
    onCancel: () => void
    onCreateOnly: () => void
}

export function CustomerDialogActions({ isEdit, withOpen, isPending, reason, onCancel, onCreateOnly }: Props) {
    const { t } = useTranslation('customers')
    const twoStep = withOpen && !isEdit
    const describedBy = disabledReasonDescribedBy('customer-dialog-reason', reason)
    return (
        <>
            <Button type="button" variant="outline" onClick={onCancel}>
                {t('dialog.cancel')}
            </Button>
            {twoStep ? (
                <Button type="button" variant="outline" disabled={isPending || reason !== null} aria-describedby={describedBy} onClick={onCreateOnly}>
                    {t('dialog.createCustomer')}
                </Button>
            ) : null}
            <div className="flex flex-col gap-1 sm:items-end">
                <Button type="submit" form="customer-dialog-form" disabled={isPending || reason !== null} aria-describedby={describedBy}>
                    {isEdit ? t('dialog.saveChanges') : twoStep ? t('dialog.createAndOpen') : t('dialog.createCustomer')}
                </Button>
                <DisabledReason id="customer-dialog-reason" reason={reason} />
            </div>
        </>
    )
}
