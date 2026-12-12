import { BadRequestError } from '../../../common/errors/application-errors.js';
import type { ScannerSiteRunner } from '../scanner-site-runner.service.js';
import type { ScannerLocaleService } from '../soap/scanner-locale.service.js';
import {
  inStorageSite,
  type ScannerOperationCall,
  type ScannerOperationHandler,
} from '../soap/scanner-operation-handler.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import { parsePickInput, readListNumber } from './picking-input.js';
import {
  serializePickingLine,
  serializePickingList,
  serializePickingSummary,
} from './picking-serializer.js';
import { pickingTextsOf } from './picking-texts.js';
import type { ScannerPickingReadService } from './picking-read.service.js';
import type { ScannerPickingWriteService } from './picking-write.service.js';

/** The one picking type this integration serves: the tyre hotel's `DepotOrder` (ADR-0044 section 14). */
export const DEPOT_ORDER = 'DepotOrder';

/**
 * The tyre hotel picking lists: discovery, detail and open read the day's assigned sets and book nothing. The scan
 * of a label (`PickLineItem`) checks the assigned set out once (AUT-2443); `FinishPickingList` only acknowledges.
 */
export function createPickingHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerPickingReadService,
  writer: ScannerPickingWriteService,
  locales: ScannerLocaleService,
): ScannerOperationHandler[] {
  const inSite = inStorageSite(runner);

  const textsOf = (call: ScannerOperationCall) => pickingTextsOf(locales, call);

  return [
    {
      operation: 'GetPickingListSummaries',
      handle: (call) =>
        inSite(call, async (target) => {
          const type = readString(call.request, 'Type')?.trim() || DEPOT_ORDER;
          if (type !== DEPOT_ORDER) {
            throw new BadRequestError(`Unsupported picking type ${type}`);
          }
          const texts = await textsOf(call);
          return [
            serializeField('Type', DEPOT_ORDER),
            serializeField('DescriptiveType', texts.type()),
            serializeGroup(
              'PickingListSummaries',
              (await reader.summaries(target)).map((list) =>
                serializePickingSummary(list, texts),
              ),
            ),
          ];
        }),
    },
    {
      operation: 'GetPickingLists',
      handle: (call) =>
        inSite(call, async (target) => {
          const texts = await textsOf(call);
          const lists = await reader.find(
            target,
            readString(call.request, 'Filter'),
          );
          return [
            serializeGroup(
              'PickingLists',
              lists.map((list) => serializePickingList(list, texts)),
            ),
          ];
        }),
    },
    {
      operation: 'InitPickingList',
      handle: (call) =>
        inSite(call, async (target) => {
          const number =
            readString(call.request, 'Number')?.trim() ||
            readString(call.request, 'Id');
          const list = await reader.open(target, number);
          return [serializePickingList(list, await textsOf(call))];
        }),
    },
    {
      operation: 'PickLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const line = await writer.pick(parsePickInput(call.request), target);
          return [
            serializePickingLine(line, (await textsOf(call)).unit()),
            serializeGroup('RelatedLineItems', []),
          ];
        }),
    },
    {
      operation: 'FinishPickingList',
      handle: (call) =>
        inSite(call, async (target) => {
          // Every scan already posted its check-out: finishing books nothing and open lines stay available.
          await reader.open(
            target,
            readListNumber(call.request, ['Id', 'Number']),
          );
          return [];
        }),
    },
  ];
}
