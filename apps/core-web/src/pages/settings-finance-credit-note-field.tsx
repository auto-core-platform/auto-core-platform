import { useTranslation } from "react-i18next"

import { InfoHint } from "@/components/ui/info-hint"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { CreditNotePrefix } from './settings-finance-credit-note-prefix'

export function CreditNotePrefixField({ series, canEdit }: { series: CreditNotePrefix; canEdit: boolean }) {
    const { t } = useTranslation(['settings'])
    if (!series.available) return null

    return (
        <div className="grid max-w-md gap-2">
            <div className="flex min-h-5 items-center gap-1.5">
                <Label htmlFor="credit_note_prefix">{t('finance.invoicing.creditNotePrefix')}</Label>
                <InfoHint label={t('finance.invoicing.creditNotePrefixHintLabel')}>
                    {t('finance.invoicing.creditNotePrefixHint')}
                </InfoHint>
            </div>
            <Input
                id="credit_note_prefix"
                placeholder="GS-{YYYY}-"
                className="min-h-11"
                value={series.value}
                disabled={!canEdit}
                aria-invalid={series.error ? true : undefined}
                aria-describedby="credit_note_prefix-error"
                onChange={(event) => series.change(event.target.value)}
            />
            {series.error ? (
                <p id="credit_note_prefix-error" role="alert" className="text-sm text-destructive">{series.error}</p>
            ) : null}
            {series.preview ? (
                <p aria-live="polite" className="text-sm font-medium" data-testid="credit-note-number-preview">
                    {t('finance.invoicing.creditNotePreview', { number: series.preview })}
                </p>
            ) : null}
        </div>
    )
}
