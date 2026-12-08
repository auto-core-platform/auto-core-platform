import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type Props = {
    isEdit: boolean
    /** List create: "Anlegen" (pending row) plus "Anlegen und öffnen" as the Enter default. */
    withOpen: boolean
    isPending: boolean
    onCancel: () => void
    onCreateOnly: () => void
}

export function CustomerDialogActions({ isEdit, withOpen, isPending, onCancel, onCreateOnly }: Props) {
    const { t } = useTranslation('customers')
    const twoStep = withOpen && !isEdit
    return (
        <>
            <Button type="button" variant="outline" onClick={onCancel}>
                {t('dialog.cancel')}
            </Button>
            {twoStep ? (
                <Button type="button" variant="outline" disabled={isPending} onClick={onCreateOnly}>
                    {t('dialog.createCustomer')}
                </Button>
            ) : null}
            <Button type="submit" form="customer-dialog-form" disabled={isPending}>
                {isEdit ? t('dialog.saveChanges') : twoStep ? t('dialog.createAndOpen') : t('dialog.createCustomer')}
            </Button>
        </>
    )
}
