import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSaveFinanzOnlineUser, type FinanzOnlineUser } from '@/api/cash-registers'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'

const EMPTY: FinanzOnlineUser = { participantId: '', userId: '', pin: '' }

/** The same rules as the API, so a typing slip is said before anything is sent. */
const PATTERNS: Record<keyof FinanzOnlineUser, RegExp> = {
  participantId: /^[0-9A-Za-z]{8,12}$/,
  userId: /^[0-9A-Za-z]{5,12}$/,
  pin: /^\S{5,128}$/,
}

const FIELDS = ['participantId', 'userId', 'pin'] as const

function firstInvalid(user: FinanzOnlineUser) {
  return FIELDS.find((field) => !PATTERNS[field].test(field === 'pin' ? user[field] : user[field].trim()))
}

function UserForm({ siteId, onDone }: { siteId: string; onDone: () => void }) {
  const { t } = useTranslation('settings')
  const [user, setUser] = React.useState(EMPTY)
  const save = useSaveFinanzOnlineUser(siteId)
  const reasonId = React.useId()
  const invalid = firstInvalid(user)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (invalid) return
    try {
      await save.mutateAsync(user)
      toast.success(t('cashRegisters.finanzOnline.saved'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashRegisters.finanzOnline.failed')))
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" autoComplete="off">
      {FIELDS.map((field) => (
        <div key={field} className="grid gap-2">
          <Label htmlFor={`finanzonline-${field}`} className={REQUIRED_LABEL_CLASS}>
            {t(`cashRegisters.finanzOnline.${field}`)}
          </Label>
          <Input
            id={`finanzonline-${field}`}
            type={field === 'pin' ? 'password' : 'text'}
            autoComplete={field === 'pin' ? 'new-password' : 'off'}
            aria-required
            className="max-sm:min-h-11"
            value={user[field]}
            onChange={(event) => setUser((current) => ({ ...current, [field]: event.target.value }))}
          />
        </div>
      ))}
      <DialogFooter>
        <div className="flex flex-col items-end gap-1 max-sm:items-stretch">
          <Button
            type="submit"
            className="max-sm:min-h-11"
            disabled={Boolean(invalid) || save.isPending}
            aria-describedby={invalid ? reasonId : undefined}
          >
            {t('cashRegisters.finanzOnline.send')}
          </Button>
          <DisabledReason
            id={reasonId}
            reason={invalid ? t(`cashRegisters.finanzOnline.invalid.${invalid}`) : null}
          />
        </div>
      </DialogFooter>
    </form>
  )
}

/** Enters the FinanzOnline register user. Closing the dialog forgets what was typed. */
export function FinanzOnlineUserDialog({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">
          {t('cashRegisters.finanzOnline.enter')}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center justify-center gap-1 sm:justify-start">
            <DialogTitle>{t('cashRegisters.finanzOnline.title')}</DialogTitle>
            <InfoHint label={t('cashRegisters.finanzOnline.hintLabel')}>
              {t('cashRegisters.finanzOnline.notStored')}
            </InfoHint>
          </div>
        </DialogHeader>
        <UserForm siteId={siteId} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}
