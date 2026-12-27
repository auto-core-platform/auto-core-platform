import type { SaveVehicleSaleNova, VehicleSaleNovaProposal } from '@/api/vehicle-sale-nova'
import type { VehicleSaleLine } from '@/api/vehicle-stock'

export type NovaFormValues = {
  source: 'CALCULATOR' | 'MANUAL'
  /** Number field values: a plain number string, "" or unclear. */
  netPrice: string
  amount: string
  taxDate: string
  contractDate: string
  sourceText: string
  paidReason: string
}

export function initialNovaValues(proposal: VehicleSaleNovaProposal, line: VehicleSaleLine | null): NovaFormValues {
  const nova = line?.nova
  const typed = nova?.source === 'MANUAL'
  return {
    source: nova?.source ?? 'CALCULATOR',
    netPrice: proposal.net_price,
    amount: typed ? String(line?.unit_price_gross) : '',
    taxDate: proposal.tax_date,
    contractDate: proposal.contract_date ?? '',
    sourceText: nova?.source_text ?? '',
    paidReason: nova?.paid_reason ?? '',
  }
}

/** 0 counts: an electric car has no NoVA. */
export function isNovaAmount(value: string): boolean {
  return value !== '' && Number(value) >= 0
}

export type NovaMissing = 'base' | 'amount' | 'paidReason' | null

export function novaMissing(values: NovaFormValues, paid: boolean): NovaMissing {
  if (values.source === 'CALCULATOR') {
    if (!isNovaAmount(values.netPrice) || !values.taxDate) return 'base'
  } else if (!isNovaAmount(values.amount) || !values.sourceText.trim()) {
    return 'amount'
  }
  return paid && !values.paidReason.trim() ? 'paidReason' : null
}

export function toNovaRequest(values: NovaFormValues, paid: boolean): SaveVehicleSaleNova {
  const reason = paid ? { paid_reason: values.paidReason.trim() } : {}
  if (values.source === 'MANUAL') {
    return { source: 'MANUAL', amount: Number(values.amount), source_text: values.sourceText.trim(), ...reason }
  }
  return {
    source: 'CALCULATOR',
    net_price: Number(values.netPrice),
    tax_date: values.taxDate,
    ...(values.contractDate ? { contract_date: values.contractDate } : {}),
    ...reason,
  }
}
