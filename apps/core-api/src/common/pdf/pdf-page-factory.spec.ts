import { openGuardedPdfPage } from './pdf-page-factory.js';

describe('openGuardedPdfPage', () => {
  it('opens the page with JavaScript disabled and installs the default-deny guard', async () => {
    const page = {
      route: jest.fn().mockResolvedValue(undefined),
      close: jest.fn(),
    };
    const browser = { newPage: jest.fn().mockResolvedValue(page) };

    await expect(openGuardedPdfPage(browser as never)).resolves.toBe(page);

    expect(browser.newPage).toHaveBeenCalledWith({ javaScriptEnabled: false });
    expect(page.route).toHaveBeenCalledWith('**/*', expect.any(Function));
  });

  it('closes the page when installing the guard fails', async () => {
    const page = {
      route: jest.fn().mockRejectedValue(new Error('route failed')),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const browser = { newPage: jest.fn().mockResolvedValue(page) };

    await expect(openGuardedPdfPage(browser as never)).rejects.toThrow(
      'route failed',
    );
    expect(page.close).toHaveBeenCalledTimes(1);
  });
});
