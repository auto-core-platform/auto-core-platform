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
  tenants: PlatformTenant[]
  onCreate: () => Promise<void>
  onOpenSimilar: (tenant: PlatformTenant) => void
}

export function PlatformTenantCreateDialog(props: Props) {
  const { t } = useTranslation('platform')
  const { form, onFormChange, isPending, onCreate } = props
  const { similarTenants, clear, confirmThen } = useSimilarTenantGuard(props.tenants, form.name)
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
              required
            />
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
              <Button type='submit' disabled={isPending}>
                {t('tenants.createDialog.submit')}
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
