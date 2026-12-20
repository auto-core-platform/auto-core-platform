/** Fixed JWT secret shared by the full-stack Playwright harness and seed scripts. */
export const E2E_FULLSTACK_JWT_SECRET =
  'e2e-fullstack-fixed-secret-min-32-chars-xx';

export const E2E_FULLSTACK_API_PORT = '3100';
export const E2E_FULLSTACK_WEB_PORT = '5175';

export const E2E_FULLSTACK_FIXTURE_RELATIVE_PATH =
  'apps/core-web/.e2e-fullstack/fixture.json';

export const E2E_FULLSTACK_CATALOG_SKU = 'E2E-FS-OIL-FILTER';
export const E2E_FULLSTACK_CATALOG_NAME = 'Fullstack Oil Filter';
export const E2E_FULLSTACK_BIN_PART_SKU = 'E2E-FS-BIN-PART';
export const E2E_FULLSTACK_BIN_PART_NAME = 'Fullstack Bin Part';
export const E2E_FULLSTACK_BIN_NAME = 'Standardplatz';
export const E2E_FULLSTACK_CUSTOMER_LABEL = 'Max Mustermann';

export const E2E_FULLSTACK_VENDOR_NAME = 'E2E Fullstack Fahrzeuglieferant';
export const E2E_FULLSTACK_VEHICLE_BUYER_FIRST = 'Erika';
export const E2E_FULLSTACK_VEHICLE_BUYER_LAST = 'Fahrzeugkäuferin';
export const E2E_FULLSTACK_VEHICLE_VIN = 'WVWE2EFULLSTK0001';
export const E2E_FULLSTACK_VEHICLE_PURCHASE_PRICE = 10_000;
export const E2E_FULLSTACK_VEHICLE_SALE_PRICE = 12_000;

export const E2E_FULLSTACK_MECHANIC_NAME = 'E2E Werkstatt Monteur';
export const E2E_FULLSTACK_WORKSHOP_ORDER_NUMBER = 'E2E-FS-WO-0001';
export const E2E_FULLSTACK_WORKSHOP_TASK_TITLE = 'E2E Bremsenprüfung';

/** Cmd+K command mode: synthetic pilot customer, one bay, one available loaner. */
export const E2E_FULLSTACK_COMMAND_CUSTOMER_FIRST = 'Alex';
export const E2E_FULLSTACK_COMMAND_CUSTOMER_LAST = 'Huber';
export const E2E_FULLSTACK_COMMAND_GOLF_PLATE = 'W-CMD 515';
export const E2E_FULLSTACK_COMMAND_POLO_PLATE = 'W-CMD 516';
export const E2E_FULLSTACK_COMMAND_BAY_NAME = 'Bucht 1';
export const E2E_FULLSTACK_COMMAND_LOANER_DISPLAY_NAME = 'Leihwagen Gelb';

/** AUT-1752: a legacy vehicle (customer_id, no OWNER row) and the customer it is handed over to. */
export const E2E_FULLSTACK_LEGACY_PREVIOUS_FIRST = 'Lena';
export const E2E_FULLSTACK_LEGACY_PREVIOUS_LAST = 'Altbestand';
export const E2E_FULLSTACK_LEGACY_NEW_FIRST = 'Noah';
export const E2E_FULLSTACK_LEGACY_NEW_LAST = 'Neuhalter';
export const E2E_FULLSTACK_LEGACY_PLATE = 'W-1752LG';

/** AUT-2817: customers for the delete flow (open privacy request, signed privacy request). */
export const E2E_FULLSTACK_DELETE_OPEN_FIRST = 'Loeschtest';
export const E2E_FULLSTACK_DELETE_OPEN_LAST = 'Offeneanfrage';
export const E2E_FULLSTACK_DELETE_PROOF_FIRST = 'Loeschtest';
export const E2E_FULLSTACK_DELETE_PROOF_LAST = 'Nachweisvorhanden';
