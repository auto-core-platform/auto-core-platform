import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type CashRegisterUsers, useCashRegisterUsers, useSetCashRegisterUsers } from '@/api/cash-registers'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'

type Props = { siteId: string; registerId: string; registerName: string }

function UsersForm({ siteId, registerId, data, onSaved }: Props & { data: CashRegisterUsers; onSaved: () => void }) {
  const { t } = useTranslation('settings')
  const save = useSetCashRegisterUsers(siteId, registerId)
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set(data.userIds))

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    try {
      // Only people who can still be chosen; the server refuses the rest.
      await save.mutateAsync(data.candidates.map((user) => user.id).filter((id) => selected.has(id)))
      toast.success(t('cashRegisters.users.saved'))
      onSaved()
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashRegisters.users.saveFailed')))
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('cashRegisters.users.allHint')}</p>
      {data.candidates.length > 0 ? (
        <ul className="max-h-[50vh] overflow-y-auto">
          {data.candidates.map((user) => (
            <li key={user.id}>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <Checkbox checked={selected.has(user.id)} onCheckedChange={(on) => toggle(user.id, on === true)} />
                <span className="break-words">{user.name ?? t('cashRegisters.users.unnamed')}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">{t('cashRegisters.users.none')}</p>
      )}
      <DialogFooter>
        <Button type="submit" className="max-sm:min-h-11" disabled={save.isPending}>
          {t('cashRegisters.users.save')}
        </Button>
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
