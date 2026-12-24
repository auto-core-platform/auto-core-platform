import type {
  CustomerMergeFieldGroup,
  CustomerMergeSide,
} from './customer-merge.fields.js';

export type CustomerMergePair = {
  tenantId: string;
  sourceId: string;
  targetId: string;
  fieldSources: Record<CustomerMergeFieldGroup, CustomerMergeSide>;
  now: Date;
};
