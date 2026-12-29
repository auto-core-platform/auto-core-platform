import type { ComponentProps, ReactNode } from 'react'
import type { FieldValues } from 'react-hook-form'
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
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import { GuardedLeaveContext } from '@/hooks/useGuardedLeave'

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

type GuardProps<T extends FieldValues> = Parameters<typeof useDiscardConfirm<T>>[0] &
    ComponentProps<typeof DialogContent> & {
        trigger?: ReactNode
        /** While true (a save is running) the user cannot close the dialog. Read at the moment of the close. */
        isLocked?: () => boolean
    }

/**
 * A form dialog that asks before changed input is lost. Every close by the user goes through the question: Escape,
 * a click outside, the close button and a `DialogClose` "Cancel". The caller's own `onOpenChange(false)` does not.
 */
export function DiscardGuardDialog<T extends FieldValues>({ isOpen, form, extras, onOpenChange, trigger, children, isLocked, ...contentProps }: GuardProps<T>) {
    const discard = useDiscardConfirm({ isOpen, form, extras, onOpenChange })
    return (
        <Dialog open={isOpen} onOpenChange={(next) => { if (next || !isLocked?.()) discard.requestOpenChange(next) }}>
            {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
            {/* Outside the content: `DialogContent` looks at its direct children to pin the footer. */}
            <GuardedLeaveContext.Provider value={discard.requestLeave}>
                <DialogContent {...contentProps} onFocusCapture={discard.onFocusCapture}>
                    {children}
                </DialogContent>
            </GuardedLeaveContext.Provider>
            <DiscardChangesDialog {...discard.confirmProps} />
        </Dialog>
    )
}
