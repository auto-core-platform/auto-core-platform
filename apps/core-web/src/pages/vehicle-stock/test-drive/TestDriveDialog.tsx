import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'

import { can } from '@/access/access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { useCreateVehicleTestDrive } from '@/api/vehicle-test-drives'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { guardDateSave } from '@/components/ui/date-guard'
import { useActionAccess } from '@/features/actions/use-action-access'
import { isVehicleStockSellable, TEST_DRIVE_PARAM } from '@/features/actions/vehicle-stock-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { emptyTestDriveForm, testDriveBlock, testDriveInput, withCustomer, type TestDriveForm } from './test-drive-form'

type Vehicle = Pick<VehicleStockDetail, 'id' | 'stock_status' | 'plate'>

function TextField(props: { id: string; label: string; type?: string; maxLength?: number; value: string; onChange: (value: string) => void }) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={props.id} className={REQUIRED_LABEL_CLASS}>{props.label}</Label>
      <Input
        id={props.id}
        type={props.type}
        maxLength={props.maxLength}
        className="min-h-11"
        aria-required
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  )
}

function TestDriveFields({ form, change }: { form: TestDriveForm; change: (next: TestDriveForm) => void }) {
  const { t } = useTranslation('vehicleStock')
  const set = (patch: Partial<TestDriveForm>) => change({ ...form, ...patch })
  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <div id="test-drive-customer" className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('testDrive.customer')}</div>
        <CustomerSearch value={form.customer} onChange={(customer) => change(withCustomer(form, customer))} labelledBy="test-drive-customer" />
      </div>
      <TextField id="test-drive-driver" label={t('testDrive.driver')} maxLength={200} value={form.driverName} onChange={(driverName) => set({ driverName })} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField id="test-drive-from" label={t('testDrive.from')} type="datetime-local" value={form.startsAt} onChange={(startsAt) => set({ startsAt })} />
        <TextField id="test-drive-to" label={t('testDrive.to')} type="datetime-local" value={form.endsAt} onChange={(endsAt) => set({ endsAt })} />
      </div>
      <TextField id="test-drive-plate" label={t('testDrive.plate')} maxLength={20} value={form.plate} onChange={(plate) => set({ plate })} />
      <div className="grid gap-1">
        <Label htmlFor="test-drive-damages">{t('testDrive.damages')}</Label>
        <Textarea id="test-drive-damages" rows={2} maxLength={500} value={form.knownDamages} onChange={(event) => set({ knownDamages: event.target.value })} />
      </div>
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox id="test-drive-licence" aria-required checked={form.licenceChecked} onCheckedChange={(checked) => set({ licenceChecked: checked === true })} />
        <Label htmlFor="test-drive-licence" className={`flex-1 py-2 ${REQUIRED_LABEL_CLASS}`}>{t('testDrive.licence')}</Label>
      </div>
    </div>
  )
}

/** Mounted only while open, so every opening starts with the current time and plate. */
function TestDriveDialog({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const create = useCreateVehicleTestDrive(vehicle.id)
  const [form, setForm] = useState(() => emptyTestDriveForm(vehicle.plate))
  const reasonId = useId()
  const block = testDriveBlock(form)
  const reason = block ? t(`testDrive.blocked.${block}`) : null

  const save = async () => {
    if (!form.customer) return
    try {
      const saved = await create.mutateAsync(testDriveInput({ ...form, customer: form.customer }))
      navigate(APP_ROUTE_PATHS.vehicleTestDrivePrint.replace(':id', saved.id))
    } catch (error) {
      toast.error(getErrorMessage(error, t('testDrive.failed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('testDrive.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('testDrive.title')}</DialogDescription>
        </DialogHeader>
        <TestDriveFields form={form} change={setForm} />
        <DialogFooter>
          <Button variant="outline" className="min-h-11" onClick={onClose}>{t('testDrive.cancel')}</Button>
          <div className="flex flex-col gap-1">
            <Button
              className="min-h-11"
              disabled={block !== null || create.isPending}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
              onClick={guardDateSave(save)}
            >
              {t('testDrive.save')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TestDriveHost({ vehicle }: { vehicle: Vehicle }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const access = useActionAccess()
  const open = searchParams.has(TEST_DRIVE_PARAM)
  if (!open || !isVehicleStockSellable(vehicle) || !can(access, 'vehicle_sale.create')) return null
  const close = () => {
    const next = new URLSearchParams(searchParams)
    next.delete(TEST_DRIVE_PARAM)
    setSearchParams(next, { replace: true })
  }
  return <TestDriveDialog vehicle={vehicle} onClose={close} />
}
