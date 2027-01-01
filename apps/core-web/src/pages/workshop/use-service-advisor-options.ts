import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { MY_ORDERS_ADVISOR_FILTER_VALUE, NO_ADVISOR_FILTER_VALUE } from '@/api/workshop-order-filters'
import { useResponsibleEmployees } from '@/components/employees/use-responsible-employees'

export type ServiceAdvisorOption = { value: string; label: string }

/**
 * AUT-4906: choices of the service advisor filter in the order list and the planner. "My orders" and "without" need no
 * right to read employees; former employees stay, marked, because old orders still carry them.
 */
export function useServiceAdvisorOptions() {
  const { t } = useTranslation('workshop')
  const { offered, former } = useResponsibleEmployees()
  return useMemo(() => {
    const people = [
      ...offered.map(({ id, name }) => ({ value: id, label: name })),
      ...former.map(({ id, name }) => ({ value: id, label: t('serviceAdvisor.inactive', { name }) })),
    ]
    const options: ServiceAdvisorOption[] = [
      { value: MY_ORDERS_ADVISOR_FILTER_VALUE, label: t('serviceAdvisor.mine') },
      { value: NO_ADVISOR_FILTER_VALUE, label: t('serviceAdvisor.without') },
      ...people,
    ]
    return { options, names: new Map(people.map(({ value, label }) => [value, label])) }
  }, [former, offered, t])
}
