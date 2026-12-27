import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useDecommissionCashRegister, type CashRegisterRecord } from '@/api/cash-registers'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'

type Props = {
  siteId: string
  register: CashRegisterRecord
  /** What happens in this country; shown before the step is confirmed. */
  text: string
  /** The button text; finishing an interrupted end of use has its own. */
  label: string
}

/** Takes a register out of use after a confirmation (AUT-4498, Germany: AUT-4687). */
export function DecommissionButton({ siteId, register, text, label }: Props) {
  const { t } = useTranslation(['settings', 'common'])
  const [open, setOpen] = React.useState(false)
  const decommission = useDecommissionCashRegister(siteId)
  const run = () =>
    decommission.mutate(register.id, {
      onSuccess: () => {
        toast.success(t('cashRegisters.decommissioned'))
        setOpen(false)
      },
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.decommissionFailed'))),
    })
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{label}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('cashRegisters.decommissionTitle', { name: register.name })}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            disabled={decommission.isPending}
            onClick={(event) => {
              event.preventDefault()
              run()
            }}
          >
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
