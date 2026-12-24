import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { WorkshopExtraWorkIssued } from '@/api/workshop-extra-work'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { canMoveIssued, issuedLinePath, type IssuedBearer, type IssuedChoice } from '@/features/workshop/extra-work-issued'

const BEARERS: IssuedBearer[] = ['INTERNAL', 'GOODWILL']

interface Props {
  orderId: string
  issued: WorkshopExtraWorkIssued | undefined
  failed: boolean
  onRetry: () => void
  choice: IssuedChoice
  onChange: (patch: Partial<IssuedChoice>) => void
  onLeave: () => void
}

function IssuedLines({ orderId, issued, onLeave }: { orderId: string; issued: WorkshopExtraWorkIssued; onLeave: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ul className="space-y-1">
      {issued.issued_lines.map((line) => (
        <li key={line.line_id} className="flex flex-wrap items-center justify-between gap-x-3">
          <span className="min-w-0 break-words">{line.description}</span>
          <Link
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            to={issuedLinePath(orderId, line.task_id, line.line_id)}
            aria-label={t('extraWork.issued.undoAria', { part: line.description })}
            onClick={onLeave}
          >
            {t('extraWork.issued.undo')}
          </Link>
        </li>
      ))}
    </ul>
  )
}

function MoveFields({ choice, onChange, goodwillOpen }: Pick<Props, 'choice' | 'onChange'> & { goodwillOpen: boolean }) {
  const { t } = useTranslation(['workshop', 'enums'])
  return (
    <>
      <fieldset className="space-y-1">
        <legend className="font-medium">{t('workshop:extraWork.issued.bearer')}</legend>
        <div className="grid grid-cols-2 gap-2">
          {BEARERS.map((bearer) => (
            <label key={bearer} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-2">
              <input
                type="radio"
                name="extra-work-bearer"
                className="h-4 w-4 shrink-0"
                checked={choice.bearer === bearer}
                disabled={bearer === 'GOODWILL' && !goodwillOpen}
                aria-describedby={bearer === 'GOODWILL' && !goodwillOpen ? 'extra-work-no-payer' : undefined}
                onChange={() => onChange({ bearer })}
              />
              <span>{t(`enums:costBearer.${bearer}`)}</span>
            </label>
          ))}
        </div>
        {goodwillOpen ? null : (
          <p id="extra-work-no-payer" className="text-muted-foreground">{t('workshop:extraWork.issued.noGoodwillPayer')}</p>
        )}
      </fieldset>
      <div className="space-y-1">
        <Label htmlFor="extra-work-reason-text" className={REQUIRED_LABEL_CLASS}>{t('workshop:extraWork.issued.reason')}</Label>
        <Input id="extra-work-reason-text" className="min-h-11" aria-required="true" maxLength={500} value={choice.reason} onChange={(event) => onChange({ reason: event.target.value })} />
      </div>
    </>
  )
}

/** AUT-4400: issued parts cannot be removed. They move to goodwill or internal cost, or their issue is taken back. */
export function ExtraWorkIssuedParts({ orderId, issued, failed, onRetry, choice, onChange, onLeave }: Props) {
  const { t } = useTranslation('workshop')
  if (failed) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        {t('extraWork.issued.loadFailed')}
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
          {t('extraWork.issued.retry')}
        </Button>
      </p>
    )
  }
  if (!issued || issued.issued_lines.length === 0) return null
  return (
    <section className="space-y-3 rounded-md border p-3 text-sm" data-testid="extra-work-issued">
      <div className="flex items-center gap-1">
        <h3 className="font-medium">{t('extraWork.issued.title')}</h3>
        <InfoHint label={t('extraWork.issued.hintLabel')}>{t('extraWork.issued.info')}</InfoHint>
      </div>
      <IssuedLines orderId={orderId} issued={issued} onLeave={onLeave} />
      {issued.split_invoicing_enabled ? null : <p className="text-muted-foreground">{t('extraWork.issued.splitOff')}</p>}
      {canMoveIssued(issued) ? <MoveFields choice={choice} onChange={onChange} goodwillOpen={issued.goodwill_payer_configured} /> : null}
    </section>
  )
}
