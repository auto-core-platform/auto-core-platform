import {
  ADMINS,
  BACK_OFFICE,
  BACK_OFFICE_ACCOUNTING,
  classified,
  mcpTool,
} from './operation-helpers.js';
import type { McpToolTable } from './operation-types.js';

export const MCP_TOOL_TABLE: McpToolTable = {
  search_customers: mcpTool('customer.read', BACK_OFFICE_ACCOUNTING, 'tenant'),
  get_customer: mcpTool('customer.read', BACK_OFFICE_ACCOUNTING, 'tenant'),
  search_vehicles: mcpTool('vehicle.read', BACK_OFFICE, 'tenant'),
  get_vehicle: mcpTool('vehicle.read', BACK_OFFICE, 'tenant'),
  get_vehicle_listing_status: mcpTool(
    'vehicle_stock.listing.read',
    BACK_OFFICE,
    'site',
    ['document_site'],
  ),
  list_workshop_orders: mcpTool(
    'workshop.order.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  get_workshop_order: mcpTool(
    'workshop.order.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  search_parts: mcpTool('stock.read', BACK_OFFICE, 'site'),
  get_stock_level: mcpTool('stock.read', BACK_OFFICE, 'site'),
  get_vehicle_stock_age_report: mcpTool(
    'vehicle_stock.report.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  get_vehicle_stock_margin_report: mcpTool(
    'vehicle_stock.cost.read',
    ADMINS,
    'site',
  ),
  list_invoices: mcpTool('invoice.read', BACK_OFFICE_ACCOUNTING, 'site'),
  get_invoice: mcpTool('invoice.read', BACK_OFFICE_ACCOUNTING, 'site', [
    'document_site',
  ]),
  list_bays: mcpTool('bay.read', BACK_OFFICE, 'site'),
  list_bins: mcpTool('stock.location.read', BACK_OFFICE, 'site'),
  list_workshop_tasks: mcpTool(
    'workshop.order.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  list_workshop_slots: mcpTool('workshop.planner.read', BACK_OFFICE, 'site'),
  list_available_loaners: mcpTool(
    'loaner.vehicle.availability.read',
    BACK_OFFICE,
    'site',
  ),
  whoami: classified(
    'session',
    'Own identity and active context of the delegating member. No tenant data.',
    BACK_OFFICE,
  ),
  get_capabilities: classified(
    'session',
    'Tool catalogue filtered by the delegating member role and the agent policy.',
    BACK_OFFICE,
  ),
  list_audit_events: mcpTool('audit.read', ADMINS, 'tenant'),
  get_entity_history: mcpTool('audit.read', ADMINS, 'tenant'),
  get_agent_action: mcpTool('agent.action.read', ADMINS, 'tenant'),
  list_agent_actions: mcpTool('agent.action.read', ADMINS, 'tenant'),
  get_vehicle_history: mcpTool('vehicle.read', BACK_OFFICE, 'tenant'),
  get_vehicle_context: mcpTool('vehicle.read', BACK_OFFICE, 'tenant'),
  list_documents: mcpTool(
    [
      'invoice.read',
      'credit_note.read',
      'workshop.order.read',
      'vehicle_sale.read',
    ],
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
    true,
  ),
  get_document_pdf: mcpTool(
    [
      'invoice.read',
      'credit_note.read',
      'workshop.order.read',
      'vehicle_sale.read',
    ],
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
    true,
  ),
  get_tenant_settings: mcpTool(
    'finance.settings.read',
    BACK_OFFICE_ACCOUNTING,
    'tenant',
  ),
  // ACCOUNTING is listed because a permission has one role set; `isMcpToolAllowed` refuses it every tool.
  list_sites: mcpTool('site.read', BACK_OFFICE_ACCOUNTING, 'tenant', [
    'site_membership',
  ]),
  get_legal_entity: mcpTool('legal_entity.summary.read', BACK_OFFICE, 'tenant'),
  list_purchase_orders: mcpTool('purchase.order.read', BACK_OFFICE, 'site'),
  get_purchase_order: mcpTool('purchase.order.read', BACK_OFFICE, 'site', [
    'document_site',
  ]),
  list_vendors: mcpTool('vendor.read', BACK_OFFICE_ACCOUNTING, 'tenant'),
  list_catalog_items: mcpTool('catalog.read', BACK_OFFICE, 'tenant'),
  get_catalog_item: mcpTool('catalog.read', BACK_OFFICE, 'tenant'),
  list_price_lists: mcpTool('catalog.read', BACK_OFFICE, 'tenant'),
  list_margin_rules: mcpTool('margin_rule.read', BACK_OFFICE, 'tenant'),
  get_workshop_kpi_report: mcpTool(
    'report.workshop_kpi.read',
    BACK_OFFICE,
    'site',
  ),
  get_revenue_report: mcpTool('report.revenue.read', BACK_OFFICE, 'site'),
  list_pickerl_due: mcpTool('vehicle.pickerl.read', BACK_OFFICE, 'tenant'),
  get_nova_preview: mcpTool('vehicle.nova.calculate', BACK_OFFICE, 'tenant'),
  check_contact_permission: mcpTool(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  list_gewaehrleistung_due: mcpTool(
    'vehicle_stock.gewaehrleistung.read',
    BACK_OFFICE,
    'site',
  ),
  list_tyre_sets: mcpTool('tyre.set.read', BACK_OFFICE, 'site'),
  list_warranty_claims: mcpTool('warranty_claim.read', BACK_OFFICE, 'site'),
  list_loaner_bookings: mcpTool(
    'loaner.booking.summary.read',
    BACK_OFFICE,
    'site',
  ),
  list_estimates: mcpTool(
    'workshop.estimate.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  get_estimate: mcpTool(
    'workshop.estimate.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  list_estimate_lines: mcpTool(
    'workshop.estimate.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  list_order_communications: mcpTool(
    'workshop.communication.read',
    BACK_OFFICE,
    'site',
    ['document_site'],
  ),
  get_check_in: mcpTool('workshop.check_in.read', BACK_OFFICE, 'site', [
    'document_site',
  ]),
  get_staff_availability: mcpTool('hr.availability.read', ADMINS, 'tenant'),
  draft_workshop_order: mcpTool('workshop.order.create', BACK_OFFICE, 'site', [
    'agent_policy',
  ]),
  reserve_part: mcpTool('parts.reservation.create', BACK_OFFICE, 'site', [
    'business_state',
    'agent_policy',
  ]),
  release_reservation: mcpTool(
    'parts.reservation.release',
    BACK_OFFICE,
    'site',
    ['business_state', 'agent_policy'],
  ),
  propose_line_item: mcpTool('workshop.task.lines.edit', BACK_OFFICE, 'site', [
    'document_site',
    'agent_policy',
  ]),
  propose_registration_intake: mcpTool(
    'registration_intake.create',
    BACK_OFFICE,
    'site',
    ['agent_policy'],
  ),
  propose_workshop_booking: mcpTool(
    'workshop.order.create',
    BACK_OFFICE,
    'site',
    ['agent_policy'],
  ),
  propose_purchase_order: mcpTool(
    'purchase.order.create',
    BACK_OFFICE,
    'site',
    ['agent_policy'],
  ),
  propose_workshop_order_completion: mcpTool(
    'workshop.order.update',
    BACK_OFFICE,
    'site',
    ['document_site', 'business_state', 'agent_policy'],
  ),
  propose_invoice_draft_from_order: mcpTool(
    'workshop.order.invoice',
    BACK_OFFICE,
    'site',
    ['document_site', 'business_state', 'agent_policy'],
  ),
  propose_estimate_send: mcpTool(
    'workshop.estimate.send',
    BACK_OFFICE,
    'site',
    ['document_site', 'business_state', 'agent_policy'],
  ),
  request_workshop_media_upload: mcpTool(
    'workshop.check_in.media.upload',
    BACK_OFFICE,
    'site',
    ['document_site', 'agent_policy'],
  ),
  propose_mechanic_finding: mcpTool(
    'workshop.finding.propose',
    BACK_OFFICE,
    'site',
    ['document_site', 'agent_policy'],
  ),
  propose_customer_create: mcpTool('customer.create', BACK_OFFICE, 'tenant', [
    'agent_policy',
  ]),
  propose_customer_update: mcpTool('customer.update', BACK_OFFICE, 'tenant', [
    'agent_policy',
  ]),
  propose_vehicle_create: mcpTool('vehicle.create', BACK_OFFICE, 'tenant', [
    'agent_policy',
  ]),
  propose_vehicle_update: mcpTool('vehicle.update', BACK_OFFICE, 'tenant', [
    'agent_policy',
  ]),
  propose_vehicle_notice_create: mcpTool(
    'vehicle_notice.create',
    BACK_OFFICE,
    'tenant',
    ['agent_policy'],
  ),
  generate_weekly_report_pdf: mcpTool(
    'report.weekly_pdf.generate',
    BACK_OFFICE,
    'site',
    ['agent_policy'],
  ),
};
