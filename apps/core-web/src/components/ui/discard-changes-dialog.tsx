import { useTranslation } from 'react-i18next'

import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'

type Props = {
    open: boolean
    onKeep: () => void
    onDiscard: () => void
    onCloseAutoFocus: (event: Event) => void
}

/** "Discard input?" on top of a form dialog; Escape keeps editing. */
export function DiscardChangesDialog({ open, onKeep, onDiscard, onCloseAutoFocus }: Props) {
    const { t } = useTranslation('common')
    return (
        <AlertDialog open={open} onOpenChange={(next) => { if (!next) onKeep() }}>
            <AlertDialogContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('discardChanges.title')}</AlertDialogTitle>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11">{t('discardChanges.keep')}</AlertDialogCancel>
                    <AlertDialogAction className="min-h-11" onClick={onDiscard}>{t('discardChanges.confirm')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
