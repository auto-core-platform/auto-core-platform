import { createIntegrationsTranslator } from '../../../common/i18n/integrations-i18n.js';
import type { ScannerLocaleService } from '../soap/scanner-locale.service.js';
import type { ScannerOperationCall } from '../soap/scanner-operation-handler.js';
import { readString } from '../soap/soap-xml.js';
import type { PickingTexts } from './picking-serializer.js';

/** The picking texts in the linked user's language (German or English, with a locale-specific date). */
export async function pickingTextsOf(
  locales: ScannerLocaleService,
  call: ScannerOperationCall,
): Promise<PickingTexts> {
  const language = await locales.resolve(
    call.principal,
    readString(call.request, 'UserId'),
  );
  const t = createIntegrationsTranslator(language);
  const dates = new Intl.DateTimeFormat(language === 'de' ? 'de-AT' : 'en-GB', {
    timeZone: 'UTC',
    dateStyle: 'medium',
  });
  return {
    type: () => t('scanner.picking.type'),
    unit: () => t('scanner.picking.unit'),
    listName: (list) =>
      t(
        list.kind === 'today'
          ? 'scanner.picking.listToday'
          : 'scanner.picking.listNext',
        {
          date: dates.format(new Date(`${list.date}T00:00:00Z`)),
          warehouse: list.warehouseName,
        },
      ),
  };
}
