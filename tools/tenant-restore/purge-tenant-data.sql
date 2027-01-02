-- GENERATED FILE. Run node tools/tenant-restore/generate-tenant-restore-sql.mjs
-- The expected table set is derived from apps/core-api/prisma/schema.prisma.
\set ON_ERROR_STOP on

SELECT set_config('app.target_tenant_id', :'target_tenant_id', false);

DO $$
BEGIN
  IF current_setting('app.target_tenant_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'target_tenant_id must be a UUID';
  END IF;
END
$$;

BEGIN;

CREATE TEMP TABLE tenant_restore_expected_tables (
  table_name text PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO tenant_restore_expected_tables (table_name)
VALUES
  ('agent_action_logs'),
  ('agent_policy_rules'),
  ('agent_proposals'),
  ('audit_integrity_checks'),
  ('audit_logs'),
  ('brands'),
  ('catalog_oem_concerns'),
  ('credit_note_sequences'),
  ('custom_field_definitions'),
  ('dashboard_hidden_cards'),
  ('dashboard_widget_defaults_offers'),
  ('dashboard_widgets'),
  ('decision_shadow_logs'),
  ('document_brand_quota_events'),
  ('document_brand_quota_locks'),
  ('domain_event_consumer_progress'),
  ('dunning_approvals'),
  ('dunning_levels'),
  ('dunning_notice_sequences'),
  ('employees'),
  ('ended_session_lineages'),
  ('finance_settings'),
  ('german_register_archives'),
  ('http_idempotency_keys'),
  ('import_mapping_profiles'),
  ('import_sources'),
  ('inspection_catalogue_versions'),
  ('inspection_templates'),
  ('inventory_count_sequences'),
  ('inventory_price_operations'),
  ('invoice_sequences'),
  ('labor_categories'),
  ('labor_price_groups'),
  ('legal_entities'),
  ('loaner_charge_settings'),
  ('mcp_write_command_receipts'),
  ('order_file_formats'),
  ('parts_groups'),
  ('parts_price_groups'),
  ('parts_price_lists'),
  ('purchase_invoice_sequences'),
  ('purchase_order_sequences'),
  ('push_devices'),
  ('push_preferences'),
  ('push_role_defaults'),
  ('revenue_groups'),
  ('sales_delivery_sequences'),
  ('saved_view_imports'),
  ('saved_views'),
  ('scanner_integrations'),
  ('supervision_triage_acks'),
  ('supplier_return_sequences'),
  ('tenant_api_keys'),
  ('tenant_members'),
  ('tenant_roles'),
  ('tyre_set_sequences'),
  ('tyre_storage_settings'),
  ('vehicle_equipment_options'),
  ('vehicle_listing_push_settings'),
  ('vendors'),
  ('voice_translation_settings'),
  ('webhook_endpoints'),
  ('workshop_altcha_challenges'),
  ('workshop_appointment_types'),
  ('workshop_command_presets'),
  ('workshop_command_sessions'),
  ('workshop_estimate_sequences'),
  ('_VendorBrands'),
  ('accounting_exports'),
  ('accounting_manual_bookings'),
  ('attendance_events'),
  ('autosign_connections'),
  ('bank_export_batches'),
  ('bank_ignore_rules'),
  ('bank_statement_imports'),
  ('cash_limits'),
  ('catalog_items'),
  ('catalog_oem_concern_makes'),
  ('catalog_provider_settings'),
  ('customers'),
  ('document_brand_assets'),
  ('e_invoice_channel_approvals'),
  ('e_invoice_release_evidence'),
  ('employee_leave_balances'),
  ('employee_leave_carryovers'),
  ('employee_leave_forfeitures'),
  ('employee_leave_reminders'),
  ('employee_productivity'),
  ('fiscal_provider_accounts'),
  ('inspection_catalogue_entries'),
  ('inspection_template_items'),
  ('labor_operations'),
  ('labor_packages'),
  ('labor_price_group_rates'),
  ('leave_requests'),
  ('legal_entity_accounting_profiles'),
  ('legal_entity_bank_accounts'),
  ('legal_entity_e_invoice_approvals'),
  ('legal_entity_e_invoice_settings'),
  ('legal_entity_finance_settings'),
  ('loaner_terms_versions'),
  ('margin_rules'),
  ('migration_runs'),
  ('parts_price_rules'),
  ('parts_requisitions'),
  ('privacy_declaration_templates'),
  ('repair_order_terms_versions'),
  ('scanner_installations'),
  ('scanner_user_links'),
  ('sites'),
  ('standard_fees'),
  ('supplier_e_invoice_receipts'),
  ('supplier_return_rules'),
  ('supplier_returns'),
  ('vehicle_make_aliases'),
  ('vendor_bank_confirmations'),
  ('vendor_order_settings'),
  ('voice_note_rate_limits'),
  ('warranty_brand_settings'),
  ('attendance_correction_requests'),
  ('bank_transactions'),
  ('bays'),
  ('cash_registers'),
  ('catalog_item_monthly_history'),
  ('catalog_item_site_history'),
  ('catalog_item_stock_levels'),
  ('cost_bearer_payers'),
  ('customer_collection_contacts'),
  ('customer_communication_states'),
  ('customer_consent_unsubscribe_tokens'),
  ('customer_contact_points'),
  ('customer_dunning_blocks'),
  ('customer_merges'),
  ('customer_notes'),
  ('document_brand_extractions'),
  ('domain_events'),
  ('dunning_notices'),
  ('e_invoice_recipient_requirements'),
  ('employee_work_schedules'),
  ('fiscal_registers'),
  ('german_tse_units'),
  ('import_jobs'),
  ('inspection_catalogue_imports'),
  ('inspection_device_sources'),
  ('inspection_source_connections'),
  ('inspection_support_events'),
  ('inspector_evidence_revisions'),
  ('inventory_valuations'),
  ('labor_fitments'),
  ('labor_package_versions'),
  ('labor_rate_changes'),
  ('leave_notices'),
  ('parts_price_list_items'),
  ('parts_requisition_lines'),
  ('privacy_declaration_template_versions'),
  ('purchase_invoices'),
  ('purchase_orders'),
  ('scanner_request_logs'),
  ('scanner_writes'),
  ('site_memberships'),
  ('storage_locations'),
  ('supplier_e_invoice_validations'),
  ('supplier_return_lines'),
  ('tenant_inspection_catalogue_activations'),
  ('tenant_member_role_assignments'),
  ('tyre_storage_media'),
  ('vehicle_orders'),
  ('vendor_articles'),
  ('workshop_holidays'),
  ('workshop_kpi_targets'),
  ('workshop_online_booking_settings'),
  ('workshop_opening_hours'),
  ('bank_legacy_filings'),
  ('cash_approvals'),
  ('cash_closings'),
  ('cash_register_users'),
  ('catalog_item_default_locations'),
  ('catalog_price_histories'),
  ('customer_advances'),
  ('document_brand_profiles'),
  ('domain_event_consumer_deliveries'),
  ('employee_work_schedule_days'),
  ('external_id_mappings'),
  ('import_job_rows'),
  ('inspection_device_evidence'),
  ('inventory_counts'),
  ('inventory_revaluations'),
  ('inventory_stocks'),
  ('labor_package_items'),
  ('part_cancellations'),
  ('purchase_invoice_holds'),
  ('purchase_order_files'),
  ('purchase_order_replacements'),
  ('purchase_order_uploads'),
  ('purchase_receipts'),
  ('register_exports'),
  ('register_outages'),
  ('register_receipts'),
  ('scanner_storage_mappings'),
  ('vehicle_order_customer_changes'),
  ('vehicle_order_date_changes'),
  ('vehicle_order_documents'),
  ('vehicle_order_options'),
  ('vehicles'),
  ('vendor_credit_notes'),
  ('webhook_deliveries'),
  ('workshop_booking_requests'),
  ('cash_movements'),
  ('inspection_exchange_imports'),
  ('inspection_report_identities'),
  ('inventory_count_item_values'),
  ('inventory_count_lines'),
  ('legacy_documents'),
  ('loaner_vehicles'),
  ('pickerl_contact_logs'),
  ('pickerl_hidden_vehicles'),
  ('purchase_invoice_payments'),
  ('sales_orders'),
  ('supplier_return_credits'),
  ('vehicle_media'),
  ('vehicle_mileage_entries'),
  ('vehicle_parties'),
  ('vehicle_purchases'),
  ('vehicle_test_drives'),
  ('vehicle_valuation_snapshots'),
  ('workshop_booking_request_idempotency'),
  ('workshop_orders'),
  ('cash_movement_tenders'),
  ('cash_receipt_events'),
  ('cash_safe_entries'),
  ('external_inspection_results'),
  ('inspection_exchange_events'),
  ('inspection_measurement_identities'),
  ('inventory_count_entries'),
  ('legacy_document_lines'),
  ('notification_outbox'),
  ('registration_document_intakes'),
  ('sales_deliveries'),
  ('sales_order_items'),
  ('standard_fee_dismissals'),
  ('stock_transfers'),
  ('vehicle_arrival_checks'),
  ('vehicle_documents'),
  ('vehicle_equipment_free_text_items'),
  ('vehicle_equipment_selections'),
  ('vehicle_listings'),
  ('vehicle_notices'),
  ('vehicle_purchase_contract_versions'),
  ('vehicle_purchase_loans'),
  ('vehicle_sales'),
  ('warranty_approval_requests'),
  ('workshop_estimates'),
  ('workshop_order_visits'),
  ('workshop_repair_orders'),
  ('workshop_safety_defects'),
  ('inspection_measurement_imports'),
  ('purchase_order_items'),
  ('registration_intake_byte_purges'),
  ('sales_delivery_lines'),
  ('sales_order_item_picks'),
  ('sales_order_item_reservations'),
  ('stock_transfer_commands'),
  ('stock_transfer_lines'),
  ('stock_transfer_reservations'),
  ('vehicle_arrival_damages'),
  ('vehicle_inspection_records'),
  ('vehicle_ledger_entries'),
  ('vehicle_listing_channels'),
  ('vehicle_listing_photos'),
  ('vehicle_nova_entries'),
  ('vehicle_purchase_bills'),
  ('vehicle_purchase_loan_amounts'),
  ('vehicle_sale_financings'),
  ('vehicle_trade_in_revaluations'),
  ('vehicle_transport_claims'),
  ('warranty_claims'),
  ('workshop_estimate_versions'),
  ('follow_up_entries'),
  ('inspection_measurements'),
  ('invoices'),
  ('purchase_invoice_lines'),
  ('purchase_order_replacement_lines'),
  ('purchase_receipt_lines'),
  ('putaway_lines'),
  ('sales_delivery_returns'),
  ('scanner_receipts'),
  ('signature_requests'),
  ('staff_tasks'),
  ('vehicle_listing_channel_dms_syncs'),
  ('warranty_claim_documents'),
  ('workshop_estimate_approval_tokens'),
  ('workshop_estimate_brand_asset_references'),
  ('workshop_estimate_overruns'),
  ('workshop_tasks'),
  ('credit_notes'),
  ('customer_consents'),
  ('customer_privacy_notice_receipts'),
  ('dunning_notice_positions'),
  ('invoice_brand_asset_references'),
  ('invoice_deliveries'),
  ('invoice_down_payments'),
  ('invoice_dunning_states'),
  ('invoice_e_invoice_overrides'),
  ('labor_entries'),
  ('payments'),
  ('scanner_receipt_reversals'),
  ('signature_request_events'),
  ('workshop_estimate_approvals'),
  ('workshop_inspections'),
  ('workshop_task_line_items'),
  ('workshop_voice_note_drafts'),
  ('cash_movement_lines'),
  ('credit_note_requests'),
  ('e_invoice_documents'),
  ('fiscal_receipts'),
  ('inspection_finding_references'),
  ('invoice_items'),
  ('invoice_write_offs'),
  ('loaner_bookings'),
  ('parts_reservations'),
  ('tyre_sets'),
  ('vehicle_deposits'),
  ('vehicle_purchase_payments'),
  ('vehicle_sale_lines'),
  ('warranty_claim_lines'),
  ('workshop_check_ins'),
  ('workshop_inspection_items'),
  ('credit_note_items'),
  ('e_invoice_dispatches'),
  ('e_invoice_stages'),
  ('e_invoice_validations'),
  ('inventory_transactions'),
  ('invoice_delivery_lines'),
  ('loaner_booking_drivers'),
  ('loaner_charges'),
  ('loaner_driver_records'),
  ('loaner_protocol_signatures'),
  ('loaner_vehicle_damages'),
  ('tyre_set_documents'),
  ('tyre_set_events'),
  ('tyre_set_outbound_assignments'),
  ('tyre_set_preparations'),
  ('workshop_check_in_addenda'),
  ('workshop_media'),
  ('e_invoice_artifacts'),
  ('sales_delivery_stock_bookings'),
  ('tyre_measurements'),
  ('tyre_set_disposals'),
  ('tyre_wheel_readings');

CREATE TEMP TABLE tenant_restore_allowed_global_tables (
  table_name text PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO tenant_restore_allowed_global_tables (table_name)
VALUES
  ('users');

CREATE TEMP TABLE tenant_restore_expected_foreign_keys (
  child_table text NOT NULL,
  parent_table text NOT NULL,
  child_columns text NOT NULL,
  parent_columns text NOT NULL,
  on_delete text NOT NULL,
  on_update text NOT NULL,
  PRIMARY KEY (
    child_table,
    parent_table,
    child_columns,
    parent_columns
  )
) ON COMMIT DROP;

INSERT INTO tenant_restore_expected_foreign_keys (
  child_table,
  parent_table,
  child_columns,
  parent_columns,
  on_delete,
  on_update
)
VALUES
  ('_VendorBrands', 'brands', 'A', 'id', 'CASCADE', 'CASCADE'),
  ('_VendorBrands', 'vendors', 'B', 'id', 'CASCADE', 'CASCADE'),
  ('accounting_exports', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('accounting_exports', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('accounting_manual_bookings', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('accounting_manual_bookings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('accounting_manual_bookings', 'users', 'marked_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('agent_action_logs', 'agent_action_logs', 'tenant_id,reverted_by_log_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('agent_action_logs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('agent_policy_rules', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('agent_proposals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('attendance_correction_requests', 'attendance_events', 'tenant_id,event_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('attendance_correction_requests', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('attendance_correction_requests', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('attendance_events', 'attendance_events', 'tenant_id,corrects_event_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('attendance_events', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('attendance_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('audit_integrity_checks', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('audit_logs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('autosign_connections', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('autosign_connections', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('autosign_connections', 'users', 'avv_confirmed_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('autosign_connections', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('bank_export_batches', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_export_batches', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('bank_export_batches', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('bank_ignore_rules', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_ignore_rules', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('bank_legacy_filings', 'bank_export_batches', 'tenant_id,export_batch_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_legacy_filings', 'bank_export_batches', 'tenant_id,reversal_batch_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_legacy_filings', 'bank_transactions', 'tenant_id,bank_transaction_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_legacy_filings', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_legacy_filings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('bank_statement_imports', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_statement_imports', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('bank_statement_imports', 'users', 'uploaded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('bank_transactions', 'bank_statement_imports', 'tenant_id,import_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_transactions', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bank_transactions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('bays', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('bays', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('brands', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_approvals', 'cash_registers', 'tenant_id,register_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('cash_approvals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_closings', 'cash_registers', 'tenant_id,site_id,register_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_closings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_limits', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('cash_limits', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_movement_lines', 'cash_movements', 'tenant_id,site_id,movement_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_movement_lines', 'credit_notes', 'tenant_id,credit_note_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_movement_lines', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_movement_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_movement_tenders', 'cash_movements', 'tenant_id,site_id,movement_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_movement_tenders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_movements', 'cash_closings', 'tenant_id,register_id,closing_id', 'tenant_id,register_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_movements', 'cash_movements', 'tenant_id,corrects_movement_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_movements', 'cash_registers', 'tenant_id,site_id,register_id,country', 'tenant_id,site_id,id,country', 'RESTRICT', 'CASCADE'),
  ('cash_movements', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_receipt_events', 'cash_movements', 'tenant_id,site_id,movement_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_receipt_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_register_users', 'cash_registers', 'tenant_id,register_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('cash_register_users', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_register_users', 'users', 'user_id', 'id', 'CASCADE', 'CASCADE'),
  ('cash_registers', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_registers', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_registers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cash_safe_entries', 'cash_movements', 'tenant_id,movement_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_safe_entries', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cash_safe_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_item_default_locations', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('catalog_item_default_locations', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('catalog_item_default_locations', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'NO ACTION', 'CASCADE'),
  ('catalog_item_default_locations', 'storage_locations', 'tenant_id,site_id,warehouse_root_id', 'tenant_id,site_id,id', 'NO ACTION', 'CASCADE'),
  ('catalog_item_default_locations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_item_monthly_history', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_item_monthly_history', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_item_monthly_history', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_item_site_history', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_item_site_history', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_item_site_history', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_item_stock_levels', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_item_stock_levels', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_item_stock_levels', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_items', 'brands', 'brand_id', 'id', 'SET NULL', 'CASCADE'),
  ('catalog_items', 'catalog_items', 'superseded_by_id', 'id', 'NO ACTION', 'CASCADE'),
  ('catalog_items', 'parts_groups', 'tenant_id,parts_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('catalog_items', 'revenue_groups', 'revenue_group_id', 'id', 'SET NULL', 'CASCADE'),
  ('catalog_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_oem_concern_makes', 'brands', 'brand_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_oem_concern_makes', 'catalog_oem_concerns', 'tenant_id,concern_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('catalog_oem_concern_makes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_oem_concerns', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_price_histories', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_price_histories', 'import_jobs', 'tenant_id,import_job_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('catalog_price_histories', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_provider_settings', 'labor_categories', 'default_labor_category_id', 'id', 'RESTRICT', 'CASCADE'),
  ('catalog_provider_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('cost_bearer_payers', 'brands', 'tenant_id,brand_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('cost_bearer_payers', 'customers', 'tenant_id,payer_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cost_bearer_payers', 'labor_price_groups', 'tenant_id,labor_price_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cost_bearer_payers', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('cost_bearer_payers', 'parts_price_groups', 'tenant_id,parts_price_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('cost_bearer_payers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('credit_note_items', 'credit_notes', 'credit_note_id', 'id', 'CASCADE', 'CASCADE'),
  ('credit_note_items', 'invoice_items', 'tenant_id,original_invoice_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('credit_note_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('credit_note_requests', 'credit_notes', 'tenant_id,credit_note_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('credit_note_requests', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('credit_note_requests', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('credit_note_requests', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('credit_note_requests', 'users', 'requested_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('credit_note_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('credit_notes', 'invoices', 'tenant_id,original_invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('credit_notes', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('credit_notes', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('credit_notes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('custom_field_definitions', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('customer_advances', 'bank_transactions', 'tenant_id,bank_transaction_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_advances', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_advances', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_advances', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_advances', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_collection_contacts', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('customer_collection_contacts', 'tenant_members', 'tenant_id,actor_member_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('customer_collection_contacts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_communication_states', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_communication_states', 'legal_entities', 'tenant_id,controller_legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_communication_states', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_consent_unsubscribe_tokens', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_consent_unsubscribe_tokens', 'legal_entities', 'tenant_id,controller_legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_consent_unsubscribe_tokens', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_consents', 'customer_contact_points', 'tenant_id,contact_point_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_consents', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_consents', 'legal_entities', 'tenant_id,controller_legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_consents', 'signature_requests', 'tenant_id,signature_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_consents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_contact_points', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_contact_points', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_dunning_blocks', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_dunning_blocks', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_merges', 'customers', 'tenant_id,target_customer_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('customer_merges', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_notes', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_notes', 'tenant_members', 'tenant_id,author_member_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('customer_notes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customer_privacy_notice_receipts', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_privacy_notice_receipts', 'legal_entities', 'tenant_id,controller_legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_privacy_notice_receipts', 'privacy_declaration_template_versions', 'tenant_id,template_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_privacy_notice_receipts', 'signature_requests', 'tenant_id,signature_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customer_privacy_notice_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('customers', 'customers', 'tenant_id,default_bill_to_customer_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('customers', 'labor_price_groups', 'tenant_id,labor_price_group_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('customers', 'parts_price_groups', 'tenant_id,parts_price_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('customers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('dashboard_hidden_cards', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('dashboard_hidden_cards', 'users', 'user_id', 'id', 'CASCADE', 'CASCADE'),
  ('dashboard_widget_defaults_offers', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('dashboard_widget_defaults_offers', 'users', 'user_id', 'id', 'CASCADE', 'CASCADE'),
  ('dashboard_widgets', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('dashboard_widgets', 'users', 'user_id', 'id', 'CASCADE', 'CASCADE'),
  ('decision_shadow_logs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('document_brand_assets', 'document_brand_assets', 'tenant_id,legal_entity_id,source_asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_assets', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_assets', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('document_brand_extractions', 'document_brand_assets', 'tenant_id,legal_entity_id,proposal_logo_asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_extractions', 'document_brand_assets', 'tenant_id,legal_entity_id,source_asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_extractions', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_extractions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('document_brand_extractions', 'users', 'requested_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('document_brand_profiles', 'document_brand_assets', 'tenant_id,legal_entity_id,active_logo_asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_profiles', 'document_brand_assets', 'tenant_id,legal_entity_id,draft_logo_asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_profiles', 'document_brand_assets', 'tenant_id,legal_entity_id,draft_source_asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_profiles', 'document_brand_extractions', 'tenant_id,legal_entity_id,draft_extraction_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_profiles', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('document_brand_profiles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('document_brand_profiles', 'users', 'confirmed_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('document_brand_quota_events', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('document_brand_quota_locks', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('domain_event_consumer_deliveries', 'domain_events', 'tenant_id,domain_event_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('domain_event_consumer_deliveries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('domain_event_consumer_progress', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('domain_events', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('domain_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('dunning_approvals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('dunning_levels', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('dunning_notice_positions', 'dunning_notices', 'tenant_id,notice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('dunning_notice_positions', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('dunning_notice_positions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('dunning_notice_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('dunning_notices', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('dunning_notices', 'dunning_approvals', 'tenant_id,approval_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('dunning_notices', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('dunning_notices', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_artifacts', 'e_invoice_documents', 'tenant_id,document_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_artifacts', 'e_invoice_validations', 'tenant_id,validation_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_artifacts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_channel_approvals', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('e_invoice_channel_approvals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_dispatches', 'e_invoice_documents', 'tenant_id,document_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_dispatches', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_documents', 'credit_notes', 'tenant_id,credit_note_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_documents', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_documents', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_documents', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_documents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_recipient_requirements', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('e_invoice_recipient_requirements', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('e_invoice_recipient_requirements', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_release_evidence', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('e_invoice_release_evidence', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_stages', 'e_invoice_documents', 'tenant_id,document_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_stages', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_validations', 'e_invoice_documents', 'tenant_id,document_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('e_invoice_validations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_leave_balances', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('employee_leave_balances', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_leave_carryovers', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('employee_leave_carryovers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_leave_forfeitures', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('employee_leave_forfeitures', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_leave_reminders', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('employee_leave_reminders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_productivity', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('employee_productivity', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_work_schedule_days', 'employee_work_schedules', 'tenant_id,schedule_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('employee_work_schedule_days', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employee_work_schedules', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('employee_work_schedules', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('employee_work_schedules', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employees', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('employees', 'users', 'user_id', 'id', 'SET NULL', 'CASCADE'),
  ('ended_session_lineages', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('external_id_mappings', 'import_jobs', 'tenant_id,first_seen_import_job_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('external_id_mappings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('external_inspection_results', 'inspection_exchange_imports', 'tenant_id,import_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('external_inspection_results', 'inspection_report_identities', 'tenant_id,report_identity_id,vehicle_id', 'tenant_id,id,vehicle_id', 'RESTRICT', 'CASCADE'),
  ('external_inspection_results', 'inspection_source_connections', 'tenant_id,connection_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('external_inspection_results', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('external_inspection_results', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('external_inspection_results', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('finance_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('fiscal_provider_accounts', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('fiscal_provider_accounts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('fiscal_receipts', 'fiscal_receipts', 'tenant_id,original_fiscal_receipt_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('fiscal_receipts', 'fiscal_registers', 'tenant_id,fiscal_register_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('fiscal_receipts', 'payments', 'tenant_id,payment_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('fiscal_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('fiscal_registers', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('fiscal_registers', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('fiscal_registers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('follow_up_entries', 'tenant_members', 'tenant_id,actor_member_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('follow_up_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('follow_up_entries', 'vehicle_notices', 'tenant_id,vehicle_notice_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('follow_up_entries', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('follow_up_entries', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('german_register_archives', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('german_tse_units', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('german_tse_units', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('http_idempotency_keys', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('import_job_rows', 'import_jobs', 'tenant_id,import_job_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('import_job_rows', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('import_jobs', 'migration_runs', 'tenant_id,migration_run_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('import_jobs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('import_mapping_profiles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('import_sources', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_catalogue_entries', 'inspection_catalogue_versions', 'tenant_id,catalogue_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_catalogue_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_catalogue_imports', 'inspection_catalogue_versions', 'tenant_id,staged_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_catalogue_imports', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_catalogue_imports', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_catalogue_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_device_evidence', 'inspection_device_sources', 'tenant_id,device_source_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_device_evidence', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_device_evidence', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_device_sources', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_device_sources', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_events', 'inspection_exchange_imports', 'tenant_id,import_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_events', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_imports', 'inspection_source_connections', 'tenant_id,connection_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_imports', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_imports', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_exchange_imports', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_finding_references', 'inspection_catalogue_versions', 'tenant_id,catalogue_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_finding_references', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_finding_references', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_finding_references', 'workshop_inspections', 'tenant_id,workshop_inspection_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_identities', 'inspection_device_sources', 'tenant_id,device_source_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_identities', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_identities', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_identities', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_imports', 'inspection_device_sources', 'tenant_id,device_source_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_imports', 'inspection_measurement_identities', 'tenant_id,measurement_identity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_imports', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_imports', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_imports', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurement_imports', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'inspection_device_sources', 'tenant_id,device_source_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'inspection_measurement_identities', 'tenant_id,measurement_identity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'inspection_measurement_imports', 'tenant_id,import_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_measurements', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_report_identities', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_report_identities', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_source_connections', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_source_connections', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_source_connections', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_support_events', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_support_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_template_items', 'inspection_templates', 'tenant_id,inspection_template_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspection_template_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspection_templates', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inspector_evidence_revisions', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspector_evidence_revisions', 'inspector_evidence_revisions', 'tenant_id,predecessor_revision_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspector_evidence_revisions', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inspector_evidence_revisions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_entries', 'inventory_count_lines', 'tenant_id,line_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('inventory_count_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_entries', 'users', 'counted_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_item_values', 'inventory_counts', 'tenant_id,count_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('inventory_count_item_values', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_lines', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_lines', 'inventory_counts', 'tenant_id,count_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('inventory_count_lines', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_count_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_counts', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_counts', 'storage_locations', 'tenant_id,site_id,root_location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_counts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_counts', 'users', 'cancelled_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('inventory_counts', 'users', 'completed_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('inventory_counts', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('inventory_counts', 'users', 'opened_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('inventory_counts', 'users', 'posted_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('inventory_price_operations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_revaluations', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_revaluations', 'inventory_revaluations', 'tenant_id,reverses_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_revaluations', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_revaluations', 'purchase_invoices', 'tenant_id,purchase_invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_revaluations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_stocks', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_stocks', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_stocks', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'catalog_items', 'item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'inventory_transactions', 'reversal_of_transaction_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'parts_reservations', 'parts_reservation_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'stock_transfers', 'tenant_id,stock_transfer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_transactions', 'users', 'created_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('inventory_valuations', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_valuations', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('inventory_valuations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_brand_asset_references', 'document_brand_assets', 'tenant_id,legal_entity_id,asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_brand_asset_references', 'invoices', 'tenant_id,legal_entity_id,invoice_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_brand_asset_references', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_brand_asset_references', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_deliveries', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_deliveries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_delivery_lines', 'credit_notes', 'tenant_id,released_by_credit_note_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_delivery_lines', 'invoice_items', 'tenant_id,invoice_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_delivery_lines', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_delivery_lines', 'sales_delivery_lines', 'tenant_id,delivery_line_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_delivery_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_down_payments', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_down_payments', 'invoices', 'tenant_id,settled_invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_down_payments', 'sales_orders', 'tenant_id,sales_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_down_payments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_down_payments', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_down_payments', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_dunning_states', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_dunning_states', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_e_invoice_overrides', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('invoice_e_invoice_overrides', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_items', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_items', 'invoices', 'invoice_id', 'id', 'CASCADE', 'CASCADE'),
  ('invoice_items', 'revenue_groups', 'tenant_id,revenue_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_items', 'warranty_claims', 'tenant_id,warranty_claim_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_items', 'workshop_task_line_items', 'workshop_task_line_item_id', 'id', 'SET NULL', 'CASCADE'),
  ('invoice_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_write_offs', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_write_offs', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_write_offs', 'payments', 'tenant_id,payment_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_write_offs', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoice_write_offs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoice_write_offs', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('invoices', 'customers', 'customer_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoices', 'invoices', 'tenant_id,discount_source_invoice_id', 'tenant_id,id', 'NO ACTION', 'NO ACTION'),
  ('invoices', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoices', 'sales_orders', 'tenant_id,sales_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoices', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoices', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('invoices', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('invoices', 'vehicles', 'vehicle_id', 'id', 'SET NULL', 'CASCADE'),
  ('invoices', 'warranty_claims', 'tenant_id,warranty_claim_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('invoices', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('labor_categories', 'labor_categories', 'parent_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_categories', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_entries', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('labor_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_entries', 'workshop_tasks', 'tenant_id,workshop_task_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('labor_fitments', 'labor_operations', 'tenant_id,labor_operation_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('labor_fitments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_operations', 'brands', 'make_brand_id', 'id', 'SET NULL', 'CASCADE'),
  ('labor_operations', 'labor_categories', 'category_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_operations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_package_items', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('labor_package_items', 'labor_operations', 'tenant_id,labor_operation_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('labor_package_items', 'labor_package_versions', 'tenant_id,version_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('labor_package_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_package_versions', 'labor_packages', 'tenant_id,package_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('labor_package_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_packages', 'brands', 'tenant_id,make_brand_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('labor_packages', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_price_group_rates', 'labor_price_groups', 'tenant_id,labor_price_group_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('labor_price_group_rates', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_price_groups', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('labor_rate_changes', 'labor_categories', 'tenant_id,labor_category_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('labor_rate_changes', 'labor_operations', 'tenant_id,labor_operation_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('labor_rate_changes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('landing_demo_sign_in_grants', 'landing_demo_access_requests', 'access_request_id', 'id', 'RESTRICT', 'CASCADE'),
  ('landing_demo_sign_in_grants', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('leave_notices', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('leave_notices', 'leave_requests', 'tenant_id,leave_request_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('leave_notices', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('leave_requests', 'employees', 'tenant_id,employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('leave_requests', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legacy_document_lines', 'legacy_documents', 'tenant_id,legacy_document_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('legacy_document_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'customers', 'tenant_id,bill_to_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'import_jobs', 'tenant_id,import_job_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'migration_runs', 'tenant_id,migration_run_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'migration_runs', 'tenant_id,superseded_by_run_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legacy_documents', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legal_entities', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legal_entity_accounting_profiles', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('legal_entity_accounting_profiles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legal_entity_bank_accounts', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('legal_entity_bank_accounts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legal_entity_e_invoice_approvals', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('legal_entity_e_invoice_approvals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legal_entity_e_invoice_settings', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('legal_entity_e_invoice_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('legal_entity_finance_settings', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('legal_entity_finance_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_booking_drivers', 'loaner_bookings', 'tenant_id,booking_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('loaner_booking_drivers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_bookings', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('loaner_bookings', 'employees', 'tenant_id,licence_checked_by_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('loaner_bookings', 'loaner_vehicles', 'tenant_id,loaner_vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('loaner_bookings', 'sales_orders', 'tenant_id,fee_sales_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('loaner_bookings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_bookings', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('loaner_bookings', 'workshop_task_line_items', 'tenant_id,fee_line_item_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('loaner_charge_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_charges', 'loaner_bookings', 'tenant_id,booking_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('loaner_charges', 'sales_orders', 'tenant_id,fee_sales_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('loaner_charges', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_charges', 'workshop_task_line_items', 'tenant_id,fee_line_item_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('loaner_driver_records', 'loaner_bookings', 'tenant_id,loaner_booking_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('loaner_driver_records', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_protocol_signatures', 'loaner_bookings', 'tenant_id,booking_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('loaner_protocol_signatures', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_terms_versions', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('loaner_terms_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_vehicle_damages', 'loaner_bookings', 'tenant_id,booking_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('loaner_vehicle_damages', 'loaner_vehicles', 'tenant_id,loaner_vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('loaner_vehicle_damages', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_vehicles', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('loaner_vehicles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('loaner_vehicles', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('local_inventories', 'master_parts', 'master_part_id', 'id', 'CASCADE', 'CASCADE'),
  ('margin_rules', 'brands', 'brand_id', 'id', 'SET NULL', 'CASCADE'),
  ('margin_rules', 'revenue_groups', 'revenue_group_id', 'id', 'SET NULL', 'CASCADE'),
  ('margin_rules', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('mcp_write_command_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('migration_runs', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('migration_runs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('notification_outbox', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('notification_outbox', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('order_file_formats', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('part_cancellations', 'purchase_orders', 'tenant_id,purchase_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('part_cancellations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('part_fitments', 'master_parts', 'master_part_id', 'id', 'CASCADE', 'CASCADE'),
  ('parts_groups', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_price_groups', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_price_list_items', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('parts_price_list_items', 'parts_price_lists', 'tenant_id,price_list_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('parts_price_list_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_price_lists', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_price_rules', 'brands', 'tenant_id,brand_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('parts_price_rules', 'parts_groups', 'tenant_id,parts_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('parts_price_rules', 'parts_price_groups', 'tenant_id,group_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('parts_price_rules', 'parts_price_lists', 'tenant_id,price_list_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('parts_price_rules', 'revenue_groups', 'tenant_id,revenue_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('parts_price_rules', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_requisition_lines', 'parts_requisitions', 'requisition_id', 'id', 'CASCADE', 'CASCADE'),
  ('parts_requisition_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_requisitions', 'brands', 'vehicle_make_brand_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_requisitions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_reservations', 'parts_requisition_lines', 'tenant_id,requisition_line_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('parts_reservations', 'purchase_order_items', 'tenant_id,purchase_order_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('parts_reservations', 'storage_locations', 'location_id', 'id', 'SET NULL', 'CASCADE'),
  ('parts_reservations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('parts_reservations', 'workshop_task_line_items', 'workshop_task_line_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('payments', 'bank_export_batches', 'tenant_id,bank_export_batch_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'bank_export_batches', 'tenant_id,bank_reversal_batch_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'bank_transactions', 'tenant_id,bank_transaction_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'cash_movements', 'tenant_id,cash_movement_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'customer_advances', 'tenant_id,customer_advance_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('payments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('payments', 'users', 'recorded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('pickerl_contact_logs', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('pickerl_contact_logs', 'tenant_members', 'tenant_id,actor_member_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('pickerl_contact_logs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('pickerl_contact_logs', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('pickerl_hidden_vehicles', 'tenant_members', 'tenant_id,hidden_by_member_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('pickerl_hidden_vehicles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('pickerl_hidden_vehicles', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('platform_admins', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('privacy_declaration_template_versions', 'privacy_declaration_templates', 'tenant_id,template_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('privacy_declaration_template_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('privacy_declaration_template_versions', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('privacy_declaration_template_versions', 'users', 'published_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('privacy_declaration_templates', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('privacy_declaration_templates', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_holds', 'purchase_invoices', 'tenant_id,purchase_invoice_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_invoice_holds', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_holds', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoice_holds', 'users', 'released_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoice_lines', 'purchase_invoices', 'purchase_invoice_id', 'id', 'CASCADE', 'CASCADE'),
  ('purchase_invoice_lines', 'purchase_order_items', 'purchase_order_item_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoice_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_lines', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_payments', 'bank_transactions', 'tenant_id,bank_transaction_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_payments', 'purchase_invoices', 'tenant_id,purchase_invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_payments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_payments', 'users', 'cancelled_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoice_payments', 'users', 'recorded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoice_payments', 'vendor_credit_notes', 'tenant_id,vendor_credit_note_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoice_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoices', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoices', 'purchase_invoices', 'tenant_id,reverses_invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoices', 'supplier_e_invoice_receipts', 'tenant_id,supplier_e_invoice_receipt_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoices', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_invoices', 'users', 'cancelled_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoices', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoices', 'users', 'posted_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_invoices', 'vendors', 'vendor_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_files', 'purchase_orders', 'tenant_id,purchase_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_order_files', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_items', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_items', 'purchase_orders', 'purchase_order_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_items', 'sales_order_items', 'tenant_id,sales_order_item_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('purchase_order_items', 'sales_orders', 'tenant_id,sales_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('purchase_order_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_replacement_lines', 'purchase_order_items', 'tenant_id,new_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_order_replacement_lines', 'purchase_order_items', 'tenant_id,old_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_order_replacement_lines', 'purchase_order_replacements', 'tenant_id,replacement_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_order_replacement_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_replacements', 'purchase_orders', 'tenant_id,purchase_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_order_replacements', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_replacements', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_order_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_order_uploads', 'purchase_orders', 'tenant_id,purchase_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_order_uploads', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_orders', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_orders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_orders', 'vendors', 'vendor_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_receipt_lines', 'purchase_order_items', 'tenant_id,purchase_order_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_receipt_lines', 'purchase_receipts', 'tenant_id,receipt_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('purchase_receipt_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_receipts', 'purchase_orders', 'tenant_id,purchase_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('purchase_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('purchase_receipts', 'users', 'received_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('purchase_receipts', 'users', 'reversed_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('push_devices', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('push_devices', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('push_preferences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('push_preferences', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('push_role_defaults', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('putaway_lines', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('putaway_lines', 'purchase_order_items', 'tenant_id,purchase_order_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('putaway_lines', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('putaway_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('register_exports', 'cash_registers', 'tenant_id,site_id,register_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('register_exports', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('register_outages', 'cash_registers', 'tenant_id,site_id,register_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('register_outages', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('register_receipts', 'cash_registers', 'tenant_id,site_id,register_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('register_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('registration_document_intakes', 'customers', 'applied_customer_id', 'id', 'SET NULL', 'CASCADE'),
  ('registration_document_intakes', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('registration_document_intakes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('registration_document_intakes', 'users', 'captured_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('registration_document_intakes', 'vehicles', 'applied_vehicle_id', 'id', 'SET NULL', 'CASCADE'),
  ('registration_document_intakes', 'workshop_orders', 'applied_workshop_order_id', 'id', 'SET NULL', 'CASCADE'),
  ('registration_intake_byte_purges', 'registration_document_intakes', 'tenant_id,intake_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('registration_intake_byte_purges', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('repair_order_terms_versions', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('repair_order_terms_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('revenue_groups', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'customers', 'tenant_id,recipient_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'sales_orders', 'tenant_id,sales_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_deliveries', 'users', 'delivered_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_lines', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_lines', 'revenue_groups', 'tenant_id,revenue_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_lines', 'sales_deliveries', 'tenant_id,delivery_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_lines', 'sales_order_items', 'tenant_id,sales_order_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_returns', 'sales_delivery_lines', 'tenant_id,delivery_line_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_returns', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_returns', 'users', 'returned_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_stock_bookings', 'inventory_transactions', 'tenant_id,inventory_transaction_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_stock_bookings', 'sales_delivery_lines', 'tenant_id,delivery_line_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_stock_bookings', 'sales_delivery_returns', 'tenant_id,return_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_delivery_stock_bookings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_order_item_picks', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_order_item_picks', 'sales_order_items', 'tenant_id,sales_order_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('sales_order_item_picks', 'storage_locations', 'tenant_id,site_id,pick_location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_order_item_picks', 'storage_locations', 'tenant_id,site_id,source_location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_order_item_picks', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_order_item_picks', 'users', 'user_id', 'id', 'SET NULL', 'CASCADE'),
  ('sales_order_item_reservations', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_order_item_reservations', 'sales_order_items', 'tenant_id,sales_order_item_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('sales_order_item_reservations', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'CASCADE', 'CASCADE'),
  ('sales_order_item_reservations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_order_items', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_order_items', 'sales_order_items', 'tenant_id,linked_line_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('sales_order_items', 'sales_orders', 'sales_order_id', 'id', 'CASCADE', 'CASCADE'),
  ('sales_order_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_orders', 'customers', 'customer_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_orders', 'customers', 'tenant_id,bill_to_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_orders', 'sales_orders', 'tenant_id,follow_up_of_id', 'tenant_id,id', 'NO ACTION', 'NO ACTION'),
  ('sales_orders', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sales_orders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sales_orders', 'vehicles', 'vehicle_id', 'id', 'SET NULL', 'CASCADE'),
  ('saved_view_imports', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('saved_view_imports', 'users', 'user_id', 'id', 'CASCADE', 'CASCADE'),
  ('saved_views', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('saved_views', 'users', 'owner_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('scanner_installations', 'scanner_integrations', 'tenant_id,integration_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('scanner_installations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_integrations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_receipt_reversals', 'scanner_receipts', 'tenant_id,scanner_receipt_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('scanner_receipt_reversals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_receipts', 'purchase_order_items', 'tenant_id,purchase_order_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('scanner_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_receipts', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_request_logs', 'scanner_installations', 'tenant_id,scanner_installation_id', 'tenant_id,id', 'NO ACTION', 'CASCADE'),
  ('scanner_request_logs', 'scanner_integrations', 'tenant_id,integration_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('scanner_request_logs', 'scanner_user_links', 'tenant_id,user_link_id', 'tenant_id,id', 'NO ACTION', 'CASCADE'),
  ('scanner_request_logs', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'NO ACTION', 'CASCADE'),
  ('scanner_request_logs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_storage_mappings', 'scanner_installations', 'tenant_id,scanner_installation_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('scanner_storage_mappings', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('scanner_storage_mappings', 'storage_locations', 'tenant_id,site_id,receiving_bin_id', 'tenant_id,site_id,id', 'NO ACTION', 'CASCADE'),
  ('scanner_storage_mappings', 'storage_locations', 'tenant_id,site_id,warehouse_location_id', 'tenant_id,site_id,id', 'NO ACTION', 'CASCADE'),
  ('scanner_storage_mappings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_user_links', 'scanner_integrations', 'tenant_id,integration_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('scanner_user_links', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_user_links', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_writes', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('scanner_writes', 'scanner_installations', 'tenant_id,scanner_installation_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('scanner_writes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('scanner_writes', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('signature_request_events', 'signature_requests', 'tenant_id,signature_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_request_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('signature_request_events', 'users', 'actor_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('signature_requests', 'autosign_connections', 'tenant_id,connection_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'privacy_declaration_template_versions', 'tenant_id,privacy_template_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'signature_requests', 'tenant_id,replaces_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('signature_requests', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('signature_requests', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('site_memberships', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('site_memberships', 'tenant_members', 'tenant_id,user_id', 'tenant_id,user_id', 'CASCADE', 'CASCADE'),
  ('site_memberships', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('site_memberships', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('sites', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('sites', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('staff_tasks', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('staff_tasks', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('staff_tasks', 'tenant_members', 'tenant_id,assignee_member_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('staff_tasks', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('staff_tasks', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('standard_fee_dismissals', 'standard_fees', 'tenant_id,standard_fee_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('standard_fee_dismissals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('standard_fee_dismissals', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('standard_fees', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('standard_fees', 'revenue_groups', 'tenant_id,revenue_group_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('standard_fees', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfer_commands', 'stock_transfers', 'tenant_id,transfer_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('stock_transfer_commands', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfer_lines', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfer_lines', 'stock_transfers', 'tenant_id,transfer_id,from_site_id,to_site_id', 'tenant_id,id,from_site_id,to_site_id', 'CASCADE', 'CASCADE'),
  ('stock_transfer_lines', 'storage_locations', 'tenant_id,from_site_id,source_location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('stock_transfer_lines', 'storage_locations', 'tenant_id,to_site_id,dest_location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('stock_transfer_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfer_reservations', 'stock_transfers', 'tenant_id,transfer_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('stock_transfer_reservations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfers', 'sites', 'tenant_id,from_site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('stock_transfers', 'sites', 'tenant_id,to_site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('stock_transfers', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfers', 'users', 'approved_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('stock_transfers', 'users', 'received_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('stock_transfers', 'users', 'requested_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('stock_transfers', 'users', 'shipped_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('stock_transfers', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('storage_locations', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('storage_locations', 'storage_locations', 'tenant_id,site_id,parent_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('storage_locations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supervision_triage_acks', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('supplier_e_invoice_receipts', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('supplier_e_invoice_receipts', 'supplier_e_invoice_receipts', 'tenant_id,conflicting_receipt_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('supplier_e_invoice_receipts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_e_invoice_receipts', 'users', 'uploaded_by_user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_e_invoice_validations', 'supplier_e_invoice_receipts', 'tenant_id,receipt_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('supplier_e_invoice_validations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_return_credits', 'supplier_return_lines', 'tenant_id,return_line_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('supplier_return_credits', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_return_credits', 'vendor_credit_notes', 'tenant_id,vendor_credit_note_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('supplier_return_lines', 'supplier_returns', 'tenant_id,return_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('supplier_return_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_return_rules', 'brands', 'tenant_id,brand_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('supplier_return_rules', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_return_rules', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('supplier_return_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_returns', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('supplier_returns', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('tenant_api_keys', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tenant_api_keys', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('tenant_api_keys', 'users', 'revoked_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('tenant_inspection_catalogue_activations', 'inspection_catalogue_versions', 'tenant_id,catalogue_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('tenant_inspection_catalogue_activations', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('tenant_inspection_catalogue_activations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tenant_member_role_assignments', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('tenant_member_role_assignments', 'tenant_members', 'tenant_id,member_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('tenant_member_role_assignments', 'tenant_roles', 'tenant_id,role_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('tenant_member_role_assignments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tenant_members', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tenant_members', 'users', 'user_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tenant_roles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_measurements', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_measurements', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_measurements', 'tyre_set_events', 'tenant_id,tyre_set_id,tyre_set_event_id', 'tenant_id,tyre_set_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_measurements', 'tyre_sets', 'tenant_id,site_id,vehicle_id,tyre_set_id', 'tenant_id,site_id,vehicle_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_measurements', 'users', 'measured_by', 'id', 'SET NULL', 'RESTRICT'),
  ('tyre_measurements', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_measurements', 'workshop_check_ins', 'tenant_id,workshop_order_id,check_in_id', 'tenant_id,workshop_order_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_measurements', 'workshop_orders', 'tenant_id,site_id,vehicle_id,workshop_order_id', 'tenant_id,site_id,vehicle_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_disposals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_set_disposals', 'tyre_set_documents', 'tenant_id,consent_document_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_disposals', 'tyre_sets', 'tenant_id,tyre_set_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_documents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_set_documents', 'tyre_sets', 'tenant_id,tyre_set_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_events', 'employees', 'employee_id', 'id', 'SET NULL', 'CASCADE'),
  ('tyre_set_events', 'storage_locations', 'from_location_id', 'id', 'SET NULL', 'CASCADE'),
  ('tyre_set_events', 'storage_locations', 'to_location_id', 'id', 'SET NULL', 'CASCADE'),
  ('tyre_set_events', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_set_events', 'tyre_sets', 'tenant_id,tyre_set_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('tyre_set_events', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('tyre_set_outbound_assignments', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_outbound_assignments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_set_outbound_assignments', 'tyre_sets', 'tenant_id,site_id,vehicle_id,tyre_set_id', 'tenant_id,site_id,vehicle_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_outbound_assignments', 'workshop_orders', 'tenant_id,site_id,vehicle_id,workshop_order_id', 'tenant_id,site_id,vehicle_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_preparations', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_preparations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_set_preparations', 'tyre_sets', 'tenant_id,tyre_set_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_preparations', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_set_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_sets', 'customers', 'customer_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_sets', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('tyre_sets', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'SET NULL', 'CASCADE'),
  ('tyre_sets', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_sets', 'vehicles', 'vehicle_id', 'id', 'SET NULL', 'CASCADE'),
  ('tyre_sets', 'workshop_task_line_items', 'tenant_id,storage_fee_line_item_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('tyre_storage_media', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_storage_media', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_storage_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_wheel_readings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('tyre_wheel_readings', 'tyre_measurements', 'tenant_id,measurement_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_wheel_readings', 'tyre_storage_media', 'tenant_id,storage_media_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('tyre_wheel_readings', 'workshop_media', 'tenant_id,media_id', 'tenant_id,id', 'RESTRICT', 'RESTRICT'),
  ('users', 'sites', 'active_tenant_id,active_site_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('users', 'tenants', 'active_tenant_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_arrival_checks', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_arrival_checks', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_arrival_checks', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_arrival_checks', 'vendors', 'tenant_id,carrier_vendor_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_arrival_checks', 'workshop_orders', 'tenant_id,repair_workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_arrival_damages', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_arrival_damages', 'vehicle_arrival_checks', 'tenant_id,check_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_deposits', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_deposits', 'invoices', 'tenant_id,invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_deposits', 'payments', 'tenant_id,payment_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_deposits', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_deposits', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_deposits', 'users', 'received_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_deposits', 'users', 'resolved_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_deposits', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_documents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_documents', 'users', 'deleted_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_documents', 'users', 'uploaded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_documents', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_documents', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_equipment_free_text_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_equipment_free_text_items', 'vehicle_purchases', 'tenant_id,stock_purchase_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_equipment_free_text_items', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_equipment_options', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_equipment_selections', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_equipment_selections', 'vehicle_equipment_options', 'tenant_id,option_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_equipment_selections', 'vehicle_purchases', 'tenant_id,stock_purchase_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_equipment_selections', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_inspection_records', 'external_inspection_results', 'tenant_id,external_inspection_result_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_inspection_records', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_inspection_records', 'vehicles', 'vehicle_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_ledger_entries', 'purchase_invoices', 'tenant_id,purchase_invoice_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_ledger_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_ledger_entries', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_ledger_entries', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_ledger_entries', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_ledger_entries', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_listing_channel_dms_syncs', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_listing_channel_dms_syncs', 'vehicle_listing_channels', 'tenant_id,channel_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_listing_channels', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_listing_channels', 'vehicle_listings', 'tenant_id,listing_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_listing_photos', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_listing_photos', 'vehicle_listings', 'tenant_id,listing_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_listing_photos', 'vehicle_media', 'tenant_id,media_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_listing_push_settings', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('vehicle_listings', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_listings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_listings', 'vehicle_purchases', 'tenant_id,stock_purchase_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_listings', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_make_aliases', 'brands', 'brand_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_make_aliases', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_media', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_media', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_media', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_media', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_mileage_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_mileage_entries', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_notices', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_notices', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_notices', 'workshop_orders', 'tenant_id,resolved_workshop_order_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_nova_entries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_nova_entries', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_nova_entries', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_nova_entries', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_nova_entries', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_customer_changes', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_customer_changes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_customer_changes', 'vehicle_orders', 'tenant_id,vehicle_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_date_changes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_date_changes', 'vehicle_orders', 'tenant_id,vehicle_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_documents', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_documents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_documents', 'vehicle_orders', 'tenant_id,vehicle_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_options', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_order_options', 'vehicle_orders', 'tenant_id,vehicle_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_orders', 'brands', 'tenant_id,make_brand_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_orders', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_orders', 'employees', 'tenant_id,seller_employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_orders', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_orders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_orders', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_parties', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_parties', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_parties', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_bills', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_bills', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_bills', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_contract_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_contract_versions', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_purchase_loan_amounts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_loan_amounts', 'vehicle_purchase_loans', 'tenant_id,loan_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_purchase_loans', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_loans', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_purchase_payments', 'payments', 'tenant_id,invoice_payment_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_payments', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchase_payments', 'users', 'cancelled_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_purchase_payments', 'users', 'recorded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vehicle_purchase_payments', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchases', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_purchases', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchases', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_purchases', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_purchases', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_sale_financings', 'customers', 'tenant_id,driver_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sale_financings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sale_financings', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_sale_lines', 'catalog_items', 'tenant_id,catalog_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sale_lines', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sale_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sale_lines', 'vehicle_sale_lines', 'tenant_id,discount_target_line_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_sale_lines', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_sale_lines', 'workshop_task_line_items', 'tenant_id,workshop_task_line_item_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicle_sales', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sales', 'employees', 'tenant_id,seller_employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sales', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sales', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sales', 'vehicle_purchases', 'tenant_id,trade_in_purchase_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_sales', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_test_drives', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_test_drives', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_test_drives', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_test_drives', 'vehicles', 'tenant_id,vehicle_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_trade_in_revaluations', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_trade_in_revaluations', 'vehicle_purchases', 'tenant_id,vehicle_purchase_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_trade_in_revaluations', 'vehicle_sales', 'tenant_id,vehicle_sale_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_transport_claims', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_transport_claims', 'vehicle_arrival_checks', 'tenant_id,check_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vehicle_transport_claims', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_valuation_snapshots', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicle_valuation_snapshots', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicle_valuation_snapshots', 'vehicles', 'vehicle_id', 'id', 'CASCADE', 'CASCADE'),
  ('vehicles', 'brands', 'tenant_id,make_brand_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicles', 'customers', 'tenant_id,customer_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicles', 'customers', 'tenant_id,reserved_for_customer_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('vehicles', 'storage_locations', 'tenant_id,location_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicles', 'storage_locations', 'tenant_id,site_id,location_id', 'tenant_id,site_id,id', 'RESTRICT', 'CASCADE'),
  ('vehicles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vehicles', 'users', 'reserved_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vendor_articles', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vendor_articles', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vendor_articles', 'vendors', 'vendor_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vendor_bank_confirmations', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vendor_credit_notes', 'bank_transactions', 'tenant_id,refunded_bank_transaction_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vendor_credit_notes', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vendor_credit_notes', 'purchase_invoices', 'tenant_id,purchase_invoice_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vendor_credit_notes', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vendor_credit_notes', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('vendor_credit_notes', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vendor_order_settings', 'brands', 'tenant_id,brand_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vendor_order_settings', 'order_file_formats', 'tenant_id,format_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('vendor_order_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('vendor_order_settings', 'vendors', 'tenant_id,vendor_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('vendors', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('voice_note_rate_limits', 'employees', 'tenant_id,mechanic_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('voice_note_rate_limits', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('voice_translation_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_approval_requests', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_approval_requests', 'warranty_approval_requests', 'tenant_id,previous_request_id', 'tenant_id,id', 'NO ACTION', 'CASCADE'),
  ('warranty_approval_requests', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('warranty_brand_settings', 'brands', 'tenant_id,brand_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('warranty_brand_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_claim_documents', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_claim_documents', 'users', 'uploaded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('warranty_claim_documents', 'warranty_claims', 'tenant_id,warranty_claim_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('warranty_claim_lines', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_claim_lines', 'warranty_claims', 'tenant_id,warranty_claim_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('warranty_claim_lines', 'workshop_task_line_items', 'workshop_task_line_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_claims', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('warranty_claims', 'warranty_approval_requests', 'tenant_id,approval_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('warranty_claims', 'warranty_claims', 'tenant_id,refiled_from_claim_id', 'tenant_id,id', 'NO ACTION', 'CASCADE'),
  ('warranty_claims', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('webhook_deliveries', 'domain_events', 'tenant_id,domain_event_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('webhook_deliveries', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('webhook_deliveries', 'webhook_endpoints', 'tenant_id,endpoint_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('webhook_endpoints', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('webhook_endpoints', 'users', 'created_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('webhook_endpoints', 'users', 'revoked_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_altcha_challenges', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_appointment_types', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_booking_request_idempotency', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_booking_request_idempotency', 'workshop_booking_requests', 'tenant_id,booking_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_booking_requests', 'bays', 'tenant_id,bay_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_booking_requests', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_booking_requests', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_booking_requests', 'users', 'decided_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_booking_requests', 'workshop_appointment_types', 'tenant_id,appointment_type_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_check_in_addenda', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_check_in_addenda', 'workshop_check_ins', 'tenant_id,check_in_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_check_ins', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_check_ins', 'workshop_inspections', 'tenant_id,inspection_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_check_ins', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_command_presets', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('workshop_command_sessions', 'tenants', 'tenant_id', 'id', 'CASCADE', 'CASCADE'),
  ('workshop_estimate_approval_tokens', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_approval_tokens', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_approvals', 'signature_requests', 'tenant_id,signature_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_approvals', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_approvals', 'users', 'recorded_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_estimate_approvals', 'users', 'revoked_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_estimate_approvals', 'workshop_estimate_approval_tokens', 'tenant_id,approval_token_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_approvals', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_brand_asset_references', 'document_brand_assets', 'tenant_id,legal_entity_id,asset_id', 'tenant_id,legal_entity_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_brand_asset_references', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_brand_asset_references', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_brand_asset_references', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_overruns', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_overruns', 'users', 'notified_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_estimate_overruns', 'workshop_estimate_versions', 'tenant_id,workshop_estimate_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_sequences', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_versions', 'legal_entities', 'tenant_id,legal_entity_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_versions', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimate_versions', 'users', 'sent_by_user_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_estimate_versions', 'workshop_estimates', 'tenant_id,estimate_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimates', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimates', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_estimates', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_holidays', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_holidays', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_inspection_items', 'inspection_template_items', 'tenant_id,inspection_template_item_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_inspection_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_inspection_items', 'workshop_inspections', 'tenant_id,workshop_inspection_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_inspections', 'inspection_templates', 'tenant_id,inspection_template_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_inspections', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_inspections', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_inspections', 'workshop_tasks', 'tenant_id,workshop_task_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('workshop_kpi_targets', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_kpi_targets', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_media', 'employees', 'tenant_id,uploaded_by_employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_media', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_media', 'workshop_check_ins', 'tenant_id,check_in_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_media', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_media', 'workshop_tasks', 'tenant_id,workshop_task_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('workshop_online_booking_settings', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_online_booking_settings', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_opening_hours', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_opening_hours', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_order_visits', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_order_visits', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_orders', 'bays', 'bay_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_orders', 'customers', 'customer_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'customers', 'tenant_id,approver_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'customers', 'tenant_id,bill_to_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'employees', 'mechanic_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_orders', 'employees', 'tenant_id,service_advisor_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'sites', 'tenant_id,site_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'storage_locations', 'staging_location_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_orders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'vehicles', 'vehicle_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_orders', 'workshop_booking_requests', 'tenant_id,online_booking_request_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_repair_orders', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_repair_orders', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_safety_defects', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_safety_defects', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_task_line_items', 'catalog_items', 'catalog_item_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_task_line_items', 'labor_categories', 'labor_category_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_task_line_items', 'labor_operations', 'labor_operation_id', 'id', 'SET NULL', 'CASCADE'),
  ('workshop_task_line_items', 'labor_package_versions', 'tenant_id,package_version_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_task_line_items', 'standard_fees', 'tenant_id,standard_fee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_task_line_items', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_task_line_items', 'workshop_task_line_items', 'tenant_id,linked_line_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_task_line_items', 'workshop_tasks', 'tenant_id,workshop_task_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_tasks', 'bays', 'tenant_id,bay_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_tasks', 'customers', 'tenant_id,payer_customer_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_tasks', 'employees', 'tenant_id,mechanic_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_tasks', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_tasks', 'warranty_claims', 'tenant_id,warranty_claim_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_tasks', 'workshop_orders', 'tenant_id,workshop_order_id', 'tenant_id,id', 'CASCADE', 'CASCADE'),
  ('workshop_voice_note_drafts', 'employees', 'tenant_id,accepted_by_employee_id', 'tenant_id,id', 'SET NULL', 'CASCADE'),
  ('workshop_voice_note_drafts', 'employees', 'tenant_id,mechanic_employee_id', 'tenant_id,id', 'RESTRICT', 'CASCADE'),
  ('workshop_voice_note_drafts', 'tenants', 'tenant_id', 'id', 'RESTRICT', 'CASCADE'),
  ('workshop_voice_note_drafts', 'workshop_tasks', 'tenant_id,workshop_task_id', 'tenant_id,id', 'CASCADE', 'CASCADE');

CREATE TEMP TABLE tenant_restore_live_foreign_keys (
  child_table text NOT NULL,
  parent_table text NOT NULL,
  child_columns text NOT NULL,
  parent_columns text NOT NULL,
  on_delete text NOT NULL,
  on_update text NOT NULL,
  PRIMARY KEY (
    child_table,
    parent_table,
    child_columns,
    parent_columns
  )
) ON COMMIT DROP;

INSERT INTO tenant_restore_live_foreign_keys (
  child_table,
  parent_table,
  child_columns,
  parent_columns,
  on_delete,
  on_update
)
SELECT
  child.relname,
  parent.relname,
  string_agg(child_column.attname, ',' ORDER BY child_key.ordinality),
  string_agg(parent_column.attname, ',' ORDER BY parent_key.ordinality),
  CASE constraint_row.confdeltype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
  END,
  CASE constraint_row.confupdtype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
  END
FROM pg_constraint constraint_row
JOIN pg_class child ON child.oid = constraint_row.conrelid
JOIN pg_namespace child_schema ON child_schema.oid = child.relnamespace
JOIN pg_class parent ON parent.oid = constraint_row.confrelid
JOIN pg_namespace parent_schema ON parent_schema.oid = parent.relnamespace
CROSS JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY AS child_key(attnum, ordinality)
CROSS JOIN LATERAL unnest(constraint_row.confkey) WITH ORDINALITY AS parent_key(attnum, ordinality)
JOIN pg_attribute child_column
  ON child_column.attrelid = child.oid
 AND child_column.attnum = child_key.attnum
JOIN pg_attribute parent_column
  ON parent_column.attrelid = parent.oid
 AND parent_column.attnum = parent_key.attnum
WHERE constraint_row.contype = 'f'
  AND child_schema.nspname = 'public'
  AND parent_schema.nspname = 'public'
  AND child_key.ordinality = parent_key.ordinality
GROUP BY
  constraint_row.oid,
  child.relname,
  parent.relname,
  constraint_row.confdeltype,
  constraint_row.confupdtype;

DO $$
DECLARE
  unexpected text;
BEGIN
  SELECT string_agg(table_name, ', ' ORDER BY table_name)
  INTO unexpected
  FROM (
    SELECT table_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_name = 'tenant_id'
      AND table_name <> 'tenants'
    EXCEPT
    SELECT table_name FROM tenant_restore_expected_tables
  ) missing_from_manifest;

  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'tenant_id tables missing from restore manifest: %', unexpected;
  END IF;

  SELECT string_agg(table_name, ', ' ORDER BY table_name)
  INTO unexpected
  FROM (
    SELECT table_name
    FROM tenant_restore_expected_tables expected
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.tables live
      WHERE live.table_schema = 'public'
        AND live.table_name = expected.table_name
    )
  ) missing_from_database;

  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'restore manifest tables missing from database: %', unexpected;
  END IF;

  SELECT string_agg(child_table, ', ' ORDER BY child_table)
  INTO unexpected
  FROM (
    SELECT DISTINCT tc.table_name AS child_table
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_schema = tc.constraint_schema
     AND ccu.constraint_name = tc.constraint_name
  WHERE tc.constraint_schema = 'public'
      AND tc.table_schema = 'public'
      AND tc.constraint_type = 'FOREIGN KEY'
      AND ccu.table_schema = 'public'
      AND ccu.table_name IN (
        SELECT table_name FROM tenant_restore_expected_tables
      )
      AND tc.table_name NOT IN (
        SELECT table_name FROM tenant_restore_expected_tables
      )
      AND tc.table_name NOT IN (
        SELECT table_name FROM tenant_restore_allowed_global_tables
      )
  ) dependent_table_drift;

  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'tenant-dependent tables missing from restore manifest: %', unexpected;
  END IF;

  SELECT string_agg(
    format(
      '%s(%s)->%s(%s) %s/%s',
      child_table,
      child_columns,
      parent_table,
      parent_columns,
      on_delete,
      on_update
    ),
    '; ' ORDER BY child_table, parent_table, child_columns
  )
  INTO unexpected
  FROM (
    SELECT * FROM tenant_restore_expected_foreign_keys
    EXCEPT
    SELECT * FROM tenant_restore_live_foreign_keys
    UNION
    SELECT * FROM tenant_restore_live_foreign_keys
    EXCEPT
    SELECT * FROM tenant_restore_expected_foreign_keys
  ) foreign_key_drift;

  IF unexpected IS NOT NULL THEN
    RAISE EXCEPTION 'foreign-key signatures differ from restore manifest: %', unexpected;
  END IF;
END
$$;

COMMIT;

BEGIN;

SELECT set_config('acp.allow_purge', 'on', true);

UPDATE public."users"
SET "active_tenant_id" = NULL
WHERE "active_tenant_id" = current_setting('app.target_tenant_id');

UPDATE public."fiscal_receipts"
SET "original_fiscal_receipt_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."cash_movements"
SET "corrects_movement_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."document_brand_assets"
SET "source_asset_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."catalog_items"
SET "superseded_by_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."storage_locations"
SET "parent_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."inventory_transactions"
SET "reversal_of_transaction_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."inventory_revaluations"
SET "reverses_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."agent_action_logs"
SET "reverted_by_log_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."customers"
SET "default_bill_to_customer_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."vehicle_sale_lines"
SET "discount_target_line_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."inspector_evidence_revisions"
SET "predecessor_revision_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."sales_orders"
SET "follow_up_of_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."sales_order_items"
SET "linked_line_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."invoices"
SET "discount_source_invoice_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."purchase_invoices"
SET "reverses_invoice_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."attendance_events"
SET "corrects_event_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."workshop_task_line_items"
SET "linked_line_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."labor_categories"
SET "parent_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."warranty_claims"
SET "refiled_from_claim_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."warranty_approval_requests"
SET "previous_request_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."signature_requests"
SET "replaces_request_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');
UPDATE public."supplier_e_invoice_receipts"
SET "conflicting_receipt_id" = NULL
WHERE "tenant_id" = current_setting('app.target_tenant_id');

DELETE FROM public."tyre_wheel_readings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_set_disposals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_measurements"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_delivery_stock_bookings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_artifacts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_media"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_check_in_addenda"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_set_preparations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_set_outbound_assignments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_set_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_set_documents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_vehicle_damages"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_protocol_signatures"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_driver_records"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_charges"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_booking_drivers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_delivery_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_transactions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_validations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_stages"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_dispatches"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."credit_note_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_inspection_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_check_ins"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."warranty_claim_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_sale_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_purchase_payments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_deposits"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_sets"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_reservations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_bookings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_write_offs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_finding_references"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."fiscal_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_documents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."credit_note_requests"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_movement_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_voice_note_drafts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_task_line_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_inspections"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_estimate_approvals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."signature_request_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_receipt_reversals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."payments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_e_invoice_overrides"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_dunning_states"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_down_payments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_deliveries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_brand_asset_references"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dunning_notice_positions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_privacy_notice_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_consents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."credit_notes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_tasks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_estimate_overruns"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_estimate_brand_asset_references"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_estimate_approval_tokens"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."warranty_claim_documents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_listing_channel_dms_syncs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."staff_tasks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."signature_requests"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_delivery_returns"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."putaway_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_receipt_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_order_replacement_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_invoice_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoices"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_measurements"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."follow_up_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_estimate_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."warranty_claims"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_transport_claims"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_trade_in_revaluations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_sale_financings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_purchase_loan_amounts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_purchase_bills"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_nova_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_listing_photos"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_listing_channels"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_ledger_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_inspection_records"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_arrival_damages"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."stock_transfer_reservations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."stock_transfer_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."stock_transfer_commands"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_order_item_reservations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_order_item_picks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_delivery_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."registration_intake_byte_purges"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_order_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_measurement_imports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_safety_defects"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_repair_orders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_order_visits"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_estimates"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."warranty_approval_requests"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_sales"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_purchase_loans"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_purchase_contract_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_notices"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_listings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_equipment_selections"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_equipment_free_text_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_documents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_arrival_checks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."stock_transfers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."standard_fee_dismissals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_order_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_deliveries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."registration_document_intakes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."notification_outbox"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legacy_document_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_count_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_measurement_identities"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_exchange_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."external_inspection_results"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_safe_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_receipt_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_movement_tenders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_orders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_booking_request_idempotency"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_valuation_snapshots"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_test_drives"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_purchases"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_parties"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_mileage_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_media"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_return_credits"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_orders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_invoice_payments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."pickerl_hidden_vehicles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."pickerl_contact_logs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_vehicles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legacy_documents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_count_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_count_item_values"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_report_identities"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_exchange_imports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_movements"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_booking_requests"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."webhook_deliveries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vendor_credit_notes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_order_options"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_order_documents"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_order_date_changes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_order_customer_changes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_storage_mappings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."register_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."register_outages"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."register_exports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_order_uploads"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_order_replacements"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_order_files"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_invoice_holds"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."part_cancellations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_package_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_stocks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_revaluations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_counts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_device_evidence"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."import_job_rows"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."external_id_mappings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_work_schedule_days"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."domain_event_consumer_deliveries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."document_brand_profiles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_advances"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_price_histories"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_item_default_locations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_register_users"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_closings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_approvals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."bank_legacy_filings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_opening_hours"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_online_booking_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_kpi_targets"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_holidays"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vendor_articles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_orders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_storage_media"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tenant_member_role_assignments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tenant_inspection_catalogue_activations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_return_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_e_invoice_validations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."storage_locations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."site_memberships"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_writes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_request_logs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_orders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_invoices"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."privacy_declaration_template_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_requisition_lines"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_price_list_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."leave_notices"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_rate_changes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_package_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_fitments"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_valuations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspector_evidence_revisions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_support_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_source_connections"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_device_sources"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_catalogue_imports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."import_jobs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."german_tse_units"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."fiscal_registers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_work_schedules"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_recipient_requirements"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dunning_notices"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."domain_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."document_brand_extractions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_notes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_merges"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_dunning_blocks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_contact_points"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_consent_unsubscribe_tokens"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_communication_states"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customer_collection_contacts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cost_bearer_payers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_item_stock_levels"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_item_site_history"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_item_monthly_history"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_registers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."bays"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."bank_transactions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."attendance_correction_requests"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."warranty_brand_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."voice_note_rate_limits"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vendor_order_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vendor_bank_confirmations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_make_aliases"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_returns"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_return_rules"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_e_invoice_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."standard_fees"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sites"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_user_links"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_installations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."repair_order_terms_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."privacy_declaration_templates"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_requisitions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_price_rules"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."migration_runs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."margin_rules"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_terms_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legal_entity_finance_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legal_entity_e_invoice_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legal_entity_e_invoice_approvals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legal_entity_bank_accounts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legal_entity_accounting_profiles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."leave_requests"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_price_group_rates"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_packages"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_operations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_template_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_catalogue_entries"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."fiscal_provider_accounts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_productivity"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_leave_reminders"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_leave_forfeitures"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_leave_carryovers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employee_leave_balances"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_release_evidence"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."e_invoice_channel_approvals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."document_brand_assets"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."customers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_provider_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_oem_concern_makes"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_items"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."cash_limits"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."bank_statement_imports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."bank_ignore_rules"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."bank_export_batches"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."autosign_connections"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."attendance_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."accounting_manual_bookings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."accounting_exports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."_VendorBrands" AS child
WHERE EXISTS (SELECT 1 FROM public."brands" AS parent_0 WHERE parent_0."id" = child."A" AND parent_0."tenant_id" = current_setting('app.target_tenant_id'))
  AND EXISTS (SELECT 1 FROM public."vendors" AS parent_1 WHERE parent_1."id" = child."B" AND parent_1."tenant_id" = current_setting('app.target_tenant_id'));
DELETE FROM public."workshop_estimate_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_command_sessions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_command_presets"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_appointment_types"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."workshop_altcha_challenges"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."webhook_endpoints"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."voice_translation_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vendors"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_listing_push_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."vehicle_equipment_options"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_storage_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tyre_set_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tenant_roles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tenant_members"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."tenant_api_keys"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supplier_return_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."supervision_triage_acks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."scanner_integrations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."saved_views"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."saved_view_imports"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."sales_delivery_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."revenue_groups"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."push_role_defaults"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."push_preferences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."push_devices"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_order_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."purchase_invoice_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_price_lists"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_price_groups"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."parts_groups"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."order_file_formats"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."mcp_write_command_receipts"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."loaner_charge_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."legal_entities"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_price_groups"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."labor_categories"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."invoice_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_price_operations"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inventory_count_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_templates"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."inspection_catalogue_versions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."import_sources"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."import_mapping_profiles"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."http_idempotency_keys"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."german_register_archives"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."finance_settings"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."ended_session_lineages"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."employees"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dunning_notice_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dunning_levels"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dunning_approvals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."domain_event_consumer_progress"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."document_brand_quota_locks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."document_brand_quota_events"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."decision_shadow_logs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dashboard_widgets"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dashboard_widget_defaults_offers"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."dashboard_hidden_cards"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."custom_field_definitions"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."credit_note_sequences"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."catalog_oem_concerns"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."brands"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."audit_logs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."audit_integrity_checks"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."agent_proposals"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."agent_policy_rules"
WHERE "tenant_id" = current_setting('app.target_tenant_id');
DELETE FROM public."agent_action_logs"
WHERE "tenant_id" = current_setting('app.target_tenant_id');

\if :{?tenant_restore_in_transaction}
\else
COMMIT;
\endif
