import { IMPORT_ERROR_CODES } from '../../import/import.constants.js';

/**
 * Structured HTTP error codes that are safe to return to API clients in
 * production even when the status is 5xx. These represent intentional,
 * operational gates — not unexpected internal failures.
 *
 * The warranty claim gates use 4xx statuses, but the global filter drops any
 * code missing from this set, so they are listed here too. Keep them in step
 * with WARRANTY_CLAIM_ERROR_CODES in warranty-claim.rules.ts.
 */
export const CLIENT_SAFE_HTTP_ERROR_CODES = new Set<string>([
  'LIST_CURSOR_INVALID',
  'PICKERL_CONSENT_BLOCKED',
  'LIST_CURSOR_SORT_UNSUPPORTED',
  'LIST_CURSOR_STOCK_FILTER_REQUIRED',
  'LIST_CURSOR_PARAM_FORBIDDEN',
  'LIST_PARAMS_UNSUPPORTED',
  'LIST_STATUS_INVALID',
  // Definition, value and import gates. Unlisted codes are replaced with HTTP_*.
  'CUSTOM_FIELD_ART9_BLOCKED',
  'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED',
  'CUSTOM_FIELD_FILTER_INVALID',
  'CUSTOM_FIELD_FILTER_REQUIRES_CURSOR',
  'CUSTOM_FIELD_KEY_CONFLICT',
  'CUSTOM_FIELD_LIMIT_EXCEEDED',
  'CUSTOM_FIELD_NOT_FOUND',
  'CUSTOM_FIELD_PURPOSE_REQUIRED',
  'CUSTOM_FIELD_REORDER_INVALID',
  'CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED',
  'CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED',
  'CUSTOM_FIELD_VALUE_INVALID',
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN',
  'ONLINE_BOOKING_CAPTCHA_INVALID',
  'ONLINE_BOOKING_CONTACT_WORKSHOP',
  'ONLINE_BOOKING_CUSTOMER_CANDIDATES',
  'ONLINE_BOOKING_IDEMPOTENCY_CONFLICT',
  'ONLINE_BOOKING_OTP_EXPIRED',
  'ONLINE_BOOKING_OTP_INVALID',
  'ONLINE_BOOKING_REQUEST_GONE',
  'ONLINE_BOOKING_REQUEST_NOT_FOUND',
  'ONLINE_BOOKING_REQUEST_NOT_HELD',
  'ONLINE_BOOKING_SLOT_TAKEN',
  'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND',
  'ONLINE_BOOKING_DISABLED',
  'ONLINE_BOOKING_NOT_FOUND',
  'ONLINE_BOOKING_SLUG_TAKEN',
  'PLATFORM_TENANT_NOT_FOUND',
  'PLATFORM_TENANT_INACTIVE',
  // AUT-1507: slug is not lowercase letters, digits and hyphens.
  'PLATFORM_TENANT_SLUG_INVALID',
  'TENANT_MEMBER_INVITE_NOT_PENDING',
  'CONTEXT_REQUIRED',
  'CONTEXT_MISMATCH',
  'CAPABILITY_UNAVAILABLE',
  // Workshop command operational codes
  'AUDIO_EMPTY',
  'AUDIO_TOO_LARGE',
  'AUDIO_UNSUPPORTED_TYPE',
  'COMMAND_ID_REUSED',
  'CONTRACT_VERSION_UNSUPPORTED',
  'DURATION_REQUIRED',
  'HR_ATTENDANCE_LATER_EVENT_EXISTS',
  'HR_ATTENDANCE_INVALID_TRANSITION',
  'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
  // AUT-1895: staff scheduling onto a bay that a verified online request holds.
  'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST',
  'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS',
  'SCHEDULE_START_IN_PAST',
  'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
  'VEHICLE_COST_ENTRY_NOT_FOUND',
  'VEHICLE_COST_ALREADY_REVERSED',
  'VEHICLE_COST_NOT_ALLOWED',
  'VEHICLE_PURCHASE_VIN_INVALID',
  'VEHICLE_PURCHASE_MAKE_REQUIRED',
  'VEHICLE_PURCHASE_MODEL_REQUIRED',
  'VEHICLE_PURCHASE_YEAR_INVALID',
  'VEHICLE_PURCHASE_VIN_IN_STOCK',
  'HUMAN_ONLY_EXCLUDED',
  'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED',
  'WORKSHOP_PICK_STAGING_INCOMPLETE',
  'WORKSHOP_PICK_LINE_NOT_CATALOG_BACKED',
  'WORKSHOP_PICK_SOURCE_LOCATION_UNAVAILABLE',
  'WORKSHOP_PICK_SOURCE_BIN_MISSING',
  'WORKSHOP_PICK_STOCK_MISSING',
  'WORKSHOP_PICK_INSUFFICIENT_STOCK',
  'WORKSHOP_PICK_SOURCE_STOCK_UNAVAILABLE',
  'WORKSHOP_PICK_ORDER_NOT_ELIGIBLE',
  'WORKSHOP_PICK_DESTINATION_NOT_TOTE',
  'WORKSHOP_PICK_TOTE_MISMATCH',
  'WORKSHOP_PICK_CHANGED_CONCURRENTLY',
  'CREDIT_DATE_BEFORE_INVOICE',
  'PICKERL_CONTACT_IN_FUTURE',
  'PICKERL_CONTACT_TOO_OLD',
  'PICKERL_DUE_MONTH_INVALID',
  'INTENT_INCOMPLETE',
  'LOANER_NOT_PERMITTED',
  // Loaner booking and fleet gates (AUT-1995). The loaner screens show the message inline.
  'LOANER_BOOKING_OVERLAP',
  'LOANER_RETURN_BEFORE_HANDOVER',
  'LOANER_ODOMETER_IN_INVALID',
  'LOANER_FEE_REASON_REQUIRED',
  'LOANER_ALREADY_RETURNED',
  'LOANER_INVALID_HANDOVER_STATE',
  'LOANER_FORBIDDEN_WRITE',
  'LOANER_VEHICLE_ON_LOAN',
  'LOANER_FLEET_DELETE_BLOCKED',
  'LOANER_FLEET_NOT_BOOKABLE',
  'LOANER_VEHICLE_CUSTOMER_OWNED',
  'LOANER_VEHICLE_OVERDUE',
  'PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN',
  'PLATFORM_TENANT_SLUG_TAKEN',
  // AUT-1505: the login screen explains a deactivated tenant.
  'TENANT_INACTIVE',
  'LOCALE_UNSUPPORTED',
  'PLAN_STALE',
  'STAGING_TOTE_OCCUPIED',
  'PURCHASE_PAYMENT_ALREADY_CANCELLED',
  'PURCHASE_PAYMENT_AMOUNT_INVALID',
  'PURCHASE_PAYMENT_DATE_INVALID',
  'PURCHASE_PAYMENT_EXCEEDS_OPEN_AMOUNT',
  'PURCHASE_PAYMENT_INVOICE_NOT_PAYABLE',
  'PURCHASE_PAYMENT_NOT_FOUND',
  'VENDOR_HAS_LINKED_RECORDS',
  'VENDOR_VAT_ID_INVALID',
  'VENDOR_COUNTRY_INVALID',
  // AUT-1828: the vendor payment card shows each bank field issue at its field.
  'VENDOR_VALIDATION_FAILED',
  'VENDOR_IBAN_INVALID',
  'VENDOR_BIC_INVALID',
  // AUT-1834: blank or over-long vendor name / account number (field_issues of VENDOR_VALIDATION_FAILED).
  'VENDOR_FIELD_BLANK',
  'VENDOR_FIELD_TOO_LONG',
  // AUT-1946: blank or over-long quick-register vehicle/customer text (field_issues of WORKSHOP_REGISTER_VALIDATION_FAILED).
  'WORKSHOP_REGISTER_VALIDATION_FAILED',
  'WORKSHOP_REGISTER_FIELD_BLANK',
  'WORKSHOP_REGISTER_FIELD_TOO_LONG',
  'VEHICLE_ALREADY_EXISTS',
  'RESOURCE_AMBIGUOUS',
  'RESOURCE_MISSING',
  'SELECTION_NOT_OFFERED',
  'SESSION_NOT_FOUND',
  'SITE_MISMATCH',
  'TEXT_TOO_LONG',
  'TIME_CONTRADICTORY',
  'TIME_IN_PAST',
  'TRANSCRIPT_EMPTY',
  'UNSUPPORTED_GRAMMAR',
  'UNSUPPORTED_SERVICE',
  'HTTP_400',
  'HTTP_401',
  'HTTP_403',
  'HTTP_404',
  'HTTP_409',
  'HTTP_412',
  'HTTP_413',
  'HTTP_415',
  'HTTP_4XX',
  'HTTP_422',
  'HTTP_428',
  'HTTP_429',
  'HTTP_500',
  'HTTP_502',
  'HTTP_503',
  'HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE',
  'SALES_ORDER_TAX_RATE_NOT_ALLOWED',
  'SALES_ORDER_LINE_DISCOUNT_INVALID',
  'IMPORT_STORAGE_UNAVAILABLE',
  'IMPORT_TYRE_AMBIGUOUS_BIN',
  'IMPORT_TYRE_BIN_LABEL_ONLY',
  'IMPORT_TYRE_INCOMPLETE_DATA',
  'IMPORT_TYRE_MIXED_SEASONS',
  'IMPORT_TYRE_RETURNED_HISTORY_DISABLED',
  'IMPORT_TYRE_RETURNED_OLDER_THAN_12_MONTHS',
  'IMPORT_TYRE_STATUS_NOT_IN_SCOPE',
  'IMPORT_TYRE_UNKNOWN_BIN',
  'IMPORT_TYRE_UNKNOWN_SITE',
  'HTTP_504',
  'PRISMA_P2000',
  'PRISMA_P2002',
  'PRISMA_P2003',
  'PRISMA_P2025',
  'INVOICE_BRANDING_WRITER_DISABLED',
  'INVOICE_PAYMENT_TERMS_MISSING',
  'INVOICE_ITEM_DESCRIPTION_REQUIRED',
  'INVOICE_ITEM_QUANTITY_INVALID',
  'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
  'INVOICE_TOTAL_NEGATIVE',
  'INVOICE_DRAFT_STALE',
  'INVOICE_DRAFT_COST_BEARER_MISSING',
  'SALES_ORDER_HAS_INVOICE',
  'SALES_ORDER_NO_ITEMS',
  'BRAND_EXTRACTION_UNAVAILABLE',
  'DRY_RUN_NOT_SUPPORTED',
  // Scanner integration type-3 errors (ADR-0044). The SOAP adapter maps them to A309xx status codes.
  'SCANNER_INSTALLATION_UNKNOWN',
  'SCANNER_USER_NOT_LINKED',
  'SCANNER_MODULE_DISABLED',
  'SCANNER_PERMISSION_DENIED',
  // Scanner integration admin (AUT-1188).
  'SCANNER_ALREADY_EXISTS',
  'SCANNER_INTEGRATION_REVOKED',
  'SCANNER_MAPPING_LOCATION_INVALID',
  'SCANNER_USER_INVALID',
  'SCANNER_STORAGE_UNKNOWN',
  'SCANNER_SITE_NOT_ALLOWED',
  'API_KEYS_NOT_CONFIGURED',
  'API_KEY_SCOPE_EXCEEDS_CREATOR',
  'PUBLIC_API_KEY_REQUIRED',
  'PUBLIC_API_WRITE_DISABLED',
  'WEBHOOK_URL_NOT_ALLOWED',
  'WEBHOOK_EVENT_TYPE_UNKNOWN',
  'PURCHASE_INVOICE_NUMBER_REQUIRED',
  'PURCHASE_INVOICE_LINE_DESCRIPTION_REQUIRED',
  'PURCHASE_INVOICE_DUE_BEFORE_INVOICE_DATE',
  'PURCHASE_INVOICE_UNIT_PRICE_NEGATIVE',
  'PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE',
  'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
  'PURCHASE_RECEIPT_EXCEEDS_REMAINING',
  'WEBHOOK_ENDPOINT_REVOKED',
  'EMPLOYEE_USER_ALREADY_LINKED',
  'EMPLOYEE_NOT_FOUND',
  'EMPLOYEE_HAS_WORKSHOP_ORDERS',
  'EMPLOYEE_HAS_WORK_RECORDS',
  'EMPLOYEE_HAS_HR_RECORDS',
  'EMPLOYEE_HAS_LINKED_RECORDS',
  'EMPLOYEE_USER_NOT_TENANT_MEMBER',
  'TENANT_MEMBER_SELF_CHANGE_FORBIDDEN',
  'TENANT_MEMBER_OWNER_ONLY',
  'TENANT_MEMBER_LAST_ADMIN',
  'TENANT_MEMBER_LAST_OWNER',
  'WEBHOOKS_NOT_CONFIGURED',
  'WARRANTY_CLAIM_ORDER_NOT_CHECKED_IN',
  'SALES_ORDER_INVOICED_LOCKED',
  'WARRANTY_CLAIM_CLOSED',
  'WARRANTY_CLAIM_LOCKED',
  'WARRANTY_CLAIM_INVALID_TRANSITION',
  'WARRANTY_CLAIM_SUBMISSION_INCOMPLETE',
  'WARRANTY_CLAIM_DECISION_DATE_REQUIRED',
  'WARRANTY_CLAIM_LINE_NOT_ON_ORDER',
  'WARRANTY_CLAIM_LINE_CANCELLED',
  'WARRANTY_CLAIM_LINE_ALREADY_CLAIMED',
  'WARRANTY_CLAIM_STATE_CHANGED',
  'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED',
  'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE',
  'WORKSHOP_BOARD_ORDER_NOT_FOUND',
  'WORKSHOP_BOARD_ORDER_NOT_ACTIVE',
  'WORKSHOP_BOARD_MECHANIC_NOT_FOUND',
  'WORKSHOP_BOARD_MECHANIC_INACTIVE',
  'WORKSHOP_BOARD_MECHANIC_WRONG_ROLE',
  'WORKSHOP_BOARD_BAY_NOT_FOUND',
  'WORKSHOP_BOARD_BAY_INACTIVE',
  'NOT_A_CATALOG_LINE',
  // ADR-0037 guarded parts price (AUT-929).
  'GUARDED_REQUEST_INVALID',
  'IDEMPOTENCY_KEY_EXPIRED',
  'IDEMPOTENCY_KEY_REUSED',
  'INVENTORY_REVISION_CONFLICT',
  'INVENTORY_ITEM_SKU_EXISTS',
  // AUT-1461: part number already used (case-insensitive, per tenant).
  'CATALOG_ITEM_SKU_TAKEN',
  'OPERATION_FENCED',
  'OPERATION_UNRESOLVED',
  'OUTCOME_UNAVAILABLE',
  // AS-1e stock moves (AUT-1187). The move dialog shows the message inline.
  'STOCK_MOVE_INVALID',
  'STOCK_MOVE_INSUFFICIENT_AVAILABLE',
  'STOCK_MOVE_CROSS_SITE',
  // AUT-1444: bin corrections. The adjust dialog shows the message at the quantity field.
  'STOCK_ADJUST_INSUFFICIENT_ON_HAND',
  // AUT-1674: stock transfer approve/ship/receive/return failures name part number and bin code.
  'STOCK_TRANSFER_INSUFFICIENT_STOCK',
  'STOCK_TRANSFER_DEST_BIN_FROZEN',
  'STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING',
  'STOCK_TRANSFER_RETURN_EXCEEDS_UNRECEIVED',
  'STOCK_TRANSFER_SOURCE_BIN_INVALID',
  'STOCK_TRANSFER_SOURCE_BIN_FROZEN',
  'STOCK_TRANSFER_DEST_BIN_INVALID',
  'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
  'STOCK_TRANSFER_NOTHING_SHIPPED',
  'STOCK_TRANSFER_APPROVED_QTY_INVALID',
  'STOCK_TRANSFER_SHIP_NO_APPROVED_LINES',
  'STOCK_TRANSFER_SHIP_LINE_MISSING',
  'STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED',
  'STOCK_TRANSFER_SHIP_SOURCE_REQUIRED',
  'STOCK_TRANSFER_DUPLICATE_LINE',
  'STOCK_TRANSFER_SITE_INACTIVE',
  'STOCK_TRANSFER_CROSS_LEGAL_ENTITY',
  'STOCK_TRANSFER_NO_TRANSIT_LOCATION',
  'STOCK_ADJUST_ZERO_QUANTITY',
  // AUT-1466: unit outside the fixed list. The item dialogs show the message as a toast.
  'INVENTORY_UNIT_INVALID',
  // AUT-1467: piece-counted items accept whole quantities only. Dialogs show it at the quantity field.
  'STOCK_QUANTITY_NOT_WHOLE',
  'STOCK_QUANTITY_TOO_LARGE',
  'STOCK_ADJUST_COUNT_CONFLICT',
  'STOCK_LOCATION_NOT_STOCKABLE',
  // AUT-1486: part request quantity cap. The request dialog shows the message at the quantity field.
  'PART_REQUEST_QTY_TOO_LARGE',
  'PICKERL_FOLLOW_UP_IN_PAST',
  // AUT-1543: purchase invoice caps. The bill form shows the message at the line.
  'PURCHASE_INVOICE_QTY_TOO_LARGE',
  'PURCHASE_INVOICE_UNIT_PRICE_TOO_LARGE',
  'PURCHASE_INVOICE_TOTAL_TOO_LARGE',
  // AUT-1571: purchase order item caps. The order screen shows the message at the item.
  'PURCHASE_ORDER_QTY_TOO_LARGE',
  'PURCHASE_ORDER_UNIT_COST_TOO_LARGE',
  // AS-5c sales picks (AUT-1203). The sales order screen shows the message inline.
  'SALES_PICK_INVALID_QUANTITY',
  'SALES_PICK_LINE_NOT_PICKABLE',
  'SALES_PICK_EXCEEDS_LINE',
  'SALES_PICK_INSUFFICIENT_AVAILABLE',
  'SALES_PICK_ORDER_CLOSED',
  'DEFAULT_LOCATION_HOLDS_STOCK',
  // Vehicle sale warranty 422s. The sale form shows the message inline on the Verkürzung checkbox.
  'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED',
  'GEWAEHRLEISTUNG_SHORTENING_VEHICLE_TOO_NEW',
  'GEWAEHRLEISTUNG_SHORTENING_REQUIRES_CONSUMER',
  // Selling a reserved vehicle to someone else: the sale page names the reserving customer.
  'VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER',
  // A 409 the workshop intake dialog turns into an "Open <order>" link. The filter drops `code` without this entry.
  'VEHICLE_HAS_ACTIVE_ORDER',
  // Picking a part line found too little free stock at the site; the pick drawer names the missing quantity.
  'PICK_STOCK_SHORTAGE',
  // Site settings form (AUT-1641): shown as a field message / deactivation dialog error.
  'SITE_CODE_TAKEN',
  'SITE_DEACTIVATION_BLOCKED',
  // The mechanic task detail names the open part lines; the complete button is disabled with the same gate.
  'MECHANIC_TASK_PARTS_OPEN',
  // Leave booking gates (AUT-1415). The leave dialog shows the message inline.
  'LEAVE_END_BEFORE_START',
  'LEAVE_SPANS_TWO_YEARS',
  'LEAVE_NO_WORKDAYS',
  'LEAVE_START_IN_PAST',
  'LEAVE_BEFORE_HIRE_DATE',
  'LEAVE_OVERLAP',
  'LEAVE_INSUFFICIENT_BALANCE',
  'VEHICLE_PHOTO_TOO_LARGE',
  'VEHICLE_PHOTO_TOO_MANY_PIXELS',
  'VEHICLE_PHOTO_TYPE_UNSUPPORTED',
  // Vehicle party endpoints and the customer delete gate. The party and customer screens map these codes.
  'VEHICLE_PARTY_INTERVAL_INVALID',
  'VEHICLE_PARTY_PREVIOUS_OWNER_END_REQUIRED',
  'VEHICLE_PARTY_FUTURE_START_UNSUPPORTED',
  'VEHICLE_PARTY_OVERLAP',
  'VEHICLE_PARTY_ALREADY_ENDED',
  'VEHICLE_PARTY_OWNER_IMPORTED_TODAY',
  'VEHICLE_PARTY_WRITE_FORBIDDEN',
  'CUSTOMER_BLOCKED_INVOICING',
  'CUSTOMER_BLOCKED_ORDERS',
  'CUSTOMER_BLOCK_FORBIDDEN',
  'CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN',
  'CUSTOMER_BLOCK_OVERRIDE_REASON_REQUIRED',
  'CUSTOMER_HAS_ACTIVE_REFERENCES',
  'CUSTOMER_HAS_VEHICLES',
  'CUSTOMER_HAS_VEHICLE_PARTIES',
  'CUSTOMER_IS_BILL_TO',
  'CUSTOMER_NAME_REQUIRED',
  'ATTENDANCE_SEQUENCE_INVALID',
  'MECHANIC_ATTENDANCE_REQUIRED',
  'ATTENDANCE_NOTE_REQUIRED',
  'ATTENDANCE_EVENT_NOT_FOUND',
  'ATTENDANCE_EVENT_ALREADY_CANCELLED',
  'CUSTOMER_BILL_TO_SELF',
  'CUSTOMER_EMAIL_TAKEN',
  'VEHICLE_VIN_DUPLICATE',
  'VENDOR_ACCOUNT_NUMBER_TAKEN',
  'CUSTOMER_BILL_TO_CHAIN',
  'CUSTOMER_BILL_TO_NOT_FOUND',
  'CUSTOMER_RETENTION_BLOCKS_DELETE',
  'COMMUNICATION_CONTROLLER_REQUIRED',
  // Public estimate approval link (ADR-0025 §7). The page maps these codes to German copy.
  'ESTIMATE_APPROVAL_NOT_FOUND',
  'ESTIMATE_APPROVAL_UNAVAILABLE',
  'ESTIMATE_APPROVAL_EXPIRED',
  'ESTIMATE_APPROVAL_SUPERSEDED',
  'ESTIMATE_NOT_DECIDABLE',
  'ESTIMATE_APPROVAL_CONFIRMATION_INCOMPLETE',
  'ESTIMATE_APPROVAL_RATE_LIMITED',
  // Advisor estimate send gates (ADR-0025 §6 and §8). The send dialog maps these codes.
  'ESTIMATE_SEND_DISABLED',
  'ESTIMATE_APPROVAL_LINK_UNAVAILABLE',
  'ESTIMATE_CUSTOMER_EMAIL_NOT_CONFIRMED',
  'ESTIMATE_CUSTOMER_EMAIL_MISSING',
  'ESTIMATE_CUSTOMER_EMAIL_INVALID',
  'ESTIMATE_VEHICLE_INCOMPLETE',
  'ESTIMATE_EMAIL_INCOMPLETE',
  // Estimate send gates from before the email send, and the order and role gates a send can hit. The send dialog
  // maps these codes too.
  'ESTIMATE_NOT_DRAFT',
  'ESTIMATE_PREVIEW_NOT_DRAFT',
  'ESTIMATE_NO_LINES',
  'ESTIMATE_CUSTOMER_REQUIRED',
  'ESTIMATE_CUSTOMER_INCOMPLETE',
  'SELLER_IDENTITY_INCOMPLETE',
  'WORKSHOP_ORDER_NOT_ESTIMATABLE',
  'WORKSHOP_ESTIMATE_NOT_APPROVED',
  'ESTIMATE_ROLE_FORBIDDEN',
  // Back-office workshop role gate (task writes, checklist, waiting tasks, completion). UI maps it to the errors:codes copy.
  'WORKSHOP_ROLE_FORBIDDEN',
  'WORKSHOP_SCHEDULE_DAY_CLOSED',
  'REGISTRATION_EXTRACTION_UNAVAILABLE',
  'REGISTRATION_INTAKE_IDEMPOTENCY_KEY_INVALID',
  'REGISTRATION_INTAKE_IDEMPOTENCY_CONFLICT',
  'REGISTRATION_INTAKE_IN_PROGRESS',
  'REGISTRATION_INTAKE_UNSUPPORTED_FILE',
  'REGISTRATION_INTAKE_STORE_FAILED',
  'REGISTRATION_INTAKE_TOO_MANY_FILES',
  'REGISTRATION_INTAKE_FILE_TOO_LARGE',
  'REGISTRATION_INTAKE_ID_MISMATCH',
  'REGISTRATION_INTAKE_LOW_CONFIDENCE',
  'REGISTRATION_INTAKE_VEHICLE_IDENTITY_INCOMPLETE',
  'REGISTRATION_INTAKE_CONFIRMATION_MISMATCH',
  'REGISTRATION_INTAKE_WRONG_DOCUMENT',
  'REGISTRATION_INTAKE_ILLEGIBLE',
  'REGISTRATION_INTAKE_CONFLICTING_VIN',
  'REGISTRATION_INTAKE_INVALID_VIN',
  'REGISTRATION_INTAKE_NATIONALCODE_LOOKS_LIKE_VIN',
  'REGISTRATION_INTAKE_AMBIGUOUS_MATCH',
  'REGISTRATION_INTAKE_OWNERSHIP_CONFLICT',
  'REGISTRATION_INTAKE_FIELD_CONFLICT',
  'REGISTRATION_INTAKE_STATE_CHANGED',
  'REGISTRATION_INTAKE_BYTES_REMAIN',
  'REGISTRATION_INTAKE_APPLIED',
  'ACTIVE_SITE_REQUIRED',
  'BANK_RECONCILIATION_CONFLICT',
  'BANK_STATEMENT_ACCOUNT_AMBIGUOUS',
  'BANK_STATEMENT_ACCOUNT_MISSING',
  'BANK_STATEMENT_EMPTY',
  'BANK_STATEMENT_INVALID_ENTRY',
  'BANK_STATEMENT_UNKNOWN_ACCOUNT',
  'BANK_STATEMENT_UNSUPPORTED_FORMAT',
  'FISCAL_PERIOD_LOCKED',
  'FISCAL_LOCK_DATE_CANNOT_REWIND',
  'FISCAL_LOCK_DATE_MUST_BE_PAST',
  'INVOICE_PREFIX_INVALID',
  'INVOICE_NEXT_NUMBER_TOO_LOW',
  // Accounting-export HTTP gates (AUT-1101). Row-level blocker codes stay out.
  'EXPORT_BLOCKED',
  'EXPORT_EMPTY_PERIOD',
  'EXPORT_IDEMPOTENCY_CONFLICT',
  'EXPORT_INVALID_RANGE',
  'EXPORT_OVERLAP_NOT_ACKNOWLEDGED',
  'EXPORT_PERIOD_NOT_CLOSED',
  'EXPORT_PREVIEW_STALE',
  'EXPORT_PROFILE_DISABLED',
  'EXPORT_PROFILE_NOT_READY',
  'EXPORT_RANGE_CROSSES_FISCAL_YEAR',
  'EXPORT_RANGE_REVERSED',
  'EXPORT_RANGE_TOO_LARGE',
  'EXPORT_SCOPE_INCOMPLETE',
  'EXPORT_SERIALIZER_UNSUPPORTED',
  'ACP_RKSV_UNAVAILABLE',
  'LEGAL_ENTITY_NAME_TAKEN',
  'LEGAL_ENTITY_HAS_ACTIVE_SITES',
  'VEHICLE_YEAR_OUT_OF_RANGE',
  'FISCAL_PATH_DISABLED',
  'RECEIPT_WAREHOUSE_REQUIRED',
  'PURCHASE_RECEIPT_ACCEPT_RESERVED',
  'PURCHASE_ORDER_COMPLETED_READ_ONLY',
  'PURCHASE_ORDER_NO_ITEMS',
  'FISCAL_REGISTER_MISSING',
  'SETTLEMENT_NOT_IN_SLICE',
  'SETTLEMENT_NOTHING_OUTSTANDING',
  'CURRENCY_UNSUPPORTED',
  'SETTLEMENT_AMOUNT_MISMATCH',
  'VAT_CONTAINER_UNSUPPORTED',
  'IDEMPOTENCY_MISMATCH',
  'CANCELLATION_ALREADY_OPEN',
  'FISCAL_RECEIPT_UNKNOWN',
  'FISCAL_REGISTER_LEGAL_ENTITY_MISMATCH',
  'FISCAL_RECEIPT_ENV_MISMATCH',
  // AUT-548 demo magic-link grant on GET /api/auth/me for DEMO memberships.
  'LANDING_DEMO_SIGN_IN_GRANT_INVALID',
  // AUT-741 disabled Firebase email-link provider on POST /api/public/landing-demo/access.
  'LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED',
  // AUT-592 §57a C3 brake measurement import (pickerl device contracts).
  'NOT_CONFIGURED',
  'UNSUPPORTED_SCHEMA_VERSION',
  'UNSUPPORTED_UNIT',
  'VEHICLE_IDENTITY_MISMATCH',
  'DEVICE_BINDING_MISMATCH',
  'IMPLAUSIBLE_MEASUREMENT',
  'MEASUREMENT_CONFLICT',
  'REVIEW_REQUIRED',
  'INVALID_MEASUREMENT_PAYLOAD',
  // Workshop vehicle check-in (AUT-555 / AUT-563).
  'CHECK_IN_EXISTS',
  'CHECK_IN_CONFLICT',
  'CHECK_IN_COMPLETED',
  'CHECK_IN_ORDER_STATUS',
  'CHECK_IN_MEDIA_INVALID',
  'CHECK_IN_ZONE_INVALID',
  'CHECK_IN_DAMAGE_TYPE_INVALID',
  'CHECK_IN_SIGNATURE_REQUIRED',
  'CHECK_IN_VEHICLE_VALUES_REQUIRED',
  'CHECK_IN_MEDIA_UPLOADER_REQUIRED',
  'UPLOAD_ID_REUSED',
  // Vehicle listing export (AUT-569).
  'LISTING_SERIALIZER_UNSUPPORTED',
  'LISTING_SERIALIZER_PROFILE_MISSING',
  'LISTING_SERIALIZER_PROFILE_MISMATCH',
  'LISTING_EXPORT_VALIDATION_FAILED',
  'LISTING_EXPORT_TOO_LARGE',
  'VEHICLE_LISTING_NOT_READY',
  'VEHICLE_LISTING_NOT_FOUND',
  'VEHICLE_LISTING_CHANNEL_NOT_FOUND',
  'LISTING_VALIDATE_DEMO_DENIED',
  'LISTING_EXPORT_DEMO_DENIED',
  // AutoScout24 DMS API push (AUT-572).
  'LISTING_PUSH_DISABLED',
  'LISTING_PUSH_UNCONFIGURED',
  'LISTING_PUSH_CLIENT_ERROR',
  'LISTING_PUSH_PROVIDER_ERROR',
  'LISTING_PUSH_TIMEOUT',
  'LISTING_PUSH_RATE_LIMIT',
  'LISTING_PUSH_IDEMPOTENCY_CONFLICT',
  // AUT-585 generated public wire codes
  // AUT-1152 public appointment API (ADR-0042 section 11)
  'PUBLIC_API_APPOINTMENT_INVALID',
  'PUBLIC_API_SLOT_UNAVAILABLE',
  'PUBLIC_API_SITE_INVALID',
  'IDEMPOTENCY_KEY_REQUIRED',
  'MCP_COMMAND_IDEMPOTENCY_CONFLICT',
  'MCP_COMMAND_IN_FLIGHT',
  'AGENT_POLICY_LOOSER_THAN_PLATFORM',
  'AGENT_POLICY_UNKNOWN_ACTION_TYPE',
  'AGENT_POLICY_VERSION_CONFLICT',
  'BRAND_ASSET_INVALID',
  'BRAND_ASSET_NOT_ATTACHABLE',
  'BRAND_ASSET_NOT_READY',
  'BRAND_ASSET_PREVIEW_UNAVAILABLE',
  'BRAND_ASSET_QUARANTINE_MISSING',
  'BRAND_COLOR_CONTRAST',
  'BRAND_DERIVED_LOGO_TOO_LARGE',
  'BRAND_DRAFT_REQUIRED',
  'BRAND_EXTRACTION_ATTEMPT_TIMEOUT',
  'BRAND_EXTRACTION_BUSY',
  'BRAND_EXTRACTION_CHANGED',
  'BRAND_EXTRACTION_CROP_INVALID',
  'BRAND_EXTRACTION_FAILED',
  'BRAND_EXTRACTION_LOW_CONFIDENCE',
  'BRAND_EXTRACTION_OUTPUT_INVALID',
  'BRAND_EXTRACTION_PROVIDER_RATE_LIMIT',
  'BRAND_EXTRACTION_QUOTA_EXCEEDED',
  'BRAND_EXTRACTION_RETRIES_EXHAUSTED',
  'BRAND_EXTRACTION_STALE',
  'BRAND_FILE_TYPE_UNSUPPORTED',
  'BRAND_IDEMPOTENCY_CONFLICT',
  'BRAND_IDEMPOTENCY_KEY_INVALID',
  'BRAND_IMAGE_DIMENSIONS_INVALID',
  'BRAND_IMAGE_MEMORY_LIMIT',
  'BRAND_IMAGE_PIXELS_INVALID',
  'BRAND_IMAGE_PROCESS_TIMEOUT',
  'BRAND_LOGO_TOO_LARGE',
  'BRAND_PDF_ACTIONS',
  'BRAND_PDF_EMBEDDED_FILE',
  'BRAND_PDF_ENCRYPTED',
  'BRAND_PDF_INVALID',
  'BRAND_PDF_MEMORY_LIMIT',
  'BRAND_PDF_PAGE_LIMIT',
  'BRAND_PDF_PROCESS_TIMEOUT',
  'BRAND_PDF_RASTER_TOO_LARGE',
  'BRAND_PNG_DIMENSIONS_INVALID',
  'BRAND_PNG_INVALID',
  'BRAND_PREVIEW_ASSET_UNAVAILABLE',
  'BRAND_PREVIEW_QUOTA_EXCEEDED',
  'BRAND_PREVIEW_TOO_LARGE',
  'BRAND_PROVIDER_REJECTED',
  'BRAND_REQUESTER_REVOKED',
  'BRAND_REQUESTER_UNAVAILABLE',
  'BRAND_RENDER_INPUT_UNAVAILABLE',
  'BRAND_REVISION_CONFLICT',
  'BRAND_SOURCE_EXPIRED',
  'BRAND_THEME_COLOR_INVALID',
  'BRAND_THEME_INVALID',
  'BRAND_THEME_TEXT_TOO_LONG',
  'BRAND_UPLOAD_QUOTA_EXCEEDED',
  'BRAND_UPLOAD_TOO_LARGE',
  'ESTIMATE_ALREADY_EXISTS',
  'ESTIMATE_AMOUNT_MISMATCH',
  'ESTIMATE_CONFLICT',
  'ESTIMATE_CUSTOMER_SEND_BLOCKED',
  'ESTIMATE_DECISION_CONFLICT',
  'ESTIMATE_DECISION_TIME_INVALID',
  'ESTIMATE_DRAFT_OPEN',
  'ESTIMATE_PDF_NOT_SENT',
  'ESTIMATE_PDF_NOT_STORED',
  'ESTIMATE_REACTION_MISMATCH',
  'ESTIMATE_SEND_CHANNEL_UNSUPPORTED',
  'ESTIMATE_VALID_UNTIL_INVALID',
  'ESTIMATE_VERSION_ALREADY_DECIDED',
  'ESTIMATE_VERSION_EXPIRED',
  'ESTIMATE_VERSION_MISSING',
  'ESTIMATE_VERSION_NOT_DECIDABLE',
  'ESTIMATE_VERSION_NOT_SENT',
  'ESTIMATE_VERSION_SUPERSEDED',
  'GEWAEHRLEISTUNG_RULE_NOT_AVAILABLE',
  'IMPORT_AMBIGUOUS_VENDOR',
  'IMPORT_APPLY_FAILED',
  'IMPORT_APPLY_IN_PROGRESS',
  'IMPORT_APPLY_INTERRUPTED',
  'IMPORT_DRY_RUN_IN_PROGRESS',
  'IMPORT_ARTICLE_NOT_FOUND',
  'IMPORT_CONSENT_COLUMN_IGNORED',
  'IMPORT_CORE_PART_PENDING_TAX_REVIEW',
  'IMPORT_CUSTOMER_ANONYMIZED',
  'IMPORT_CUSTOMER_GDPR_INACTIVE',
  'IMPORT_DESCRIPTION_REQUIRED',
  'IMPORT_DUPLICATE_ACCOUNT_NUMBER_IN_FILE',
  'IMPORT_DUPLICATE_ARTICLE_NO_IN_FILE',
  'IMPORT_DUPLICATE_EMAIL_IN_FILE',
  'IMPORT_DUPLICATE_EXTERNAL_ID_IN_FILE',
  'IMPORT_DUPLICATE_SKU_IN_FILE',
  'IMPORT_DUPLICATE_VIN_IN_FILE',
  'IMPORT_EMPTY_FILE',
  'IMPORT_EXISTING_NOT_UPDATED',
  'IMPORT_EXTERNAL_ID_REQUIRED',
  'IMPORT_FILE_TOO_LARGE',
  'IMPORT_GROUP_TOO_LARGE',
  'IMPORT_INVALID_BOOLEAN',
  'IMPORT_INVALID_COST_PRICE',
  'IMPORT_INVALID_EAN',
  'IMPORT_INVALID_ENCODING',
  'IMPORT_INVALID_ENTITY_TYPE',
  'IMPORT_INVALID_MAPPING',
  'IMPORT_INVALID_RETAIL_PRICE',
  'IMPORT_INVALID_SUPPORTED_BRANDS',
  'IMPORT_JOB_ALREADY_APPLIED',
  'IMPORT_JOB_NOT_FOUND',
  'IMPORT_JOB_STALE',
  'IMPORT_MAKE_REQUIRED',
  'IMPORT_MAPPING_PROFILE_EXISTS',
  'IMPORT_NATURAL_KEY_CONFLICT',
  'IMPORT_PART_NAME_REQUIRED',
  'IMPORT_MATCHED_BY_PLATE',
  'IMPORT_MODEL_REQUIRED',
  'IMPORT_POSSIBLE_DUPLICATE',
  'IMPORT_PRICE_JUMP_REQUIRES_ACCEPTANCE',
  'IMPORT_ROW_LIMIT_EXCEEDED',
  'IMPORT_ROW_STALE',
  'IMPORT_SKU_REQUIRED',
  'IMPORT_SUPERSESSION_CYCLE',
  'IMPORT_SUPPLIER_ARTICLE_NO_REQUIRED',
  'IMPORT_SUPPLIER_VENDOR_REQUIRED',
  'IMPORT_UNIT_REQUIRED',
  'IMPORT_UNKNOWN_BRAND',
  'IMPORT_UNKNOWN_OWNER',
  'IMPORT_UNKNOWN_REVENUE_GROUP',
  'IMPORT_UNKNOWN_SUPERSESSION_TARGET',
  'IMPORT_UNKNOWN_VENDOR',
  'IMPORT_VENDOR_ACCOUNT_NUMBER_REQUIRED',
  'IMPORT_VENDOR_NAME_REQUIRED',
  'IMPORT_VENDOR_PART_NO_WITHOUT_VENDOR',
  'IMPORT_VENDOR_PLACEHOLDER_EMAIL',
  'IMPORT_VIN_CHECK_DIGIT',
  'IMPORT_VIN_INVALID',
  'IMPORT_VIN_REQUIRED',
  'IMPORT_YEAR_INVALID',
  'LISTING_EXPORT_ASSERTION_REQUIRED',
  'LISTING_FIELD_NOT_ENCODABLE',
  'LISTING_IMAGES_MAX_EXCEEDED',
  'LISTING_MANDATORY_FEES_CONFIRMATION_REQUIRED',
  'LISTING_NOVA_CONFIRMATION_REQUIRED',
  'LISTING_PORTAL_CATEGORY_REQUIRED',
  'LISTING_PRICE_REQUIRED',
  'LISTING_VAT_DISPLAY_REQUIRED',
  'LISTING_VEHICLE_FIRST_REGISTRATION_REQUIRED',
  'LISTING_VEHICLE_MAKE_MODEL_REQUIRED',
  'LISTING_VEHICLE_MILEAGE_INVALID',
  'LISTING_VEHICLE_MILEAGE_REQUIRED',
  'LISTING_VEHICLE_NOT_IN_STOCK',
  'LISTING_VEHICLE_NOT_USED',
  'MARGIN_RULE_MARKUP_REQUIRED',
  'PRICE_JUMP_EXCEEDED',
  'REGISTRATION_INTAKE_EXTRACT_FAILED',
  'RRP_MISSING_FOR_MARGIN_RULE',
  'TYRE_DOT_FUTURE_DATE',
  'TYRE_DOT_INVALID_FORMAT',
  'TYRE_DOT_INVALID_WEEK',
  'TYRE_EVALUATION_DATE_INVALID',
  'TYRE_MEASUREMENT_EVENT_INVALID',
  'TYRE_MEASUREMENT_MEDIA_INVALID',
  'TYRE_MEASUREMENT_NOT_FOUND',
  'TYRE_MEASUREMENT_ORDER_MISMATCH',
  'TYRE_MEASUREMENT_PARENT_NOT_FOUND',
  'TYRE_MEASUREMENT_VEHICLE_REQUIRED',
  'TYRE_PREPARATION_CHANGED',
  'TYRE_PREPARE_NO_WORKING_DAY',
  'TYRE_RECEIPT_FROZEN',
  'TYRE_RECEIPT_LEGAL_TEXT_MISSING',
  'TYRE_RECEIPT_SIGNATURE_INVALID',
  'TYRE_SET_CODE_AMBIGUOUS',
  'TYRE_SET_IDEMPOTENCY_CONFLICT',
  'TYRE_SET_NOT_FOUND',
  'TYRE_SET_STATE_CHANGED',
  'TYRE_THRESHOLDS_INVALID',
  'TYRE_TREAD_INVALID',
  'VEHICLE_LISTING_ID_CONFLICT',
  'VEHICLE_LISTING_PHOTO_INVALID',
  'VEHICLE_LISTING_PLATFORM_INVALID',
  'VEHICLE_LISTING_REVISION_CONFLICT',
  'VEHICLE_LISTING_SERIALIZER_PROFILE_INVALID',
  'VEHICLE_LISTING_STOCK_CYCLE_MISMATCH',
  // Import source CRUD and the upload source check. Without these the filter swaps the code for the status
  // fallback and the web app can only show the generic copy.
  IMPORT_ERROR_CODES.UNKNOWN_SOURCE,
  IMPORT_ERROR_CODES.INVALID_SOURCE_KEY,
  IMPORT_ERROR_CODES.SOURCE_ALREADY_EXISTS,
  IMPORT_ERROR_CODES.SOURCE_NOT_FOUND,
  IMPORT_ERROR_CODES.JOB_ALREADY_UNDONE,
  IMPORT_ERROR_CODES.JOB_NOT_UNDOABLE,
  IMPORT_ERROR_CODES.JOB_BUSY,
  IMPORT_ERROR_CODES.JOB_CONFLICT,
  // Resumable direct upload and the expired/purged job gates. The upload dialog and the job detail map these
  // to localized copy; without the entries the filter swaps the code for the status fallback.
  IMPORT_ERROR_CODES.DIRECT_UPLOAD_INVALID,
  IMPORT_ERROR_CODES.DIRECT_UPLOAD_NOT_FOUND,
  IMPORT_ERROR_CODES.DIRECT_UPLOAD_TOO_LARGE,
  IMPORT_ERROR_CODES.DIRECT_UPLOAD_CONTENT_TYPE,
  IMPORT_ERROR_CODES.JOB_EXPIRED,
  IMPORT_ERROR_CODES.JOB_PURGED,
  // Labor operation import validation and conflict gates.
  IMPORT_ERROR_CODES.LABOR_FITMENT_MAKE_MODEL_REQUIRED,
  IMPORT_ERROR_CODES.LABOR_CODE_REQUIRED,
  IMPORT_ERROR_CODES.LABOR_DESCRIPTION_REQUIRED,
  IMPORT_ERROR_CODES.INVALID_STANDARD_AW,
  IMPORT_ERROR_CODES.INVALID_HOURLY_RATE,
  IMPORT_ERROR_CODES.INVALID_INTERNAL_COST,
  IMPORT_ERROR_CODES.DUPLICATE_CODE_IN_FILE,
  IMPORT_ERROR_CODES.LABOR_CODE_CONFLICT,
  IMPORT_ERROR_CODES.LABOR_CODE_OTHER_MAKE,
  // Server-backed saved views (AUT-938 / AUT-942).
  'SAVED_VIEW_LIMIT',
  'SAVED_VIEW_CHANGED',
  'SAVED_VIEW_DUPLICATE',
  'SAVED_VIEW_INVALID',
  'ALREADY_IMPORTED',
  // Server-backed dashboard widgets (AUT-1256).
  'DASHBOARD_WIDGET_LIMIT',
  'DASHBOARD_WIDGET_INVALID',
  // Duplicate vendor bill number on a purchase invoice (AUT-1524). The bill form shows it at the number field.
  'PURCHASE_INVOICE_DUPLICATE_NUMBER',
  // Cancel a posted bill and copy it as a draft (AUT-1539). The detail page shows them in the cancel dialog.
  'PURCHASE_INVOICE_NOT_CANCELLABLE',
  'PURCHASE_INVOICE_HAS_PAYMENTS',
  'PURCHASE_INVOICE_CANCEL_REASON_REQUIRED',
  'PURCHASE_INVOICE_NOT_COPYABLE',
  // Bill total differs from the document total at posting (AUT-1534). The bill page asks for confirmation.
  'PURCHASE_INVOICE_TOTAL_MISMATCH',
  // Legal entity master data (AUT-1638). The settings form shows each field issue at its field.
  'LEGAL_ENTITY_VALIDATION_FAILED',
  'LEGAL_ENTITY_IBAN_INVALID',
  'LEGAL_ENTITY_BIC_INVALID',
  'LEGAL_ENTITY_EMAIL_INVALID',
  'LEGAL_ENTITY_VAT_ID_INVALID',
  'LEGAL_ENTITY_TAX_NUMBER_INVALID',
  // Stocktake gates (AUT-1196).
  'INVENTORY_COUNT_INVALID_STATE',
  'INVENTORY_COUNT_POSTING_BELOW_RESERVED',
  // Overlapping stocktakes (AUT-2111).
  'INVENTORY_COUNT_OVERLAP',
  'INVENTORY_COUNT_POSTING_ALREADY_BOOKED',
  // Stocktake differences are valued like manual corrections (AUT-2113).
  'INVENTORY_COUNT_POSTING_NO_VALUATION',
  // Completing a stocktake with lines nobody counted (AUT-2114).
  'INVENTORY_COUNT_UNCOUNTED_LINES',
]);

export type ClientSafeHttpFieldIssue = {
  field: string;
  code?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sanitizeClientSafeFieldIssues(
  value: unknown,
): ClientSafeHttpFieldIssue[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const issues: ClientSafeHttpFieldIssue[] = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.field !== 'string') {
      continue;
    }
    const issue: ClientSafeHttpFieldIssue = { field: row.field };
    if (typeof row.code === 'string') {
      issue.code = row.code;
    }
    issues.push(issue);
  }
  return issues.length > 0 ? issues : undefined;
}

const CANDIDATE_STRING_KEYS = [
  'id',
  'firstName',
  'lastName',
  'email',
  'phone',
  'blockLevel',
] as const;

/** Existing-customer candidates of a booking accept (AUT-1880): only the listed scalar fields are forwarded. */
function sanitizeClientSafeCustomerCandidates(
  value: unknown,
): Array<Record<string, string | null>> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows: Array<Record<string, string | null>> = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.id !== 'string') {
      continue;
    }
    const picked: Record<string, string | null> = {};
    for (const key of CANDIDATE_STRING_KEYS) {
      const field = row[key];
      if (typeof field === 'string' || field === null) {
        picked[key] = field;
      }
    }
    rows.push(picked);
  }
  return rows.length > 0 ? rows : undefined;
}

/**
 * Structured response fragments forwarded for specific client-safe codes. Values are validated before
 * inclusion so operational gates can return field-level guidance without exposing arbitrary internals.
 */
export const CLIENT_SAFE_HTTP_ERROR_STRUCTURED_DETAIL_KEYS: Partial<
  Record<string, readonly string[]>
> = {
  VEHICLE_LISTING_NOT_READY: ['field_issues'],
  ONLINE_BOOKING_CUSTOMER_CANDIDATES: ['candidates'],
  LEGAL_ENTITY_VALIDATION_FAILED: ['field_issues'],
  VENDOR_VALIDATION_FAILED: ['field_issues'],
};

/**
 * Body fields, beyond `code` and `message`, that the global filter forwards for a client-safe code. Only IDs, order
 * numbers, timestamps and stable reason keys belong here, and a field is forwarded only when its value is a string.
 */
export const CLIENT_SAFE_HTTP_ERROR_DETAIL_KEYS: Partial<
  Record<string, readonly string[]>
> = {
  VEHICLE_PURCHASE_YEAR_INVALID: ['maxYear'],
  VEHICLE_HAS_ACTIVE_ORDER: ['orderId', 'orderNumber'],
  VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER: ['customerName'],
  // Employee delete conflicts (AUT-1399): name and number of blocking records.
  // isActive lets the client offer "deactivate instead" from the server's current state.
  EMPLOYEE_HAS_WORKSHOP_ORDERS: ['employeeName', 'count', 'isActive'],
  EMPLOYEE_HAS_WORK_RECORDS: ['employeeName', 'count'],
  EMPLOYEE_HAS_HR_RECORDS: ['employeeName', 'count'],
  EMPLOYEE_HAS_LINKED_RECORDS: ['employeeName'],
  // Stale punch (AUT-1380): names the person and the state that is actually current.
  HR_ATTENDANCE_INVALID_TRANSITION: ['employeeName', 'currentState', 'since'],
  STAGING_TOTE_OCCUPIED: ['orderNumber'],
  // AUT-1895: names the online request that holds the bay, so the client can link it.
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST: [
    'bookingRequestId',
    'customerName',
    'startAt',
    'endAt',
  ],
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS: ['startAt', 'endAt'],
  // Existing vehicle (same VIN) found during intake registration.
  VEHICLE_ALREADY_EXISTS: [
    'vehicleId',
    'plate',
    'make',
    'model',
    'ownerName',
    'ownerCustomerId',
  ],
  // Existing customer with the same email (AUT-1943): the client offers to use them or create a new one.
  WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH: [
    'candidateCustomerId',
    'candidateName',
    'candidatePhone',
  ],
  // Names the customer of the same tenant that already uses the email (AUT-1238).
  CUSTOMER_EMAIL_TAKEN: ['existingCustomerId', 'existingCustomerName'],
  // Names the vehicle of the same tenant that already has the VIN (AUT-1747).
  VEHICLE_VIN_DUPLICATE: ['existingVehicleId', 'existingVehicleLabel'],
  // Names the vendor of the same tenant that already uses the account number (AUT-1833).
  VENDOR_ACCOUNT_NUMBER_TAKEN: ['existingVendorId', 'existingVendorName'],
  PLATFORM_TENANT_SLUG_TAKEN: ['existingTenantName', 'suggestedSlug'],
  // Highest issued invoice number of the sequence, so the field can name it (AUT-1652).
  INVOICE_NEXT_NUMBER_TOO_LOW: ['highestIssued'],
  // Month number (1-12) the fiscal year starts in, so the text can name the boundary.
  EXPORT_RANGE_CROSSES_FISCAL_YEAR: ['fiscalYearStartMonth'],
  PICK_STOCK_SHORTAGE: [
    'lineId',
    'itemNo',
    'requested',
    'missing',
    'available',
    'pickable',
  ],
  // Receiving a purchase would change year, make or model of the known vehicle: current vs. incoming values.
  VEHICLE_PURCHASE_STOCK_DATA_DIFFERS: [
    'currentYear',
    'newYear',
    'currentMake',
    'newMake',
    'currentModel',
    'newModel',
  ],
  // The VIN already belongs to an active dealer-stock vehicle: its id lets the client link to it.
  VEHICLE_PURCHASE_VIN_IN_STOCK: ['vehicleId'],
  // Parts pick: names the part and the requested/available quantity; lineId marks the drawer row.
  WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED: [
    'lineId',
    'itemNo',
    'requested',
    'available',
  ],
  STOCK_QUANTITY_TOO_LARGE: ['max'],
  PART_REQUEST_QTY_TOO_LARGE: ['max'],
  // 1-based position of the invalid line and the comma-joined rates allowed for the legal entity.
  INVOICE_ITEM_TAX_RATE_NOT_ALLOWED: ['line', 'rates'],
  PURCHASE_INVOICE_QTY_TOO_LARGE: ['max'],
  PURCHASE_INVOICE_UNIT_PRICE_TOO_LARGE: ['max'],
  PURCHASE_INVOICE_TOTAL_TOO_LARGE: ['max'],
  PURCHASE_ORDER_QTY_TOO_LARGE: ['max'],
  PURCHASE_ORDER_UNIT_COST_TOO_LARGE: ['max'],
  WORKSHOP_PICK_STAGING_INCOMPLETE: ['lineId', 'itemNo'],
  WORKSHOP_PICK_SOURCE_BIN_MISSING: ['itemNo'],
  WORKSHOP_PICK_STOCK_MISSING: ['itemNo'],
  WORKSHOP_PICK_INSUFFICIENT_STOCK: ['itemNo', 'requested', 'available'],
  // Lets the client open the invoice that already belongs to the sales order.
  SALES_ORDER_HAS_INVOICE: ['invoiceId'],
  // Counts of records that block deleting a vendor (tenant-wide).
  VENDOR_HAS_LINKED_RECORDS: [
    'purchaseOrders',
    'purchaseInvoices',
    'vehiclePurchases',
    'vendorArticles',
  ],
  // Comma-joined open part lines (description and quantity) that block completing a mechanic task.
  MECHANIC_TASK_PARTS_OPEN: ['parts'],
  LEAVE_OVERLAP: ['startOn', 'endOn'],
  LEAVE_BEFORE_HIRE_DATE: ['hiredOn'],
  // Names the booked period (dd.MM.yyyy HH:mm) and the lowest valid return odometer.
  LOANER_BOOKING_OVERLAP: ['bookedFrom', 'bookedTo'],
  LOANER_ODOMETER_IN_INVALID: ['minOdometer'],
  // Names the customer holding the vehicle that cannot join the loaner fleet.
  LOANER_VEHICLE_CUSTOMER_OWNED: ['ownerName'],
  LEAVE_INSUFFICIENT_BALANCE: ['requestedHours', 'remainingHours'],
  // A re-apply on a running import tells the client when the live apply lease ends.
  IMPORT_APPLY_IN_PROGRESS: ['leaseExpiresAt'],
  // Tells the client which undo gate refused, using a stable blocked-reason key.
  IMPORT_JOB_NOT_UNDOABLE: ['reason'],
  TYRE_DOT_FUTURE_DATE: ['position'],
  TYRE_DOT_INVALID_FORMAT: ['position'],
  TYRE_DOT_INVALID_WEEK: ['position'],
  TYRE_EVALUATION_DATE_INVALID: ['position'],
  TYRE_THRESHOLDS_INVALID: ['position'],
  TYRE_TREAD_INVALID: ['position'],
  // The branding logo gate names its MiB limit so the client copy can show it.
  BRAND_LOGO_TOO_LARGE: ['maxMiB'],
  // Names the 1-based entry of the uploaded bank statement that lacks reference, date or amount.
  BANK_STATEMENT_INVALID_ENTRY: ['entry'],
  // Names the unapproved estimate (KVA) that blocks completing or invoicing the order.
  WORKSHOP_ESTIMATE_NOT_APPROVED: ['estimateNumber', 'estimateStatus'],
  // Names the bin and its on-hand quantity so the client can say how much is left.
  STOCK_ADJUST_INSUFFICIENT_ON_HAND: ['locationName', 'available'],
  // Count-mode correction: names the bin and its current on-hand quantity.
  STOCK_ADJUST_COUNT_CONFLICT: ['locationName', 'available'],
  // Names the first line, and all lines (comma-joined), whose posting would take on-hand below reserved.
  INVENTORY_COUNT_POSTING_BELOW_RESERVED: [
    'sku',
    'locationCode',
    'blockedLines',
  ],
  // Names the other stocktake that already counts these bins, and the first bin it was already posted for.
  INVENTORY_COUNT_OVERLAP: ['countNumber', 'countId'],
  // Names the SKU and the item that already holds it, so the client can link to it.
  INVENTORY_ITEM_SKU_EXISTS: ['sku', 'itemId'],
  PURCHASE_RECEIPT_EXCEEDS_REMAINING: ['sku', 'remaining'],
  // AUT-1674: lineId marks the affected position in the transfer detail.
  STOCK_TRANSFER_INSUFFICIENT_STOCK: [
    'lineId',
    'sku',
    'locationCode',
    'available',
    'requested',
  ],
  STOCK_TRANSFER_DEST_BIN_FROZEN: ['lineId', 'sku', 'locationCode'],
  STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING: ['lineId', 'sku', 'outstanding'],
  STOCK_TRANSFER_RETURN_EXCEEDS_UNRECEIVED: ['lineId', 'sku', 'outstanding'],
  STOCK_TRANSFER_SOURCE_BIN_FROZEN: ['lineId', 'sku'],
  STOCK_TRANSFER_LINE_NOT_IN_TRANSFER: ['lineId'],
  STOCK_TRANSFER_NOTHING_SHIPPED: ['lineId', 'sku'],
  STOCK_TRANSFER_APPROVED_QTY_INVALID: ['lineId', 'sku', 'requested'],
  STOCK_TRANSFER_SHIP_LINE_MISSING: ['lineId', 'sku'],
  STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED: ['lineId', 'sku'],
  STOCK_TRANSFER_SHIP_SOURCE_REQUIRED: ['lineId', 'sku'],
  STOCK_TRANSFER_DUPLICATE_LINE: ['lineId'],
  // Names how many lines still have no count entry.
  INVENTORY_COUNT_UNCOUNTED_LINES: ['uncountedCount'],
  INVENTORY_COUNT_POSTING_ALREADY_BOOKED: [
    'sku',
    'locationCode',
    'blockedLines',
  ],
  // Names the first line, and all lines (comma-joined), without an average or last purchase cost.
  INVENTORY_COUNT_POSTING_NO_VALUATION: ['sku', 'locationCode', 'blockedLines'],
};

/** Allowlisted fields that may also report an explicit null, meaning there is nothing to report. */
const CLIENT_SAFE_HTTP_ERROR_NULLABLE_DETAIL_KEYS: Partial<
  Record<string, readonly string[]>
> = {
  IMPORT_APPLY_IN_PROGRESS: ['leaseExpiresAt'],
  INVENTORY_ITEM_SKU_EXISTS: ['itemId'],
};

export function isClientSafeOperationalHttpError(
  responseBody: Record<string, unknown>,
): boolean {
  const code = responseBody.code;
  return typeof code === 'string' && CLIENT_SAFE_HTTP_ERROR_CODES.has(code);
}

export function pickClientSafeHttpErrorDetails(
  responseBody: Record<string, unknown>,
): Record<string, string | null> {
  return pickClientSafeHttpErrorParams(responseBody);
}

/** Typed `params` object for client-safe codes (allowlisted string fields, plus nullable fields with explicit null). */
export function pickClientSafeHttpErrorParams(
  responseBody: Record<string, unknown>,
): Record<string, string | null> {
  const code = responseBody.code;
  if (typeof code !== 'string' || !CLIENT_SAFE_HTTP_ERROR_CODES.has(code)) {
    return {};
  }

  const params: Record<string, string | null> = {};
  for (const key of CLIENT_SAFE_HTTP_ERROR_DETAIL_KEYS[code] ?? []) {
    const readDetail = allowsNullDetail(code, key)
      ? stringOrNullDetailValue
      : stringDetailValue;
    const topLevel = readDetail(responseBody[key]);
    if (topLevel !== undefined) {
      params[key] = topLevel;
      continue;
    }
    const nested = isRecord(responseBody.params)
      ? readDetail(responseBody.params[key])
      : undefined;
    if (nested !== undefined) {
      params[key] = nested;
    }
  }
  return params;
}

function allowsNullDetail(code: string, key: string): boolean {
  return (
    CLIENT_SAFE_HTTP_ERROR_NULLABLE_DETAIL_KEYS[code]?.includes(key) ?? false
  );
}

function stringDetailValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stringOrNullDetailValue(value: unknown): string | null | undefined {
  if (typeof value === 'string' || value === null) {
    return value;
  }
  return undefined;
}

export function pickClientSafeHttpErrorStructuredDetails(
  responseBody: Record<string, unknown>,
): Record<string, unknown> {
  const code = responseBody.code;
  if (typeof code !== 'string' || !CLIENT_SAFE_HTTP_ERROR_CODES.has(code)) {
    return {};
  }

  const structured: Record<string, unknown> = {};
  for (const key of CLIENT_SAFE_HTTP_ERROR_STRUCTURED_DETAIL_KEYS[code] ?? []) {
    if (key === 'field_issues') {
      const fieldIssues = sanitizeClientSafeFieldIssues(
        responseBody.field_issues,
      );
      if (fieldIssues) {
        structured.field_issues = fieldIssues;
      }
    }
    if (key === 'candidates') {
      const candidates = sanitizeClientSafeCustomerCandidates(
        responseBody.candidates,
      );
      if (candidates) {
        structured.candidates = candidates;
      }
    }
  }
  return structured;
}
