import { WorkshopEstimateStatus } from '@prisma/client';

export type EstimateVersionFixture = {
  id: string;
  version: number;
  status: WorkshopEstimateStatus;
  createdAt: Date;
  sent_at: Date | null;
  valid_until: Date | null;
  total_net: null;
  total_gross: null;
  approvals: [];
  overruns: [];
  estimate: {
    estimate_number: string;
    workshop_order_id: string;
    site_id: string;
    workshop_order: {
      customer_id: string | null;
      order_number: string;
    };
  };
};

export function compareEstimateVersionsDesc(
  left: EstimateVersionFixture,
  right: EstimateVersionFixture,
) {
  const diff = right.createdAt.getTime() - left.createdAt.getTime();
  return diff !== 0 ? diff : left.id.localeCompare(right.id);
}
