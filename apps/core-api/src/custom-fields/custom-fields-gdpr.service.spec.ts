import {
  AuditLogAction,
  CustomFieldEntity,
  CustomFieldType,
  Prisma,
} from '@prisma/client';
import {
  addOneCalendarMonth,
  CustomFieldsGdprService,
} from './custom-fields-gdpr.service.js';
import { canContact } from '../customer-consent/customer-consent.permissions.js';
import { readMarketingContactFlags } from '../customer/customer-marketing-flags.js';
import { REVEAL_CUSTOMER_PHONES } from '../customer/customer-phones.js';

describe('CustomFieldsGdprService', () => {
  const signatureRequests = {
    cancelOpenInTx: jest.fn().mockResolvedValue([]),
  };
  const tenantId = 'tenant-1';
  const customerId = 'cust-1';
  const linkedRecordMocks = () =>
    Object.fromEntries(
      [
        'legacyDocument',
        'creditNote',
        'payment',
        'invoiceWriteOff',
        'tyreSet',
        'tyreSetEvent',
        'tyreSetDisposal',
        'salesDelivery',
        'vehiclePurchase',
        'vehicleOrder',
        'vehicleOrderCustomerChange',
        'vehicleOrderDocument',
        'vehicleSale',
        'vehicleSaleFinancing',
        'vehicleTestDrive',
        'workshopEstimate',
        'loanerBooking',
        'workshopBookingRequest',
        'customerCommunicationState',
        'customerDunningBlock',
        'dunningNotice',
        'customerPrivacyNoticeReceipt',
        'signatureRequest',
        'pickerlContactLog',
        'customerCollectionContact',
        'pickerlHiddenVehicle',
        'registrationDocumentIntake',
        'notificationOutbox',
        'importJobRow',
        'externalIdMapping',
        'eInvoiceRecipientRequirement',
        'invoiceDelivery',
      ].map((model) => [model, { findMany: jest.fn().mockResolvedValue([]) }]),
    );

  it('exports custom field values with labels for customer and vehicles even when definitions are archived', async () => {
    const prisma = {
      ...linkedRecordMocks(),
      customer: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue({
          id: customerId,
          type: 'PRIVATE',
          company_name: null,
          first_name: 'Max',
          last_name: 'Mustermann',
          email: 'max@example.com',
          phone: '0664 1234567',
          phone_kind: 'MOBILE',
          phone_note: null,
          further_phones: [
            { phone: '0316 555123', kind: 'WORK', note: 'Büro' },
          ],
          vat_id: null,
          address_street: null,
          address_zip: null,
          address_city: null,
          address_country: 'AT',
          custom_fields: { flottennummer: 'FL-99', alt_feld: 'Legacy' },
        }),
      },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'veh-1',
            make: 'VW',
            model: 'Golf',
            year: 2022,
            vin: null,
            plate: 'W-123AB',
            custom_fields: { stellplatz: 'B4' },
          },
        ]),
      },
      customFieldDefinition: {
        findMany: jest.fn().mockResolvedValue([
          {
            entity: CustomFieldEntity.CUSTOMER,
            key: 'flottennummer',
            label: 'Flottennummer',
            type: CustomFieldType.TEXT,
            purpose: 'Abrechnung',
            personal_data: true,
            retention_class: 'PARENT_OBJECT',
            archived: false,
          },
          {
            entity: CustomFieldEntity.CUSTOMER,
            key: 'alt_feld',
            label: 'Altes Feld',
            type: CustomFieldType.TEXT,
            purpose: 'Historie',
            personal_data: true,
            retention_class: 'PARENT_OBJECT',
            archived: true,
          },
          {
            entity: CustomFieldEntity.VEHICLE,
            key: 'stellplatz',
            label: 'Stellplatz',
            type: CustomFieldType.TEXT,
            purpose: 'Werkstatt',
            personal_data: false,
            retention_class: 'PARENT_OBJECT',
            archived: false,
          },
        ]),
      },
      customerMerge: { findMany: jest.fn().mockResolvedValue([]) },
      eInvoiceRecipientRequirement: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      invoiceDelivery: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      customerContactPoint: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'cp-1',
            channel: 'EMAIL',
            is_current: true,
            transport_validity: 'VALID',
          },
        ]),
      },
      customerConsent: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'consent-1',
            channel: 'EMAIL',
            purpose: 'SERVICE',
            status: 'GRANTED',
            sequence: 1,
          },
        ]),
      },
      salesOrder: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'so-1', order_number: 'SO-2026-001', status: 'CONFIRMED' },
          ]),
      },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'wo-1',
            order_number: 'WO-2026-001',
            status: 'COMPLETED',
            repair_orders: [
              {
                status: 'SIGNED',
                signed_by_name: 'Max Mustermann',
                snapshot_json: {
                  tasks: [{ id: 'k1', title: 'Service' }],
                  payer: { name: 'Fuhrpark GmbH' },
                },
              },
            ],
          },
        ]),
      },
      invoice: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'inv-1', invoice_number: 'RE-2026-001', status: 'FINALIZED' },
          ]),
      },
      staffTask: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
      customerNote: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'note-1',
            body: 'Customer prefers afternoon calls',
            pinned: true,
            author_role: 'SALES',
            retention_class: 'OPERATIONAL',
            retain_until: new Date('2029-11-25T10:00:00.000Z'),
            legal_hold: false,
            erasure_restricted: false,
            created_at: new Date('2026-11-25T10:00:00.000Z'),
            updated_at: new Date('2026-11-25T10:00:00.000Z'),
            deleted_at: null,
          },
        ]),
      },
      vehicleParty: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'vp-1',
            vehicle_id: 'veh-1',
            role: 'OWNER',
            source: 'MANUAL',
          },
        ]),
      },
      auditLog: {
        findMany: jest.fn().mockResolvedValue([
          {
            occurred_at: new Date('2026-11-25T10:00:00.000Z'),
            action: 'UPDATE',
            changed_fields: ['email', 42],
            before: { email: 'old-secret@example.com' },
            after: { email: 'new-secret@example.com' },
          },
          {
            occurred_at: new Date('2026-11-26T10:00:00.000Z'),
            action: 'UPDATE',
            changed_fields: null,
          },
        ]),
      },
      site: {
        findMany: jest.fn().mockResolvedValue([{ id: 'site-1' }]),
      },
    };

    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as never,
      { recordTenantMutation: jest.fn() } as never,
      signatureRequests as never,
      {} as never,
    );

    const pkg = await service.exportCustomerArt15Package(customerId);
    const phoneNumbers = [
      { phone: '0664 1234567', kind: 'MOBILE', note: null },
      { phone: '0316 555123', kind: 'WORK', note: 'Büro' },
    ];
    expect(pkg.customer.phone_numbers).toEqual(phoneNumbers);
    expect(prisma.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ omit: REVEAL_CUSTOMER_PHONES }),
    );
    expect(pkg.customer.custom_fields).toEqual([
      expect.objectContaining({
        key: 'flottennummer',
        label: 'Flottennummer',
        value: 'FL-99',
        archived: false,
      }),
      expect.objectContaining({
        key: 'alt_feld',
        label: 'Altes Feld',
        value: 'Legacy',
        archived: true,
      }),
    ]);
    expect(pkg.vehicles[0].custom_fields).toEqual([
      expect.objectContaining({
        key: 'stellplatz',
        label: 'Stellplatz',
        value: 'B4',
      }),
    ]);
    expect(pkg.contact_points).toHaveLength(1);
    expect(pkg.consent_events).toHaveLength(1);
    expect(pkg.sales_orders).toHaveLength(1);
    expect(prisma.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          cancel_reason: true,
          cancelled_at: true,
        }),
      }),
    );
    expect(pkg.workshop_orders).toHaveLength(1);
    // AUT-4909: the signed repair order is part of the request; the payer is another person (Art. 15(4)).
    expect(pkg.repair_orders).toMatchObject([
      {
        documents: [
          {
            signed_by_name: 'Max Mustermann',
            content: { tasks: [{ id: 'k1', title: 'Service' }] },
          },
        ],
      },
    ]);
    expect(JSON.stringify(pkg.repair_orders)).not.toContain('Fuhrpark');
    expect(pkg.invoices).toHaveLength(1);
    expect(pkg.customer_notes).toHaveLength(1);
    expect(pkg.customer_notes[0]).toMatchObject({
      id: 'note-1',
      body: 'Customer prefers afternoon calls',
      author_role: 'SALES',
    });

    expect(pkg.vehicle_roles).toEqual([
      expect.objectContaining({ vehicle_id: 'veh-1', role: 'OWNER' }),
    ]);
    expect(prisma.vehicleParty.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: tenantId, customer_id: customerId },
      }),
    );
    // history: date, action and field names only, never values
    expect(pkg.change_history).toEqual([
      {
        occurred_at: new Date('2026-11-25T10:00:00.000Z'),
        action: 'UPDATE',
        changed_fields: ['email'],
      },
      {
        occurred_at: new Date('2026-11-26T10:00:00.000Z'),
        action: 'UPDATE',
        changed_fields: [],
      },
    ]);
    expect(JSON.stringify(pkg)).not.toContain('secret@example.com');

    const art20 = await service.exportCustomerArt20Package(customerId);
    expect(art20).not.toHaveProperty('change_history');
    expect(art20.art20_subset).toBe(true);
    expect(art20.customer.phone_numbers).toEqual(phoneNumbers);
    expect(art20).not.toHaveProperty('customer_notes');
    expect(JSON.stringify(art20)).not.toContain(
      'Customer prefers afternoon calls',
    );

    expect(prisma.vehicle.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        customer_id: customerId,
      },
    });
    // The customer's own decline reason and comment are part of the export (AUT-3887).
    const { workshopEstimate } = prisma as unknown as {
      workshopEstimate: { findMany: jest.Mock };
    };
    expect(workshopEstimate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          versions: expect.objectContaining({
            select: expect.objectContaining({
              approvals: expect.objectContaining({
                select: expect.objectContaining({
                  decline_reason: true,
                  decline_comment: true,
                }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('clears custom_fields, free-text fields, and contact-point addresses during erasure', async () => {
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'db-u1' }) },
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      customerMerge: { findMany: jest.fn().mockResolvedValue([]) },
      eInvoiceRecipientRequirement: { updateMany: jest.fn() },
      invoiceDelivery: { updateMany: jest.fn() },
      customerContactPoint: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      customerCommunicationState: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      legacyDocument: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      vehicleOrderCustomerChange: { updateMany: jest.fn() },
      salesDelivery: { updateMany: jest.fn() },
      salesDeliveryReturn: { updateMany: jest.fn() },
      vehicleSaleFinancing: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTestDrive: { findMany: jest.fn().mockResolvedValue([]) },
      warrantyClaim: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSet: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
      workshopRepairOrder: { deleteMany: jest.fn() },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      workshopBookingRequest: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      importJob: { findMany: jest.fn().mockResolvedValue([]) },
      importJobRow: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      staffTask: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
      customerCollectionContact: { deleteMany: jest.fn() },
      customerNote: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      loanerBooking: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      loanerVehicleDamage: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      loanerCharge: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      loanerProtocolSignature: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
    };
    const auditService = {
      recordTenantMutation: jest.fn().mockResolvedValue(undefined),
    };

    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'OWNER', userId: 'u1' }),
      } as never,
      auditService as never,
      signatureRequests as never,
      {} as never,
    );

    const res = await service.eraseCustomerPersonalData(customerId);
    expect(res).toEqual({
      id: customerId,
      erased: true,
      already_erased: false,
    });
    // AUT-3332: the delivery history stays, the address does not.
    expect(prisma.invoiceDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        invoice: { tenant_id: tenantId, customer_id: customerId },
      },
      data: { recipient_email: null },
    });
    expect(signatureRequests.cancelOpenInTx).toHaveBeenCalledWith(
      prisma,
      { tenantId, customerId },
      'CUSTOMER_ERASED',
      'db-u1',
    );
    expect(prisma.importJob.findMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, entity_type: 'CUSTOMER' },
      select: { id: true, source_system: true },
    });
    expect(prisma.customer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: customerId, tenant_id: tenantId },
        data: expect.objectContaining({
          custom_fields: {},
          salutation: null,
          block_reason: null,
          legacy_restricted_reason: null,
          payment_terms_text: null,
          phone: null,
          phone_digits: null,
          phone_kind: null,
          phone_note: null,
          further_phones: [],
          further_phone_digits: null,
        }),
      }),
    );
    // The callback number and the intake snapshot of the orders (AUT-4905).
    expect(prisma.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { callback_phone: null, intake_snapshot: Prisma.DbNull },
      }),
    );
    expect(prisma.customerContactPoint.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, customer_id: customerId },
      data: { encrypted_address: 'ERASED', is_current: false },
    });
    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, customer_id: customerId },
      data: { custom_fields: {} },
    });
    expect(prisma.customerCollectionContact.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, customer_id: customerId },
    });
    expect(prisma.customerNote.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        customer_id: customerId,
        legal_hold: false,
        retention_class: 'OPERATIONAL',
      },
    });
    expect(prisma.customerNote.updateMany).toHaveBeenCalled();
    expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'Customer',
        entityId: customerId,
        action: AuditLogAction.UPDATE,
        source: 'GDPR_ERASURE',
        after: { erased: true },
        redactedFields: expect.arrayContaining([
          'email',
          'last_name',
          'phone',
          'further_phones',
        ]),
      }),
      prisma,
    );
    // The erasure row names fields only: no value of the customer is part of it.
    const recorded = JSON.stringify(
      auditService.recordTenantMutation.mock.calls,
    );
    expect(recorded).not.toContain('Anonymisiert');
  });

  it('is a no-op the second time: no write, no audit row (AUT-2665)', async () => {
    const prisma = {
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId }),
        updateMany: jest.fn(),
      },
      vehicle: { updateMany: jest.fn() },
      customerMerge: { findMany: jest.fn().mockResolvedValue([]) },
      eInvoiceRecipientRequirement: { updateMany: jest.fn() },
      invoiceDelivery: { updateMany: jest.fn() },
      customerContactPoint: { updateMany: jest.fn() },
      staffTask: { deleteMany: jest.fn() },
      customerCollectionContact: { deleteMany: jest.fn() },
      customerNote: { deleteMany: jest.fn(), updateMany: jest.fn() },
      auditLog: { findFirst: jest.fn().mockResolvedValue({ id: 'erasure-1' }) },
      $transaction: jest.fn(),
    };
    const auditService = { recordTenantMutation: jest.fn() };
    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'OWNER', userId: 'u1' }),
      } as never,
      auditService as never,
      signatureRequests as never,
      {} as never,
    );

    await expect(
      service.eraseCustomerPersonalData(customerId),
    ).resolves.toEqual({
      id: customerId,
      erased: true,
      already_erased: true,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.customer.updateMany).not.toHaveBeenCalled();
    expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('rolls back and writes no second erasure row when a concurrent erase finished first (AUT-2665)', async () => {
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'db-u1' }) },
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      legacyDocument: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      vehicleOrderCustomerChange: { updateMany: jest.fn() },
      salesDelivery: { updateMany: jest.fn() },
      salesDeliveryReturn: { updateMany: jest.fn() },
      vehicleSaleFinancing: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTestDrive: { findMany: jest.fn().mockResolvedValue([]) },
      warrantyClaim: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSet: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      workshopBookingRequest: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      importJob: { findMany: jest.fn().mockResolvedValue([]) },
      importJobRow: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      customerMerge: { findMany: jest.fn().mockResolvedValue([]) },
      eInvoiceRecipientRequirement: { updateMany: jest.fn() },
      invoiceDelivery: { updateMany: jest.fn() },
      customerContactPoint: { updateMany: jest.fn() },
      customerCommunicationState: { updateMany: jest.fn() },
      staffTask: { deleteMany: jest.fn() },
      customerCollectionContact: { deleteMany: jest.fn() },
      customerNote: { deleteMany: jest.fn(), updateMany: jest.fn() },
      auditLog: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 'erasure-1' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
    };
    const auditService = { recordTenantMutation: jest.fn() };
    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'OWNER', userId: 'u1' }),
      } as never,
      auditService as never,
      signatureRequests as never,
      {} as never,
    );

    const res = await service.eraseCustomerPersonalData(customerId);
    expect(res.already_erased).toBe(true);
    expect(prisma.customerContactPoint.updateMany).not.toHaveBeenCalled();
    expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when customer is not in the active tenant', async () => {
    const prisma = {
      customer: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      customFieldDefinition: { findMany: jest.fn().mockResolvedValue([]) },
      customerContactPoint: { findMany: jest.fn().mockResolvedValue([]) },
      customerConsent: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      staffTask: { findMany: jest.fn().mockResolvedValue([]) },
      customerNote: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleParty: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as never,
      { recordTenantMutation: jest.fn() } as never,
      signatureRequests as never,
      {} as never,
    );

    await expect(
      service.exportCustomerArt15Package(customerId),
    ).rejects.toThrow(`Customer with ID ${customerId} not found`);
    await expect(service.eraseCustomerPersonalData(customerId)).rejects.toThrow(
      `Customer with ID ${customerId} not found`,
    );
  });

  it('refuses erasure with CUSTOMER_ERASURE_BLOCKED, list, count, and sum when open invoices or orders exist (AUT-2819)', async () => {
    const prisma = {
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId, email: null }),
        updateMany: jest.fn(),
      },
      auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
      invoice: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'inv-1',
            invoice_number: 'RE-2026-0001',
            draft_number: null,
            currency: 'EUR',
            total_gross: '15759.36',
            credit_notes: [],
            payments: [],
          },
        ]),
      },
      legacyDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'wo-1', order_number: 'WO-2026-0062' }]),
      },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      vehicleOrderCustomerChange: { updateMany: jest.fn() },
      salesDelivery: { updateMany: jest.fn() },
      salesDeliveryReturn: { updateMany: jest.fn() },
      vehicleSaleFinancing: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTestDrive: { findMany: jest.fn().mockResolvedValue([]) },
      warrantyClaim: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSet: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as never,
      { recordTenantMutation: jest.fn() } as never,
      signatureRequests as never,
      {} as never,
    );

    await expect(
      service.eraseCustomerPersonalData(customerId),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOMER_ERASURE_BLOCKED',
        count: 2,
        totalAmount: '15759.36',
        currency: 'EUR',
        blockers: expect.arrayContaining([
          expect.objectContaining({
            category: 'OPEN_INVOICE',
            reference: 'RE-2026-0001',
            amount: '15759.36',
          }),
          expect.objectContaining({
            category: 'OPEN_WORKSHOP_ORDER',
            reference: 'WO-2026-0062',
          }),
        ]),
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('requestCustomerErasure saves request date, locks marketing immediately, and creates 1-month reply task (AUT-2819)', async () => {
    let savedRequestedAt: Date | null = null;
    let savedDueAt: Date | null = null;
    const prisma = {
      customer: {
        findFirst: jest.fn().mockImplementation(async () => ({
          id: customerId,
          address_country: 'AT',
          custom_fields: {},
          erasure_requested_at: savedRequestedAt,
          erasure_response_due_at: savedDueAt,
          erasure_requested_by_user_id: null,
          erasure_response_completed_at: null,
        })),
        updateMany: jest.fn().mockImplementation(async ({ data }) => {
          savedRequestedAt = data.erasure_requested_at;
          savedDueAt = data.erasure_response_due_at;
          return { count: 1 };
        }),
      },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'db-u1' }) },
      customerCommunicationState: { upsert: jest.fn() },
      auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      legacyDocument: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'leg-1',
            doc_no: 'ALT-1',
            remaining_amount: '475.00',
            currency: 'EUR',
          },
        ]),
      },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      vehicleOrderCustomerChange: { updateMany: jest.fn() },
      salesDelivery: { updateMany: jest.fn() },
      salesDeliveryReturn: { updateMany: jest.fn() },
      vehicleSaleFinancing: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTestDrive: { findMany: jest.fn().mockResolvedValue([]) },
      warrantyClaim: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSet: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
    };
    const auditService = { recordTenantMutation: jest.fn() };
    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as never,
      auditService as never,
      signatureRequests as never,
      {} as never,
    );

    const status = await service.requestCustomerErasure(customerId);

    expect(status.state).toBe('PENDING_BLOCKED');
    expect(status.erasureRequestedAt).not.toBeNull();
    expect(status.erasureResponseDueAt).not.toBeNull();
    expect(status.tasks).toEqual([
      {
        kind: 'REPLY_TO_CUSTOMER',
        dueAt: status.erasureResponseDueAt,
        completedAt: null,
      },
    ]);
    // The processing status stays ACTIVE: any other value would also stop order e-mails.
    expect(prisma.customerCommunicationState.upsert).not.toHaveBeenCalled();
    expect(prisma.customer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          // Shown as set by this person on the advertising block card, not as an import (AUT-4333).
          custom_fields: expect.objectContaining({
            privacy_objection: true,
            privacy_objection_origin: 'PERSON',
            privacy_objection_by: 'db-u1',
            mail_stop: true,
            mail_stop_origin: 'PERSON',
          }),
        }),
      }),
    );
    const flags = readMarketingContactFlags(
      prisma.customer.updateMany.mock.calls[0]![0].data.custom_fields,
    );
    const contact = (purpose: 'ORDER_COMMUNICATION' | 'NEWSLETTER') =>
      canContact({
        purpose,
        channel: 'EMAIL',
        events: [],
        processingRestricted: false,
        ...flags,
        transactionalProjection: { orderEmailConfirmed: true },
      });
    expect(contact('ORDER_COMMUNICATION').allowed).toBe(true);
    expect(contact('NEWSLETTER')).toEqual({
      allowed: false,
      reason: 'PROCESSING_RESTRICTED',
    });
  });

  it('reports READY_FOR_ERASURE when last blocker disappears without auto-erasing, and completes reply task (AUT-2819)', async () => {
    const requestedAt = new Date('2026-12-01T10:00:00.000Z');
    const dueAt = new Date('2027-01-01T10:00:00.000Z');
    let completedAt: Date | null = null;
    const prisma = {
      customer: {
        findFirst: jest.fn().mockImplementation(async () => ({
          id: customerId,
          erasure_requested_at: requestedAt,
          erasure_response_due_at: dueAt,
          erasure_response_completed_at: completedAt,
        })),
        updateMany: jest.fn().mockImplementation(async ({ data }) => {
          completedAt = data.erasure_response_completed_at;
          return { count: 1 };
        }),
      },
      auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      legacyDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDeposit: { findMany: jest.fn().mockResolvedValue([]) },
      customerAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      vehicleOrderCustomerChange: { updateMany: jest.fn() },
      salesDelivery: { updateMany: jest.fn() },
      salesDeliveryReturn: { updateMany: jest.fn() },
      vehicleSaleFinancing: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTestDrive: { findMany: jest.fn().mockResolvedValue([]) },
      warrantyClaim: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSet: { findMany: jest.fn().mockResolvedValue([]) },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
    };
    const service = new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as never,
      { recordTenantMutation: jest.fn() } as never,
      signatureRequests as never,
      {} as never,
    );

    const statusBefore = await service.getCustomerErasureStatus(customerId);
    // Nothing blocks, but the erasure waits for the reply.
    expect(statusBefore.state).toBe('PENDING_REPLY');
    expect(statusBefore.erased).toBe(false);
    expect(statusBefore.tasks.map((t) => t.kind)).toEqual([
      'REPLY_TO_CUSTOMER',
    ]);

    const statusAfter = await service.completeErasureResponseTask(customerId);
    expect(statusAfter.state).toBe('READY_FOR_ERASURE');
    expect(statusAfter.erasureResponseCompletedAt).not.toBeNull();
    expect(statusAfter.tasks.map((t) => t.kind)).toEqual([
      'ERASURE_READY_FOR_CONFIRMATION',
    ]);
  });

  function createRacePrisma(overrides: Record<string, unknown> = {}) {
    const empty = () => ({ findMany: jest.fn().mockResolvedValue([]) });
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'db-u1' }) },
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId, email: null }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vehicle: { ...empty(), updateMany: jest.fn() },
      vehicleDeposit: empty(),
      customerAdvance: empty(),
      vehicleDocument: empty(),
      invoice: empty(),
      legacyDocument: empty(),
      workshopOrder: {
        ...empty(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      salesOrder: empty(),
      vehicleSale: empty(),
      vehicleOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      vehicleOrderCustomerChange: { updateMany: jest.fn() },
      salesDelivery: { updateMany: jest.fn() },
      salesDeliveryReturn: { updateMany: jest.fn() },
      vehicleSaleFinancing: empty(),
      vehicleTestDrive: empty(),
      warrantyClaim: empty(),
      tyreSet: empty(),
      loanerBooking: empty(),
      eInvoiceRecipientRequirement: { updateMany: jest.fn() },
      invoiceDelivery: { updateMany: jest.fn() },
      customerContactPoint: { updateMany: jest.fn() },
      auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
      ...overrides,
    };
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => unknown) => fn(prisma),
    );
    return prisma;
  }

  function createRaceService(prisma: unknown, auditService: unknown) {
    return new CustomFieldsGdprService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue(tenantId),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as never,
      auditService as never,
      signatureRequests as never,
      {} as never,
    );
  }

  it('refuses erasure when an order appears after the first check, under the customer row lock (AUT-2819)', async () => {
    const prisma = createRacePrisma({
      workshopOrder: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValue([{ id: 'wo-9', order_number: 'WO-2026-0099' }]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    });
    const auditService = { recordTenantMutation: jest.fn() };

    await expect(
      createRaceService(prisma, auditService).eraseCustomerPersonalData(
        customerId,
      ),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_ERASURE_BLOCKED', count: 1 },
    });
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.customerContactPoint.updateMany).not.toHaveBeenCalled();
    expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('writes nothing for an erasure request that lost against an erase (AUT-2819)', async () => {
    const prisma = createRacePrisma({
      auditLog: { findFirst: jest.fn().mockResolvedValue({ id: 'erasure-1' }) },
    });
    const auditService = { recordTenantMutation: jest.fn() };

    const status = await createRaceService(
      prisma,
      auditService,
    ).requestCustomerErasure(customerId);

    expect(status.state).toBe('ERASED');
    expect(prisma.customer.updateMany).not.toHaveBeenCalled();
    expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('writes no second audit row when the reply task is already completed (AUT-2819)', async () => {
    const prisma = createRacePrisma();
    const auditService = { recordTenantMutation: jest.fn() };

    await createRaceService(prisma, auditService).completeErasureResponseTask(
      customerId,
    );

    expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-01-31T10:00:00.000Z', '2026-02-28T12:00:00.000Z'],
    // 00:30 on 1 February in Vienna is still 31 January in UTC.
    ['2026-01-31T23:30:00.000Z', '2026-03-01T12:00:00.000Z'],
    ['2026-12-15T10:00:00.000Z', '2027-01-15T12:00:00.000Z'],
  ])('sets the reply deadline one Vienna month after %s', (from, due) => {
    expect(addOneCalendarMonth(new Date(from)).toISOString()).toBe(due);
  });

  it.each([
    ['refuses erasure while the reply to a recorded request is open', null],
    ['erases once the reply is done', new Date('2026-12-02T12:00:00.000Z')],
  ])('%s (AUT-2819)', async (_name, completedAt) => {
    const prisma = createRacePrisma({
      customer: {
        findFirst: jest.fn().mockResolvedValue({
          id: customerId,
          email: null,
          erasure_requested_at: new Date('2026-12-01T12:00:00.000Z'),
          erasure_response_completed_at: completedAt,
        }),
        updateMany: jest.fn(),
      },
      auditLog: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValue({ id: 'erasure-1' }),
      },
    });
    const erase = createRaceService(prisma, {}).eraseCustomerPersonalData(
      customerId,
    );

    if (completedAt) {
      await expect(erase).resolves.toMatchObject({ erased: true });
      expect(prisma.$transaction).toHaveBeenCalled();
    } else {
      await expect(erase).rejects.toMatchObject({
        response: { code: 'CUSTOMER_ERASURE_REPLY_PENDING' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('counts the reply deadline from the day of receipt and rejects a future day (AUT-2819)', async () => {
    const prisma = createRacePrisma({
      customer: {
        findFirst: jest.fn().mockResolvedValue({
          id: customerId,
          custom_fields: {},
          erasure_requested_at: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    });
    const service = createRaceService(prisma, {
      recordTenantMutation: jest.fn(),
    });

    await service.requestCustomerErasure(customerId, '2026-01-15');

    expect(prisma.customer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          erasure_requested_at: new Date('2026-01-15T12:00:00.000Z'),
          erasure_response_due_at: new Date('2026-02-15T12:00:00.000Z'),
        }),
      }),
    );
    await expect(
      service.requestCustomerErasure(customerId, '2999-01-01'),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_ERASURE_RECEIVED_IN_FUTURE' },
    });
    await expect(
      service.requestCustomerErasure(customerId, '2000-01-01'),
    ).rejects.toMatchObject({ response: { code: 'DATE_INVALID' } });
  });
});
