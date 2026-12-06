import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { PlatformTenant } from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type TenantStatusActionProps = {
  tenant: PlatformTenant
  isPending: boolean
  /** The tenant the signed-in super admin works in: deactivating it would lock them out. */
  isOwnTenant?: boolean
  onConfirm: (nextIsActive: boolean) => Promise<boolean>
}

/** Own action for (de)activating a tenant; deactivation needs a confirmation (name typed when members exist). */
export function TenantStatusAction({ tenant, isPending, isOwnTenant = false, onConfirm }: TenantStatusActionProps) {
  const { t } = useTranslation('platform')
  const [open, setOpen] = React.useState(false)
  const [confirmName, setConfirmName] = React.useState('')

  const deactivating = tenant.isActive
  const needsName = deactivating && tenant.memberCount > 0
  const nameMatches = !needsName || confirmName.trim() === tenant.name

  const close = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) setConfirmName('')
  }

  const handleConfirm = async () => {
    if (await onConfirm(!tenant.isActive)) close(false)
  }

  const count = tenant.memberCount
  let consequence = t('tenants.activate.consequence')
  if (needsName) consequence = t('tenants.deactivate.consequence', { count })
  else if (deactivating) consequence = t('tenants.deactivate.consequenceNoMembers')

  return (
    <>
      <Button
        type='button'
        variant={deactivating ? 'destructive' : 'outline'}
        className='min-h-11 sm:min-h-9'
        disabled={deactivating && isOwnTenant}
        onClick={() => setOpen(true)}
      >
        {deactivating ? t('tenants.deactivate.button') : t('tenants.activate.button')}
      </Button>

      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{deactivating
                ? t('tenants.deactivate.title', { name: tenant.name })
                : t('tenants.activate.title', { name: tenant.name })}</DialogTitle>
            <DialogDescription className='sr-only'>{t('tenants.statusDialog.srDescription')}</DialogDescription>
          </DialogHeader>

          <p className='text-sm'>{consequence}</p>

          {needsName ? (
            <div className='space-y-2'>
              <Label htmlFor='tenant-deactivate-confirm'>
                {t('tenants.deactivate.confirmLabel', { name: tenant.name })}
              </Label>
              <Input
                id='tenant-deactivate-confirm'
                value={confirmName}
                onChange={(event) => setConfirmName(event.target.value)}
                autoComplete='off'
              />
            </div>
          ) : null}

          <DialogFooter>
            <Button type='button' variant='outline' className='min-h-11 sm:min-h-9' onClick={() => close(false)}>
              {t('tenants.statusDialog.cancel')}
            </Button>
            <Button
              type='button'
              variant={deactivating ? 'destructive' : 'default'}
              className='min-h-11 sm:min-h-9'
              disabled={isPending || !nameMatches}
              onClick={() => void handleConfirm()}
            >
              {deactivating ? t('tenants.deactivate.confirm') : t('tenants.activate.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
