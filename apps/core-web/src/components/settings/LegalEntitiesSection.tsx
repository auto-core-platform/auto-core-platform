import { useSearchParams } from "react-router-dom"

import { LegalEntitiesSettingsTab } from "@/components/settings/LegalEntitiesSettingsTab"
import { PurchaseContractTextNotice } from "@/components/settings/PurchaseContractTextNotice"

export function LegalEntitiesSection() {
    const [searchParams] = useSearchParams()
    return (
        <div className="space-y-4">
            <PurchaseContractTextNotice />
            <LegalEntitiesSettingsTab initialEntityId={searchParams.get('entity')} />
        </div>
    )
}
