import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type CashRegisterUsers, useCashRegisterUsers, useSetCashRegisterUsers } from '@/api/cash-registers'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'

type Props = { siteId: string; registerId: string; registerName: string }

function UsersForm({ siteId, registerId, data, onSaved }: Props & { data: CashRegisterUsers; onSaved: () => void }) {
  const { t } = useTranslation('settings')
  const save = useSetCashRegisterUsers(siteId, registerId)
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set(data.userIds))

  const [openToAll, setOpenToAll] = React.useState(false)
  const reasonId = React.useId()
  const rows = [
    ...data.candidates.map((user) => ({ ...user, eligible: true })),
    ...data.ineligible.map((user) => ({ ...user, eligible: false })),
  ]
  // Removing the last user of a list opens the register to everyone, so that has to be said out loud.
  const opensToAll = data.userIds.length > 0 && selected.size === 0
  const unconfirmed = opensToAll && !openToAll

  const toggle = (id: string, on: boolean) => {
    setOpenToAll(false)
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (unconfirmed) return
    try {
      await save.mutateAsync(rows.map((user) => user.id).filter((id) => selected.has(id)))
      toast.success(t('cashRegisters.users.saved'))
      onSaved()
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashRegisters.users.saveFailed')))
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      {data.userIds.length === 0 ? <p className="text-sm text-muted-foreground">{t('cashRegisters.users.allHint')}</p> : null}
      {rows.length > 0 ? (
        <ul className="max-h-[50vh] overflow-y-auto">
          {rows.map((user) => (
            <li key={user.id}>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <Checkbox checked={selected.has(user.id)} onCheckedChange={(on) => toggle(user.id, on === true)} />
                <span className="break-words">{user.name ?? t('cashRegisters.users.unnamed')}</span>
                {user.eligible ? null : ' '}
                {user.eligible ? null : <span className="text-muted-foreground">{t('cashRegisters.users.ineligible')}</span>}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">{t('cashRegisters.users.none')}</p>
      )}
      {opensToAll ? (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <Checkbox aria-required checked={openToAll} onCheckedChange={(on) => setOpenToAll(on === true)} />
          <span className={REQUIRED_LABEL_CLASS}>{t('cashRegisters.users.openToAll')}</span>
        </label>
      ) : null}
      <DialogFooter>
        <div className="flex flex-col items-end gap-1 max-sm:items-stretch">
          <Button
            type="submit"
            className="max-sm:min-h-11"
            disabled={unconfirmed || save.isPending}
            aria-describedby={unconfirmed ? reasonId : undefined}
          >
            {t('cashRegisters.users.save')}
          </Button>
          <DisabledReason id={reasonId} reason={unconfirmed ? t('cashRegisters.users.openToAllRequired') : null} />
        </div>
      </DialogFooter>
    </form>
  )
}

/** Who may use one register (AUT-4575). */
export function CashRegisterUsersDialog(props: Props) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  const { data, error, isLoading } = useCashRegisterUsers(props.siteId, props.registerId, open)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="max-sm:min-h-11"
          aria-label={`${t('cashRegisters.users.button')}: ${props.registerName}`}
        >
          {t('cashRegisters.users.button')}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t('cashRegisters.users.button')} · {props.registerName}
          </DialogTitle>
        </DialogHeader>
        {isLoading ? <SettingsTabLoadingState className="min-h-[120px]" /> : null}
        {data ? <UsersForm {...props} data={data} onSaved={() => setOpen(false)} /> : null}
        {error && !data ? (
          <p role="alert" className="text-sm text-destructive">{getErrorMessage(error, t('cashRegisters.users.loadFailed'))}</p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
