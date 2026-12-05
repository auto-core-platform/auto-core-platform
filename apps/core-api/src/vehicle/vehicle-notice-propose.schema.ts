import { z } from 'zod';
import { optionalMcpCommandIdSchema } from '../customer/customer-propose.schema.js';

/** Note types an agent may propose; campaigns and recalls come from import or the manufacturer. */
export const VEHICLE_NOTICE_PROPOSE_TYPES = ['REMARK', 'WARNING'] as const;

/**
 * Input of the MCP tool `propose_vehicle_notice_create`. The schema is closed:
 * campaign, recall, and due-date notices are never written by an agent.
 */
export const proposeVehicleNoticeCreateInputSchema = z
  .object({
    vehicle_id: z.string().uuid().describe('ID of the vehicle to annotate'),
    type: z
      .enum(VEHICLE_NOTICE_PROPOSE_TYPES)
      .describe('REMARK for a neutral note, WARNING for a risk to flag'),
    title: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .describe('Short headline of the notice'),
    body: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .optional()
      .describe('Optional detail text of the notice'),
    ...optionalMcpCommandIdSchema,
  })
  .strict();

export type ProposeVehicleNoticeCreateInput = z.infer<
  typeof proposeVehicleNoticeCreateInputSchema
>;
