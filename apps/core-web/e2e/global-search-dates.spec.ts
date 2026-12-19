import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';

/**
 * AUT-2525: dates in Strg+K hits show a four-digit year (TT.MM.JJJJ, HH:mm; EN: dd/mm/yyyy, HH:mm).
 * The API is mocked; the mock formats the subtitle by the `lang` the web sends, like the providers do.
 */

const TWO_DIGIT_YEAR = /\b\d{2}[./]\d{2}[./]\d{2}\b(?!\d)/;
const DATES = {
  de: { appointment: '24.10.2026, 11:00', booking: '17.12.2026, 08:00' },
  en: { appointment: '24/10/2026, 11:00', booking: '17/12/2026, 08:00' },
} as const;
const PLACEHOLDERS = { de: 'Teile, Kunden, Fahrzeuge, Aufträge…', en: 'Search parts, customers, vehicles, jobs…' } as const;

async function mockDateSearch(page: Page, langs: string[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => {
    const { lang } = route.request().postDataJSON() as { lang: 'de' | 'en' };
    langs.push(lang);
    const dates = DATES[lang];
    const groups = [
      {
        type: 'appointment',
        results: [
          { type: 'appointment', id: 'a0000000-0000-4000-8000-000000000001', title: 'WO-2026-0042', subtitle: `${dates.appointment} · Anna Alpin · W-123UA`, href: '/workshop/orders/a0000000-0000-4000-8000-000000000001', score: 1 },
        ],
      },
      {
        type: 'booking_request',
        results: [
          { type: 'booking_request', id: 'b0000000-0000-4000-8000-000000000002', title: 'Berta Beispiel', subtitle: `W-123UA · ${dates.booking}`, href: '/workshop/booking-requests?q=W-123UA', score: 1 },
        ],
      },
    ];
    return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: groups.map((group) => `${JSON.stringify(group)}\n`).join('') });
  });
}

for (const lang of ['de', 'en'] as const) {
  for (const width of [375, 1280]) {
    test(`AUT-2525: WHEN a customer with an appointment and a booking request is searched in ${lang.toUpperCase()} THEN both groups show a four-digit year at ${width}px`, async ({ page }, testInfo) => {
      const langs: string[] = [];
      await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), lang);
      await mockDateSearch(page, langs);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/dashboard');
      // The sidebar trigger is part of the shell on desktop and mobile; the palette shortcut works once it is there.
      const sidebarLabel = lang === 'de' ? 'Seitenleiste ein- oder ausblenden' : 'Show or hide the sidebar';
      await expect(page.locator('#main-content').getByRole('button', { name: sidebarLabel })).toBeVisible();
      await page.keyboard.press('ControlOrMeta+k');
      const input = page.getByPlaceholder(PLACEHOLDERS[lang]);
      await expect(input).toBeVisible();
      await input.fill('W-123UA');

      const appointment = page.getByRole('option', { name: /WO-2026-0042/ });
      const booking = page.getByRole('option', { name: /Berta Beispiel/ });
      await expect(appointment).toContainText(DATES[lang].appointment);
      await expect(booking).toContainText(DATES[lang].booking);
      // Anti-criterion: no date with a two-digit year anywhere in the palette results.
      const text = [await appointment.innerText(), await booking.innerText()].join('\n');
      expect(text).not.toMatch(TWO_DIGIT_YEAR);
      expect(langs).toContain(lang);
      await appointment.scrollIntoViewIfNeeded();
      await testInfo.attach(`palette-dates-four-digit-year-${lang}-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
}
