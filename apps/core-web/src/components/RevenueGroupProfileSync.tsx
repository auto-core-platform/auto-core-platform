import { useTranslation } from "react-i18next"

import { Checkbox } from "@/components/ui/checkbox"
import { InfoHint } from "@/components/ui/info-hint"
import { Label } from "@/components/ui/label"
import type { useRevenueGroupProfileSync } from "@/components/settings/use-revenue-group-profile-sync"

/** Part of the edit dialog that says what happens to the accounting profiles when the account changes. */
export function RevenueGroupProfileSync({ sync }: { sync: ReturnType<typeof useRevenueGroupProfileSync> }) {
    const { t } = useTranslation('settings')
    if (sync.blocked) {
        return (
            <div className="flex items-center gap-2 text-sm">
                <p role="status">{t('revenueGroups.profileSync.blocked')}</p>
                <InfoHint label={t('revenueGroups.profileSync.blockedHintLabel')}>
                    {t('revenueGroups.profileSync.blockedHint')}
                </InfoHint>
            </div>
        )
    }
    if (sync.loadFailed) {
        return <p role="alert" className="text-sm text-destructive">{t('revenueGroups.profileSync.loadFailed')}</p>
    }
    if (sync.updates.length === 0) return null
    const names = sync.updates
        .map(({ entity, currentAccount }) => t('revenueGroups.profileSync.entity', { entity: entity.name, account: currentAccount }))
        .join(', ')
    return (
        <div className="flex items-center gap-2">
            <Checkbox id="edit-rg-sync" checked={sync.apply} onCheckedChange={(value) => sync.setApply(value === true)} />
            <Label htmlFor="edit-rg-sync" className="flex min-h-11 flex-1 cursor-pointer items-center leading-snug">
                {t('revenueGroups.profileSync.apply', { names })}
            </Label>
        </div>
    )
}
