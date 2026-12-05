import type {
  ScannerOperationCall,
  ScannerOperationHandler,
} from '../soap/scanner-operation-handler.js';
import type { ResultFields } from '../soap/soap-response.js';
import { serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import type {
  ScannerSiteRunner,
  ScannerSiteTarget,
} from '../scanner-site-runner.service.js';
import { readBoolean } from './depot-input.js';
import type { ScannerDepotReadService } from './depot-read.service.js';
import {
  serializeDepotOrder,
  serializeDepotStorageInfo,
} from './depot-serializer.js';
import type { ScannerDepotWriteService } from './depot-write.service.js';

/**
 * The six depot order operations (ADR-0044 section 9). Each runs in the request's storage site, maps the contract
 * and calls the tyre storage services through `ScannerDepotWriteService`; the handlers hold no tyre rule.
 */
export function createDepotHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerDepotReadService,
  writer: ScannerDepotWriteService,
): ScannerOperationHandler[] {
  const inSite = (
    { principal, context, request }: ScannerOperationCall,
    fn: (target: ScannerSiteTarget) => Promise<ResultFields>,
  ) =>
    runner.runInStorageSite(
      principal,
      context,
      readString(request, 'StorageLocation'),
      fn,
    );

  /** The written set as the contract's `DepotOrder`, read after the write. */
  const orderAfter = async (id: string, target: ScannerSiteTarget) => [
    serializeDepotOrder(await reader.findById(id, target)),
  ];

  return [
    {
      operation: 'GetDepotOrders',
      handle: (call) =>
        inSite(call, async (target) => {
          const orders = await reader.find(
            readString(call.request, 'Filter'),
            target,
          );
          return [
            serializeGroup(
              'DepotOrders',
              orders.map((order) => serializeDepotOrder(order)),
            ),
          ];
        }),
    },
    {
      operation: 'GetDepotOrderStorageInfo',
      handle: (call) =>
        inSite(call, async (target) => {
          const info = await reader.storageInfo(
            readString(call.request, 'Code'),
            target,
          );
          return [serializeDepotStorageInfo(info, info.orders)];
        }),
    },
    {
      operation: 'AssignStorageToDepotOrder',
      handle: (call) =>
        inSite(call, async (target) => {
          await writer.assign(
            {
              id: readString(call.request, 'Id'),
              storageCode: readString(call.request, 'StorageCode'),
              force: readBoolean(call.request, 'Force'),
            },
            target,
          );
          return [];
        }),
    },
    {
      operation: 'RemoveDepotOrderFromStorage',
      handle: (call) =>
        inSite(call, async (target) => {
          await writer.remove(readString(call.request, 'Id'), target);
          return [];
        }),
    },
    {
      operation: 'RecordTireConditionsForDepotOrder',
      handle: (call) =>
        inSite(call, async (target) =>
          orderAfter(
            await writer.recordConditions(
              readString(call.request, 'Id'),
              call.request,
              target,
            ),
            target,
          ),
        ),
    },
    {
      operation: 'RecordWheelSetSpecificationForDepotOrder',
      handle: (call) =>
        inSite(call, async (target) =>
          orderAfter(
            await writer.recordSpecification(
              readString(call.request, 'Id'),
              call.request,
              target,
            ),
            target,
          ),
        ),
    },
  ];
}
