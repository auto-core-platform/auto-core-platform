import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateCashRegister } from '@/api/cash-registers'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'

export function CreateCashRegisterDialog({ siteId, siteName }: { siteId: string; siteName: string }) {
  const { t } = useTranslation(['settings', 'common'])
  const [open, setOpen] = React.useState(false)
  const [name, setName] = React.useState('')
  const create = useCreateCashRegister(siteId)
  const reasonId = React.useId()
  const missingName = name.trim() === ''

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (missingName) return
    try {
      await create.mutateAsync(name.trim())
      toast.success(t('cashRegisters.created'))
      setName('')
      setOpen(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashRegisters.createFailed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" className="max-sm:min-h-11">{t('cashRegisters.createButton')}</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t('cashRegisters.createButton')} · {siteName}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="cash-register-name" className={REQUIRED_LABEL_CLASS}>{t('cashRegisters.name')}</Label>
            <Input
              id="cash-register-name"
              aria-required
              maxLength={60}
              className="max-sm:min-h-11"
              placeholder={t('cashRegisters.namePlaceholder')}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <DialogFooter>
            <div className="flex flex-col items-end gap-1 max-sm:items-stretch">
              <Button
                type="submit"
                className="max-sm:min-h-11"
                disabled={missingName || create.isPending}
                aria-describedby={missingName ? reasonId : undefined}
              >
                {t('cashRegisters.create')}
              </Button>
              <DisabledReason id={reasonId} reason={missingName ? t('cashRegisters.nameRequired') : null} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
