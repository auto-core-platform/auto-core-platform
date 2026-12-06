import {
  inStorageSite,
  type ScannerOperationCall,
  type ScannerOperationHandler,
} from '../soap/scanner-operation-handler.js';
import type { ScannerSiteRunner } from '../scanner-site-runner.service.js';
import { serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import { readReference } from '../orders/order-input.js';
import { readCount, readRequired } from './inventory-input.js';
import type { ScannerInventoryReadService } from './inventory-read.service.js';
import {
  serializeCount,
  serializeCountLine,
  serializeCountSummary,
} from './inventory-serializer.js';
import type { ScannerInventoryWriteService } from './inventory-write.service.js';
import { refuse } from '../scanner-request-resolver.service.js';

/**
 * The inventory acquisition operations (ADR-0044 section 8). Each runs in the request's storage site. The
 * scanner only reads counts and writes entries: there is no operation that creates, completes or posts one.
 */
export function createInventoryHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerInventoryReadService,
  writer: ScannerInventoryWriteService,
): ScannerOperationHandler[] {
  const inSite = inStorageSite(runner);

  /** The linked user who counts; the site runner already refused an unlinked one. */
  const counterOf = (call: ScannerOperationCall): string => {
    const userId = call.context.tenantUserId;
    if (!userId) {
      throw refuse(call.principal, 'SCANNER_USER_NOT_LINKED');
    }
    return userId;
  };

  return [
    {
      operation: 'GetInventoryAcquisitionSummaries',
      handle: (call) =>
        inSite(call, async (target) => [
          serializeGroup(
            'InventoryAcquisitionSummaries',
            (await reader.summaries(target)).map(serializeCountSummary),
          ),
        ]),
    },
    {
      operation: 'GetInventoryAcquisition',
      handle: (call) =>
        inSite(call, async (target) => {
          const count = await reader.resolve(
            {
              number: readRequired(call.request, 'InventoryAcquisitionNumber'),
            },
            target,
          );
          return [serializeCount(await reader.load(count.id, target))];
        }),
    },
    {
      operation: 'InitInventoryAcquisition',
      handle: (call) =>
        inSite(call, async (target) => {
          const count = await reader.resolve(
            { id: readRequired(call.request, 'Id') },
            target,
          );
          await writer.start(count, call.principal.tenantId, target);
          return [serializeCount(await reader.load(count.id, target))];
        }),
    },
    {
      operation: 'AddInventoryAcquisitionLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const { request } = call;
          const count = await reader.resolve(
            { id: readRequired(request, 'InventoryAcquisitionId') },
            target,
          );
          const lineId = await writer.addLine(
            count,
            {
              articleNumber: readRequired(request, 'ArticleNumber'),
              storageCode: readRequired(request, 'StorageCode'),
            },
            call.principal.tenantId,
            target,
          );
          return [
            serializeCountLine(
              'LineItem',
              await reader.loadLine(count.id, lineId, count.blind_count),
            ),
          ];
        }),
    },
    {
      operation: 'UpdateInventoryAcquisitionLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const { request } = call;
          const count = await reader.resolve(
            readReference(
              request,
              'InventoryAcquisitionId',
              'InventoryAcquisitionNumber',
            ),
            target,
          );
          const userId = counterOf(call);
          const lineId = await writer.writeEntry(
            count,
            {
              lineId:
                readString(request, 'InventoryAcquisitionLineItemId')?.trim() ||
                undefined,
              articleNumber:
                readString(request, 'ArticleNumber')?.trim() || undefined,
              storageCode:
                readString(request, 'StorageCode')?.trim() || undefined,
            },
            {
              quantity: readCount(request, 'Quantity'),
              userId,
              installationId:
                readString(request, 'InstallationId')?.trim() || null,
            },
            call.principal.tenantId,
            target,
          );
          return [
            serializeCountLine(
              'LineItem',
              await reader.loadLine(count.id, lineId, count.blind_count),
            ),
            serializeGroup('RelatedLineItems', []),
          ];
        }),
    },
    {
      operation: 'FinishInventoryAcquisition',
      handle: (call) =>
        inSite(call, async (target) => {
          const count = await reader.resolve(
            readReference(
              call.request,
              'InventoryAcquisitionId',
              'InventoryAcquisitionNumber',
            ),
            target,
          );
          const userId = counterOf(call);
          await writer.finish(count, userId, call.principal.tenantId, target);
          return [];
        }),
    },
  ];
}
