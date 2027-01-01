import { PickType } from '@nestjs/swagger';
import { CreateWorkshopOrderDto } from '../../workshop/dto/create-workshop-order.dto.js';

/**
 * AUT-3910: the Zulassungsschein only supplies customer and vehicle; everything else the advisor entered in the intake
 * dialog is the same data as for any other intake, so km and fuel level are required here too.
 */
export class CreateRegistrationIntakeOrderDto extends PickType(
  CreateWorkshopOrderDto,
  [
    'odometer',
    'fuelLevel',
    'odometerUnreadable',
    'fuelLevelUnreadable',
    'reportedIssue',
    'notes',
    'expectedReportedIssue',
    'expectedNotes',
    'pickupPromisedAt',
    'callbackPhone',
    'approvalLimitCents',
    'scheduledStartAt',
    'scheduledEndAt',
    'scheduledOrderId',
    'createSeparate',
    'confirmedOpenOrderIds',
    // AUT-4624: "other payer" after a refused one, on this tab too.
    'billToCustomerId',
    // AUT-3911: "Wer zahlt?".
    'defaultCostBearer',
    'overrideCustomerBlock',
    'blockOverrideReason',
    // AUT-3922: the due §57a ticked on this tab too.
    'createPickerlTask',
    'pickerlWithIntake',
    // AUT-4907: taking over an appointment on this tab releases its work too.
    'creditLimitReason',
  ] as const,
) {}
