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
  isPackageCurrentlyValid,
  latestVersion,
  listedVersion,
  packageBrand,
  validatePackageVersion,
  type PackageVersionError,
  versionToForm,
  type PackageVersionForm,
} from '@/components/settings/labor-package-model'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { normalizeApiError } from '@/api/api-error'
import { formatCurrency } from '@/lib/utils'
import { formatDate } from '@/lib/format'
import { PackageVersionFields } from './PackageVersionFields'
import { guardDateSave } from '@/components/ui/date-guard'

const ITEM_REFERENCE_CODES = new Set(['LABOR_PACKAGE_OPERATION_NOT_FOUND', 'LABOR_PACKAGE_PART_NOT_FOUND'])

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
  const [onlyCurrent, setOnlyCurrent] = useState(false)

  const toggleActive = async (pkg: LaborPackage) => {
    try {
      await update.mutateAsync({ id: pkg.id, data: { isActive: !pkg.is_active } })
    } catch (error) {
      toast.error(getErrorMessage(error, t('labor.packages.saveFailed')))
    }
  }

  const today = todayIso()
  const all = packages.data?.pages.flatMap((page) => page.items ?? []) ?? []
  const items = onlyCurrent ? all.filter((pkg) => isPackageCurrentlyValid(pkg, today)) : all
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
      <CurrentFilter active={onlyCurrent} onToggle={() => setOnlyCurrent((value) => !value)} />
      <PackageList
        loading={packages.isLoading}
        total={all.length}
        items={items}
        today={today}
        canManage={canManage}
        busy={update.isPending}
        onNewVersion={(pkg) => setEditing({ mode: 'version', pkg })}
        onToggle={(pkg) => void toggleActive(pkg)}
      />
      {packages.hasNextPage ? (
        <Button type='button' variant='outline' className='min-h-11' disabled={packages.isFetchingNextPage} onClick={() => void packages.fetchNextPage()}>
          {t('labor.packages.loadMore')}
        </Button>
      ) : null}
      {editing ? <PackageDialog editing={editing} onClose={() => setEditing(null)} /> : null}
    </section>
  )
}

type PackageVersionView = NonNullable<ReturnType<typeof listedVersion>>

function PackagePrice({ version }: { version: PackageVersionView | undefined }) {
  const { t } = useTranslation('settings')
  return version?.fixed_price_net
    ? `${t('labor.packages.priceFixed')} ${formatCurrency(Number(version.fixed_price_net))}`
    : t('labor.packages.priceCalculated')
}

function PackageValidity({ version }: { version: PackageVersionView }) {
  const { t } = useTranslation('settings')
  const validTo = version.valid_to as unknown as string | null
  return `${formatDate(version.valid_from)} – ${validTo ? formatDate(validTo) : t('labor.packages.openEnd')}`
}

type PackageListProps = {
  loading: boolean
  total: number
  items: LaborPackage[]
  today: string
  canManage: boolean
  busy: boolean
  onNewVersion: (pkg: LaborPackage) => void
  onToggle: (pkg: LaborPackage) => void
}

function PackageList({ loading, total, items, today, canManage, busy, onNewVersion, onToggle }: PackageListProps) {
  const { t } = useTranslation('settings')
  if (loading) return <p className="text-sm text-muted-foreground">{t('labor.packages.loading')}</p>
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="labor-packages-empty">
        {total > 0 ? t('labor.packages.emptyFiltered') : t('labor.packages.empty')}
      </p>
    )
  }
  return (
    <ul className="divide-y rounded-md border">
      {items.map((pkg) => (
        <PackageRow
          key={pkg.id}
          pkg={pkg}
          today={today}
          canManage={canManage}
          busy={busy}
          onNewVersion={() => onNewVersion(pkg)}
          onToggle={() => onToggle(pkg)}
        />
      ))}
    </ul>
  )
}

function CurrentFilter({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useTranslation('settings')
  return (
    <Button
      type="button"
      variant={active ? 'default' : 'outline'}
      className="min-h-11"
      aria-pressed={active}
      data-testid="labor-packages-filter-current"
      onClick={onToggle}
    >
      {t('labor.packages.filterCurrent')}
    </Button>
  )
}

function PackageMeta({ pkg, today }: { pkg: LaborPackage; today: string }) {
  const { t } = useTranslation('settings')
  const latest = listedVersion(pkg, today)
  return (
    <p className="text-xs text-muted-foreground" data-testid={`labor-package-meta-${pkg.code}`}>
      {t('labor.packages.versionSummary', { version: latest?.version ?? 0 })} · <PackagePrice version={latest} />
      {latest ? <> · <PackageValidity version={latest} /></> : null}
      {' · '}
      {t('labor.packages.itemCount', { count: latest?.items.length ?? 0 })} · {packageBrand(pkg, latest) ?? t('labor.packages.allBrands')}
      {pkg.is_active ? '' : ` · ${t('labor.packages.inactive')}`}
    </p>
  )
}

type PackageRowProps = { pkg: LaborPackage; today: string; canManage: boolean; busy: boolean; onNewVersion: () => void; onToggle: () => void }

function PackageRow({ pkg, today, canManage, busy, onNewVersion, onToggle }: PackageRowProps) {
  const { t } = useTranslation('settings')
  return (
    <li className="flex flex-wrap items-center gap-2 p-3" data-testid={`labor-package-${pkg.code}`}>
      <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
        <p className="break-words font-medium">
          {pkg.code} · {pkg.name}
        </p>
        <PackageMeta pkg={pkg} today={today} />
      </div>
      {canManage ? (
        <>
          <Button type="button" variant="outline" className="min-h-11" onClick={onNewVersion}>
            {t('labor.packages.newVersion')}
          </Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={onToggle}>
            {pkg.is_active ? t('labor.packages.deactivate') : t('labor.packages.activate')}
          </Button>
        </>
      ) : null}
    </li>
  )
}

function initialForm(editing: Editing): PackageVersionForm {
  const latest = editing.mode === 'version' ? latestVersion(editing.pkg) : undefined
  return latest ? { ...versionToForm(latest), validFrom: todayIso(), validTo: '' } : emptyPackageVersion(todayIso())
}

/** An unknown code/SKU is shown at the position it names; any other failure is a toast. */
function reportSaveError(error: unknown, fallback: string, setItemErrors: (errors: Record<number, string>) => void) {
  const message = getErrorMessage(error, fallback)
  const position = Number(normalizeApiError(error)?.params.position)
  if (ITEM_REFERENCE_CODES.has(getErrorCode(error) ?? '') && position >= 1) {
    setItemErrors({ [position - 1]: message })
    return
  }
  toast.error(message)
}

function PackageErrors({ visible, headerMissing, errors }: { visible: boolean; headerMissing: boolean; errors: PackageVersionError[] }) {
  const { t } = useTranslation('settings')
  if (!visible || (!headerMissing && errors.length === 0)) return null
  return (
    <ul className="space-y-0.5 rounded-md border border-destructive/40 p-2 text-sm text-destructive" role="alert" data-testid="package-errors">
      {headerMissing ? <li>{t('labor.packages.errors.header')}</li> : null}
      {errors.map((error) => (
        <li key={error}>{t(`labor.packages.errors.${error}`)}</li>
      ))}
    </ul>
  )
}

function PackageHeaderFields({ code, name, onCode, onName }: { code: string; name: string; onCode: (v: string) => void; onName: (v: string) => void }) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <Label htmlFor="package-code">{t('labor.packages.code')}</Label>
        <Input id="package-code" className="min-h-11" value={code} onChange={(e) => onCode(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="package-name">{t('labor.packages.name')}</Label>
        <Input id="package-name" className="min-h-11" value={name} onChange={(e) => onName(e.target.value)} />
      </div>
    </div>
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
  const [itemErrors, setItemErrors] = useState<Record<number, string>>({})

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
      reportSaveError(error, t('labor.packages.saveFailed'), setItemErrors)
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
        <PackageErrors visible={touched} headerMissing={headerMissing} errors={errors} />
        {editing.mode === 'create' ? <PackageHeaderFields code={code} name={name} onCode={setCode} onName={setName} /> : null}
        <PackageVersionFields form={form} itemErrors={itemErrors} onChange={(next) => { setItemErrors({}); setForm(next) }} />
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t('labor.packages.cancel')}
          </Button>
          <Button type="button" className="min-h-11" disabled={pending} onClick={guardDateSave(save)}>
            {t('labor.packages.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
