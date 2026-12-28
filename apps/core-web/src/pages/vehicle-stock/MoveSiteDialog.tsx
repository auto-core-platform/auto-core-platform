import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useMoveVehicleSite, useVehicleMoveTargets } from '@/api/vehicle-stock-move'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { MOVE_SITE_PARAM } from '@/features/actions/vehicle-stock-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { moveDisabledReasonKey, needsDraftConfirmation } from './move-site'

type Props = {
  vehicle: { id: string; location_id: string | null }
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The car now stands at another site than the page shows. */
  onMoved: () => void
}

const REASON_ID = 'move-site-reason'

type MoveMutation = ReturnType<typeof useMoveVehicleSite>

function useMoveSiteForm(vehicle: Props['vehicle'], move: MoveMutation, onMoved: () => void) {
  const { t } = useTranslation('vehicleStock')
  const targets = useVehicleMoveTargets(vehicle.id, true)
  const [siteId, setSiteId] = useState('')
  const [lotId, setLotId] = useState('')
  const sites = targets.data?.sites ?? []
  const site = sites.find((entry) => entry.id === siteId)
  const confirming = needsDraftConfirmation(move.error)
  const reasonKey = moveDisabledReasonKey(site, lotId)

  function choose(nextSite: string, nextLot: string) {
    move.reset()
    setSiteId(nextSite)
    setLotId(nextLot)
  }

  function submit() {
    if (!site || !vehicle.location_id) return
    move.mutate(
      {
        toSiteId: site.id,
        toLocationId: lotId,
        expectedLocationId: vehicle.location_id,
        ...(confirming ? { moveDraftSales: true } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('moveSite.done'), {
            description: confirming ? t('moveSite.invoiceAt', { site: site.name }) : undefined,
          })
          onMoved()
        },
      },
    )
  }

  return {
    targets,
    sites,
    site,
    siteId,
    lotId,
    choose,
    submit,
    confirming,
    error: move.error,
    canSubmit: Boolean(site && lotId) && !move.isPending,
    pending: move.isPending,
    reason: sites.length > 0 && reasonKey ? t(reasonKey) : null,
  }
}

type FormState = ReturnType<typeof useMoveSiteForm>

function TargetSelect({ id, label, value, options, disabled, onChange }: {
  id: string
  label: string
  value: string
  options: ReadonlyArray<{ id: string; name: string }>
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <select
        id={id}
        aria-required="true"
        className={`${mobileNativeSelectClass} min-h-11 md:min-h-9`}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t('moveSite.choose')}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>{option.name}</option>
        ))}
      </select>
    </div>
  )
}

function MoveSiteFields({ form }: { form: FormState }) {
  const { t } = useTranslation('vehicleStock')
  if (form.targets.isError) {
    return <p role="alert" className="text-sm text-destructive">{t('moveSite.loadFailed')}</p>
  }
  if (!form.targets.data) return null
  if (form.sites.length === 0) return <p className="text-sm">{t('moveSite.noSites')}</p>
  return (
    <>
      <TargetSelect
        id="move-site-target"
        label={t('moveSite.site')}
        value={form.siteId}
        options={form.sites}
        onChange={(siteId) => form.choose(siteId, '')}
      />
      <TargetSelect
        id="move-site-lot"
        label={t('moveSite.lot')}
        value={form.lotId}
        options={form.site?.lots ?? []}
        disabled={!form.site}
        onChange={(lotId) => form.choose(form.siteId, lotId)}
      />
    </>
  )
}

/** The refusal of the last attempt; the draft question is not shown as an error. */
function MoveSiteError({ error, confirming }: { error: Error | null; confirming: boolean }) {
  const { t } = useTranslation('vehicleStock')
  if (!error) return null
  return (
    <p role="alert" className={confirming ? 'text-sm' : 'text-sm text-destructive'}>
      {getErrorMessage(error, t('moveSite.failed'))}
    </p>
  )
}

function MoveSiteForm({ vehicle, move, onClose, onMoved }: {
  vehicle: Props['vehicle']
  move: MoveMutation
  onClose: () => void
  onMoved: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const { t: tCommon } = useTranslation('common')
  const form = useMoveSiteForm(vehicle, move, onMoved)

  return (
    <>
      <div className="grid gap-4 py-2">
        <MoveSiteFields form={form} />
        <MoveSiteError error={form.error} confirming={form.confirming} />
      </div>
      <DialogFooter>
        <Button variant="outline" className="max-sm:min-h-11" disabled={form.pending} onClick={onClose}>
          {tCommon('actions.cancel')}
        </Button>
        <div className="grid gap-1">
          <Button
            className="max-sm:min-h-11"
            disabled={!form.canSubmit}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, form.reason)}
            data-action-id="vehicleStock.moveSite"
            onClick={form.submit}
          >
            {form.confirming ? t('moveSite.submitWithDraft') : t('moveSite.submit')}
          </Button>
          <DisabledReason id={REASON_ID} reason={form.reason} />
        </div>
      </DialogFooter>
    </>
  )
}

export function MoveSiteDialog({ vehicle, open, onOpenChange, onMoved }: Props) {
  const { t } = useTranslation('vehicleStock')
  const move = useMoveVehicleSite(vehicle.id)

  // A running move cannot be closed away: its result decides what the page may still show.
  function handleOpenChange(next: boolean) {
    if (move.isPending) return
    if (!next) move.reset()
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('moveSite.title')}</DialogTitle>
        </DialogHeader>
        {/* Mounted per opening, so a new attempt starts empty. */}
        <MoveSiteForm vehicle={vehicle} move={move} onClose={() => handleOpenChange(false)} onMoved={onMoved} />
      </DialogContent>
    </Dialog>
  )
}

/** Opens the dialog from `?move=1` (page button and Cmd+K). */
export function MoveSiteHost({ vehicle }: { vehicle: Props['vehicle'] }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  return (
    <MoveSiteDialog
      vehicle={vehicle}
      open={searchParams.has(MOVE_SITE_PARAM)}
      onOpenChange={(open) => {
        if (open) return
        const next = new URLSearchParams(searchParams)
        next.delete(MOVE_SITE_PARAM)
        setSearchParams(next, { replace: true })
      }}
      // This page only loads at the source site; `replace` keeps "back" from returning to it.
      onMoved={() => navigate(APP_ROUTE_PATHS.vehicleStock, { replace: true })}
    />
  )
}
