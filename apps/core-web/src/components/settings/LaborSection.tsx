import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { LaborCategoriesReadOnly } from "@/components/labor/LaborCategoriesReadOnly"
import { LaborCategoriesTab } from "@/components/labor/LaborCategoriesTab"
import { LaborOperationsSection } from "@/components/labor/LaborOperationsSection"
import { LaborPackagesSection } from "@/components/labor/LaborPackagesSection"
import { LaborPriceGroupsSection } from "@/components/labor/LaborPriceGroupsSection"
import { WorkshopKpiPersonReportCard } from "@/components/settings/WorkshopKpiPersonReportCard"
import { WorkshopKpiTargetsCard } from "@/components/settings/WorkshopKpiTargetsCard"

export function LaborSection() {
    const canManageCategories = can(useAccess(), 'labor.category.manage')
    return (
        <div className="space-y-8">
            {canManageCategories ? <LaborCategoriesTab /> : <LaborCategoriesReadOnly />}
            <LaborOperationsSection />
            <LaborPriceGroupsSection />
            <LaborPackagesSection />
            <WorkshopKpiTargetsCard />
            <WorkshopKpiPersonReportCard />
        </div>
    )
}
