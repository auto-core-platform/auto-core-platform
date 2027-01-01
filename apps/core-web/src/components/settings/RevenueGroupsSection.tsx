import { useTranslation } from "react-i18next"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useRevenueGroups } from "@/api/useFinance"
import { AddRevenueGroupDialog } from "@/components/AddRevenueGroupDialog"
import { RevenueGroupTable } from "@/components/RevenueGroupTable"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { useRevenueGroupAssignments } from "@/components/settings/use-revenue-group-assignments"
import { InfoHint } from "@/components/ui/info-hint"

export function RevenueGroupsSection() {
    const { t } = useTranslation('settings')
    const { data: groups, isLoading } = useRevenueGroups()
    const access = useAccess()
    const { assignments, assignPath, canEditMapping } = useRevenueGroupAssignments(groups)

    return (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <div className="mb-6 flex items-start justify-between gap-3 max-sm:flex-wrap">
                <div className="flex items-center gap-1">
                    <p className="max-w-prose text-sm text-muted-foreground">{t('revenueGroups.intro')}</p>
                    <InfoHint label={t('revenueGroups.introHintLabel')}>{t('revenueGroups.introHint')}</InfoHint>
                </div>
                {can(access, 'finance.revenue_group.create') ? <AddRevenueGroupDialog assignPath={assignPath} /> : null}
            </div>
            {isLoading ? (
                <SettingsTabLoadingState className="py-12" />
            ) : (
                <RevenueGroupTable groups={groups || []} assignments={assignments} canEditMapping={canEditMapping} />
            )}
        </div>
    )
}
