import { useTranslation } from "react-i18next"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

/** Name input of the revenue group dialog with its field error. */
export function RevenueGroupNameField({ error, onEdit }: { error: string | null; onEdit: () => void }) {
    const { t } = useTranslation('settings')
    return (
        <div className="grid gap-2">
            <Label htmlFor="name">{t('revenueGroups.addDialog.name')}</Label>
            <Input
                id="name"
                name="name"
                placeholder={t('revenueGroups.addDialog.namePlaceholder')}
                maxLength={200}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'name-error' : undefined}
                onChange={onEdit}
            />
            {error ? <p id="name-error" role="alert" className="text-sm text-destructive">{error}</p> : null}
        </div>
    )
}

/** Account number input with its field error, or a hint naming the other group that already uses the number. */
export function RevenueGroupAccountField({ value, error, ownerName, onChange }: {
    value: string
    error: string | null
    ownerName: string | null
    onChange: (value: string) => void
}) {
    const { t } = useTranslation('settings')
    const describedBy = error ? 'account_number-error' : ownerName ? 'account_number-hint' : undefined
    return (
        <div className="grid gap-2">
            <Label htmlFor="account_number">{t('revenueGroups.addDialog.accountNumber')}</Label>
            <Input
                id="account_number"
                name="account_number"
                placeholder={t('revenueGroups.addDialog.accountPlaceholder')}
                maxLength={9}
                inputMode="numeric"
                value={value}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                onChange={(e) => onChange(e.target.value)}
            />
            {error ? <p id="account_number-error" role="alert" className="text-sm text-destructive">{error}</p> : null}
            {!error && ownerName ? (
                <p id="account_number-hint" role="status" className="text-sm text-muted-foreground">
                    {t('revenueGroups.addDialog.accountInUse', { name: ownerName })}
                </p>
            ) : null}
        </div>
    )
}
