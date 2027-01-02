---
title: 'MCP capability matrix: "the agent runs the shop"'
date: "2026-12-05"
module: "Platform"
status: reference
tags: [platform, agent, mcp]
---

# MCP capability matrix: "the agent runs the shop"

Which shop job an MCP agent can do today, with which tools, and what is still missing. Written for AUT-616 from the registered tool set (`MCP_TOOL_NAMES_WITH_WAVE2`, 68 tools). Tool details: [mcp-server.md](./mcp-server.md). Agent rules: [the MCP AGENTS.md](../../../../apps/core-api/src/mcp/AGENTS.md).

Status: **exists** = the whole job is covered; **partial** = part of the job is covered, the rest stays with a person or has no tool; **missing** = no tool. A write tool is always Off until a tenant admin enables it, and a PROPOSE tool only stores a pending action that a person applies. "Agent" below means the agent proposes and a person decides.

Never an MCP tool (HUMAN_ONLY): consents, invoice finalize/cancel/send, credit notes, payments and fiscal receipts, accounting exports, deletions, roles and invites, legal/tax/number-range settings. See `MCP_NEVER_EXPOSED_ACTIONS`.

| Shop job | Tool(s) | Status | Ticket | Gap or note |
|----------|---------|--------|--------|-------------|
| Find a customer or vehicle | `search_customers`, `get_customer`, `search_vehicles`, `get_vehicle`, `get_vehicle_history`, `get_vehicle_context` | exists | AE5, AUT-459, AUT-513 | |
| Capture a new customer | `search_customers`, `propose_customer_create` | exists | AUT-613 | Duplicate check on the server; consent stays with a person |
| Change customer master data | `propose_customer_update` | exists | AUT-613 | Consent fields are not writable |
| Capture a new vehicle | `search_vehicles`, `propose_vehicle_create` | exists | AUT-614 | Stock, sales, and listing fields are not writable |
| Change vehicle master data | `propose_vehicle_update` | exists | AUT-614 | |
| Registration document intake | `propose_registration_intake` | partial | AUT-400 | Applies a reviewed intake; no MCP tool uploads or reads the scan |
| Book a workshop slot (Annahme) | `list_workshop_slots`, `list_bays`, `list_available_loaners`, `list_loaner_bookings`, `propose_workshop_booking`, `draft_workshop_order` | exists | AUT-512, AUT-615, AUT-400 | |
| Vehicle check-in | `get_check_in` | partial | AUT-615 | Read only; no tool starts or completes a check-in |
| Run the workshop order | `list_workshop_orders`, `get_workshop_order`, `list_workshop_tasks`, `propose_line_item`, `propose_mechanic_finding`, `request_workshop_media_upload`, `propose_workshop_order_completion` | partial | AUT-400, AUT-598 | No tool changes order status, assigns a mechanic, or starts and stops labor clocking |
| Estimate (KVA) to the customer | `list_estimates`, `get_estimate`, `list_estimate_lines`, `list_order_communications`, `propose_estimate_send` | partial | AUT-615, AUT-400, AUT-2537 | No tool creates an estimate; none records the customer's approval; that happens through the online link or a person |
| Customer contact (consent) | `check_contact_permission` | exists | AUT-605 | Read only; always check before any contact |
| Parts lookup and reservation | `search_parts`, `get_stock_level`, `list_bins`, `reserve_part`, `release_reservation`, `list_catalog_items`, `get_catalog_item` | exists | AUT-400, AUT-460 | |
| Parts reorder | `list_purchase_orders`, `get_purchase_order`, `list_vendors`, `propose_purchase_order` | partial | AUT-458, AUT-400 | Only a DRAFT PO from reviewed requisition demand; no goods receipt, no sending to the vendor |
| Prices and margins | `list_price_lists`, `list_margin_rules`, `get_catalog_item` | partial | AUT-460 | Read only; no tool changes prices or margin rules |
| Loaner cars | `list_available_loaners`, `list_loaner_bookings`, `propose_workshop_booking` | partial | AUT-512, AUT-615 | A loaner is booked only as part of a workshop booking; no hand-over or return tool |
| Invoice from a finished order | `list_invoices`, `get_invoice`, `propose_invoice_draft_from_order`, `list_documents`, `get_document_pdf` | partial | AUT-456, AUT-400, AUT-459 | A person finalizes and sends; payments are never a tool |
| Vehicle sale | `get_vehicle`, `get_vehicle_listing_status`, `get_nova_preview`, `get_vehicle_stock_age_report`, `get_vehicle_stock_margin_report` | partial | AE5, AUT-461 | Read only; no tool creates a sales order, a contract, or a listing |
| Warranty, tyre storage, Pickerl | `list_warranty_claims`, `list_gewaehrleistung_due`, `list_tyre_sets`, `list_pickerl_due` | partial | AUT-605, AUT-461 | Read only; reminders need `check_contact_permission` and a person to send |
| Reports and weekly PDF | `get_workshop_kpi_report`, `get_revenue_report`, `generate_weekly_report_pdf` | exists | AUT-461, AUT-596 | |
| Staff and capacity | `get_staff_availability`, `list_bays` | partial | AUT-615 | Read only; no tool schedules staff |
| Master data and settings | `get_tenant_settings`, `list_sites`, `get_legal_entity` | partial | AUT-457 | Read only by design; changes are HUMAN_ONLY |
| Audit and oversight | `list_audit_events`, `get_entity_history`, `get_agent_action`, `list_agent_actions`, `whoami`, `get_capabilities` | exists | AUT-454, AUT-455 | OWNER and ADMIN only for the four audit reads |

## Gaps for the next wave

1. Workshop order lifecycle: propose a status change, a mechanic assignment, and labor clocking.
2. Check-in: propose starting and completing a check-in.
3. Estimate approval by the customer and estimate revision outside `propose_estimate_send`.
4. Purchasing: propose a goods receipt and a vendor send; the PO stays DRAFT today.
5. Loaner hand-over and return as their own proposals.
6. Vehicle sale: propose a sales order or a vehicle listing change (stock, sales, and listing fields are rejected on `propose_vehicle_update`).
7. Registration scan upload and read, so the intake does not start from a reviewed record.
8. Wave 2 read tools take camelCase arguments (`orderId`, `customerId`); the rule is snake_case, so rename with an alias period in a separate ticket.

The matrix is updated whenever a tool is added; a unit test keeps the tool list in [mcp-server.md](./mcp-server.md) in sync, and this table is checked by hand.
