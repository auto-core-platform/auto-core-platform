import type { WorkshopIntakeChannel } from '@prisma/client';
import type { EstimateSignatureInput } from './workshop-estimate-signature.service.js';

/** Whether the send also emails the approval link to the customer (ADR-0025 §5 to §8). */
export interface EstimateSendOptions {
  notifyCustomerByEmail: boolean;
  /** Gross total the sender saw; a send with a different total is refused (AUT-3874). */
  expectedTotalGross?: string;
  /** The advisor's answer whether the customer was in the shop (AUT-3885). */
  intakeChannel?: WorkshopIntakeChannel;
  /** When set, overrides the default 14-day validity end (must be after valid_from). */
  validUntilOverride?: Date;
  /** Send to autosign for the customer's signature; the send channel is then AUTOSIGN (ADR-0049 §3.2). */
  signature?: EstimateSignatureInput;
}
