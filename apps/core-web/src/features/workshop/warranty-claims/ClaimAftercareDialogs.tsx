import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { WarrantyClaimType } from '@/api/types'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { WarrantyClaimTypeField } from './WarrantyClaimTypeField'
import type { ClaimAftercare } from './use-claim-aftercare'

type ClaimAftercareDialogsProps = {
  aftercare: ClaimAftercare
  /** The type of the open claim. */
  claimType: WarrantyClaimType
  save: () => Promise<boolean>
}

type StepDialogProps = {
  title: string
  description: string
  confirmLabel: string
  isPending: boolean
  onClose: () => void
  onConfirm: () => void
  children?: React.ReactNode
}

function StepDialog({ title, description, confirmLabel, isPending, onClose, onConfirm, children }: StepDialogProps) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open onOpenChange={(next) => !next && !isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending} className='max-sm:min-h-11'>
            {t('warranty.editor.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={isPending}
            className='max-sm:min-h-11'
            onClick={(event) => {
              event.preventDefault()
              onConfirm()
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** A rejected warranty claim usually goes on as goodwill; any other keeps its type. */
function RefileDialog({ aftercare, claimType, save }: ClaimAftercareDialogsProps) {
  const { t } = useTranslation('workshop')
  const [type, setType] = useState<WarrantyClaimType>(claimType === 'GARANTIE' ? 'KULANZ' : claimType)
  return (
    <StepDialog
      title={t('warranty.editor.refileTitle')}
      description={t('warranty.editor.refileDescription')}
      confirmLabel={t('warranty.editor.refileConfirm')}
      isPending={aftercare.isPending}
      onClose={aftercare.close}
      onConfirm={() => void aftercare.refile(type, save)}
    >
      <WarrantyClaimTypeField
        id='warranty-refile-type'
        label={t('warranty.editor.claimType')}
        ariaLabel={t('warranty.editor.claimTypeAria')}
        value={type}
        onChange={setType}
        disabled={aftercare.isPending}
      />
    </StepDialog>
  )
}

export function ClaimAftercareDialogs(props: ClaimAftercareDialogsProps) {
  const { aftercare, save } = props
  const { t } = useTranslation('workshop')
  if (aftercare.open === 'refile') return <RefileDialog {...props} />
  if (aftercare.open !== 'revert') return null
  return (
    <StepDialog
      title={t('warranty.editor.revertTitle')}
      description={t('warranty.editor.revertDescription')}
      confirmLabel={t('warranty.editor.revertDecision')}
      isPending={aftercare.isPending}
      onClose={aftercare.close}
      onConfirm={() => void aftercare.revert(save)}
    />
  )
}
