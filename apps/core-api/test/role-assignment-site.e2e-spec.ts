import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createCompletedWorkshopOrder,
  createWorkshopInvoicingSuite,
  disposeWorkshopInvoicingSuite,
  type WorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  withoutTenantContext,
} from './tenant-test-utils.js';

jest.setTimeout(120000);

/**
 * AUT-4917: a role assignment bound to a site. The member is workshop manager at site A and adviser at site B,
 * both custom roles; only the manager may change invoice discounts or discard a draft.
 */
describe('role assignment bound to a site (AUT-4917 e2e)', () => {
  let suite: WorkshopInvoicingSuite;
  let siteA: string;
  let siteB: string;
  let draftA: string;
  let draftB: string;
  let orderA: string;
  let adminUserId: string;
  let memberUserId: string;
  let memberId: string;
  let manager: string;
  let adviserRoleId: string;
  let managerRoleId: string;

  const api = () => request(suite.app.getHttpServer());
  const admin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${suite.authToken}`);
  const member = (req: request.Test) => req.set('Authorization', manager);
  const discounts = (id: string) =>
    member(api().patch(`/api/invoices/${id}/discounts`)).send({
      globalDiscountType: 'PERCENTAGE',
      globalDiscountValue: 5,
    });

  /** The site the page head shows. */
  const showSite = (userId: string, siteId: string) =>
    suite.basePrisma.user.update({
      where: { id: userId },
      data: { active_site_id: siteId },
    });

  async function createRole(name: string, permissionIds: string[]) {
    const role = await suite.prisma.tenantRole.create({
      data: {
        tenant_id: suite.tenantId,
        name,
        permission_ids: permissionIds,
      },
    });
    return role.id;
  }

  const assign = (roleId: string, siteId: string | null) =>
    suite.prisma.tenantMemberRoleAssignment.create({
      data: {
        tenant_id: suite.tenantId,
        member_id: memberId,
        role_id: roleId,
        site_id: siteId,
      },
    });

  beforeAll(async () => {
    suite = await createWorkshopInvoicingSuite();
    const { prisma, basePrisma, tenantId } = suite;
    const main = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    siteA = main.id;
    siteB = (
      await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: main.legal_entity_id,
          code: 'SITE-B',
          name: 'Site B',
        },
      })
    ).id;
    adminUserId = (
      await withoutTenantContext(basePrisma).user.findFirstOrThrow({
        where: { firebaseUid: `e2e-user-${tenantId}` },
      })
    ).id;
    await prisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: adminUserId, site_id: siteB },
    });

    const draftAt = async (siteId: string) => {
      await showSite(adminUserId, siteId);
      const orderId = await createCompletedWorkshopOrder(suite);
      orderA = orderId;
      const res = await admin(api().post('/api/invoices/drafts'))
        .send({ workshopOrderId: orderId })
        .expect(201);
      return res.body.id as string;
    };
    draftB = await draftAt(siteB);
    draftA = await draftAt(siteA);

    manager = await createMemberBearer(
      basePrisma,
      suite.app.get(AuthService),
      {
        tenantId,
        firebaseUid: `e2e-user-${tenantId}`,
        email: '',
        role: 'ADMIN',
      },
      'SALES',
    );
    const row = await prisma.tenantMember.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        user: { firebaseUid: `e2e-sales-${tenantId}` },
      },
    });
    memberId = row.id;
    memberUserId = row.user_id;
    // Only the site assignments below: drop the one the legacy role was mirrored into.
    await prisma.tenantMemberRoleAssignment.deleteMany({
      where: { tenant_id: tenantId, member_id: memberId },
    });
    for (const siteId of [siteA, siteB]) {
      await prisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: memberUserId, site_id: siteId },
      });
    }
    managerRoleId = await createRole('Werkstattleiter', [
      'invoice.read',
      'invoice.issue',
      'invoice.draft.create',
      'finance.gross_profit.read',
      'finance.settings.read',
    ]);
    adviserRoleId = await createRole('Serviceberater', ['invoice.read']);
    await assign(managerRoleId, siteA);
    await assign(adviserRoleId, siteB);
    await showSite(memberUserId, siteA);
  });

  afterAll(async () => {
    await disposeWorkshopInvoicingSuite(suite);
  });

  it('lets the manager at A discount at A and refuses the order of B while the head shows A', async () => {
    await showSite(memberUserId, siteA);
    await discounts(draftA).expect(200);
    await discounts(draftB).expect(404);
  });

  it('refuses the discount at B, where the member is only adviser', async () => {
    await showSite(memberUserId, siteB);
    await discounts(draftB).expect(403);
    await discounts(draftA).expect(403);
  });

  it('decides by the site of the document while the head shows B', async () => {
    await showSite(memberUserId, siteB);
    await member(api().delete(`/api/invoices/${draftB}`)).expect(404);
    // Both roles read invoices, so each document opens whatever the head shows.
    await member(api().get(`/api/invoices/${draftA}/tax-case`)).expect(200);
    await member(api().get(`/api/invoices/${draftB}/tax-case`)).expect(200);
  });

  it('still needs a role without a site where the service checks the role name', async () => {
    await showSite(memberUserId, siteA);
    const taskRoleId = await createRole('Auftragspflege', [
      'workshop.task.create',
    ]);
    const assignment = await assign(taskRoleId, siteA);
    try {
      const res = await member(
        api().post(`/api/workshop/orders/${orderA}/tasks`),
      )
        .send({ title: 'Bremsen prüfen' })
        .expect(403);
      expect(res.body.code).toBe('WORKSHOP_ROLE_FORBIDDEN');
    } finally {
      await suite.prisma.tenantMemberRoleAssignment.delete({
        where: { id: assignment.id },
      });
    }
  });

  it('refuses reports over all sites and other operations without a site', async () => {
    await showSite(memberUserId, siteA);
    await member(api().get('/api/finance/gross-profit')).expect(403);
    await member(api().get('/api/finance/settings')).expect(403);
  });

  it('answers the permissions for the site the session shows', async () => {
    await showSite(memberUserId, siteA);
    const atA = await member(api().get('/api/me/permissions')).expect(200);
    await showSite(memberUserId, siteB);
    const atB = await member(api().get('/api/me/permissions')).expect(200);

    expect(atA.body.siteId).toBe(siteA);
    expect(atA.body.permissions).toEqual(
      expect.arrayContaining(['invoice.issue', 'invoice.read']),
    );
    // Used only by operations without a site, which a site assignment never opens.
    expect(atA.body.permissions).not.toContain('finance.settings.read');
    expect(atB.body.siteId).toBe(siteB);
    expect(atB.body.permissions).toEqual(['invoice.read']);
    expect(atB.body.permissionsVersion).not.toBe(atA.body.permissionsVersion);
  });

  it('gives the assignment no effect once the site membership ends', async () => {
    const where = {
      tenant_id: suite.tenantId,
      user_id: memberUserId,
      site_id: siteA,
    };
    await showSite(memberUserId, siteB);
    await suite.prisma.siteMembership.deleteMany({ where });
    try {
      await discounts(draftA).expect(403);
    } finally {
      await suite.prisma.siteMembership.create({ data: where });
    }
  });

  it('keeps the decisions of a member whose assignment has no site', async () => {
    for (const siteId of [siteA, siteB]) {
      await showSite(adminUserId, siteId);
      const draft = siteId === siteA ? draftA : draftB;
      await admin(api().patch(`/api/invoices/${draft}/discounts`))
        .send({ globalDiscountType: null, globalDiscountValue: null })
        .expect(200);
    }
  });

  it('refuses a foreign tenant site, an unknown site and a second assignment without a site', async () => {
    const foreign = await createTestTenant(suite.basePrisma, 'aut4917');
    const foreignSite = await createTenantAwarePrisma(
      suite.basePrisma,
      foreign.tenantId,
    ).site.findFirstOrThrow({ where: { tenant_id: foreign.tenantId } });

    // Plain SQL: the database alone must refuse the row.
    const insert = (roleId: string, siteId: string | null) =>
      suite.prisma.$executeRaw`
        INSERT INTO tenant_member_role_assignments (id, tenant_id, member_id, role_id, site_id)
        VALUES (${randomUUID()}, ${suite.tenantId}, ${memberId}, ${roleId}, ${siteId})`;

    for (const siteId of [foreignSite.id, randomUUID()]) {
      await expect(insert(managerRoleId, siteId)).rejects.toThrow(
        'tenant_member_role_assignments_tenant_id_site_id_fkey',
      );
    }
    await insert(adviserRoleId, null);
    await expect(insert(adviserRoleId, null)).rejects.toThrow('23505');
    await suite.prisma.tenantMemberRoleAssignment.deleteMany({
      where: { tenant_id: suite.tenantId, member_id: memberId, site_id: null },
    });
  });
});
