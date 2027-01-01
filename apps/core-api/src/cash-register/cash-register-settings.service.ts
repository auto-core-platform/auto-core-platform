import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { isMembershipCurrentlyValid } from '../auth/membership-validity.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { accessOfMember } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CASH_REGISTER_ERROR_CODES } from './cash-register.errors.js';
import { loadCashLimits } from './cash-register-limits.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';
import type { CashRegisterUsersDto } from './dto/cash-access.dto.js';
import type { CashLimitsDto } from './dto/cash-register.dto.js';
import { MEMBER_ROLE_SELECT } from '../permissions/member-roles.js';

/** AUT-4575: the limits of the company and the user list of a register. */
@Injectable()
export class CashRegisterSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
  ) {}

  /** The limits belong to the company (legal entity) of the site. */
  async updateLimits(
    siteId: string,
    dto: CashLimitsDto,
  ): Promise<CashLimitsDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const values = {
      small_expense: dto.smallExpense,
      count_difference: dto.countDifference,
    };
    await this.prisma.cashLimits.upsert({
      where: {
        tenant_id_legal_entity_id: {
          tenant_id: tenantId,
          legal_entity_id: site.legal_entity_id,
        },
      },
      create: {
        tenant_id: tenantId,
        legal_entity_id: site.legal_entity_id,
        ...values,
      },
      update: values,
    });
    if (dto.privateOwner !== undefined) {
      await this.prisma.legalEntity.updateMany({
        where: { id: site.legal_entity_id, tenant_id: tenantId },
        data: { private_owner: dto.privateOwner },
      });
    }
    return loadCashLimits(this.prisma, tenantId, site.legal_entity_id);
  }

  async getUsers(
    siteId: string,
    registerId: string,
  ): Promise<CashRegisterUsersDto> {
    const { tenantId, register } = await this.sites.loadRegister(
      siteId,
      registerId,
    );
    return this.usersView(
      tenantId,
      register.users.map((entry) => entry.user_id),
      await this.candidates(tenantId, siteId),
    );
  }

  async setUsers(
    siteId: string,
    registerId: string,
    userIds: readonly string[],
  ): Promise<CashRegisterUsersDto> {
    const { tenantId, register } = await this.sites.loadRegister(
      siteId,
      registerId,
    );
    const candidates = await this.candidates(tenantId, siteId);
    // Someone already listed may stay: dropping them silently could open the register to everyone.
    const accepted = new Set([
      ...candidates.map((candidate) => candidate.id),
      ...register.users.map((entry) => entry.user_id),
    ]);
    if (!userIds.every((id) => accepted.has(id))) {
      throw new UnprocessableEntityException({
        code: CASH_REGISTER_ERROR_CODES.USER_NOT_ELIGIBLE,
        message: 'Only users of this site with the right role can be selected.',
      });
    }
    await this.prisma.$transaction([
      this.prisma.cashRegisterUser.deleteMany({
        where: { tenant_id: tenantId, register_id: registerId },
      }),
      this.prisma.cashRegisterUser.createMany({
        data: userIds.map((userId) => ({
          tenant_id: tenantId,
          register_id: registerId,
          user_id: userId,
        })),
      }),
    ]);
    return this.usersView(tenantId, [...userIds], candidates);
  }

  private async usersView(
    tenantId: string,
    userIds: string[],
    candidates: CashRegisterUsersDto['candidates'],
  ): Promise<CashRegisterUsersDto> {
    const eligible = new Set(candidates.map((candidate) => candidate.id));
    const others = userIds.filter((id) => !eligible.has(id));
    const users = await this.prisma.user.findMany({
      where: { id: { in: others } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employees: {
          where: { tenant_id: tenantId },
          select: { tenant_id: true, name: true },
        },
      },
    });
    const ineligible = users.map((user) => ({
      id: user.id,
      name: resolveActorLabel(user, tenantId),
    }));
    return { userIds, candidates, ineligible };
  }

  /** Members whose role may take payments and who hold an active membership at the site. */
  private async candidates(
    tenantId: string,
    siteId: string,
  ): Promise<CashRegisterUsersDto['candidates']> {
    const [members, siteGrants] = await Promise.all([
      this.prisma.tenantMember.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: {
          ...MEMBER_ROLE_SELECT,
          can_collect_payment: true,
          can_approve_dunning: true,
          demo_access_expires_at: true,
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employees: {
                where: { tenant_id: tenantId },
                select: { tenant_id: true, name: true },
              },
            },
          },
        },
      }),
      this.prisma.siteMembership.findMany({
        where: { tenant_id: tenantId, site_id: siteId, is_active: true },
        select: { user_id: true },
      }),
    ]);
    const atSite = new Set(siteGrants.map((grant) => grant.user_id));
    return members
      .filter(
        (member) =>
          isMembershipCurrentlyValid(member) &&
          accessOfMember(member).permissions.has(
            'cash_register.payment.take',
          ) &&
          atSite.has(member.user.id),
      )
      .map((member) => ({
        id: member.user.id,
        name: resolveActorLabel(member.user, tenantId),
      }))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'de'));
  }
}
