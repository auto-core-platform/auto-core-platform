import { WeeklyReportPdfRenderer } from './weekly-report-pdf.renderer.js';

describe('WeeklyReportPdfRenderer', () => {
  it('opens a JavaScript-free page with the default-deny request guard and closes it on failure', async () => {
    const page = {
      route: jest.fn().mockResolvedValue(undefined),
      setContent: jest.fn().mockResolvedValue(undefined),
      pdf: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4')),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const browser = { newPage: jest.fn().mockResolvedValue(page) };
    const browserService = {
      getBrowser: jest.fn().mockResolvedValue(browser),
      withTimeout: jest.fn((promise: Promise<Buffer>) => promise),
    };
    const renderer = new WeeklyReportPdfRenderer(browserService as never);

    // Incomplete data makes the layout throw after the page is set up: the page must still be closed.
    await expect(renderer.render({} as never)).rejects.toThrow(TypeError);

    expect(browser.newPage).toHaveBeenCalledWith({ javaScriptEnabled: false });
    expect(page.route).toHaveBeenCalledWith('**/*', expect.any(Function));
    expect(page.close).toHaveBeenCalledTimes(1);
  });
});
