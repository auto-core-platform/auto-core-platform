import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { CheckInDamageMarker } from '@/api/workshop-check-in'
import {
  CHECK_IN_DAMAGE_TYPES,
  CHECK_IN_ZONE_IDS,
  type CheckInDamageType,
  type CheckInZoneId,
} from './check-in-zones'
import { CheckInVehicleSketch } from './CheckInVehicleSketch'
import type { CheckInDamageEditor } from './useCheckInDamageEditor'

const REASON_ID = 'check-in-add-marker-reason'

type Props = {
  editor: CheckInDamageEditor
  markers: CheckInDamageMarker[]
  readOnly: boolean
}

function DamageForm({ editor, readOnly }: Omit<Props, 'markers'>) {
  const { t } = useTranslation('workshop')
  const { form, reason } = editor
  const shownReason = readOnly ? null : reason
  return (
    <div className="space-y-3">
      <Label htmlFor="check-in-zone" className={REQUIRED_LABEL_CLASS}>
        {t('checkIn.fields.damageZone')}
      </Label>
      <Select
        disabled={readOnly}
        value={form.zoneId ?? ''}
        onValueChange={(value) => editor.update({ zoneId: value as CheckInZoneId })}
      >
        <SelectTrigger id="check-in-zone" className="min-h-11" aria-required>
          <SelectValue placeholder={t('checkIn.damage.zonePlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {CHECK_IN_ZONE_IDS.map((id) => (
            <SelectItem key={id} value={id} className="min-h-11">
              {t(`checkIn.zones.${id}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label htmlFor="check-in-damage-type" className={REQUIRED_LABEL_CLASS}>
        {t('checkIn.fields.damageType')}
      </Label>
      <Select
        disabled={readOnly}
        value={form.damageType ?? ''}
        onValueChange={(value) => editor.update({ damageType: value as CheckInDamageType })}
      >
        <SelectTrigger id="check-in-damage-type" className="min-h-11" aria-required>
          <SelectValue placeholder={t('checkIn.damage.typePlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {CHECK_IN_DAMAGE_TYPES.map((type) => (
            <SelectItem key={type} value={type} className="min-h-11">
              {t(`checkIn.damageTypes.${type}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label htmlFor="check-in-damage-note">{t('checkIn.fields.damageNote')}</Label>
      <Input
        id="check-in-damage-note"
        className="min-h-11"
        disabled={readOnly}
        value={form.note}
        onChange={(event) => editor.update({ note: event.target.value })}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          data-action-exempt="ui-state"
          type="button"
          className="min-h-11"
          disabled={readOnly || Boolean(reason)}
          aria-describedby={disabledReasonDescribedBy(REASON_ID, shownReason)}
          onClick={editor.save}
          data-testid="check-in-add-marker"
        >
          {form.editingId ? t('checkIn.damage.save') : t('checkIn.actions.addDamageMarker')}
        </Button>
        {form.editingId && (
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={editor.reset}
          >
            {t('checkIn.damage.cancel')}
          </Button>
        )}
      </div>
      <DisabledReason id={REASON_ID} reason={shownReason} />
    </div>
  )
}

function DamageList({ editor, markers, readOnly }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <ul className="space-y-2" aria-label={t('checkIn.damageListAria')}>
      {markers.length === 0 ? (
        <li className="text-sm text-muted-foreground">{t('checkIn.damageEmpty')}</li>
      ) : (
        markers.map((marker) => {
          const zone = t(`checkIn.zones.${marker.zone_id as CheckInZoneId}`)
          return (
            <li
              key={marker.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
              data-testid="check-in-damage-marker"
            >
              <span className="min-w-0 break-words">
                <span className="font-medium">{zone}</span>
                {' · '}
                {t(`checkIn.damageTypes.${marker.type}`)}
                {marker.note ? ` — ${marker.note}` : ''}
              </span>
              {!readOnly && (
                <span className="flex gap-2">
                  <Button
                    data-action-exempt="ui-state"
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    aria-label={t('checkIn.damage.editAria', { zone })}
                    onClick={() => editor.edit(marker)}
                  >
                    {t('checkIn.damage.edit')}
                  </Button>
                  <Button
                    data-action-exempt="ui-state"
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    aria-label={t('checkIn.damage.removeAria', { zone })}
                    onClick={() => editor.remove(marker.id)}
                  >
                    {t('checkIn.damage.remove')}
                  </Button>
                </span>
              )}
            </li>
          )
        })
      )}
    </ul>
  )
}

export function CheckInDamageSection({ editor, markers, readOnly }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <section aria-labelledby="check-in-damage-heading" className="space-y-4">
      <h2 id="check-in-damage-heading" className="text-xl font-semibold">
        {t('checkIn.steps.condition.damageTitle')}
      </h2>
      <div className="grid gap-6 lg:grid-cols-2">
        <CheckInVehicleSketch
          selectedZoneId={editor.form.zoneId}
          markedZoneIds={new Set(markers.map((marker) => marker.zone_id))}
          disabled={readOnly}
          onZoneSelect={(zoneId) => editor.update({ zoneId })}
        />
        <DamageForm editor={editor} readOnly={readOnly} />
        <DamageList editor={editor} markers={markers} readOnly={readOnly} />
      </div>
    </section>
  )
}
