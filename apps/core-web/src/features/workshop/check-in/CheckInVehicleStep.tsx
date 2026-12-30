import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { UnreadableCheckbox } from '@/components/workshop/UnreadableCheckbox'
import { CheckInOdometerField } from './CheckInOdometerField'
import { WorkshopCheckInInspectionChecklist } from './WorkshopCheckInInspectionChecklist'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { CHECK_IN_TYRE_SEASONS } from './check-in-zones'
import { Textarea } from '@/components/ui/textarea'

type Props = {
  orderId: string
  vehicleId: string | null | undefined
  draft: CheckInDraftSnapshot
  readOnly: boolean
  showChecklistErrors: boolean
  onPatch: (patch: Partial<CheckInDraftSnapshot>) => void
  /** True while the typed km are not saved: invalid text or an unconfirmed lower value. */
  onOdometerPendingChange: (pending: boolean) => void
  onPatchCondition: (patch: Partial<CheckInDraftSnapshot['condition']>) => void
}

/** Empty input stays "not captured" (null); it never turns into 0. */
function parseOptionalInt(raw: string): number | null {
  const value = Number.parseInt(raw, 10)
  return Number.isNaN(value) ? null : value
}

export function CheckInVehicleStep({
  orderId,
  vehicleId,
  draft,
  readOnly,
  showChecklistErrors,
  onPatch,
  onOdometerPendingChange,
  onPatchCondition,
}: Props) {
  const { t } = useTranslation('workshop')
  const [warningLightsInput, setWarningLightsInput] = useState(
    draft.warning_lights.join(', '),
  )

  useEffect(() => {
    setWarningLightsInput(draft.warning_lights.join(', '))
  }, [draft.warning_lights])

  const commitWarningLights = () => {
    const parts = warningLightsInput
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    onPatch({ warning_lights: parts })
  }

  return (
    <div className="space-y-8" data-testid="check-in-step-vehicle">
      <section aria-labelledby="check-in-mileage-heading" className="space-y-4">
        <h2 id="check-in-mileage-heading" className="text-xl font-semibold">
          {t('checkIn.steps.vehicle.mileageTitle')}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <CheckInOdometerField
            // A fresh field drops half-typed text when "not readable" changes.
            key={String(draft.odometer_unreadable)}
            unreadable={draft.odometer_unreadable === true}
            onUnreadableChange={(checked) =>
              onPatch({ odometer_unreadable: checked, ...(checked ? { odometer: null } : {}) })
            }
            orderId={orderId}
            vehicleId={vehicleId}
            value={draft.odometer}
            readOnly={readOnly}
            onChange={(odometer) => onPatch({ odometer })}
            onPendingChange={onOdometerPendingChange}
          />
          <div className="space-y-2">
            <Label htmlFor="check-in-fuel">{t('checkIn.fields.fuelLevel')}</Label>
            <Input
              id="check-in-fuel"
              type="number"
              inputMode="numeric"
              min={0}
              max={100}
              className="min-h-11"
              disabled={readOnly || draft.fuel_level_unreadable}
              value={draft.fuel_level ?? ''}
              onChange={(event) => {
                const value = parseOptionalInt(event.target.value)
                onPatch({ fuel_level: value === null ? null : Math.min(100, Math.max(0, value)) })
              }}
            />
            <UnreadableCheckbox
              name="fuel"
              disabled={readOnly}
              checked={draft.fuel_level_unreadable === true}
              onChange={(checked) =>
                onPatch({ fuel_level_unreadable: checked, ...(checked ? { fuel_level: null } : {}) })
              }
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="check-in-belongings-heading" className="space-y-4">
        <h2 id="check-in-belongings-heading" className="text-xl font-semibold">
          {t('checkIn.steps.vehicle.belongingsTitle')}
        </h2>
        <div className="space-y-2">
          <Label htmlFor="check-in-items-left">{t('checkIn.fields.itemsLeft')}</Label>
          <Textarea
            id="check-in-items-left"
            className="flex min-h-[88px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm"
            disabled={readOnly}
            value={draft.items_left}
            onChange={(event) => onPatch({ items_left: event.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="check-in-key-count">{t('checkIn.fields.keyCount')}</Label>
          <Input
            id="check-in-key-count"
            type="number"
            min={0}
            max={10}
            className="min-h-11 max-w-[160px]"
            disabled={readOnly}
            value={draft.key_count}
            onChange={(event) =>
              onPatch({
                key_count: Math.min(
                  10,
                  Math.max(0, Number.parseInt(event.target.value, 10) || 0),
                ),
              })
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="check-in-key-tag">{t('checkIn.fields.keyTag')}</Label>
          <Input
            id="check-in-key-tag"
            className="min-h-11 max-w-[160px]"
            autoComplete="off"
            maxLength={20}
            disabled={readOnly}
            value={draft.key_tag ?? ''}
            onChange={(event) => onPatch({ key_tag: event.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="check-in-warning-lights">{t('checkIn.fields.warningLights')}</Label>
          <Input
            id="check-in-warning-lights"
            className="min-h-11"
            disabled={readOnly}
            placeholder={t('checkIn.fields.warningLightsPlaceholder')}
            value={warningLightsInput}
            onChange={(event) => setWarningLightsInput(event.target.value)}
            onBlur={commitWarningLights}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="check-in-tyre-season">{t('checkIn.fields.tyreSeason')}</Label>
          <Select
            disabled={readOnly}
            value={draft.condition.tyre_season}
            onValueChange={(value) =>
              onPatchCondition({
                tyre_season: value as CheckInDraftSnapshot['condition']['tyre_season'],
              })
            }
          >
            <SelectTrigger id="check-in-tyre-season" className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHECK_IN_TYRE_SEASONS.map((season) => (
                <SelectItem key={season} value={season} className="min-h-11">
                  {t(`checkIn.tyreSeason.${season}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <WorkshopCheckInInspectionChecklist orderId={orderId} showRequiredErrors={showChecklistErrors} />
    </div>
  )
}
