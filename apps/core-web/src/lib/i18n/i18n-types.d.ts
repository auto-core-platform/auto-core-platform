import type { DefaultNamespace, FlatNamespace, Namespace, ParseKeys, TOptions } from 'i18next'
import type common from '../../../../../locales/de/common.json'
import type nav from '../../../../../locales/de/nav.json'
import type errors from '../../../../../locales/de/errors.json'
import type glossary from '../../../../../locales/de/glossary.json'
import type enums from '../../../../../locales/de/enums.json'
import type customers from '../../../../../locales/de/customers.json'
import type sales from '../../../../../locales/de/sales.json'
import type vehicles from '../../../../../locales/de/vehicles.json'
import type workshop from '../../../../../locales/de/workshop.json'
import type vehicleStock from '../../../../../locales/de/vehicleStock.json'
import type finance from '../../../../../locales/de/finance.json'
import type inventory from '../../../../../locales/de/inventory.json'
import type hr from '../../../../../locales/de/hr.json'
import type settings from '../../../../../locales/de/settings.json'
import type platform from '../../../../../locales/de/platform.json'
import type reports from '../../../../../locales/de/reports.json'
import type agent from '../../../../../locales/de/agent.json'
import type tasks from '../../../../../locales/de/tasks.json'
import type pdf from '../../../../../locales/de/pdf.json'

/** Options that change neither the key nor the return type; every other call uses the i18next signature. */
type PlainOptions<Ns = undefined> = TOptions & {
  ns?: Ns
  context?: undefined
  keyPrefix?: undefined
  returnObjects?: false
  returnDetails?: false
}

declare module 'i18next' {
  /**
   * Only for speed: TypeScript tries these signatures before the one of i18next, which works out the return
   * type for every key of the namespace again for each new shape of options. They accept nothing that i18next
   * rejects, and return `string` like i18next does for JSON resources. A wrong key matches none of them and
   * is reported by the i18next signature.
   */
  interface TFunction<Ns extends Namespace = DefaultNamespace, KPrefix = undefined> {
    (key: ParseKeys<Ns, PlainOptions, KPrefix>, options?: PlainOptions): string
    <const N extends FlatNamespace>(key: ParseKeys<N>, options: PlainOptions<N> & { ns: N }): string
    (key: string, options: PlainOptions<Namespace> & { defaultValue: string }): string
    (key: string, defaultValue: string): string
  }

  interface CustomTypeOptions {
    defaultNS: 'common'
    // i18next 27 turns this on by default; our typed wrappers pass dynamic keys, so keep the v26 types.
    strictInterpolationChecks: false
    resources: {
      common: typeof common
      nav: typeof nav
      errors: typeof errors
      glossary: typeof glossary
      enums: typeof enums
      customers: typeof customers
      sales: typeof sales
      vehicles: typeof vehicles
      workshop: typeof workshop
      vehicleStock: typeof vehicleStock
      finance: typeof finance
      inventory: typeof inventory
      hr: typeof hr
      settings: typeof settings
      platform: typeof platform
      reports: typeof reports
      agent: typeof agent
      tasks: typeof tasks
      pdf: typeof pdf
    }
  }
}
