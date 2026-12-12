import { useTranslation } from 'react-i18next'

import type { PlatformTenant } from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { TenantCharsLeft } from './TenantCharsLeft'
import { TENANT_NAME_MAX_LENGTH } from './tenant-slug'
import { Label } from '@/components/ui/label'
import { TenantSlugField } from './TenantSlugField'
import type { SlugTaken } from './tenant-slug-taken'
import { PlatformTenantSimilarWarning } from './PlatformTenantSimilarWarning'
import { useSimilarTenantGuard } from './similar-tenants'

export type TenantCreateForm = { name: string; slug: string; adminEmail: string }

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  form: TenantCreateForm
  slugTaken: SlugTaken | null
  onSlugEdited: () => void
  onFormChange: (patch: Partial<TenantCreateForm>) => void
  isPending: boolean
  onCreate: () => Promise<void>
  onOpenSimilar: (tenant: PlatformTenant) => void
}

export function PlatformTenantCreateDialog(props: Props) {
  const { t } = useTranslation('platform')
  const { form, onFormChange, isPending, onCreate } = props
  const { similarTenants, checking, clear, confirmThen } = useSimilarTenantGuard(form.name)
  const create = async () => {
    await onCreate()
    clear()
  }
  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    void confirmThen(create)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('tenants.createDialog.title')}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className='space-y-4'>
          <div className='space-y-2'>
            <Label htmlFor='tenant-name'>{t('tenants.form.name')}</Label>
            <Input
              id='tenant-name'
              value={form.name}
              onChange={(event) => onFormChange({ name: event.target.value })}
              maxLength={TENANT_NAME_MAX_LENGTH}
              aria-describedby='tenant-name-count'
              required
            />
            <TenantCharsLeft id='tenant-name-count' length={form.name.length} max={TENANT_NAME_MAX_LENGTH} />
          </div>

          <TenantSlugField
            id='tenant-slug'
            value={form.slug}
            suggestFrom={form.name}
            placeholder={t('tenants.createDialog.slugPlaceholder')}
            taken={props.slugTaken}
            onChange={(slug) => {
              props.onSlugEdited()
              onFormChange({ slug })
            }}
          />

          <div className='space-y-2'>
            <Label htmlFor='tenant-admin-email'>{t('tenants.createDialog.adminEmail')}</Label>
            <Input
              id='tenant-admin-email'
              type='email'
              value={form.adminEmail}
              onChange={(event) => onFormChange({ adminEmail: event.target.value })}
            />
          </div>

          {similarTenants.length > 0 ? (
            <PlatformTenantSimilarWarning
              similar={similarTenants}
              isPending={isPending}
              onOpenTenant={(tenant) => {
                clear()
                props.onOpenSimilar(tenant)
              }}
              onConfirm={() => void create()}
              onCancel={clear}
            />
          ) : (
            <DialogFooter>
              <Button type='submit' disabled={isPending || checking}>
                {t('tenants.createDialog.submit')}
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
