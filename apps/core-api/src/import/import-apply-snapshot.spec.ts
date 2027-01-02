import {
  ImportJobStatus,
  ImportRowAction,
  VehiclePartyRole,
} from '@prisma/client';
import { REVEAL_CUSTOMER_PHONES } from '../customer/customer-phones.js';
import {
  applyCustomerImportRow,
  CustomerApplyContext,
} from './customer-import.apply.js';
import {
  applyVehicleImportRow,
  VehicleApplyContext,
} from './vehicle-import-apply.row.js';
import {
  applyLaborOperationImportRow,
  LaborApplyContext,
} from './labor-operation-import.apply.js';
import {
  applyVehiclePartyImportRow,
  PartyApplyContext,
} from './vehicle-party-import.apply.js';
import {
  applyVehicleDueDateImportRow,
  DueDateApplyContext,
} from './vehicle-due-date-import.apply.js';
import { DUE_DATE_KIND } from './vehicle-due-date-import.logic.js';
import type { ImportApplyJob } from './import-type-handler.js';

describe('Import Apply Snapshot & Entity Tracking (AUT-813)', () => {
  const dummyAudit = {
    writeEntityAudit: jest.fn().mockResolvedValue(undefined),
    writeImportJobAudit: jest.fn().mockResolvedValue(undefined),
    writeImportJobUndoAudit: jest.fn().mockResolvedValue(undefined),
  } as any;

  const baseJob: ImportApplyJob = {
    id: 'job-1',
    source_system: 'test_dms',
    options_json: {},
    totals_json: { rows: 1, create: 0, update: 0, skip: 0, error: 0 },
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Customer apply', () => {
    it('sets entity_id on import_job_rows when creating a customer', async () => {
      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          create: jest.fn().mockResolvedValue({ id: 'cust-123' }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: CustomerApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyCustomerImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'EXT-1',
        normalized_json: {
          type: 'PRIVATE',
          first_name: 'Max',
          last_name: 'Muster',
          email: 'max@example.com',
        },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 1,
          },
        },
        data: { entity_id: 'cust-123' },
      });
    });

    it('sets before_snapshot_json on import_job_rows when updating a customer', async () => {
      const existingCustomer = {
        id: 'cust-123',
        tenant_id: 'tenant-1',
        type: 'PRIVATE',
        company_name: null,
        first_name: 'OldFirst',
        last_name: 'OldLast',
        email: 'old@example.com',
        phone: '+43123456',
        phone_kind: 'MOBILE',
        phone_note: null,
        further_phones: [{ phone: '0316 555', kind: 'WORK', note: null }],
        further_phone_digits: ' 0316555 ',
        vat_id: null,
        address_street: 'Str 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        contact_email_ok: true,
      };

      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest.fn().mockResolvedValue(existingCustomer),
          update: jest
            .fn()
            .mockResolvedValue({ ...existingCustomer, first_name: 'NewFirst' }),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
        externalIdMapping: {
          upsert: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: CustomerApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyCustomerImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'cust-123',
        external_id: 'EXT-1',
        normalized_json: {
          first_name: 'NewFirst',
        },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 2,
          },
        },
        data: {
          before_snapshot_json: expect.objectContaining({
            first_name: 'OldFirst',
            last_name: 'OldLast',
            email: 'old@example.com',
            contact_email_ok: true,
            phone: '+43123456',
            phone_kind: 'MOBILE',
            phone_note: null,
            further_phones: [{ phone: '0316 555', kind: 'WORK', note: null }],
            further_phone_digits: ' 0316555 ',
          }),
        },
      });
    });

    it('locks the customer, adds a new number to the stored list and reveals the columns for the audit', async () => {
      const stored = {
        id: 'cust-123',
        type: 'PRIVATE',
        first_name: 'Max',
        last_name: 'Muster',
        email: null,
        phone: '0664 1',
        phone_kind: null,
        phone_note: 'ab 17 Uhr',
        further_phones: [],
        further_phone_digits: null,
      };
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        customer: {
          findFirst: jest.fn().mockResolvedValue(stored),
          update: jest.fn().mockResolvedValue(stored),
        },
        externalIdMapping: {
          upsert: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: { update: jest.fn().mockResolvedValue({}) },
      } as any;

      await applyCustomerImportRow(
        tx,
        {
          tenantId: 'tenant-1',
          job: baseJob,
          actorUserId: 'user-1',
          audit: dummyAudit,
        },
        {
          row_no: 1,
          action: ImportRowAction.UPDATE,
          entity_id: 'cust-123',
          external_id: 'EXT-1',
          normalized_json: { phone_work: '0316 555' },
        },
      );

      expect(tx.customer.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ omit: REVEAL_CUSTOMER_PHONES }),
      );
      expect(tx.customer.update).toHaveBeenCalledWith({
        where: { id: 'cust-123' },
        data: {
          phone: '0664 1',
          phone_digits: '06641',
          phone_kind: null,
          phone_note: 'ab 17 Uhr',
          further_phones: [{ phone: '0316 555', kind: 'WORK', note: null }],
          further_phone_digits: ' 0316555 ',
        },
        omit: REVEAL_CUSTOMER_PHONES,
      });
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.customer.findFirst.mock.invocationCallOrder[0],
      );
    });

    it('includes custom_fields in writeEntityAudit on CREATE and UPDATE', async () => {
      const existingCustomer = {
        id: 'cust-123',
        tenant_id: 'tenant-1',
        type: 'PRIVATE',
        company_name: null,
        first_name: 'Max',
        last_name: 'Muster',
        email: 'max@example.com',
        phone: null,
        vat_id: null,
        address_street: null,
        address_zip: null,
        address_city: null,
        address_country: 'AT',
        contact_email_ok: true,
        custom_fields: { tier: 'Silver' },
        further_phones: [],
      };

      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          create: jest.fn().mockResolvedValue({
            ...existingCustomer,
            custom_fields: { tier: 'Gold' },
          }),
          findFirst: jest.fn().mockResolvedValue(existingCustomer),
          update: jest.fn().mockResolvedValue({
            ...existingCustomer,
            custom_fields: { tier: 'Platinum' },
          }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
          upsert: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: CustomerApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyCustomerImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'EXT-1',
        normalized_json: {
          type: 'PRIVATE',
          first_name: 'Max',
          last_name: 'Muster',
          custom_fields: { tier: 'Gold' },
        },
      });

      expect(dummyAudit.writeEntityAudit).toHaveBeenCalledWith(
        tx,
        'tenant-1',
        'user-1',
        'job-1',
        'Customer',
        'cust-123',
        'CREATE',
        null,
        expect.objectContaining({
          custom_fields: { tier: 'Gold' },
        }),
      );

      await applyCustomerImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'cust-123',
        external_id: 'EXT-1',
        normalized_json: {
          custom_fields: { tier: 'Platinum' },
        },
      });

      expect(dummyAudit.writeEntityAudit).toHaveBeenCalledWith(
        tx,
        'tenant-1',
        'user-1',
        'job-1',
        'Customer',
        'cust-123',
        'UPDATE',
        expect.objectContaining({
          custom_fields: { tier: 'Silver' },
        }),
        expect.objectContaining({
          custom_fields: { tier: 'Platinum' },
        }),
      );
    });
  });

  describe('Vehicle apply', () => {
    it('sets entity_id on CREATE and before_snapshot_json on UPDATE', async () => {
      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        brand: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicleMakeAlias: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicle: {
          create: jest.fn().mockResolvedValue({ id: 'veh-123' }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'veh-123',
            tenant_id: 'tenant-1',
            make: 'VW',
            model: 'Golf',
            year: 2020,
            vin: 'WVWZZZ123',
            plate: 'W-123AB',
            mileage: 50000,
            color: 'blue',
            key_number: null,
            customer_id: null,
            first_registration_date: new Date('2020-05-15T00:00:00.000Z'),
          }),
          update: jest.fn().mockResolvedValue({ id: 'veh-123' }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
          upsert: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: VehicleApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyVehicleImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'V-EXT-1',
        normalized_json: { make: 'VW', model: 'Golf', year: 2020 },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 1,
          },
        },
        data: { entity_id: 'veh-123' },
      });

      await applyVehicleImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'veh-123',
        external_id: 'V-EXT-1',
        normalized_json: { mileage: 60000 },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 2,
          },
        },
        data: {
          before_snapshot_json: expect.objectContaining({
            make: 'VW',
            model: 'Golf',
            mileage: 50000,
            first_registration_date: '2020-05-15',
          }),
        },
      });
    });

    it('includes custom_fields in writeEntityAudit on CREATE and UPDATE', async () => {
      const existingVehicle = {
        id: 'veh-123',
        tenant_id: 'tenant-1',
        make: 'VW',
        model: 'Golf',
        year: 2020,
        vin: 'WVWZZZ123',
        plate: 'W-123AB',
        mileage: 50000,
        color: 'blue',
        key_number: null,
        customer_id: null,
        first_registration_date: null,
        custom_fields: { fleet_code: 'OLD-1' },
      };

      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        brand: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicleMakeAlias: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicle: {
          create: jest.fn().mockResolvedValue({
            ...existingVehicle,
            custom_fields: { fleet_code: 'NEW-1' },
          }),
          findFirst: jest.fn().mockResolvedValue(existingVehicle),
          update: jest.fn().mockResolvedValue({
            ...existingVehicle,
            custom_fields: { fleet_code: 'UPD-1' },
          }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
          upsert: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: VehicleApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyVehicleImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'V-EXT-1',
        normalized_json: {
          make: 'VW',
          model: 'Golf',
          year: 2020,
          custom_fields: { fleet_code: 'NEW-1' },
        },
      });

      expect(dummyAudit.writeEntityAudit).toHaveBeenCalledWith(
        tx,
        'tenant-1',
        'user-1',
        'job-1',
        'Vehicle',
        'veh-123',
        'CREATE',
        null,
        expect.objectContaining({
          custom_fields: { fleet_code: 'NEW-1' },
        }),
      );

      await applyVehicleImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'veh-123',
        external_id: 'V-EXT-1',
        normalized_json: {
          custom_fields: { fleet_code: 'UPD-1' },
        },
      });

      expect(dummyAudit.writeEntityAudit).toHaveBeenCalledWith(
        tx,
        'tenant-1',
        'user-1',
        'job-1',
        'Vehicle',
        'veh-123',
        'UPDATE',
        expect.objectContaining({
          custom_fields: { fleet_code: 'OLD-1' },
        }),
        expect.objectContaining({
          custom_fields: { fleet_code: 'UPD-1' },
        }),
      );
    });
  });

  describe('Labor operation apply', () => {
    it('sets entity_id on CREATE and before_snapshot_json on UPDATE', async () => {
      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        laborOperation: {
          create: jest.fn().mockResolvedValue({ id: 'labor-1' }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'labor-1',
            tenant_id: 'tenant-1',
            code: 'INSP-1',
            description: 'Inspection',
            standard_aw: 10,
            hourly_rate: 120,
            internal_cost: 60,
            category_id: null,
            fitments: [],
          }),
          update: jest.fn().mockResolvedValue({ id: 'labor-1' }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
          upsert: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: LaborApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyLaborOperationImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'L-1',
        normalized_json: { code: 'INSP-1', description: 'Inspection' },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 1,
          },
        },
        data: { entity_id: 'labor-1' },
      });

      await applyLaborOperationImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'labor-1',
        external_id: 'L-1',
        normalized_json: { description: 'Updated Inspection' },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 2,
          },
        },
        data: {
          before_snapshot_json: expect.objectContaining({
            code: 'INSP-1',
            description: 'Inspection',
          }),
        },
      });
    });
  });

  describe('Vehicle party apply', () => {
    it('sets entity_id on CREATE and before_snapshot_json on UPDATE', async () => {
      const existingParty = {
        id: 'party-1',
        tenant_id: 'tenant-1',
        vehicle_id: 'v-1',
        customer_id: 'c-1',
        role: VehiclePartyRole.OWNER,
        valid_from: new Date('2020-01-01T00:00:00.000Z'),
        valid_to: null,
      };

      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        },
        customer: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: 'c-1', tenant_id: 'tenant-1' }),
        },
        vehicle: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirst: jest.fn().mockResolvedValue({ customer_id: null }),
        },
        vehicleParty: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValue([existingParty]),
          findFirst: jest.fn().mockResolvedValue(existingParty),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue({
            id: 'party-1',
            vehicle_id: 'v-1',
            customer_id: 'c-1',
            role: VehiclePartyRole.OWNER,
            valid_from: new Date('2020-01-01T00:00:00.000Z'),
            valid_to: null,
          }),
          create: jest.fn().mockResolvedValue({
            id: 'party-created',
            vehicle_id: 'v-1',
            customer_id: 'c-1',
            role: VehiclePartyRole.OWNER,
            valid_from: new Date('2020-01-01T00:00:00.000Z'),
            valid_to: null,
          }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: PartyApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyVehiclePartyImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'P-1',
        normalized_json: {
          vehicle_id: 'v-1',
          customer_id: 'c-1',
          role: VehiclePartyRole.OWNER,
          valid_from: '2020-01-01',
          valid_to: null,
        },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 1,
          },
        },
        data: { entity_id: 'party-created' },
      });

      await applyVehiclePartyImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'party-1',
        external_id: 'P-1',
        normalized_json: {
          vehicle_id: 'v-1',
          customer_id: 'c-1',
          role: VehiclePartyRole.OWNER,
          valid_from: '2020-01-01',
          valid_to: '2022-01-01',
        },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 2,
          },
        },
        data: {
          before_snapshot_json: expect.objectContaining({
            vehicle_id: 'v-1',
            customer_id: 'c-1',
            role: VehiclePartyRole.OWNER,
          }),
        },
      });
    });
  });

  describe('Vehicle due date apply', () => {
    it('sets entity_id on CREATE and before_snapshot_json on UPDATE', async () => {
      const tx = {
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        vehicle: {
          findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }),
        },
        vehicleNotice: {
          create: jest.fn().mockResolvedValue({
            id: 'notice-1',
            vehicle_id: 'v-1',
            type: 'SERVICE_DUE',
            status: 'OPEN',
            due_date: new Date('2025-01-01T00:00:00.000Z'),
            due_mileage: null,
            external_ref: 'DUE-1',
          }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'notice-1',
            tenant_id: 'tenant-1',
            due_date: new Date('2024-01-01T00:00:00.000Z'),
            due_mileage: 100000,
            body: 'Old note',
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        vehicleInspectionRecord: {
          create: jest.fn().mockResolvedValue({ id: 'insp-1' }),
        },
        externalIdMapping: {
          create: jest.fn().mockResolvedValue({ id: 'map-1' }),
        },
        importJobRow: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;

      const ctx: DueDateApplyContext = {
        tenantId: 'tenant-1',
        job: baseJob,
        actorUserId: 'user-1',
        audit: dummyAudit,
      };

      await applyVehicleDueDateImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'DUE-1',
        normalized_json: {
          kind: DUE_DATE_KIND.SERVICE,
          vehicle_id: 'v-1',
          due_date: '2025-01-01',
          external_ref: 'DUE-1',
        },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 1,
          },
        },
        data: { entity_id: 'notice-1' },
      });

      await applyVehicleDueDateImportRow(tx, ctx, {
        row_no: 2,
        action: ImportRowAction.UPDATE,
        entity_id: 'notice-1',
        external_id: 'DUE-1',
        normalized_json: {
          kind: DUE_DATE_KIND.SERVICE,
          vehicle_id: 'v-1',
          notes: 'New note',
          external_ref: 'DUE-1',
        },
      });

      expect(tx.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            row_no: 2,
          },
        },
        data: {
          before_snapshot_json: expect.objectContaining({
            due_mileage: 100000,
            body: 'Old note',
          }),
        },
      });
    });
  });
});
