import { useSearchParams } from "react-router-dom"

import { can, canAny } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { ACCOUNTING_EXPORT_PERMISSIONS } from "@/components/navigation/nav-config"
import { FinanceSettingsTab, LockDateAlertDialog, useFinanceSettingsForm } from "@/pages/settings-finance-tab"

export function FinanceSection() {
    const access = useAccess()
    const [searchParams] = useSearchParams()
    // The accounting export links here with the entity whose lock date it checks (AUT-2881).
    const finance = useFinanceSettingsForm(searchParams.get('legalEntityId') ?? undefined)
    const canManageExports = canAny(access, ACCOUNTING_EXPORT_PERMISSIONS)

    return (
        <>
            <FinanceSettingsTab
                form={finance}
                canManageExports={canManageExports}
                // The export page shows the profile as a form: only for roles that may also save it.
                canSeeExportProfile={can(access, 'legal_entity.accounting_profile.update')}
                canEdit={can(access, 'member.update')}
                openExportProfile={canManageExports && searchParams.get('subtab') === 'accounting-export'}
                requestedAction={searchParams.get('action')}
            />
            <LockDateAlertDialog form={finance} />
        </>
    )
}
