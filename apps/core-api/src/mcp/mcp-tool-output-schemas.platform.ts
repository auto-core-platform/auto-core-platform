import { LegalEntityCountry } from '@prisma/client';
import { z } from 'zod';
import { DECISION_APPLY_MODES } from '../decision/decision.constants.js';
import { MCP_TOOL_NAMES } from './mcp.constants.js';
import {
  idString,
  nonEmptyString,
  nullableString,
  count,
  decimalString,
  isoDateTime,
  nullableIsoDateTime,
  totalCursorMeta,
  keysetPageShape,
  cursorPageShape,
  resultOf,
  documentRowShape,
} from './mcp-tool-output-schemas.shared.js';

const auditEventRow = z.object({
  id: idString,
  at: isoDateTime,
  entity_type: nonEmptyString,
  entity_id: nonEmptyString,
  action: nonEmptyString,
  actor: nullableString,
  trace_id: nonEmptyString.optional(),
});

const agentActionRow = z.object({
  id: idString,
  trace_id: idString,
  at: isoDateTime,
  agent: nullableString,
  tool: nullableString,
  action_type: nonEmptyString,
  tier: nonEmptyString,
  status: nonEmptyString,
  entity_type: nullableString,
  entity_id: nullableString,
});

const legalEntitySeller = z.object({
  name: nonEmptyString,
  country_iso: z.enum(LegalEntityCountry),
  address_street: nullableString,
  address_line2: nullableString,
  address_zip: nullableString,
  address_city: nullableString,
  vat_id: nullableString,
  tax_number: nullableString,
  registration_number: nullableString,
  registration_court: nullableString,
  email: nullableString,
  phone: nullableString,
});

const taxRateRow = z.object({
  name: nonEmptyString,
  tax_rate: decimalString,
  account_number: nonEmptyString,
  is_default: z.boolean(),
});

const numberRangeRow = z.object({
  document: nonEmptyString,
  year: z.number().int().nullable(),
  prefix: nullableString,
  next_number: z.number().int().nullable(),
});

const brandingSummary = z.object({
  legal_entity_id: idString,
  legal_entity_name: nonEmptyString,
  is_confirmed: z.boolean(),
  confirmed_at: nullableIsoDateTime,
  active_revision: count,
  has_logo: z.boolean(),
  has_draft: z.boolean(),
  theme: z.object({
    primary_color: z.string(),
    secondary_color: z.string(),
    font_id: nonEmptyString,
    header_band: nonEmptyString,
    footer_band: nonEmptyString,
    header_text_set: z.boolean(),
    footer_text_set: z.boolean(),
  }),
});

const capabilityRow = z.object({
  tool: z.enum(MCP_TOOL_NAMES),
  description: z.string(),
  tier: z.enum(['AUTO', 'PROPOSE']),
  access: z.enum(['read', 'write']),
  enabled: z.boolean(),
  disabled_reason: z.enum(['policy_disabled', 'role_not_permitted']).optional(),
});

const entityHistoryRow = z.object({
  id: idString,
  at: isoDateTime,
  actor: nullableString,
  action: nonEmptyString,
  trace_id: nonEmptyString.optional(),
  changes: z.array(
    z.object({
      field: nonEmptyString,
      from: z.unknown(),
      to: z.unknown(),
      masked: z.literal(true).optional(),
    }),
  ),
  changes_total: count,
  changes_truncated: z.literal(true).optional(),
});

const agentActionDetailRow = agentActionRow.extend({
  on_behalf_of_user_id: nullableString,
  input: z.unknown(),
  result: z.unknown(),
});

export const mcpPlatformOutputSchemas = {
  whoami: resultOf({
    caller: z.object({
      id: nonEmptyString,
      name: nullableString,
      type: z.enum(['agent', 'human_on_behalf']),
    }),
    role: nullableString,
    tenant: z.object({ id: idString, name: z.string() }),
    site: z.object({ id: idString, name: z.string() }).nullable(),
    mode: z.enum(DECISION_APPLY_MODES),
    user_locale: z.enum(['de', 'en']),
    response_language_instruction: z.string(),
  }),
  get_capabilities: resultOf({
    data: z.array(capabilityRow),
    meta: totalCursorMeta,
    human_only_actions: z.array(z.string()),
  }),
  list_audit_events: resultOf(keysetPageShape(auditEventRow)),
  get_entity_history: resultOf(keysetPageShape(entityHistoryRow)),
  get_agent_action: resultOf({
    ...keysetPageShape(agentActionDetailRow),
    trace_id: idString,
    audit_entries: z.array(auditEventRow),
    audit_truncated: z.boolean(),
  }),
  list_agent_actions: resultOf(keysetPageShape(agentActionRow)),
  list_documents: resultOf(keysetPageShape(z.object(documentRowShape))),
  get_document_pdf: resultOf({
    ...documentRowShape,
    content_type: z.literal('application/pdf'),
    link: z.object({
      url: nonEmptyString,
      expires_at: isoDateTime,
    }),
  }),
  get_tenant_settings: resultOf({
    currency: z.literal('EUR'),
    active_site_timezone: nullableString,
    feature_flags: z.object({
      decision_apply_mode: z.enum(DECISION_APPLY_MODES),
      voice_translation: z.object({
        target_language_code: nonEmptyString,
        configured: z.boolean(),
      }),
      catalog: z.object({
        identity_adapter_id: nullableString,
        parts_aftermarket_adapter_id: nullableString,
        labor_aftermarket_adapter_id: nullableString,
        aw_minutes: count,
        credentials_configured: z.object({
          identity: z.boolean(),
          parts_aftermarket: z.boolean(),
          labor_aftermarket: z.boolean(),
        }),
      }),
      tyre_storage: z.object({
        summer_swap_date: nonEmptyString,
        winter_swap_date: nonEmptyString,
        due_for_swap_days: count,
      }),
      bank_reconciliation_enabled: z.boolean(),
    }),
    document_branding: z.array(brandingSummary),
  }),
  list_sites: resultOf(
    cursorPageShape(
      z.object({
        id: idString,
        name: nonEmptyString,
        address_summary: nullableString,
        active: z.boolean(),
      }),
    ),
  ),
  get_legal_entity: resultOf({
    id: idString,
    is_active: z.boolean(),
    seller: legalEntitySeller,
    bank: z.object({
      iban: nullableString,
      bic: nullableString,
      bank_name: nullableString,
    }),
    payment_terms: z.object({
      days: count.nullable(),
      text: nullableString,
    }),
    seller_readiness: z.object({
      is_ready: z.boolean(),
      missing_fields: z.array(z.string()),
    }),
    accounting_profile: z.object({
      configured: z.boolean(),
      is_enabled: z.boolean(),
      is_ready: z.boolean(),
      missing_fields: z.array(z.string()),
      unmapped_categories: z.array(z.string()),
    }),
    tax_rates: z.array(taxRateRow),
    number_ranges: z.array(numberRangeRow),
  }),
};
