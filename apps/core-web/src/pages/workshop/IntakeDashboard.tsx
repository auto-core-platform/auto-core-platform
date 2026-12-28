import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { IntakeWriteGate } from './IntakeWriteGate'
import { IntakeSearchResults } from './IntakeSearchResults'
import { IntakeNoResults } from './IntakeNoResults'
import { IntakeSuggestions } from './IntakeSuggestions'
import { IntakeTodayList } from './IntakeTodayList'
import { useIntakeSearchKeys } from './use-intake-search-keys'
import { useIntakeDashboardPrefill } from './use-intake-dashboard-prefill'
import { Button } from '@/components/ui/button'
import { useWorkshopSearch } from '@/api/workshop'
import { IntakePrefillNoOwner, useCanAssignIntakeOwner, useIntakeAssignOwner } from './IntakeAssignOwner'
import { IntakeSearchCard } from './IntakeSearchCard'
import { IntakeDashboardDialog } from './IntakeDashboardDialog'
import { Plus } from 'lucide-react'
import { PAGE_HEADER_ROW } from '@/lib/page-header'

export function IntakeDashboard() {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  // The shared dialog registers the vehicle and creates the order, so both permissions are needed.
  const canRegister = can(access, 'workshop.order.register') && can(access, 'workshop.order.create')
  const canCreateOrder = can(access, 'workshop.order.create')
  const canAssignOwner = useCanAssignIntakeOwner()
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(timer)
  }, [search])

  const { data, isLoading } = useWorkshopSearch(debouncedSearch)
  const [isRegisterOpen, setIsRegisterOpen] = useState(false)
  const [registerCustomer, setRegisterCustomer] = useState<{ id: string, name: string } | undefined>(undefined)
  const [selectedVehicle, setSelectedVehicle] = useState<{ id: string, description: string, customerId: string } | null>(null)

  const openRegister = (customer?: { id: string, name: string }) => {
    setRegisterCustomer(customer)
    setIsRegisterOpen(true)
  }

  const { openAssign, assignDialog } = useIntakeAssignOwner(setSelectedVehicle)
  const { inputRef, activeId, onKeyDown } = useIntakeSearchKeys({
    data,
    settled: { search, debouncedSearch, isLoading },
    canCreateOrder,
    onService: setSelectedVehicle,
  })

  const { ownerlessVehicle } = useIntakeDashboardPrefill({ search, selectedVehicle, setSearch, setSelectedVehicle })

  return (
    <div className="space-y-6">
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('intakeDashboard.title')}</h1>
        </div>
        <IntakeWriteGate allowed={canRegister}>
          <Button data-action-id={ENTITY_ACTION_IDS.vehicleCreate} onClick={() => openRegister()}>
            <Plus className="mr-2 h-4 w-4" /> {t('intakeDashboard.quickRegister')}
          </Button>
        </IntakeWriteGate>
      </div>

      <IntakeSearchCard search={search} onChange={setSearch} isLoading={isLoading} inputRef={inputRef} onKeyDown={onKeyDown} />

      <IntakePrefillNoOwner vehicle={ownerlessVehicle} canAssign={canAssignOwner} onAssign={openAssign} />

      <IntakeTodayList search={debouncedSearch} />

      {data && (
        <IntakeSearchResults
          results={data.data}
          canRegister={canRegister}
          canCreateOrder={canCreateOrder}
          canAssignOwner={canAssignOwner}
          onAssignOwner={openAssign}
          onAddVehicle={openRegister}
          onService={setSelectedVehicle}
          activeVehicleId={activeId}
        />
      )}

      {data?.data.suggestions && (
        <IntakeSuggestions
          results={data.data.suggestions}
          canRegister={canRegister}
          canCreateOrder={canCreateOrder}
          canAssignOwner={canAssignOwner}
          onAssignOwner={openAssign}
          onAddVehicle={openRegister}
          onService={setSelectedVehicle}
        />
      )}

      <IntakeNoResults
        results={data?.data}
        search={debouncedSearch}
        isLoading={isLoading}
        canRegister={canRegister}
        onRegister={() => openRegister()}
      />

      {assignDialog}

      <IntakeDashboardDialog
        registerOpen={isRegisterOpen}
        selectedVehicle={selectedVehicle}
        registerCustomerId={registerCustomer?.id}
        search={search}
        onClose={() => {
          setIsRegisterOpen(false)
          setSelectedVehicle(null)
        }}
      />
    </div>
  )
}
