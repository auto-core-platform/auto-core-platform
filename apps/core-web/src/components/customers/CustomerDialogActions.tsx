import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'

type Props = {
    isEdit: boolean
    /** List create: "Anlegen" (pending row) plus "Anlegen und öffnen" as the Enter default. */
    withOpen: boolean
    isPending: boolean
    /** Required customer fields are still missing: the create/save buttons stay disabled (reason shown by the dialog). */
    blocked: boolean
    onCreateOnly: () => void
}

export function CustomerDialogActions({ isEdit, withOpen, isPending, blocked, onCreateOnly }: Props) {
    const { t } = useTranslation('customers')
    const twoStep = withOpen && !isEdit
    return (
        <>
            <DialogClose asChild>
                <Button type="button" variant="outline">
                    {t('dialog.cancel')}
                </Button>
            </DialogClose>
            {twoStep ? (
                <Button type="button" variant="outline" disabled={isPending || blocked} onClick={onCreateOnly}>
                    {t('dialog.createCustomer')}
                </Button>
            ) : null}
            <Button type="submit" form="customer-dialog-form" disabled={isPending || blocked} aria-describedby={blocked ? 'customer-dialog-blocked-reason' : undefined}>
                {isEdit ? t('dialog.saveChanges') : twoStep ? t('dialog.createAndOpen') : t('dialog.createCustomer')}
            </Button>
        </>
    )
}
