/** Canonical English UI copy when backend harvest text is not English. */
export const CANONICAL_EN_MESSAGES = {
  AGENT_PROPOSAL_ACTION_UNAVAILABLE: "This action cannot be run again.",
  AGENT_PROPOSAL_CUSTOMER_CHANGED: "The customer data changed in the meantime.",
  AGENT_PROPOSAL_DATA_CHANGED: "The data changed in the meantime.",
  AGENT_PROPOSAL_EMAIL_TAKEN: "The email address or VAT ID is already taken.",
  AGENT_PROPOSAL_VEHICLE_EXISTS: "The vehicle already exists.",
  WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING: "Internal cost rate missing: {{lines}}. Enter it in Settings > Labor (free lines: default labor category under Vehicle data).",
  WORKSHOP_STOCK_PREP_PART_COST_MISSING: "Purchase cost missing for used parts: {{lines}}.",
  WORKSHOP_ZERO_RATE_REASON_REQUIRED: "\"{{description}}\" has 0 % VAT. Please enter a reason on the line.",
  AGENT_PROPOSAL_ACTION_TYPE_UNKNOWN: "Unknown action type. The proposal was not created.",
  AGENT_PROPOSAL_ALREADY_DECIDED: "This proposal was already decided.",
  AGENT_PROPOSAL_EXPIRED: "The proposal has expired.",
  AGENT_PROPOSAL_MANUAL_ONLY: "Perform this action manually.",
  AGENT_PROPOSAL_NOT_EXECUTABLE: "This cannot run automatically.",
  AGENT_PROPOSAL_PAYLOAD_INVALID: "The action details are invalid or incomplete.",
  ESTIMATE_ORDER_CLOSED:
    'This estimate is no longer valid because the order is cancelled or invoiced.',
  DEMO_ACTION_FORBIDDEN: "This action is not available in the demo account.",
  LEGACY_OPEN_ITEM_CLOSURE_OUTDATED:
    "The open items changed in the meantime. Please check again.",
  LEGACY_OPEN_ITEM_NOTHING_TO_CLOSE: "There are no open items to close.",
  FORBIDDEN_PERMISSION: "You do not have permission for this.",
  AGENT_PROPOSAL_ACTION_NOT_PERMITTED: "You cannot approve this action with your role.",
  WORKSHOP_ORDER_HANDOVER_NOT_COMPLETED: "The vehicle can only be handed over on a completed or invoiced order.",
  WORKSHOP_ORDER_HANDOVER_REVERT_INVOICED: "The handover of an invoiced order cannot be undone.",
  CUSTOMER_NOT_FOUND: "Customer not found.",
  BAY_NOT_FOUND: "Bay not found.",
  PURCHASE_ORDER_ITEM_NOT_FOUND: "Purchase order item not found.",
  PURCHASE_ORDER_NOT_FOUND: "Purchase order not found.",
  CATALOG_ITEM_NOT_FOUND: "Catalog item not found.",
  PURCHASE_INVOICE_QTY_EXCEEDS_PENDING: "{{sku}}: at most {{pending}} pcs open ({{requested}} requested).",
  PURCHASE_ORDER_NOT_RECEIVABLE: "This purchase order can no longer receive goods.",
  ONLINE_BOOKING_REQUEST_ACCEPTED: "Already accepted by a colleague ({{orderNumber}}).",
  ONLINE_BOOKING_REQUEST_EXPIRED: "The reservation for this request has expired.",
  PURCHASE_INVOICE_CANCEL_REASON_REQUIRED: "Please enter a reason for the cancellation.",
  PURCHASE_INVOICE_HAS_PAYMENTS: "The bill has payments. Cancel the payments first.",
  PURCHASE_INVOICE_NOT_CANCELLABLE: "Only posted, unpaid bills can be cancelled.",
  PURCHASE_INVOICE_NOT_COPYABLE: "Only cancelled bills can be copied as a draft.",
  PURCHASE_INVOICE_NOT_REVERSIBLE: "Only posted or paid bills can be reversed with a counter-entry.",
  PURCHASE_INVOICE_ALREADY_REVERSED: "A counter-entry already exists for this bill.",
  PURCHASE_INVOICE_COUNTER_ENTRY_DATE_INVALID: "Please enter a valid date in the open month.",
  VALIDATION_FAILED: 'Some fields are invalid.',
  CUSTOMER_VALIDATION_FAILED: 'Some fields are invalid.',
  LEGAL_ENTITY_VALIDATION_FAILED: "Some fields are invalid.",
  LEGAL_ENTITY_IBAN_INVALID: "Invalid IBAN (check digits).",
  LEGAL_ENTITY_BIC_INVALID: "Invalid BIC, e.g. BKAUATWW.",
  LEGAL_ENTITY_EMAIL_INVALID: "Invalid email address.",
  LEGAL_ENTITY_VAT_ID_INVALID: "Invalid VAT ID, e.g. ATU12345678 (DE: DE123456789).",
  LEGAL_ENTITY_TAX_NUMBER_INVALID: "Invalid tax number format.",
  LEAVE_END_BEFORE_START:
    "The end is before the start.",
  LEAVE_SPANS_TWO_YEARS:
    "Spans two years – please split it.",
  LEAVE_BEFORE_HIRE_DATE:
    "Leave cannot start before the hire date ({{hiredOn}}).",
  LEAVE_NO_WORKDAYS:
    "No working days in this period.",
  LEAVE_NO_WORK_SCHEDULE:
    "No work schedule for {{date}}. Add one or set the hire date.",
  INVOICE_DUE_DATE_INVALID:
    "Due date is not a valid date.",
  INVOICE_DUE_BEFORE_INVOICE_DATE:
    "Due date is before the invoice date.",
  INVOICE_SUPPLY_DATE_INVALID:
    "Supply date is not a valid date.",
  INVOICE_SUPPLY_PERIOD_INVALID:
    "Supply period is invalid.",
  LEAVE_CANCELLED_NOT_EDITABLE:
    "Cancelled leave cannot be edited.",
  LEAVE_START_IN_PAST:
    "Start today or later.",
  SCHEDULE_START_IN_PAST:
    "The appointment lies in the past. Pick a time from now on.",
  WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH:
    "This email already belongs to a customer with another name.",
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST:
    "This bay is held by an online request from {{customerName}}.",
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS:
    "This bay is held by an online request.",
  WORKSHOP_BAY_OCCUPIED: "This bay is occupied by {{orderNumber}}.",
  WORKSHOP_SCHEDULE_CHANGED: '{{orderNumber}} has since been changed.',
  INVENTORY_MUTATION_FORBIDDEN: "You do not have permission for this.",
  CREDIT_NOTE_STOCK_RETURN_EXCEEDED:
    "Only {{remaining}} left open on this credit note.",
  CATALOG_ITEM_SKU_TAKEN: "This part number is already in use.",
  CATALOG_ITEM_VALIDATION_FAILED: "Some fields are invalid.",
  CATALOG_ITEM_SKU_BLANK: "The part number is required.",
  CATALOG_ITEM_SKU_TOO_LONG: "The part number is too long (max. 64 characters).",
  CATALOG_ITEM_NAME_BLANK: "The name is required.",
  CATALOG_ITEM_NAME_TOO_LONG: "The name is too long (max. 200 characters).",
  SITE_CODE_TAKEN: "This site code is already in use.",
  SITE_DEACTIVATION_BLOCKED:
    "Cannot deactivate: open orders, transfers, stock or parked vehicles remain.",
  LEAVE_NOT_PENDING: "Request was already decided.",
  LEAVE_REJECT_REASON_REQUIRED: "Please give a reason.",
  LEAVE_OVERLAP:
    "Overlaps leave {{startOn}} – {{endOn}}.",
  LEAVE_INSUFFICIENT_BALANCE:
    "Not enough leave: {{requestedHours}} h needed, {{remainingHours}} h left.",
  PUBLIC_API_APPOINTMENT_INVALID:
    "The appointment request is invalid (time grid, opening hours, lead time or service duration).",
  PUBLIC_API_SITE_INVALID: "The site is missing or not active.",
  PUBLIC_API_SLOT_UNAVAILABLE: "No bay is free for the requested time.",
  MCP_ARGUMENT_CONFLICT:
    "Part ID and SKU refer to different parts. Send only one or matching values.",
  MCP_COMMAND_IDEMPOTENCY_CONFLICT:
    "This Idempotency-Key was already used with different data.",
  MCP_COMMAND_IN_FLIGHT:
    "A request with this key is still being processed. Retry shortly with the same key.",
  IDEMPOTENCY_KEY_REQUIRED:
    "The Idempotency-Key header is missing or is not a valid UUID.",
  SESSION_NOT_FOUND: "This command has expired. Please enter it again.",
  SELECTION_NOT_OFFERED: "The selection was not offered. Please choose from the provided options.",
  COMMAND_ID_REUSED: "This command ID has already been used. Please start a new command.",
  INTENT_INCOMPLETE: "The command is not complete yet. Please answer the clarification question.",
  PLAN_STALE: "The plan was not reviewed or has changed since review. Please review it again.",
  TENANT_MEMBER_SELF_CHANGE_FORBIDDEN: "You cannot change your own role or deactivate yourself.",
  SITE_MEMBERSHIP_OWNER_ONLY: "Only an owner can remove sites from an owner.",
  SITE_MEMBERSHIP_OWN_LAST_SITE: "You cannot remove your own last site.",
  TENANT_MEMBER_OWNER_ONLY: "Only an owner can grant or revoke the owner role.",
  TENANT_MEMBER_LAST_ADMIN: "The last active admin cannot be changed or removed.",
  TENANT_MEMBER_IDP_UNAVAILABLE: "The sign-in service is unreachable. Send the invitation again later.",
  TENANT_MEMBER_LAST_OWNER: "The last active owner cannot be changed or removed.",
  TENANT_MEMBER_ALREADY_EXISTS: "This person is already a member. Role and status are unchanged.",
  LOANER_BOOKING_OVERLAP: "The vehicle is already booked from {{bookedFrom}} to {{bookedTo}}.",
  LOANER_RETURN_BEFORE_HANDOVER: "Hand the vehicle over before returning it.",
  LOANER_FEE_NOT_CUSTOMER_BORNE: "Goodwill and warranty cost cannot be billed to the customer.",
  LOANER_FEE_NOT_OPEN: "This loaner cost is no longer open.",
  LOANER_FEE_REASON_REQUIRED: "A reason is required for changed or not customer-billed loaner cost.",
  LOANER_ODOMETER_IN_INVALID: "Odometer must be at least {{minOdometer}} (reading at handover).",
  LOANER_PERIOD_END_IN_PAST: "The booking ends in the past. Please check the period.",
  LOANER_ODOMETER_OUT_BELOW_LAST: "Odometer must be at least {{minOdometer}} (last known reading).",
  LOANER_ODOMETER_IN_CONFIRM_REQUIRED: "{{drivenKm}} km in {{days}} day(s), is that right? Please confirm.",
  LOANER_RETURN_NOT_CORRECTABLE: "Only the last return can be corrected. Please reload.",
  LOANER_CORRECTION_REASON_REQUIRED: "Please enter a reason for the correction.",
  LOANER_CORRECTION_EMPTY: "The correction does not change anything.",
  LOANER_CORRECTION_ABOVE_NEXT_HANDOVER: "The odometer must be at most {{maxOdometer}} (next hand-over).",
  LOANER_EARLY_HANDOVER_CONFIRM_REQUIRED: "The reservation only starts on {{plannedFrom}}. Please confirm that the start is moved to now.",
  LOANER_ODOMETER_JUMP_CONFIRM_REQUIRED: "Odometer is more than 1,000 km above the last reading ({{lastOdometer}} km). Please confirm.",
  LOANER_ALREADY_RETURNED: "This booking is already returned or closed.",
  LOANER_INVALID_HANDOVER_STATE: "Only reserved bookings can be handed over or changed.",
  LOANER_FORBIDDEN_WRITE: "Your role cannot change loaner vehicles or bookings.",
  LOANER_VEHICLE_ALREADY_IN_FLEET: "This vehicle is already in the loaner fleet.",
  LOANER_VEHICLE_CUSTOMER_OWNED: "Vehicle belongs to {{ownerName}} – not allowed as loaner.",
  LOANER_VEHICLE_ON_LOAN: "The vehicle is still on loan on another booking.",
  LOANER_FLEET_DELETE_BLOCKED: "Vehicle has bookings. Deactivate instead of deleting.",
  LOANER_FLEET_NOT_BOOKABLE: "Vehicle is inactive, in maintenance, in preparation or retired.",
  LOANER_NO_SHOW_TOO_EARLY: "No-show is only possible after the planned pickup time. Cancel the booking before that.",
  LOANER_NOT_PERMITTED: "Your role does not have permission to reserve a loaner vehicle.",
  LOANER_VEHICLE_OVERDUE: "This loaner vehicle is overdue and not yet returned. It cannot be reserved until it is back.",
  LOANER_ORDER_CUSTOMER_MISMATCH: "This workshop order belongs to a different customer.",
  LOANER_ORDER_NOT_OPEN: "This workshop order is already completed, invoiced or cancelled.",
  CUSTOMER_ERASE_LOANER_OUT: "Loaner {{plates}} is still with the customer.",
  CUSTOMER_ERASE_OPEN_RESERVATIONS: "Open loaner reservations: {{reservations}}. Confirm to cancel them.",
  PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN: "Your own tenant cannot be deactivated. You would lock yourself out.",
  WORKSHOP_KPI_TARGET_INVALID: "A target must be between 1 and 200 percent (at most 2 decimals).",
  WORKSHOP_KPI_TARGET_SITE_NOT_FOUND: "The site for these targets was not found.",
  ONLINE_BOOKING_WINDOW_EMPTY: "The lead time is longer than the booking horizon: no time could ever be booked.",
  APPOINTMENT_TYPE_NO_MATCHING_BAY: "There is no active bay of this kind. Add a bay or pick another kind.",
  ONLINE_BOOKING_SLUG_INVALID: "The booking link may only contain a-z, 0-9 and hyphens (3-48 characters).",
  PLATFORM_TENANT_NAME_TOO_LONG: "The name may be at most 120 characters long.",
  PLATFORM_TENANT_SLUG_TOO_LONG: "The short name may be at most 63 characters long.",
  PLATFORM_TENANT_SLUG_INVALID: "The slug may only contain lowercase letters, digits and hyphens, e.g. autohaus-gruber.",
  PLATFORM_TENANT_SLUG_TAKEN: "This short name is already taken (tenant \"{{existingTenantName}}\").",
  UNSUPPORTED_MEDIA_TYPE: "Only JSON is accepted. Send Content-Type application/json.",
  RESOURCE_NOT_FOUND: "The record was not found.",
  IDEMPOTENCY_KEY_INVALID: "The Idempotency-Key is invalid. Use 1 to 128 printable characters.",
  IDEMPOTENCY_KEY_REUSED: "This Idempotency-Key was already used with different data.",
  WARRANTY_CLAIM_IN_USE: "The claim is used by a task or invoice. Unassign it first.",
  WARRANTY_CLAIM_NOT_DELETABLE: "Only a draft never submitted can be deleted.",
  IDEMPOTENCY_KEY_IN_PROGRESS: "The request with this Idempotency-Key is still running. Please wait a moment.",
  RATE_LIMITED: 'Too many requests. Please try again later.',
  TENANT_INACTIVE: "Your workshop access is currently deactivated. Please contact your workshop administrator or support.",
  DURATION_REQUIRED: "A duration is required for this service.",
  CONTRACT_VERSION_UNSUPPORTED: "This command schema version is not supported.",
  AUDIO_UNSUPPORTED_TYPE: "This audio format is not supported.",
  UNSUPPORTED_SERVICE: "This service is not available in the local catalog.",
  UNSUPPORTED_GRAMMAR: "The command could not be interpreted reliably.",
  TIME_IN_PAST: "The appointment date is in the past.",
  TIME_CONTRADICTORY: "The specified times contradict each other. Please select one.",
  TEXT_TOO_LONG: "The entered text is too long.",
  SITE_MISMATCH: "The specified site is not the active site.",
  RESOURCE_MISSING: "No available resource found at the active site.",
  RESOURCE_AMBIGUOUS: "Multiple resources match. Please choose one.",
  VEHICLE_ALREADY_EXISTS:
    'Vehicle already exists: {{make}} {{model}}, {{plate}}, owner {{ownerName}}.',
  HR_ATTENDANCE_LATER_EVENT_EXISTS:
    'A later time entry already exists. Please inform your supervisor.',
  VEHICLE_PURCHASE_VIN_INVALID:
    'The VIN must have 17 characters (A–Z without I, O, Q, and 0–9).',
  INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE:
    'The inspection date cannot be in the future.',
  INSPECTION_RECORD_PLAKETTE_BEFORE_INSPECTION:
    'The sticker month cannot be before the inspection month.',
  VEHICLE_PURCHASE_MAKE_REQUIRED: 'Please enter the make.',
  VEHICLE_PURCHASE_MODEL_REQUIRED: 'Please enter the model.',
  VEHICLE_PURCHASE_YEAR_INVALID: 'The year must not be later than {{maxYear}}.',
  VEHICLE_PURCHASE_STOCK_DATA_DIFFERS:
    'The purchase data differs from the known vehicle. Please confirm the changes.',
  VEHICLE_PURCHASE_VIN_IN_STOCK:
    'This vehicle is already in stock. Please open the existing vehicle.',
  HR_ATTENDANCE_INVALID_TRANSITION:
    '{{employeeName}}: the clock status has changed. The current status is shown.',
  HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE: 'The time is in the future.',
  SALES_ORDER_TAX_RATE_NOT_ALLOWED: 'This VAT rate is not allowed for this legal entity.',
  SALES_ORDER_ITEM_DESCRIPTION_REQUIRED: 'Line {{line}}: Enter a description.',
  SALES_ORDER_ITEM_PRICE_NEGATIVE: 'Line {{line}}: The price must not be negative.',
  SALES_ORDER_ITEM_QUANTITY_INVALID: 'Line {{line}}: The quantity must be greater than 0.',
  EXPORT_RANGE_REVERSED: 'To is before From.',
  EXPORT_RANGE_CROSSES_FISCAL_YEAR: 'The period must stay within one fiscal year (starts: $t(common:months.{{fiscalYearStartMonth}})).',
  WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED: "{{itemNo}}: {{available}} reserved, {{requested}} needed.",
  WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE: "{{itemNo}}: {{requested}} entered, max. {{open}} open.",
  WORKSHOP_PICK_STAGING_INCOMPLETE: "{{itemNo}}: not fully available.",
  WORKSHOP_PICK_LINE_NOT_CATALOG_BACKED: "Only catalog parts can be picked.",
  WORKSHOP_PICK_SOURCE_LOCATION_UNAVAILABLE: "Source bin unavailable.",
  WORKSHOP_PICK_SOURCE_BIN_MISSING: "{{itemNo}}: no source bin.",
  WORKSHOP_PICK_STOCK_MISSING: "{{itemNo}}: no stock in bin.",
  SALES_STOCK_INSUFFICIENT: "{{itemNo}}: {{requested}} needed, {{available}} available.",
  WORKSHOP_PICK_INSUFFICIENT_STOCK: "{{itemNo}}: {{available}} in stock, {{requested}} needed.",
  WORKSHOP_PICK_SOURCE_STOCK_UNAVAILABLE: "Source stock unavailable.",
  WORKSHOP_PICK_ORDER_NOT_ELIGIBLE: "Order cannot be picked.",
  WORKSHOP_PICK_DESTINATION_NOT_TOTE: "Target is not a staging tote.",
  WORKSHOP_PICK_TOTE_MISMATCH: "Order uses another tote.",
  WORKSHOP_PICK_CHANGED_CONCURRENTLY: "Data changed. Reload.",
  HUMAN_ONLY_EXCLUDED: "This action requires manual handling and is not proposed automatically.",
  LOCALE_UNSUPPORTED: "This locale is not supported for workshop commands.",
  TYRE_DOT_FUTURE_DATE:
    'The DOT date is later than the measurement capture date. Check the DOT marking and capture date.',
  TYRE_DOT_INVALID_FORMAT:
    'The DOT date marking is invalid. Enter the three or four digits at the end of the DOT marking.',
  TYRE_DOT_INVALID_WEEK:
    'The production week in the DOT marking is invalid. Check the week and year on the tire.',
  TYRE_EVALUATION_DATE_INVALID:
    'The tire measurement capture date is invalid or in the future. Check the date and time.',
  TYRE_MEASUREMENT_EVENT_INVALID:
    'Tread readings can only be recorded on check-in, check-out or inspection events.',
  TYRE_MEASUREMENT_MEDIA_INVALID:
    'At least one photo cannot be linked to this tire measurement. Check the selection and upload the photo again if needed.',
  TYRE_MEASUREMENT_NOT_FOUND:
    'The tire measurement was not found. Reload the page and select an existing measurement.',
  TYRE_MEASUREMENT_ORDER_MISMATCH:
    'The workshop order belongs to a different vehicle than this tire set. Check the order and try again.',
  TYRE_MEASUREMENT_PARENT_NOT_FOUND:
    'The associated record for this tire measurement was not found. Reload the page and check the association.',
  TYRE_MEASUREMENT_VEHICLE_REQUIRED:
    'Tread readings require a tire set linked to a vehicle. Link a vehicle to the set first.',
  TYRE_SET_CODE_AMBIGUOUS:
    'This code matches several tire sets. Scan the label or enter the full ID.',
  TYRE_SET_IDEMPOTENCY_CONFLICT:
    'This tire set was already saved with different data. Reload the page.',
  TYRE_OUTBOUND_ORDER_NOT_BOOKED:
    'The order has no open appointment. Book an appointment first.',
  TYRE_OUTBOUND_VEHICLE_MISMATCH:
    'The tire set belongs to a different vehicle than the order. Choose a set of this vehicle.',
  TYRE_PREPARATION_CHANGED:
    'The preparation was changed in the meantime. Reload the page.',
  TYRE_PREPARE_NO_WORKING_DAY:
    'No working day found. Check opening hours and holidays.',
  TYRE_SET_NOT_FOUND:
    'No tire set found for this code.',
  TYRE_SET_STATE_CHANGED:
    'The tire set status has changed in the meantime. Reload the page.',
  TYRE_SWAP_DAY_INVALID:
    'The swap day does not exist in the selected month (e.g. February 31). Check day and month.',
  TYRE_THRESHOLDS_INVALID:
    'The tire evaluation thresholds are invalid. Check the recommended thresholds; they must not be below the defaults or above 20 mm. Legal minimums cannot be changed.',
  TYRE_TREAD_INVALID:
    'The tread depth is invalid. Enter a value between 0 and 20 mm with at most two decimal places.',
  CHECK_IN_DAMAGE_TYPE_INVALID: 'This damage type is not valid for a check-in marker.',
  CHECK_IN_ZONE_INVALID: 'This vehicle zone is not valid for a check-in marker.',
  CHECK_IN_MEDIA_UPLOADER_REQUIRED:
    'Your user account is not linked to an active employee in this workshop. Ask an administrator to link it.',
  GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED:
    'First registration date is required for shortening.',
  GEWAEHRLEISTUNG_RULE_NOT_AVAILABLE:
    'No rule is configured for contracts before 01/01/2022.',
  GEWAEHRLEISTUNG_SHORTENING_REQUIRES_CONSUMER:
    'Shortening the statutory warranty period requires a consumer purchase.',
  VEHICLE_PURCHASE_REVERSAL_NOT_RECEIVED:
    "Only a received vehicle purchase can be cancelled.",
  VEHICLE_PURCHASE_REVERSAL_TRADE_IN:
    "A trade-in purchase belongs to its vehicle sale and is changed there.",
  VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD:
    "The vehicle was sold or has left stock. The purchase can no longer be cancelled.",
  VEHICLE_PURCHASE_REVERSAL_IN_PREP:
    "Please finish the stock preparation of the vehicle first.",
  VEHICLE_PURCHASE_REVERSAL_RESERVED:
    "Please release the reservation of the vehicle first.",
  VEHICLE_SALE_REVERSAL_NOT_INVOICED:
    "Only an invoiced vehicle sale can be taken back.",
  VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED:
    "The sale invoice is not fully credited.",
  VEHICLE_SALE_PURCHASE_PRICE_MISSING:
    'No purchase price is recorded for this vehicle, so it cannot be invoiced.',
  VEHICLE_SALE_REVERSAL_TRADE_IN:
    "A sale with a trade-in cannot be taken back automatically. Please settle the trade-in first.",
  TRADE_IN_ACCOUNT_MISSING:
    'The trade-in account (marginScheme.tradeInAccount) is missing in the export profile.',
  VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK:
    'The vehicle was not sold from dealer stock, or its cost basis is missing.',
  VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD:
    "The vehicle no longer belongs to the buyer or was sold again.",
  VEHICLE_SALE_NOT_MARGIN_SCHEME_STOCK:
    'Only vehicles from dealer stock can be sold.',
  VEHICLE_LISTING_MARGIN_NOT_APPLICABLE:
    'This vehicle is sold with standard VAT, so the listing cannot show the margin scheme.',
  VEHICLE_RESERVATION_CHANGED:
    'The reservation was changed in the meantime. Check it and try again.',
  VEHICLE_SALE_DRAFT_CHANGED:
    'The sale was changed. Check the values and confirm again.',
  VEHICLE_SALE_CUSTOMER_BLOCKED:
    'The customer is blocked. No vehicle invoice can be issued.',
  VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER:
    'This vehicle is reserved for {{customerName}}. Select that customer as the buyer or release the reservation first.',
  GEWAEHRLEISTUNG_SHORTENING_VEHICLE_TOO_NEW:
    'First registration must be more than one year before handover.',
  VENDOR_VAT_ID_INVALID:
    'The VAT ID is invalid. Use the country prefix, for example ATU12345678.',
  VENDOR_COUNTRY_INVALID:
    'The country is invalid. Use a two-letter code such as AT or DE.',
  PUSH_QUIET_HOURS_EQUAL:
    'Start and end of the quiet hours must differ. Choose different times.',
  WORKSHOP_HOLIDAY_REGION_INVALID:
    'The holiday country or region is invalid. Choose a region of the selected country.',
  CUSTOMER_VAT_ID_INVALID:
    'The VAT ID is invalid. Check the format for Austria or Germany.',
  ATTENDANCE_SEQUENCE_INVALID:
    '"$t(enums:attendanceEventType.{{conflictingType}}) {{conflictingAt}}" does not fit the clock-in sequence. Check the times and types.',
  ATTENDANCE_CANCEL_BREAKS_SEQUENCE:
    'Cannot cancel: "$t(enums:attendanceEventType.{{conflictingType}}) {{conflictingAt}}" would be left without its counterpart. Cancel that entry too.',
  ATTENDANCE_EVENT_ALREADY_CORRECTED:
    'This entry was already corrected. Correct the new entry instead.',
  ATTENDANCE_SHIFT_INVALID:
    'Check the shift: clock out after clock in, breaks inside the shift.',
  ATTENDANCE_SHIFT_TOO_LONG: 'A shift can last 24 hours at most.',
  ATTENDANCE_PARTNER_MISMATCH:
    'The paired entry has changed. Reload the day and try again.',
  ATTENDANCE_REQUEST_DECIDED: 'The request has already been decided.',
  ATTENDANCE_REQUEST_INVALID: 'Check the details of the request.',
  ATTENDANCE_REQUEST_NOT_FOUND: 'The request was not found.',
  ATTENDANCE_REQUEST_PENDING: 'A request for this entry is already open.',
  ATTENDANCE_ON_LEAVE_DAY: 'Leave is booked for this day. Clocking in is not possible.',
  ATTENDANCE_ON_LEAVE_DAY_REASON_REQUIRED: 'Leave is booked for this day. Enter a reason for the entry.',
  ATTENDANCE_NOTE_REQUIRED: 'Enter a note or reason for this manual entry.',
  ATTENDANCE_DAY_NOT_CLOSED: 'The day must end with clock-out.',
  ATTENDANCE_DAY_INVALID: 'Invalid day. Enter a real date as YYYY-MM-DD.',
  ATTENDANCE_EMPLOYEE_NOT_FOUND: 'Employee not found.',
  ATTENDANCE_EVENT_NOT_FOUND: 'Time entry not found.',
  ATTENDANCE_EVENT_ALREADY_CANCELLED: 'This time entry is already cancelled.',
  VEHICLE_FIELD_CONFLICT: 'Changed by someone else in the meantime.',
  VEHICLE_VIN_DUPLICATE: 'This VIN belongs to {{existingVehicleLabel}}.',
  VENDOR_ACCOUNT_NUMBER_TAKEN:
    'This account number belongs to {{existingVendorName}}.',
  CUSTOMER_EMAIL_TAKEN: 'This email already belongs to {{existingCustomerName}}.',
  CUSTOMER_ERASE_TYRE_SETS_STORED: 'Tyre sets in storage ({{count}}): {{numbers}}. Check out or dispose of them first.',
  CUSTOMER_NAME_REQUIRED:
    'Enter a name: last or first name, or the company name for companies.',
  REVENUE_GROUP_VALIDATION_FAILED: 'Some fields are invalid.',
  REVENUE_GROUP_FIELD_BLANK: 'The field must not be blank.',
  REVENUE_GROUP_FIELD_TOO_LONG: 'The value is too long.',
  VALUE_OUT_OF_RANGE: 'Value out of range ({{min}} to {{max}}).',
  REVENUE_GROUP_NAME_TAKEN: 'Name already taken.',
  DEFAULT_REVENUE_GROUP_INVALID: 'The default group must be an active revenue group.',
  LOCATION_VALIDATION_FAILED: 'Some fields are invalid.',
  LOCATION_FIELD_BLANK: 'The field must not be blank.',
  LOCATION_FIELD_TOO_LONG: 'The value is too long.',
  MASTER_DATA_VALIDATION_FAILED: 'Some fields are invalid.',
  MASTER_DATA_FIELD_BLANK: 'The field must not be blank.',
  MASTER_DATA_FIELD_TOO_LONG: 'The value is too long (max. {{max}} characters).',
  WORKSHOP_HOLIDAY_VALIDATION_FAILED: 'Some fields are invalid.',
  WORKSHOP_HOLIDAY_FIELD_BLANK: 'The field must not be blank.',
  WORKSHOP_HOLIDAY_FIELD_TOO_LONG: 'The value is too long.',
  FISCAL_LOCK_DATE_CANNOT_REWIND:
    'An earlier date is only possible via “Unlock period”.',
  FISCAL_LOCK_DATE_MUST_BE_PAST:
    'The fiscal lock date must be before today.',
  FISCAL_PERIOD_UNLOCK_FORBIDDEN:
    'Only the owner or an admin may unlock a period.',
  FISCAL_PERIOD_UNLOCK_NOT_EARLIER:
    'The new date must be earlier than the lock date.',
  INVOICE_PREFIX_INVALID:
    'The prefix must not be empty, at most 20 characters, and only contain letters, digits, - _ / . and {YYYY}.',
  INVOICE_PREFIX_IN_USE:
    'Another legal entity already uses this prefix. Choose a different one.',
  CREDIT_NOTE_PREFIX_INVALID:
    'The prefix must not be empty, at most 20 characters, and only contain letters, digits, - _ / . and {YYYY}.',
  CREDIT_NOTE_PREFIX_IN_USE:
    'Another number series already uses this prefix. Choose a different one.',
  CREDIT_NOTE_NUMBER_ALREADY_USED:
    '{{takenNumber}} is already used. Free from {{nextFreeNumber}}.',
  INVOICE_PREFIX_USED_BY_CREDIT_NOTES:
    'Credit notes already use this prefix. Choose a different one.',
  INVOICE_NEXT_NUMBER_TOO_LOW:
    'The next number must be higher than the highest issued number ({{highestIssued}}).',
  INVOICE_NUMBER_ALREADY_USED:
    '{{takenNumber}} is already in use. Free from {{nextFreeNumber}}.',
  IMPORT_AMBIGUOUS_VENDOR:
    'The supplier could not be matched unambiguously. Select the correct supplier.',
  IMPORT_APPLY_FAILED:
    'This row could not be imported. Try importing it again.',
  IMPORT_APPLY_IN_PROGRESS:
    'The import is already running. Wait for it to finish.',
  IMPORT_APPLY_INTERRUPTED:
    'The import was interrupted. Restart it to continue.',
  IMPORT_ARTICLE_NOT_FOUND:
    'The item was not found. Check the item number or allow new items to be created.',
  IMPORT_COLUMN_NOT_IMPORTED: 'Not imported: {{columns}}',
  IMPORT_CUSTOMER_BLOCK_KEPT:
    'The existing customer block is kept. An import never lowers it.',
  IMPORT_CONSENT_COLUMN_IGNORED:
    'Consent and marketing columns are not imported.',
  IMPORT_CORE_PART_PENDING_TAX_REVIEW:
    'Core and deposit amounts are stored as an attribute only. Tax handling follows after review.',
  IMPORT_DESCRIPTION_REQUIRED:
    'The description is missing. Enter a description for this row.',
  IMPORT_DIRECT_UPLOAD_CONTENT_TYPE:
    'This file type is not supported. Upload a CSV file.',
  IMPORT_DIRECT_UPLOAD_INVALID:
    'The file could not be prepared for import. Upload it again.',
  IMPORT_CUSTOMER_ANONYMIZED:
    'Customer is anonymized and was skipped.',
  IMPORT_CUSTOMER_GDPR_INACTIVE:
    'Customer was skipped due to inactivity without open matters.',
  IMPORT_DIRECT_UPLOAD_NOT_FOUND:
    'The uploaded file is no longer available. Upload it again.',
  IMPORT_DIRECT_UPLOAD_TOO_LARGE:
    'The file is too large. Split it into smaller files.',
  IMPORT_DRY_RUN_IN_PROGRESS:
    'The dry-run is already running. Wait for the result.',
  IMPORT_DUPLICATE_ACCOUNT_NUMBER_IN_FILE:
    'The account number appears more than once in the file. Use each account number only once.',
  IMPORT_DUPLICATE_ARTICLE_NO_IN_FILE:
    'The item number appears more than once in the file. Use each item number only once.',
  IMPORT_DUPLICATE_CODE_IN_FILE:
    'The labor code appears more than once in the file. Use each labor code only once.',
  IMPORT_DUPLICATE_EMAIL_IN_FILE:
    'The email address appears more than once in the file. Check the affected customer rows.',
  IMPORT_DUPLICATE_EXTERNAL_ID_IN_FILE:
    'The external ID appears more than once in the file. Use each external ID only once.',
  IMPORT_DUPLICATE_SKU_IN_FILE:
    'The item number appears more than once in the file. Use each item number only once.',
  IMPORT_DUPLICATE_VIN_IN_FILE:
    'The VIN appears more than once in the file. Check the affected vehicle rows.',
  IMPORT_EMPTY_FILE:
    'The file contains no data rows. Check the file.',
  IMPORT_EVIDENCE_IMMUTABLE:
    'The completed record cannot be changed. Check the existing vehicle data.',
  IMPORT_EXISTING_NOT_UPDATED:
    'The record was not updated. Enable “Update existing” if you want to change it.',
  IMPORT_CUSTOMER_NAME_REQUIRED:
    'The name is missing. Enter a first name, last name or company.',
  IMPORT_CUSTOMER_TYPE_UNKNOWN:
    'Unknown customer type – imported as private.',
  IMPORT_EXTERNAL_ID_REQUIRED:
    'The external ID is missing. Enter an ID for this row.',
  IMPORT_FILE_TOO_LARGE:
    'The file is too large. Split it into smaller files.',
  IMPORT_GROUP_TOO_LARGE:
    'The import group contains too many rows. Split the file.',
  IMPORT_INVALID_BOOLEAN: 'The yes/no value is invalid. Use yes or no.',
  IMPORT_IDENTITY_CHANGED:
    'This row would change the assignment of an existing record. Check the assignment or use a new external ID.',
  IMPORT_INVALID_COST_PRICE:
    'The purchase price is invalid. Enter an amount greater than zero.',
  IMPORT_INVALID_EAN: 'The EAN is invalid. Check the digits.',
  IMPORT_INVALID_ENCODING:
    'The file could not be read as text. Save it as a UTF-8 CSV and upload it again.',
  IMPORT_INVALID_ENTITY_TYPE:
    'This data type is not supported. Select an available import type.',
  IMPORT_INVALID_HOURLY_RATE:
    'The hourly rate is invalid. Enter an amount of zero or more.',
  IMPORT_INVALID_INTERNAL_COST:
    'The internal cost rate is invalid. Enter an amount of zero or more.',
  IMPORT_INVALID_MAPPING:
    'The column mapping is invalid. Map all required fields.',
  IMPORT_INVALID_RETAIL_PRICE:
    'The retail price is invalid. Enter an amount of zero or more.',
  IMPORT_INVALID_STANDARD_AW:
    'The standard time is invalid. Enter hours, zero or more.',
  IMPORT_INVALID_SUPPORTED_BRANDS:
    'The brand list is invalid. Check the values.',
  IMPORT_JOB_ALREADY_APPLIED:
    'This import has already been applied. Upload a new file to start another import.',
  IMPORT_JOB_ALREADY_UNDONE: 'This import has already been undone.',
  IMPORT_JOB_BUSY: 'This import is running. Please wait a moment.',
  IMPORT_JOB_CONFLICT: 'This import changed in the meantime. Reload it.',
  IMPORT_JOB_NOT_UNDOABLE: 'This import cannot be undone.',
  IMPORT_JOB_EXPIRED:
    'The dry-run has expired. Upload the file again and run the dry-run again.',
  IMPORT_JOB_NOT_FOUND:
    'The import was not found. Open an existing import or upload the file again.',
  IMPORT_JOB_UNDO_FAILED: 'The import could not be undone. Nothing was changed.',
  IMPORT_JOB_PURGED:
    'The prepared import data was deleted. Upload the file again and run the dry-run again.',
  IMPORT_JOB_STALE:
    'The dry-run is no longer current. Run it again.',
  IMPORT_LABOR_CODE_CONFLICT:
    'The external ID and labor code refer to different labor operations. Check both values.',
  IMPORT_LABOR_CODE_OTHER_MAKE:
    'The labor code already belongs to another make.',
  IMPORT_LABOR_CODE_REQUIRED:
    'The labor code is missing. Enter a code for this row.',
  IMPORT_LABOR_DESCRIPTION_REQUIRED:
    'The labor operation description is missing. Enter a description for this row.',
  IMPORT_LABOR_FITMENT_MAKE_MODEL_REQUIRED:
    'The fitment make or model is missing. Enter both values.',
  IMPORT_LABOR_FITMENT_OVERLAP:
    'The years overlap another standard time for this operation, model and engine. Separate the year ranges.',
  IMPORT_MILEAGE_INVALID:
    'The mileage is invalid. Enter whole kilometers from 0 to 5,000,000, such as 125000.',
  IMPORT_MAKE_REQUIRED:
    'The vehicle make is missing. Enter the make for this row.',
  IMPORT_MAPPING_PROFILE_EXISTS:
    'A mapping profile with this name already exists. Choose another name.',
  IMPORT_MATCHED_BY_PLATE:
    'The vehicle was matched by license plate because the VIN is missing. Check the match.',
  IMPORT_MODEL_REQUIRED:
    'The vehicle model is missing. Enter the model for this row.',
  IMPORT_NATURAL_KEY_CONFLICT:
    'A record with the same details already exists. Check duplicate rows and existing vehicle data.',
  IMPORT_OWNER_CONTACT_CONFLICT:
    'The owner assignment conflicts with the vehicle main contact. Check the owner and validity period.',
  IMPORT_SKU_TOO_LONG:
    "The part number is too long (max. 64 characters). Please shorten it in this row.",
  IMPORT_PART_NAME_TOO_LONG:
    "The name is too long (max. 200 characters). Please shorten it in this row.",
  IMPORT_SUPPLIER_ARTICLE_NO_TOO_LONG:
    "The supplier article number is too long (max. 64 characters). Please shorten it in this row.",
  IMPORT_DESCRIPTION_TOO_LONG:
    "The description is too long (max. 200 characters). Please shorten it in this row.",
  IMPORT_PART_NAME_REQUIRED:
    'The item name is missing. Enter a name for this row.',
  IMPORT_POSSIBLE_DUPLICATE:
    'A record with this name may already exist. Check for duplicates.',
  IMPORT_PRICE_JUMP_REQUIRES_ACCEPTANCE:
    'The price change needs approval. Check the affected rows and approve the new prices.',
  IMPORT_AMBIGUOUS_NUMBER_FORMAT:
    'Unclear number format: “{{value}}” in column “{{column}}”. Choose how it is meant.',
  IMPORT_ROW_LIMIT_EXCEEDED:
    'The file contains too many rows. Split it into smaller files.',
  IMPORT_ROW_STALE:
    'The data for this row has changed. Run the dry-run again.',
  IMPORT_SKU_REQUIRED:
    'The item number is missing. Enter an item number for this row.',
  IMPORT_STORAGE_UNAVAILABLE:
    'The import file could not be saved. Try again.',
  IMPORT_SUPERSESSION_CYCLE:
    'The supersession chain forms a cycle. Check the successor items.',
  IMPORT_SUPPLIER_ARTICLE_NO_REQUIRED:
    'The supplier item number is missing. Enter it for this row.',
  IMPORT_SUPPLIER_VENDOR_REQUIRED:
    'This price list has no supplier. Select a supplier.',
  IMPORT_TYRE_AMBIGUOUS_BIN:
    'The label matches more than one storage location. Check the storage location.',
  IMPORT_TYRE_BIN_LABEL_ONLY:
    'No matching storage location found; keeping the bin label as free text.',
  IMPORT_TYRE_INCOMPLETE_DATA:
    'A detail is missing in the source data. Review it before cutover.',
  IMPORT_TYRE_MIXED_SEASONS:
    'Mixed seasons detected in the tyre set. Check the season.',
  IMPORT_TYRE_RETURNED_HISTORY_DISABLED:
    'Returned tyre set skipped because the returned history option is disabled.',
  IMPORT_TYRE_RETURNED_OLDER_THAN_12_MONTHS:
    'Returned tyre set is older than 12 months and will not be imported.',
  IMPORT_TYRE_STATUS_NOT_IN_SCOPE:
    'This tyre set status is not imported.',
  IMPORT_TYRE_UNKNOWN_BIN:
    'The specified storage location was not found at the site. Check the storage location.',
  IMPORT_TYRE_UNKNOWN_SITE:
    'The specified site was not found or is inactive. Check the site code.',
  IMPORT_UNIT_REQUIRED: 'The unit is missing. Enter a unit for this row.',
  IMPORT_UNKNOWN_BRAND:
    'The brand was not found. Check the spelling or create the brand first.',
  IMPORT_UNKNOWN_CUSTOMER:
    'The customer was not found. Check the external customer ID or import the customer first.',
  IMPORT_SNAPSHOT_DATE_IN_FUTURE:
    'The balance date is in the future. Enter a date up to today.',
  IMPORT_SNAPSHOT_OLDER_THAN_CURRENT:
    'The current open items are newer than this file. Applying replaces them only after you confirm.',
  IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION:
    'The file is older than the current open items. Confirm to replace them.',
  IMPORT_UNKNOWN_OWNER:
    'The vehicle owner was not found. Check the external customer ID or import the customer first.',
  IMPORT_UNKNOWN_REVENUE_GROUP:
    'The revenue group was not found. Check the code or create the revenue group first.',
  IMPORT_UNKNOWN_SUPERSESSION_TARGET:
    'The successor item was not found. Check the item number or import the item first.',
  IMPORT_UNKNOWN_VEHICLE:
    'The vehicle was not found. Check the external vehicle ID or import the vehicle first.',
  IMPORT_UNKNOWN_VENDOR:
    'The supplier was not found. The item is created without a supplier link.',
  IMPORT_UPDATE_NOT_ENABLED:
    'The existing record was not changed. Enable “Update existing” to apply the changes.',
  IMPORT_VALUE_INVALID:
    'A value is invalid. Check the values and their format in this row.',
  CUSTOM_FIELD_NUMBER_INVALID: 'The custom field needs a number, such as 1,200 or 12.5.',
  IMPORT_INVALID_SOURCE_KEY:
    'Invalid source key. Use only lowercase letters, digits, hyphens and underscores.',
  IMPORT_VALUE_REQUIRED:
    'A required value is missing. Fill in the missing value for this row.',
  IMPORT_VENDOR_ACCOUNT_NUMBER_REQUIRED:
    'The supplier account number is missing. Enter it for this row.',
  IMPORT_VENDOR_NAME_REQUIRED:
    'The supplier name is missing. Enter a name for this row.',
  IMPORT_VENDOR_PART_NO_WITHOUT_VENDOR:
    'The supplier item number needs a supplier. Enter the supplier or remove the number.',
  IMPORT_VIN_CHECK_DIGIT:
    'The VIN check digit is invalid. Check the VIN; import is possible with a warning.',
  IMPORT_VIN_INVALID:
    'The VIN must contain 17 characters and no I, O, or Q. Check the VIN.',
  IMPORT_VIN_REQUIRED:
    'The VIN is missing. Enter it or enable “Allow missing VIN”.',
  IMPORT_YEAR_INVALID:
    'The model year is invalid. Enter a year between 1900 and 2100.',
  LABOR_CATEGORY_UNKNOWN:
    'The labor category was not found. Check the category; the row is imported without it.',
  COST_BEARER_PAYER_MISSING:
    'No payer is set for this cost bearer. Set one in the finance settings.',
  COST_BEARER_PAYER_AMBIGUOUS:
    'Several payers are set for this cost bearer. Clean up the finance settings.',
  INVOICE_ORDER_HAS_UNBILLED_LINES:
    'Lines are missing on the issued invoice. Remove them or change their cost bearer.',
  WORKSHOP_COST_BEARER_BILLED:
    'This cost bearer is invoiced. No new lines.',
  SPLIT_INVOICING_DISABLED:
    'Split invoicing is not enabled. Only the cost bearer customer is possible.',
  SPLIT_INVOICING_USE_APP:
    'The order has lines with a cost bearer other than customer. Create the invoices in the app.',
  INVOICE_ISSUE_ORDER_NOT_COMPLETED:
    'The order is not completed. Finish all tasks, then issue the invoice.',
  E_INVOICE_PROFILE_INACTIVE:
    'E-invoice required. The format is not activated.',
  E_INVOICE_PROFILE_UNSUPPORTED:
    'E-invoice required. The format is not supported yet.',
  E_INVOICE_REVIEW_REQUIRED:
    'Please check the e-invoicing obligation first.',
  INVOICE_BILL_TO_CHANGED:
    'The bill-to customer of the order changed after the draft was created. Create the draft again.',
  INVOICE_WORKSHOP_DRAFT_USE_WORKSHOP_FLOW:
    'Workshop invoice drafts are changed in the workshop invoice flow.',
  INVOICE_LINE_ORDER_MISMATCH:
    'An invoice line references a workshop line of another order.',
  CUSTOMER_BILL_TO_EXTERNAL_ID_UNKNOWN:
    'The bill-to customer was not found. Check the ID; the customer is imported without a bill-to.',
  LABOR_FITMENT_KEY_CONFLICT:
    'The external ID is already linked to a fitment with another make, model, years or engine. Check the row.',
  LABOR_TIME_UNLIKELY:
    'Unusual time (under 0.05 h or over 20 h). Check the unit: hours, not AW.',
  LABOR_FITMENT_STANDARD_AW_INVALID:
    'The standard time must be greater than zero (max. 2 decimals).',
  PRIVACY_TEMPLATE_PDF_REQUIRED:
    "Upload a PDF file.",
  PRIVACY_TEMPLATE_PDF_INVALID:
    "The PDF is invalid, encrypted or larger than 2 MB.",
  PRIVACY_TEMPLATE_LEGAL_ENTITY_UNKNOWN:
    "This company does not exist.",
  PRIVACY_TEMPLATE_MANIFEST_INVALID:
    "Check the field manifest: name, purpose and channel.",
  PRIVACY_TEMPLATE_INVALID:
    "The PDF check failed. See the check result.",
  PRIVACY_TEMPLATE_VERSION_LOCKED:
    "This version is published or retired and can no longer be changed.",
  PRIVACY_TEMPLATE_VERSION_NOT_PUBLISHED:
    "Only a published version can be retired.",
  PRIVACY_TEMPLATE_PUBLISH_CONFLICT:
    "The template changed at the same time. Reload.",
  AUTOSIGN_AVV_REQUIRED:
    "Confirm the AVV with AUTOSCAN first.",
  AUTOSIGN_BASE_URL_NOT_ALLOWED:
    "Only public HTTPS addresses on port 443 are allowed.",
  AUTOSIGN_CONNECTION_EXISTS:
    "This company already has a connection. Replace it instead.",
  AUTOSIGN_CONNECTION_RETIRED:
    "This connection is retired.",
  AUTOSIGN_CREDENTIALS_INVALID:
    "autosign rejects the credentials.",
  AUTOSIGN_DEFAULT_CLIENT_INVALID:
    "Default tablet: check the site and the tablet ID.",
  AUTOSIGN_LEGAL_ENTITY_UNKNOWN:
    "This company does not exist.",
  AUTOSIGN_NOT_CONFIGURED:
    "autosign is not set up in this environment.",
  AUTOSIGN_SITE_UNKNOWN:
    "At least one site does not exist.",
  AUTOSIGN_UNREACHABLE:
    "autosign is not reachable.",
  AUTOSIGN_CONNECTION_PAUSED:
    "The autosign connection is paused.",
  SIGNATURE_REFRESH_THROTTLED:
    "The status was just refreshed. Try again in 30 seconds.",
  SIGNATURE_REQUEST_NOT_FAILED:
    "Only a failed request can be retried.",
  SCANNER_MAPPING_LOCATION_INVALID:
    'The warehouse root or receiving bin does not belong to the selected site.',
  LABOR_OPERATION_UNKNOWN:
    'The labor operation was not found. Check make and code or import the operation first.',
  IMPORT_ORDER_PARTIALLY_INVOICED:
    'Order {{orderNumber}} is already partly invoiced in the previous system and is not imported. Finish it there.',
  IMPORT_ORDER_QUOTE_SKIPPED:
    'Quote {{orderNumber}} is not imported with the chosen options.',
  IMPORT_ORDER_PARENT_EXCLUDED:
    'The order of this row is left out, so this row is left out too.',
  IMPORT_ORDER_PARENT_NOT_IMPORTED:
    'The order or task of this row was not imported. Import orders first, then tasks, then lines.',
  IMPORT_ORDER_NOT_OPEN:
    'Work on this order has already begun in ACP. Add this row directly on the order.',
  IMPORT_ORDER_NOT_UPDATED:
    'The order is already imported. An import does not change open orders.',
  IMPORT_ORDER_DELETED_IN_ACP:
    'This row was imported before and then deleted in ACP. It stays deleted.',
  IMPORT_ORDER_VIN_MISMATCH:
    'The VIN of the order does not match the vehicle. Check the vehicle number.',
  IMPORT_ORDER_SITE_UNKNOWN:
    'The site was not found or is not active. Check the site code.',
  IMPORT_ORDER_SECOND_FOR_VEHICLE:
    'The file already has open order {{orderNumber}} for this vehicle. ACP allows one open order per vehicle.',
  IMPORT_ORDER_INTAKE_VALUES_MISSING:
    'Odometer or fuel level is missing. Check the values at the vehicle.',
  IMPORT_ORDER_END_ESTIMATED:
    'The planned end is missing. The appointment is imported with a duration of one hour.',
  IMPORT_ORDER_DATES_DROPPED:
    'The planned dates are outside the planning range and are not imported.',
  IMPORT_ORDER_INVOICED_AFTER_IMPORT:
    "Order {{orderNumber}} was partly invoiced in the previous system after the import. Check the order in ACP so that nothing is billed twice.",
  IMPORT_ORDER_CANCELLED_IN_ACP:
    "The imported order was cancelled in ACP and is not imported again. Use the import option to import cancelled orders again if you need it.",
  IMPORT_ORDER_IMPORTED_AGAIN:
    "Order {{orderNumber}} is imported again as a new order. The cancelled order stays cancelled.",
  IMPORT_ORDER_CUSTOMER_MISSING:
    "The file names no customer. Add the customer number.",
  IMPORT_ORDER_VEHICLE_MISSING:
    "The file names no vehicle. Add the vehicle number.",
  IMPORT_ORDER_PARENT_REFUSED:
    "The order or task of this row was refused. Correct the error there first.",
  IMPORT_ORDER_TOO_MANY_LINES:
    "The order has {{lines}} lines in the file. At most {{max}} can be imported. Combine lines or finish the order in the old system.",
  IMPORT_ORDER_WRITE_TIMEOUT:
    "The lines of the order could not be saved in time, for example because someone is editing it. Import the file again.",
  IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER:
    "This vehicle already has the open order {{orderNumber}}. It was imported without lines. Complete or cancel it first.",
  IMPORT_ORDER_LINE_ALREADY_RETURNED:
    "{{quantity}} {{unit}} of this part were already returned to stock in ACP. This quantity no longer counts as issued.",
  IMPORT_ORDER_LINE_ISSUE_NOT_RETURNABLE:
    "{{quantity}} {{unit}} of this part were issued. This unit can only be returned in whole numbers, so the issue cannot be undone in ACP and the line can no longer be reduced or removed. Check quantity and unit before importing.",
  IMPORT_ORDER_SIBLING_REFUSED:
    "Row {{row}} (line {{line}}) of the same order was refused. The lines of an order are only imported together.",
  IMPORT_ORDER_LINE_ROUNDING_TOO_LARGE:
    "The discount cannot be included in the unit price: the line would be {{actual}} instead of {{expected}}. Combine quantity and price in the file.",
  IMPORT_ORDER_LINE_PAYER_RATE:
    "Labor is billed at today's hourly rate of the payer: {{billed}} instead of {{imported}} net.",
  IMPORT_ORDER_LINE_FRACTION_NOT_PICKABLE:
    "{{quantity}} {{unit}} of this part are open. This unit can only be picked in whole numbers. Check the quantity or the unit.",
  IMPORT_ORDER_SPLIT_ROUNDING:
    "The customer share is billed at {{billed}} net, the file says {{file}}. This is due to rounding in ACP.",
  IMPORT_ORDER_LINE_NEGATIVE:
    'Negative lines are not possible on an order. Enter the credit or discount in ACP.',
  IMPORT_ORDER_LINE_NET_MISMATCH:
    'The net amount {{actual}} does not match quantity, price and discounts (expected: {{expected}}).',
  IMPORT_ORDER_LINE_ROUNDING:
    'The discount is included in the unit price. Rounding changes the line by {{difference}}.',
  IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN:
    'Tax code {{taxCode}} is not known. ACP chooses the VAT rate of this line itself. Check the rate before you bill the line.',
  IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED:
    'Tax code {{taxCode}} means {{rate}}% VAT. This company can only bill {{allowedRates}}%. Set another rate for this code in the import options.',
  IMPORT_ORDER_LINE_ZERO_RATE:
    'Tax code {{taxCode}} means 0% VAT, and the file has no reason for it. Enter the reason on the line before you bill it.',
  IMPORT_ORDER_LINE_CORE_TAX:
    'Tax code {{taxCode}} is for an exchange part. ACP does not add the VAT on the old part. Check the tax before you bill the line.',
  IMPORT_ORDER_LINE_FREE_TEXT:
    'Number {{number}} is not known in ACP. The line is imported as a free line with quantity and price.',
  IMPORT_ORDER_LINE_RESERVATION_DROPPED:
    'The reservation of the previous system is not imported. Reserve the part in ACP.',
  IMPORT_ORDER_LINE_UNIT_MISMATCH:
    'Unit {{unit}} differs from unit {{partUnit}} of the part. Check the quantity.',
  IMPORT_ORDER_LINE_REFERENCES_NOT_KEPT:
    'References and approvals of the payer are not imported. Add them on the order.',
  IMPORT_ORDER_PAYER_MISMATCH:
    'The payer of this row differs from the one in ACP. Check the order or the finance settings.',
  IMPORT_ORDER_SPLIT_UNSUPPORTED:
    'ACP does not support this cost split. Only a split between customer and goodwill is possible.',
  IMPORT_ORDER_SPLIT_MERGED:
    'This row is imported together with line {{line}}.',
  IMPORT_PACKAGE_VERSION_OVERLAP:
    "The validity period overlaps another version of this package. Check the dates.",
  IMPORT_UNKNOWN_PACKAGE_VERSION:
    "The package version was not found. Import the package versions first.",
  IMPORT_UNKNOWN_LABOR_OPERATION:
    "The labor operation was not found. Check the external ID or import the operation first.",
  IMPORT_OPEN_ITEM_POSSIBLE_DUPLICATE:
    'Possible duplicate document, see row {{row}}.',
  IMPORT_QUANTITY_NOT_WHOLE:
    'Row {{row}}, SKU {{sku}}: quantity {{quantity}} is not a whole number, unit {{unit}} is counted in pieces.',
  IMPORT_UNKNOWN_PART:
    "The part was not found. Check the external part ID or import the part first.",
  LABOR_PACKAGE_CODE_TAKEN:
    "A package with this code already exists.",
  LABOR_PACKAGE_VERSION_OVERLAP:
    "The validity period overlaps another version of this package.",
  LABOR_PACKAGE_ITEMS_INVALID:
    "The package items are invalid. Check operation, part, quantity and text.",
  LABOR_PACKAGE_OPERATION_NOT_FOUND:
    "Item {{position}}: labor operation \"{{reference}}\" was not found.",
  LABOR_PACKAGE_PART_NOT_FOUND:
    "Item {{position}}: part \"{{reference}}\" was not found.",
  LABOR_PACKAGE_FITMENT_INVALID:
    "The validity or vehicle limit of the package version is invalid.",
  WORKSHOP_SCHEDULE_DAY_CLOSED: 'Workshop closed on this day.',
  WORKSHOP_SCHEDULE_FIELDS_REQUIRED: 'Bay, start and end are required.',
  WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED:
    'Running order: only the end can be extended.',
  WORKSHOP_PACKAGE_NO_VALID_VERSION:
    "No package version is valid for this vehicle today.",
  LABOR_PRICE_GROUP_UNKNOWN:
    'The labor price group was not found. Check the code; the customer is imported without a group.',
  API_KEY_SCOPE_EXCEEDS_CREATOR:
    'You can only grant rights you hold yourself at every active site.',
  API_KEY_NOT_RENEWABLE: 'Only active API keys can be renewed.',
  CATALOG_ADAPTER_UNKNOWN: 'Unknown adapter. Pick one from the list.',
  PURCHASE_RECEIPT_EXCEEDS_REMAINING:
    'At most {{remaining}} of {{sku}} still open.',
  STOCK_TRANSFER_INSUFFICIENT_STOCK:
    '{{sku}}: at {{locationCode}} only {{available}} pcs available ({{requested}} needed).',
  STOCK_TRANSFER_DEST_BIN_FROZEN:
    '{{sku}}: the rest must go to {{locationCode}}.',
  STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING:
    '{{sku}}: only {{outstanding}} pcs still outstanding.',
  STOCK_TRANSFER_RETURN_EXCEEDS_UNRECEIVED:
    '{{sku}}: only {{outstanding}} pcs can still be returned.',
  STOCK_TRANSFER_ACCEPT_EXCEEDS_RETURNING:
    '{{sku}}: only {{outstanding}} pcs are on the way back.',
  STOCK_TRANSFER_ACCEPT_BIN_REQUIRED:
    '{{sku}}: choose a bin for the returned goods.',
  STOCK_TRANSFER_DAMAGED_MUST_BLOCK:
    '{{sku}}: damaged goods can only be blocked.',
  STOCK_TRANSFER_SOURCE_BIN_INVALID:
    'The source bin is not an active bin at the sending site.',
  STOCK_TRANSFER_BIN_WRONG_SITE:
    'The source bin belongs to a different site than the sending site.',
  STOCK_TRANSFER_SOURCE_BIN_FROZEN:
    '{{sku}}: the source bin is already set.',
  STOCK_TRANSFER_DEST_BIN_INVALID:
    'The destination bin is not an active bin at the receiving site.',
  STOCK_TRANSFER_LINE_NOT_IN_TRANSFER:
    'This position does not belong to the transfer.',
  STOCK_TRANSFER_CLARIFICATION_EXCEEDS_MISSING:
    "{{sku}}: only {{missing}} pcs are under clarification.",
  STOCK_TRANSFER_LOSS_VALUE_MISSING:
    "{{sku}}: set a purchase price on the part first.",
  STOCK_TRANSFER_NOTHING_SHIPPED:
    '{{sku}}: nothing has been shipped yet.',
  STOCK_TRANSFER_APPROVED_QTY_INVALID:
    '{{sku}}: approve between 0 and {{requested}} pcs.',
  STOCK_TRANSFER_SHIP_NO_APPROVED_LINES:
    'No position has an approved quantity.',
  STOCK_TRANSFER_SHIP_LINE_MISSING:
    '{{sku}}: position is missing from the shipment.',
  STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED:
    '{{sku}}: no approved quantity, so no source bin.',
  STOCK_TRANSFER_SHIP_SOURCE_REQUIRED:
    '{{sku}}: choose a source bin.',
  STOCK_TRANSFER_DUPLICATE_LINE:
    'A position appears twice in the request.',
  STOCK_TRANSFER_SITE_INACTIVE:
    'Both sites of the transfer must be active.',
  STOCK_TRANSFER_CROSS_LEGAL_ENTITY:
    'Transfers only work within one legal entity.',
  STOCK_TRANSFER_NO_TRANSIT_LOCATION:
    'The sending site has no transit location.',
  STOCK_TRANSFER_NEEDED_BY_IN_PAST:
    'The needed-by date must not be before today.',
  STOCK_TRANSFER_REJECT_REASON_REQUIRED:
    'Please enter a reason for rejecting.',
  WEBHOOK_EVENT_TYPE_UNKNOWN: 'One or more event types are unknown.',
  WEBHOOK_URL_NOT_ALLOWED: 'The webhook URL must be a public HTTPS address.',
  WEBHOOK_ENDPOINT_REVOKED: 'This webhook endpoint has been revoked.',
  WEBHOOK_SECRET_LIMIT_REACHED:
    'The old secret is still valid. Confirm that it may stop working now.',
  EMPLOYEE_USER_ALREADY_LINKED:
    'This user account is already linked to another employee.',
  EMPLOYEE_USER_NOT_TENANT_MEMBER:
    'This user account is not an active member of this tenant.',
  BAY_NAME_EXISTS: 'A bay with this name already exists.',
  LOCATION_CODE_EXISTS: 'A storage location with this code already exists.',
  WORKSHOP_HOLIDAY_DATE_TAKEN: 'On {{existingDate}} "{{existingName}}" is already entered.',
  HOLIDAY_RANGE_INVALID: '"From" must not be after "To".',
  HOLIDAY_RANGE_TOO_LARGE: 'The range must not exceed 10 years.',
  BRAND_NAME_EXISTS: 'The brand "{{existingName}}" already exists.',
  BRAND_IN_USE_CATALOG_ITEMS: '{{brandName}} is used by {{count}} catalog items and cannot be deleted.',
  BRAND_IN_USE_VENDORS: '{{brandName}} is used by {{count}} vendors and cannot be deleted.',
  BRAND_IN_USE_MARGIN_RULES: '{{brandName}} is used by {{count}} margin rules and cannot be deleted.',
  BRAND_IN_USE_LABOR_OPERATIONS: '{{brandName}} is used by {{count}} labor operations and cannot be deleted.',
  BRAND_IN_USE_VEHICLES: '{{brandName}} is used by {{count}} vehicles and cannot be deleted.',
  BRAND_IN_USE_MAKE_ALIASES: '{{brandName}} is used by {{count}} make aliases and cannot be deleted.',
  BRAND_IN_USE_OEM_CONCERNS: '{{brandName}} is used by {{count}} OEM concern assignments and cannot be deleted.',
  BRAND_IN_USE_PARTS_REQUISITIONS: '{{brandName}} is used by {{count}} parts requisitions and cannot be deleted.',
  EMPLOYEE_NOT_FOUND:
    'This employee was not found.',
  EMPLOYEE_HAS_WORKSHOP_ORDERS:
    '{{employeeName}} has workshop orders ({{count}}) and cannot be deleted.',
  EMPLOYEE_HAS_WORK_RECORDS:
    '{{employeeName}} has work records ({{count}}) and cannot be deleted.',
  EMPLOYEE_CLOCKED_IN:
    '{{employeeName}} is clocked in, please clock out first.',
  EMPLOYEE_HAS_HR_RECORDS:
    '{{employeeName}} has time, leave or evidence records ({{count}}) and cannot be deleted.',
  EMPLOYEE_HAS_LINKED_RECORDS:
    '{{employeeName}} just received linked records and cannot be deleted.',
  WEBHOOKS_NOT_CONFIGURED: 'Webhooks are not configured for this environment.',
  PRICE_JUMP_EXCEEDED:
    'The price change exceeds the allowed threshold. Check the new price.',
  RRP_MISSING_FOR_MARGIN_RULE:
    'The recommended retail price is missing for the price calculation. Enter it or set a markup.',
  MARGIN_RULE_MARKUP_REQUIRED:
    'Enter a markup, or prefer the supplier RRP.',
  REVENUE_GROUP_TAX_RATE_INVALID:
    'Tax rate not allowed in your country.',
  ACCOUNTING_ACCOUNT_NUMBER_INVALID:
    'Invalid account. Digits only, 1 to 9 characters.',
  MARGIN_RULE_PRIORITY_DUPLICATE:
    'This priority is already taken. Choose a free priority.',
  LIST_CURSOR_INVALID:
    'This list cursor is invalid or does not match the current filters.',
  LIST_CURSOR_SORT_UNSUPPORTED:
    'Choose another sort or use page-based listing for this view.',
  LIST_CURSOR_PARAM_FORBIDDEN:
    'Page parameters are not allowed while this list loads in blocks.',
  INVALID_PAGINATION:
    'Page size or page number is invalid. Use whole numbers from 1.',
  LIST_PARAMS_UNSUPPORTED:
    'These filter or sort parameters are not supported while this list loads in blocks.',
  SENT_RANGE_INVALID:
    'Choose a valid sent period: both days as YYYY-MM-DD, start not after end.',
  ESTIMATE_PDF_NOT_GENERATED:
    'This estimate has no PDF yet.',
  WORKSHOP_PDF_NOT_GENERATED:
    'This work order has no PDF yet.',
  ESTIMATE_VERSION_NOT_FOUND:
    'The estimate version was not found.',
  LIST_STATUS_INVALID:
    'The selected status filter is not valid.',
  LIST_CURSOR_STOCK_FILTER_REQUIRED:
    'Choose a stock status filter before using cursor pagination on vehicle stock.',
  LISTING_SERIALIZER_UNSUPPORTED:
    'No listing export format is available for this portal.',
  BRAND_ASSET_QUARANTINE_MISSING:
    'The uploaded file is no longer available. Please upload it again.',
  INVENTORY_COUNT_INVALID_STATE:
    'The current stocktake status does not allow this action.',
  STOCK_ADJUST_INSUFFICIENT_ON_HAND:
    'Only {{available}} pcs at {{locationName}}.',
  CATALOG_ITEM_UNIT_LOCKED: 'Unit locked: stock or movements exist.',
  INVENTORY_UNIT_INVALID: 'Choose a valid unit: pcs, l, m, kg or set.',
  STOCK_ADJUST_BELOW_RESERVED:
    '{{reserved}} pcs at {{locationName}} are reserved ({{orderNumbers}}). Release the reservation first.',
  STOCK_ADJUST_COUNT_CONFLICT:
    'Stock at {{locationName}} now {{available}} pcs. Count again.',
  STOCK_ADJUST_BOTH_GIVEN: 'Send either quantity or counted quantity, not both.',
  STOCK_ADJUST_QUANTITY_REQUIRED: 'Send quantity or counted quantity.',
  STOCK_ADJUST_EXPECTED_QUANTITY_REQUIRED: 'Send the expected stock with the counted quantity.',
  STOCK_ADJUST_ZERO_QUANTITY: 'The correction quantity must not be zero.',
  STOCK_LOCATION_NOT_STOCKABLE: 'Stock can only be booked to a storage bin.',
  INVENTORY_COUNT_POSTING_BELOW_RESERVED:
    'Cannot post: stock of {{sku}} in {{locationCode}} would fall below the reserved quantity.',
  INVENTORY_ITEM_SKU_EXISTS: '{{sku}} already exists.',
  INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE:
    'Effective date must be between {{minDate}} and {{maxDate}}.',
  INVENTORY_COUNT_OVERLAP:
    '{{countNumber}} already counts these bins. Post or cancel {{countNumber}} first.',
  INVENTORY_COUNT_FOUR_EYES_REQUIRED:
    'Cannot post: a second person must post a count completed by you.',
  INVENTORY_COUNT_UNCOUNTED_LINES:
    'Cannot complete: {{uncountedCount}} uncounted.',
  INVENTORY_COUNT_POSTING_ALREADY_BOOKED:
    'Cannot post: {{sku}} in {{locationCode}} was already booked by another stocktake after it was counted.',
  INVENTORY_COUNT_POSTING_NO_VALUATION:
    'Cannot post: {{sku}} in {{locationCode}} has no average or last purchase cost. Book a receipt or enter a cost first.',
  LABOR_ENTRY_ALREADY_OPEN: 'You are already working on a task.',
  LABOR_ENTRY_NOT_FOUND: 'No running time entry for this task.',
  TASK_ALREADY_COMPLETED: 'This task is already completed.',
  TASK_LINE_NOT_FOUND: 'This part line was not found on the task.',
  PART_NOT_STAGED: 'Nothing staged yet. Wait for the parts desk.',
  MECHANIC_ATTENDANCE_REQUIRED: 'You are not clocked in. Clock in first.',
  MECHANIC_TASK_PARTS_OPEN:
    'Cannot complete: parts not yet issued ({{parts}}). Inform the parts desk.',
  WORKSHOP_TASK_LABOR_RUNNING:
    '{{mechanicName}} is working on this task. End the time first.',
  WORKSHOP_TASK_PARTS_INCOMPLETE:
    'Cannot complete: parts not yet issued ({{parts}}). Pick and issue them first.',
  WORKSHOP_INSPECTION_ITEMS_OPEN:
    'Cannot complete: {{open}} checklist points are still open.',
  WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING:
    'Cannot complete: every defect needs a note.',
  TASK_HAS_OPEN_PART_REQUEST:
    'Cannot complete: open part request ({{parts}}). Fulfil or cancel it first.',
  WORKSHOP_INVALID_CATALOG_ITEM:
    'The selected stock article does not exist. Search for the part again.',
  WORKSHOP_PART_REQUEST_NOT_OPEN:
    'This part request is no longer open.',
  WORKSHOP_PART_NOT_ISSUED: 'No issue to undo.',
  WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED:
    'This line is on an issued invoice. Create a credit note first.',
  WORKSHOP_PART_NOT_STAGED:
    'Nothing staged for this part. Pick it first.',
  WORKSHOP_LINE_ITEMS_VERSION_CONFLICT:
    'This order was updated by another user. Data was refreshed — please review and try again.',
  WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE:
    'Undo the part issue first before reducing the quantity or removing the line.',
  WORKSHOP_LINE_HAS_STAGED_PARTS:
    'Parts are staged or on order. Return or cancel them before reducing the quantity or removing the line.',
  WORKSHOP_TASK_ORDER_INVOICED:
    'The invoice is already issued. The task cannot be deleted.',
  WORKSHOP_TASK_HAS_CONSUMED_PARTS:
    'Undo the part issue first before deleting the task.',
  WORKSHOP_TASK_HAS_STAGED_PARTS:
    'Return staged or reserved parts to stock first before deleting the task.',
  WORKSHOP_TASK_HAS_PARTS_HISTORY:
    'Task has parts booking history and cannot be deleted.',
  WORKSHOP_PART_RETURN_QUANTITY_INVALID:
    'Return quantity must be positive and at most the staged quantity.',
  CREDIT_NOTE_REQUIRES_ISSUED_INVOICE:
    'Credit notes are only possible for issued invoices.',
  CREDIT_DATE_BEFORE_INVOICE:
    'The credit date cannot be before the invoice date.',
  PICKERL_CONTACT_IN_FUTURE: 'The contact time cannot be in the future.',
  PICKERL_CONTACT_TOO_OLD:
    'The contact time is more than 12 months before the due month.',
  PICKERL_DUE_MONTH_INVALID:
    'Use the current or previous due month of this vehicle.',
  PICK_STOCK_SHORTAGE:
    '{{itemNo}}: {{requested}} needed, {{pickable}} available.',
  LOCATION_PARENT_TYPE_INVALID:
    'This type is not allowed under the chosen location.',
  LOCATION_HAS_STOCK:
    'Location still holds stock ({{stockCount}} lines). Move it first.',
  LOCATION_INACTIVE:
    'Location is inactive or deleted. Booking in is not possible.',
  LOCATION_HAS_CHILDREN:
    'Location still has sub-locations. Delete or move them first.',
  BRAND_LOGO_TOO_LARGE:
    'The logo is too large. Maximum size: {{maxMiB}} MiB.',
  BRAND_PNG_DIMENSIONS_INVALID:
    'The PNG image size is not supported. Please choose another PNG file.',
  BRAND_PNG_INVALID:
    'The PNG file could not be read. Please choose another PNG file.',
  BRAND_ASSET_INVALID:
    'The letterhead file is invalid. Please choose another PDF or PNG letterhead.',
  BRAND_DERIVED_LOGO_TOO_LARGE:
    'The detected logo is too large. Please extract the letterhead again.',
  BRAND_EXTRACTION_CROP_INVALID:
    'The logo could not be cropped from the letterhead.',
  BRAND_EXTRACTION_LOW_CONFIDENCE:
    'The letterhead was too unclear to read. Please use a sharper template.',
  BRAND_EXTRACTION_RETRIES_EXHAUSTED:
    'The letterhead could not be read after several attempts. Please try again later.',
  BRAND_IMAGE_DIMENSIONS_INVALID:
    'The image in the letterhead has an unsupported size.',
  BRAND_IMAGE_MEMORY_LIMIT:
    'The image in the letterhead is too large to process.',
  BRAND_IMAGE_PIXELS_INVALID:
    'The image in the letterhead has an unsupported resolution.',
  BRAND_IMAGE_PROCESS_TIMEOUT:
    'The image in the letterhead took too long to process. Please try again.',
  BRAND_PDF_ACTIONS:
    'The PDF contains actions that are not supported.',
  BRAND_PDF_EMBEDDED_FILE:
    'The PDF contains embedded files. Please use a letterhead without attachments.',
  BRAND_PDF_ENCRYPTED:
    'The PDF is password protected. Please remove the protection and upload it again.',
  BRAND_PDF_INVALID:
    'The PDF could not be read. Please use another letterhead.',
  BRAND_PDF_MEMORY_LIMIT:
    'The PDF is too large to read. Please use a smaller file.',
  BRAND_PDF_PAGE_LIMIT:
    'The PDF has too many pages. Please use a letterhead with fewer pages.',
  BRAND_PDF_PROCESS_TIMEOUT:
    'Reading the PDF took too long. Please try again.',
  BRAND_PDF_RASTER_TOO_LARGE:
    'The PDF page could not be prepared as an image. Please use another letterhead.',
  BRAND_PROVIDER_REJECTED:
    'The letterhead was refused while reading. Please try another template.',
  BRAND_REQUESTER_REVOKED:
    'The person who requested the extraction is no longer a member of this entity.',
  BRAND_REQUESTER_UNAVAILABLE:
    'The person who requested the extraction is no longer available.',
  SETTLEMENT_NOTHING_OUTSTANDING: 'Nothing is outstanding on this invoice.',
  SETTLEMENT_NOT_REVERSIBLE:
    'Only a cash or card payment with an external receipt can be reversed here.',
  INVOICE_PAYMENT_TERMS_MISSING:
    'No payment term is set for the customer or the business. Please add a payment term.',
  PURCHASE_RECEIPT_LOCATION_UNAVAILABLE:
    'The chosen storage bin is not available at this site. Please choose another bin.',
  RECEIPT_GENERAL_BIN_CONFLICT:
    'The code of the general bin is already used by another location. Please change the code of the other location or choose another warehouse.',
  RECEIPT_WAREHOUSE_REQUIRED:
    'This site has several warehouses. Please choose the target warehouse for the goods receipt.',
  PURCHASE_ORDER_CANCELLED_READ_ONLY:
    "This purchase order is cancelled and can no longer be changed. Create a new order instead.",
  PURCHASE_ORDER_ITEM_HAS_RECEIPTS:
    'A line with a goods receipt cannot be deleted, also after a reversal.',
  PURCHASE_ORDER_LAST_ITEM_USE_CANCEL:
    "The last line of a sent purchase order cannot be deleted. Cancel the order instead.",
  PURCHASE_ORDER_SENT_USE_CANCEL:
    "A sent purchase order cannot be deleted. Cancel it with a reason instead.",
  PURCHASE_ORDER_CANCEL_NOT_ALLOWED:
    "Only sent purchase orders can be cancelled. Delete a draft instead.",
  PURCHASE_ORDER_COMPLETED_READ_ONLY:
    'This purchase order is completed and can no longer be changed. Create a new order for the vendor instead.',
  PURCHASE_ORDER_VENDOR_INACTIVE: 'The vendor is inactive. Reactivate it to order.',
  PURCHASE_RECEIPT_DATE_IN_FUTURE: 'The delivery date must not be in the future.',
  PURCHASE_RECEIPT_ITEMS_REQUIRED: 'Add at least one item to the goods receipt.',
  PURCHASE_RECEIPT_NOT_FOUND: 'The goods receipt was not found.',
  PURCHASE_RECEIPT_ALREADY_REVERSED: 'This goods receipt was already reversed.',
  PURCHASE_RECEIPT_REVERSAL_UNLINKED: 'This older goods receipt cannot be reversed.',
  PURCHASE_RECEIPT_REVERSAL_INVOICED:
    'The goods of this receipt are already billed. It cannot be reversed.',
  PURCHASE_RECEIPT_REVERSAL_CONSUMED:
    'The goods of this receipt are already used, reserved or moved.',
  PURCHASE_ORDER_ITEMS_REQUIRED: 'Add at least one item.',
  VEHICLE_FIELD_TOO_LONG: 'The text is too long.',
  VEHICLE_PLATE_INVALID: 'The plate needs a letter or digit.',
  HR_FIELD_TOO_LONG: 'The text is too long.',
  PURCHASE_FIELD_TOO_LONG: 'The text is too long.',
  PURCHASE_ORDER_RECIPIENT_INVALID:
    'The recipient e-mail address is missing or invalid.',
  CHECK_IN_PROTOCOL_NOT_COMPLETED:
    'The check-in record exists once the check-in is completed.',
  CHECK_IN_PROTOCOL_EMAIL_MISSING:
    'The customer has no usable e-mail address.',
  CHECK_IN_PROTOCOL_EMAIL_NOT_CONFIRMED:
    'The customer e-mail address is not confirmed for order communication.',
  CHECK_IN_PROTOCOL_EMAIL_NOT_DELIVERED:
    'The check-in record could not be e-mailed. Please try again or print it.',
  CHECK_IN_PROTOCOL_PDF_UNAVAILABLE:
    'The check-in record PDF could not be generated. Please try again.',
  PURCHASE_ORDER_EMAIL_NOT_DELIVERED:
    'The purchase order could not be e-mailed and stays a draft. Try again or just mark it as sent.',
  PURCHASE_ORDER_PDF_UNAVAILABLE:
    'The purchase order PDF could not be generated. Please try again later.',
  ACP_RKSV_UNAVAILABLE:
    'ACP RKSV (fiskaly) is not yet available in this environment.',
  VEHICLE_YEAR_OUT_OF_RANGE:
    'Build year must be between 1900 and next year.',
  LEGAL_ENTITY_NAME_TAKEN: 'A legal entity with this name already exists.',
  LEGAL_ENTITY_HAS_ACTIVE_SITES:
    'This legal entity still has active sites. Move or deactivate them first.',
  LEGAL_ENTITY_IBAN_IN_USE: 'This IBAN already belongs to a legal entity of this tenant.',
  LEGAL_ENTITY_BANK_ACCOUNT_IBAN_INVALID: 'The IBAN is not valid. Please check it.',
  VEHICLE_NOTICE_DISMISS_WITH_ORDER: 'A dismissed notice cannot be linked to a workshop order.',
  VEHICLE_NOTICE_NOT_EDITABLE: 'Only open remarks and warnings can be edited.',
  SCHEDULED_ORDER_DECISION_REQUIRED: 'This vehicle has {{orderNumber}} scheduled on another day. Take the appointment or create a new order.',
  VEHICLE_NOTICE_NOT_OPEN: 'This notice is already closed.',
  VEHICLE_NOTICE_RESOLUTION_REASON_REQUIRED: 'Please select a reason.',
  VEHICLE_NOTICE_ORDER_VEHICLE_MISMATCH: 'The workshop order belongs to a different vehicle.',
  VEHICLE_NOTICE_WRITE_FORBIDDEN: 'Your role cannot change notices of this vehicle.',
  WORKSHOP_BOARD_ASSIGNMENT_CHANGED: '{{orderNumber}} has since been assigned to {{assignee}}.',
  WORKSHOP_BOARD_ASSIGNMENT_REMOVED: 'The assignment of {{orderNumber}} has since been removed.',
  WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED: 'The order already has started work. Please confirm the handover.',
  WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE: 'This mechanic works at a different site.',
  WORKSHOP_BOARD_ORDER_NOT_FOUND: 'Order {{orderNumber}} no longer exists. Board refreshed.',
  WORKSHOP_BOARD_ORDER_NOT_ACTIVE: 'Order {{orderNumber}} is already closed. Board refreshed.',
  WORKSHOP_BOARD_MECHANIC_NOT_FOUND: 'Order {{orderNumber}}: mechanic not found. Board refreshed.',
  WORKSHOP_BOARD_MECHANIC_INACTIVE: 'Order {{orderNumber}}: mechanic is inactive. Board refreshed.',
  WORKSHOP_BOARD_MECHANIC_WRONG_ROLE: 'Order {{orderNumber}}: employee is not a mechanic. Board refreshed.',
  WORKSHOP_BOARD_BAY_NOT_FOUND: 'Order {{orderNumber}}: bay not found. Board refreshed.',
  WORKSHOP_BOARD_BAY_INACTIVE: 'Order {{orderNumber}}: bay is inactive. Board refreshed.',
  WORKSHOP_DATE_OUT_OF_RANGE: 'Date is out of range. Choose a date within 5 years of today.',
  WORKSHOP_NOTICE_TASK_ALREADY_PLANNED: 'A task is already planned for this notice.',
  WORKSHOP_NOTICE_TASK_NOTICE_NOT_OPEN: 'This notice is already closed.',
  WORKSHOP_NOTICE_TASK_NOT_ACTION_NOTICE: 'Only campaigns and recalls can become a task.',
  WORKSHOP_NOTICE_TASK_VEHICLE_MISMATCH: 'The notice belongs to a different vehicle.',
  PLATFORM_TENANT_INACTIVE: 'The tenant is inactive. Activate it first.',
  INVITATION_PENDING: 'The invitation is still open. Use "Resend".',
  TENANT_MEMBER_INVITE_NOT_PENDING:
    'This member has already signed in. No new invitation is needed.',
  PLATFORM_TENANT_NOT_FOUND: 'The tenant was not found.',
  CUSTOMER_NO_CHANGES: 'No changes to save.',
  DUPLICATE_CUSTOMER: 'A customer with this email or VAT ID already exists.',
  DUPLICATE_VEHICLE: 'A vehicle with this VIN already exists.',
  INVOICE_DISCOUNT_INVALID: 'The discount type or value is invalid.',
  VEHICLE_FIRST_REGISTRATION_DATE_FUTURE: 'The first registration date cannot be in the future.',
  VEHICLE_FIRST_REGISTRATION_DATE_INVALID: 'The first registration date is invalid.',
  VEHICLE_MILEAGE_DECREASE_REQUIRES_REASON: 'Lowering the mileage needs a reason.',
  VEHICLE_NOVA_CLASS_INVALID: 'The NoVA class is invalid.',
  VEHICLE_NO_CHANGES: 'No changes to save.',
  INVOICE_SOURCE_OWNERSHIP_CHANGED: 'The source changed while posting. Reload and try again.',
  VEHICLE_SALE_PRICE_REQUIRED: "Sale price is missing.",
  VEHICLE_SALE_PRICE_INVALID: "Sale price must be a number.",
  TYRE_SET_LOCATION_REQUIRED: "Please choose a storage location.",
  TYRE_SET_VEHICLE_CUSTOMER_MISMATCH: "The vehicle does not belong to the selected customer.",
  TYRE_SET_OTHER_OWNER: "The set belongs to another customer. Please confirm the hand-out explicitly.",
  TYRE_FEE_CHECK_IN_ONLY: "The storage fee can only be billed with a check-in.",
  TYRE_EVENT_IN_FUTURE: "The time cannot be in the future.",
  TYRE_EVENT_BEFORE_LATEST: "The time cannot be earlier than the latest entry.",
  TYRE_LOCATION_WRONG_SITE: "The storage location does not belong to the active site.",
  TYRE_MOVE_DESTINATION_SAME: "The destination must differ from the current location.",
  TYRE_MOVE_NOT_IN_STORAGE: "Moving is only possible while the set is in storage.",
  TYRE_IMPORT_STATUS_MISSING: "The import is missing the status.",
  TYRE_FEE_ORDER_REQUIRED: "A workshop order is required to bill the storage fee.",
  TYRE_FEE_NOT_CONFIGURED: "No storage fee is configured.",
  TYRE_FEE_ORDER_NOT_OPEN: "The fee can only be added to an open workshop order.",
  TYRE_FEE_ALREADY_BILLED: "The storage fee for this season has already been billed.",
  TYRE_EVENT_TYPE_UNSUPPORTED: "This event type is not supported.",
  PLANNER_RANGE_INVALID: "The selected time range is invalid.",
  PLANNER_RANGE_TOO_LARGE: "The selected time range is too long (max. 8 days).",
  WORKSHOP_SCHEDULE_END_BEFORE_START: "The end must be after the start.",
  WORKSHOP_DATE_OUT_OF_RANGE: "The date is outside the allowed period.",
  WORKSHOP_DURATION_TOO_LONG: "An appointment can last 14 days at most.",
  WORKSHOP_SCHEDULE_END_REQUIRED: "Please enter an end for the appointment.",
  WORKSHOP_SCHEDULE_START_REQUIRED: "Please enter a start for the appointment.",
  INVOICE_ORDER_NOT_COMPLETED: "An invoice needs a completed order (status: $t(enums:status.{{orderStatus}})).",
  WORKSHOP_ORDER_PARTS_INCOMPLETE: "An invoice needs all part work to be finished.",
  WORKSHOP_TIMEZONE_INVALID: "The time zone is invalid.",
  WORKSHOP_SLOT_MINUTES_INVALID: "The slot length must be 15, 30 or 60 minutes.",
  WORKSHOP_OPENING_HOURS_INCOMPLETE: "Each weekday needs exactly one entry.",
  WORKSHOP_CLOSE_BEFORE_OPEN: "The closing time must be after the opening time.",
  WORKSHOP_BREAK_OUTSIDE_HOURS: "The break must be inside the opening hours.",
  WORKSHOP_ORDER_ALREADY_INVOICED: "The order is already invoiced.",
  INVOICE_DRAFT_VERSION_STALE: "The draft was changed in the meantime. Reload it.",
  WORKSHOP_ORDER_NOTHING_NEW_TO_BILL: "Nothing new to invoice. Add a new line for extra parts or hours.",
  WORKSHOP_ORDER_NOT_INVOICED: "Only an invoiced order can be billed additionally.",
  INVOICE_NOT_DRAFT: "Only draft invoices can be issued or changed.",
  CREDIT_NOTE_STALE: "The credit note was changed in the meantime. Reload it.",
  SALES_ORDER_STALE: "The order was changed in the meantime. Check the new version.",
  WORKSHOP_ORDER_FIELD_STALE: "Changed in the meantime. Check both versions.",
  SHORTAGE_ALREADY_ORDERED: "{{itemNo}} for {{workshopOrderNumber}} is already ordered ({{orderNumber}}). Your order was not created.",
  VENDOR_BRAND_NOT_SUPPORTED: "Vendor {{vendorName}} does not supply brand {{brandName}} (part {{itemNo}}). Choose another vendor.",
  BANK_ALLOCATION_INVALID_AMOUNT: "The amount must be greater than 0.",
  BANK_ALLOCATION_EXCEEDS_BALANCE: "The amount is higher than the open balance of the invoice.",
  BANK_ALLOCATION_EXCEEDS_TRANSFER: "The amounts are higher than the unallocated part of the transfer.",
  BANK_SETTLEMENT_PENDING: "A settlement of this invoice is still pending.",
  BANK_FOREIGN_CURRENCY: "Foreign-currency bookings cannot be allocated.",
  BANK_INVOICE_NOT_OPEN: "The invoice is not open (status: $t(enums:status.{{invoiceStatus}})).",
  BANK_INVOICE_NOT_FOUND: "The invoice was not found.",
  BANK_STATEMENT_INVALID_ENTRY: "Entry {{entry}}: $t(enums:bankStatementField.{{field}}) is missing or invalid. Check the file with your bank.",
  CREDIT_QUANTITY_NOT_POSITIVE: "The credit quantity must be greater than 0.",
  BANK_ALLOCATION_INVALID: "The allocation is invalid: amounts above 0 and each invoice only once.",
  BANK_VERSION_MISMATCH: "expectedVersion and transactionVersion differ. Send only expectedVersion.",
}
