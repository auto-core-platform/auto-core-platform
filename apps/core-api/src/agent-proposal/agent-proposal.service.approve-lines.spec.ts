import { beforeEach, describe, expect, it } from 'vitest';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AgentProposalStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { AgentProposalService } from './agent-proposal.service.js';
import {
  createAgentProposalSpecHarness,
  createMockProposal,
  proposalId,
  tenantId,
  userId,
} from './agent-proposal.spec.support.js';

describe('AgentProposalService approve lines', () => {
  let service: AgentProposalService;
  let mockPrisma: any;
  let mockAgentPolicyService: any;
  let mockSiteContext: any;

  beforeEach(() => {
    ({ service, mockPrisma, mockAgentPolicyService, mockSiteContext } =
      createAgentProposalSpecHarness());
  });

  describe('approveProposal: workshop line items', () => {
    describe('AUT-2221: order of another site', () => {
      const foreignProposal = () =>
        createMockProposal({
          action_type: 'workshop_order.add_line',
          payload_json: { order_id: 'wo-graz', unit_price: 50, quantity: 1 },
        });

      it('rejects with 422 naming the site and keeps the proposal PENDING', async () => {
        mockPrisma.agentProposal.findFirst.mockResolvedValue(foreignProposal());
        mockPrisma.workshopOrder.findMany.mockResolvedValue([
          { site_id: 'site-graz', site: { name: 'Graz' } },
        ]);
        mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([
          'site-1',
          'site-graz',
        ]);

        const attempt = service.approveProposal(proposalId);
        await expect(attempt).rejects.toThrow(UnprocessableEntityException);
        await expect(attempt).rejects.toThrow(/Graz/);

        expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: 'wo-graz',
              tenant_id: tenantId,
              site_id: { not: 'site-1' },
            },
          }),
        );
        expect(mockPrisma.agentProposal.updateMany).not.toHaveBeenCalled();
        expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
      });

      it('answers 404 without status change when the order site is not authorized', async () => {
        mockPrisma.agentProposal.findFirst.mockResolvedValue(foreignProposal());
        mockPrisma.workshopOrder.findMany.mockResolvedValueOnce([
          { site_id: 'site-secret', site: { name: 'Secret' } },
        ]);

        const attempt = service.approveProposal(proposalId);
        await expect(attempt).rejects.toThrow(NotFoundException);
        await expect(attempt).rejects.toThrow(
          /Workshop order wo-graz not found/,
        );
        expect(mockPrisma.agentProposal.updateMany).not.toHaveBeenCalled();
      });

      it('batch apply reports the foreign-site proposal as failed and leaves it PENDING', async () => {
        mockPrisma.agentProposal.findFirst.mockResolvedValue(foreignProposal());
        mockPrisma.workshopOrder.findMany.mockResolvedValueOnce([
          { site_id: 'site-graz', site: { name: 'Graz' } },
        ]);
        mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([
          'site-1',
          'site-graz',
        ]);

        const result = await service.batchApplyProposals({
          ids: [proposalId],
        });

        expect(result.results[0]).toMatchObject({
          id: proposalId,
          status: 'failed',
        });
        expect(mockPrisma.agentProposal.updateMany).not.toHaveBeenCalled();
      });
    });

    it('marks proposal FAILED with reason when domain execution fails (e.g. order not found)', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: { order_id: 'non-existent-order' },
      });
      mockPrisma.workshopOrder.findFirst.mockResolvedValueOnce(null);
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Workshop order non-existent-order not found',
      );

      expect(mockPrisma.agentProposal.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: proposalId,
          tenant_id: tenantId,
          status: {
            in: [AgentProposalStatus.PENDING, AgentProposalStatus.APPROVED],
          },
        },
        data: {
          status: AgentProposalStatus.FAILED,
          reason: 'Workshop order non-existent-order not found',
          decided_by: expect.any(String),
          decided_at: expect.any(Date),
        },
      });
    });

    it('rejects workshop_order.add_line when payload site_id does not match caller authorized site', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          site_id: 'other-site-999',
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Action payload site (other-site-999) does not match caller authorized site (site-1)',
      );

      expect(mockPrisma.agentProposal.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: proposalId,
          tenant_id: tenantId,
          status: {
            in: [AgentProposalStatus.PENDING, AgentProposalStatus.APPROVED],
          },
        },
        data: {
          status: AgentProposalStatus.FAILED,
          reason:
            'Action payload site (other-site-999) does not match caller authorized site (site-1)',
          decided_by: expect.any(String),
          decided_at: expect.any(Date),
        },
      });
    });

    it('rejects workshop_order.add_line when payload amount contradicts unit_price * quantity', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 600,
          quantity: 1,
          amount_eur: 50,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Payload amount (50) contradicts unit_price (600) * quantity (1) = 600',
      );
    });

    it('evaluates policy with unit_price * quantity when amount_eur is omitted', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 300,
          quantity: 2,
        },
      });
      mockPrisma.agentProposal.findFirst
        .mockResolvedValueOnce(proposal)
        .mockResolvedValueOnce({
          ...proposal,
          status: AgentProposalStatus.EXECUTED,
          decided_by: userId,
          decided_at: new Date(),
        });
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });

      await service.approveProposal(proposalId);

      expect(mockAgentPolicyService.evaluate).toHaveBeenCalledWith(
        {
          action_type: 'workshop_order.add_line',
          context: {
            amount_eur: 600,
          },
        },
        { skipAdminCheck: true },
      );
    });

    it('rejects workshop_order.add_line when unit_price is negative', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: -100,
          quantity: 1,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Line item unit_price cannot be negative',
      );
    });

    it('rejects workshop_order.add_line when amount_eur is negative', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 10,
          amount_eur: -50,
          quantity: 1,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Line item amount cannot be negative',
      );
    });

    it('rejects workshop_order.add_line when quantity is zero or negative', async () => {
      const zeroQtyProposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 50,
          quantity: 0,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(zeroQtyProposal);

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Line item quantity must be a positive number',
      );

      const negativeQtyProposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 50,
          quantity: -2,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(negativeQtyProposal);

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Line item quantity must be a positive number',
      );
    });

    it('rejects workshop_order.add_line when workshop order is already invoiced', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 50,
          quantity: 1,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.findFirst.mockResolvedValueOnce({
        id: 'wo-1',
        status: WorkshopOrderStatus.INVOICED,
        purpose: null,
        tasks: [{ id: 'task-1', line_items_version: 0 }],
      });

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Workshop order is already invoiced',
      );

      expect(mockPrisma.agentProposal.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: proposalId,
          tenant_id: tenantId,
          status: {
            in: [AgentProposalStatus.PENDING, AgentProposalStatus.APPROVED],
          },
        },
        data: {
          status: AgentProposalStatus.FAILED,
          reason: 'Workshop order is already invoiced',
          decided_by: expect.any(String),
          decided_at: expect.any(Date),
        },
      });
    });

    it('rejects workshop_order.add_line when stock-prep order is completed', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          unit_price: 50,
          quantity: 1,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.findFirst.mockResolvedValueOnce({
        id: 'wo-1',
        status: WorkshopOrderStatus.COMPLETED,
        purpose: WorkshopOrderPurpose.STOCK_PREP,
        tasks: [{ id: 'task-1', line_items_version: 0 }],
      });

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Completed stock-prep orders cannot be edited',
      );

      expect(mockPrisma.agentProposal.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: proposalId,
          tenant_id: tenantId,
          status: {
            in: [AgentProposalStatus.PENDING, AgentProposalStatus.APPROVED],
          },
        },
        data: {
          status: AgentProposalStatus.FAILED,
          reason: 'Completed stock-prep orders cannot be edited',
          decided_by: expect.any(String),
          decided_at: expect.any(Date),
        },
      });
    });

    it('executes add_line despite a stale expected_line_items_version (AUT-2220)', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          task_id: 'task-1',
          expected_line_items_version: 2,
          unit_price: 50,
          quantity: 1,
        },
      });
      mockPrisma.agentProposal.findFirst
        .mockResolvedValueOnce(proposal)
        .mockResolvedValueOnce({
          ...proposal,
          status: AgentProposalStatus.EXECUTED,
          decided_by: userId,
          decided_at: new Date(),
        });
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.findFirst.mockResolvedValueOnce({
        id: 'wo-1',
        status: WorkshopOrderStatus.IN_PROGRESS,
        purpose: null,
        tasks: [{ id: 'task-1', line_items_version: 5 }],
      });

      await service.approveProposal(proposalId);

      expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'task-1',
          tenant_id: tenantId,
          workshop_order: { site_id: 'site-1' },
        },
        data: { line_items_version: { increment: 1 } },
      });
      expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['one after the other', false],
      ['via batchApplyProposals', true],
    ])(
      'approves two add_line proposals on one task with the same expected version, %s (AUT-2220)',
      async (_label, viaBatch) => {
        const ids = ['prop-a', 'prop-b'];
        const proposals = ids.map((id) =>
          createMockProposal({
            id,
            action_type: 'workshop_order.add_line',
            payload_json: {
              order_id: 'wo-1',
              task_id: 'task-1',
              expected_line_items_version: 2,
              unit_price: 50,
              quantity: 1,
            },
          }),
        );
        mockPrisma.agentProposal.findFirst.mockImplementation(
          ({ where }: { where: { id: string } }) => {
            const found = proposals.find((p) => p.id === where.id);
            return Promise.resolve(
              found && executed.has(found.id)
                ? { ...found, status: AgentProposalStatus.EXECUTED }
                : found,
            );
          },
        );
        const executed = new Set<string>();
        mockPrisma.agentProposal.updateMany.mockImplementation(
          ({ where, data }: any) => {
            if (data.status === AgentProposalStatus.EXECUTED) {
              executed.add(where.id);
            }
            return Promise.resolve({ count: 1 });
          },
        );
        mockPrisma.workshopOrder.findFirst.mockResolvedValue({
          id: 'wo-1',
          status: WorkshopOrderStatus.IN_PROGRESS,
          purpose: null,
          tasks: [{ id: 'task-1', line_items_version: 2 }],
        });

        if (viaBatch) {
          const { results } = await service.batchApplyProposals({ ids });
          expect(results.map((r) => r.status)).toEqual(['applied', 'applied']);
        } else {
          for (const id of ids) {
            await expect(service.approveProposal(id)).resolves.toMatchObject({
              id,
              status: AgentProposalStatus.EXECUTED,
            });
          }
        }

        expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledTimes(2);
        expect(mockPrisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(2);
        for (const call of mockPrisma.workshopTaskLineItem.create.mock.calls) {
          expect(call[0].data).toMatchObject({
            tenant_id: tenantId,
            workshop_task_id: 'task-1',
          });
        }
      },
    );

    it('keeps the proposal PENDING with a plain hint when the target task is gone (AUT-2220)', async () => {
      const proposal = createMockProposal({
        action_type: 'workshop_order.add_line',
        payload_json: {
          order_id: 'wo-1',
          task_id: 'deleted-task',
          unit_price: 50,
          quantity: 1,
        },
      });
      mockPrisma.agentProposal.findFirst.mockResolvedValue(proposal);
      mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.findFirst.mockResolvedValueOnce({
        id: 'wo-1',
        status: WorkshopOrderStatus.IN_PROGRESS,
        purpose: null,
        tasks: [{ id: 'task-1', line_items_version: 4 }],
      });

      await expect(service.approveProposal(proposalId)).rejects.toThrow(
        'Order changed since the proposal was made; please review',
      );

      expect(mockPrisma.agentProposal.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: proposalId,
          tenant_id: tenantId,
          status: {
            in: [AgentProposalStatus.PENDING, AgentProposalStatus.APPROVED],
          },
        },
        data: {
          status: AgentProposalStatus.PENDING,
          reason: 'Order changed since the proposal was made; please review',
          decided_by: null,
          decided_at: null,
        },
      });
    });
  });
});
