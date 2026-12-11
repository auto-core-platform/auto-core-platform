import { useState } from 'react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useAddLaborPackageVersion,
  useCreateLaborPackage,
  useLaborPackages,
  useUpdateLaborPackage,
  type LaborPackage,
} from '@/api/labor-packages'
import { SettingsSubsectionHeading } from '@/components/settings/SettingsSectionHeading'
import {
  buildPackageVersionPayload,
  emptyPackageVersion,
  latestVersion,
  validatePackageVersion,
  type PackageVersionError,
  versionToForm,
  type PackageVersionForm,
} from '@/components/settings/labor-package-model'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { PackageVersionFields } from './PackageVersionFields'

type Editing = { mode: 'create' } | { mode: 'version'; pkg: LaborPackage }

const todayIso = () => {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Labor packages (fixed prices with versions) in the labor settings. */
export function LaborPackagesSection() {
  const { t } = useTranslation('settings')
  const packages = useLaborPackages(true)
  const update = useUpdateLaborPackage()
  const canManage = can(useAccess(), 'labor.operation.manage')
  const [editing, setEditing] = useState<Editing | null>(null)

  const toggleActive = async (pkg: LaborPackage) => {
    try {
      await update.mutateAsync({ id: pkg.id, data: { isActive: !pkg.is_active } })
    } catch (error) {
      toast.error(getErrorMessage(error, t('labor.packages.saveFailed')))
    }
  }

  const items = packages.data?.pages.flatMap((page) => page.items ?? []) ?? []
  return (
    <section className="space-y-3" aria-labelledby="labor-packages-heading" data-testid="labor-packages-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SettingsSubsectionHeading id="labor-packages-heading" title={t('labor.packages.title')} />
        {canManage ? (
          <Button type="button" className="min-h-11" onClick={() => setEditing({ mode: 'create' })}>
            {t('labor.packages.create')}
          </Button>
        ) : null}
      </div>
      {packages.isLoading ? (
        <p className="text-sm text-muted-foreground">{t('labor.packages.loading')}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="labor-packages-empty">
          {t('labor.packages.empty')}
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {items.map((pkg) => {
            const latest = latestVersion(pkg)
            return (
              <li key={pkg.id} className="flex flex-wrap items-center gap-2 p-3" data-testid={`labor-package-${pkg.code}`}>
                <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                  <p className="break-words font-medium">
                    {pkg.code} · {pkg.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('labor.packages.versionSummary', { version: latest?.version ?? 0 })}
                    {latest?.fixed_price_net ? ` · ${formatCurrency(Number(latest.fixed_price_net))}` : ''}
                    {pkg.is_active ? '' : ` · ${t('labor.packages.inactive')}`}
                  </p>
                </div>
                {canManage ? (
                  <>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing({ mode: 'version', pkg })}>
                      {t('labor.packages.newVersion')}
                    </Button>
                    <Button type="button" variant="outline" className="min-h-11" disabled={update.isPending} onClick={() => void toggleActive(pkg)}>
                      {pkg.is_active ? t('labor.packages.deactivate') : t('labor.packages.activate')}
                    </Button>
                  </>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {packages.hasNextPage ? (
        <Button type='button' variant='outline' className='min-h-11' disabled={packages.isFetchingNextPage} onClick={() => void packages.fetchNextPage()}>
          {t('labor.packages.loadMore')}
        </Button>
      ) : null}
      {editing ? <PackageDialog editing={editing} onClose={() => setEditing(null)} /> : null}
    </section>
  )
}

function initialForm(editing: Editing): PackageVersionForm {
  const latest = editing.mode === 'version' ? latestVersion(editing.pkg) : undefined
  return latest ? { ...versionToForm(latest), validFrom: todayIso(), validTo: '' } : emptyPackageVersion(todayIso())
}

function PackageErrors({ headerMissing, errors }: { headerMissing: boolean; errors: PackageVersionError[] }) {
  const { t } = useTranslation('settings')
  return (
    <ul className="space-y-0.5 rounded-md border border-destructive/40 p-2 text-sm text-destructive" role="alert" data-testid="package-errors">
      {headerMissing ? <li>{t('labor.packages.errors.header')}</li> : null}
      {errors.map((error) => (
        <li key={error}>{t(`labor.packages.errors.${error}`)}</li>
      ))}
    </ul>
  )
}

function PackageDialog({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const { t } = useTranslation('settings')
  const create = useCreateLaborPackage()
  const addVersion = useAddLaborPackageVersion()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [form, setForm] = useState<PackageVersionForm>(() => initialForm(editing))
  const [touched, setTouched] = useState(false)

  const errors = validatePackageVersion(form)
  const headerMissing = editing.mode === 'create' && (!code.trim() || !name.trim())
  const pending = create.isPending || addVersion.isPending

  const save = async () => {
    setTouched(true)
    if (errors.length > 0 || headerMissing) return
    const version = buildPackageVersionPayload(form)
    try {
      if (editing.mode === 'create') {
        await create.mutateAsync({ code: code.trim(), name: name.trim(), version })
      } else {
        await addVersion.mutateAsync({ id: editing.pkg.id, data: version })
      }
      toast.success(t('labor.packages.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('labor.packages.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editing.mode === 'create' ? t('labor.packages.create') : t('labor.packages.newVersionFor', { code: editing.pkg.code })}
          </DialogTitle>
        </DialogHeader>
        {touched && (headerMissing || errors.length > 0) ? <PackageErrors headerMissing={headerMissing} errors={errors} /> : null}
        {editing.mode === 'create' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="package-code">{t('labor.packages.code')}</Label>
              <Input id="package-code" className="min-h-11" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="package-name">{t('labor.packages.name')}</Label>
              <Input id="package-name" className="min-h-11" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </div>
        ) : null}
        <PackageVersionFields form={form} onChange={setForm} />
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t('labor.packages.cancel')}
          </Button>
          <Button type="button" className="min-h-11" disabled={pending} onClick={() => void save()}>
            {t('labor.packages.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
