import { useTranslation } from "react-i18next"

import { InfoHint } from "@/components/ui/info-hint"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export type FinanceLegalEntityOption = { id: string; name: string }

/** Number series and lock date are kept per legal entity; shown only when the tenant has more than one (AUT-1651). */
export function FinanceLegalEntityPicker({
    entities,
    value,
    onChange,
}: {
    entities: readonly FinanceLegalEntityOption[]
    value: string
    onChange: (legalEntityId: string) => void
}) {
    const { t } = useTranslation(['settings'])

    if (entities.length < 2) {
        return null
    }

    return (
        <div className="grid gap-2 max-w-sm p-6 bg-card border rounded-lg shadow-sm">
            <div className="flex items-center gap-1">
                <Label htmlFor="finance-legal-entity">{t('finance.legalEntity.label')}</Label>
                <InfoHint label={t('finance.legalEntity.infoAria')}>{t('finance.legalEntity.info')}</InfoHint>
            </div>
            <Select value={value} onValueChange={onChange}>
                <SelectTrigger id="finance-legal-entity" className="min-h-11" data-testid="finance-legal-entity-select">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {entities.map((entity) => (
                        <SelectItem key={entity.id} value={entity.id}>
                            {entity.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}
