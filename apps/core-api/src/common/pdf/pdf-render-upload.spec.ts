import { renderAndUploadPdf } from './pdf-render-upload.js';
import { resolvePdfStorageBucket } from './pdf-bucket.js';

describe('renderAndUploadPdf', () => {
  const uploadResult = {
    bucket: 'bucket',
    key: 'docs/test.pdf',
    etag: 'etag-1',
  };

  it('renders and uploads on first success', async () => {
    const render = jest.fn().mockResolvedValue(Buffer.from('pdf'));
    const upload = jest.fn().mockResolvedValue(uploadResult);

    await expect(renderAndUploadPdf({ render, upload })).resolves.toEqual(
      uploadResult,
    );

    expect(render).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(Buffer.from('pdf'));
  });

  it('retries transient failures and eventually succeeds', async () => {
    const render = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(Buffer.from('pdf'));
    const upload = jest.fn().mockResolvedValue(uploadResult);
    const onRetry = jest.fn();

    await expect(
      renderAndUploadPdf({ render, upload, onRetry }),
    ).resolves.toEqual(uploadResult);

    expect(render).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('does not retry a missing bucket configuration', async () => {
    const render = jest.fn().mockResolvedValue(Buffer.from('pdf'));
    const upload = jest.fn().mockImplementation(() => {
      resolvePdfStorageBucket({});
    });

    await expect(renderAndUploadPdf({ render, upload })).rejects.toThrow(
      'INVOICE_PDF_BUCKET environment variable is not configured',
    );

    expect(render).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('does not retry 4xx client errors', async () => {
    const clientError = Object.assign(new Error('bad request'), {
      status: 400,
    });
    const render = jest.fn().mockRejectedValue(clientError);
    const upload = jest.fn();

    await expect(renderAndUploadPdf({ render, upload })).rejects.toThrow(
      'bad request',
    );

    expect(render).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
  });

  it('does not schedule background retries after bailing on a 4xx client error', async () => {
    jest.useFakeTimers();
    try {
      const clientError = Object.assign(new Error('unprocessable'), {
        status: 422,
      });
      const render = jest.fn().mockRejectedValue(clientError);
      const upload = jest.fn();
      const onRetry = jest.fn();

      await expect(
        renderAndUploadPdf({ render, upload, onRetry }),
      ).rejects.toThrow('unprocessable');

      // The longest wait is 4 s; run well past every possible retry slot to
      // catch renders scheduled after the client error.
      await jest.advanceTimersByTimeAsync(30_000);

      expect(render).toHaveBeenCalledTimes(1);
      expect(onRetry).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('waits and final error', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    function start(errors: unknown[]) {
      const render = jest.fn();
      for (const error of errors) render.mockRejectedValueOnce(error);
      const onRetry = jest.fn();
      const settled = renderAndUploadPdf({
        render,
        upload: jest.fn().mockResolvedValue(uploadResult),
        onRetry,
      }).then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      return { render, onRetry, settled };
    }

    it.each([
      { random: 0, first: 1000, second: 2000 },
      { random: 0.5, first: 1500, second: 3000 },
      { random: 0.999, first: 1999, second: 3998 },
    ])(
      'waits $first ms and then $second ms with random $random',
      async ({ random, first, second }) => {
        jest.spyOn(Math, 'random').mockReturnValue(random);
        const errors = [new Error('a'), new Error('b'), new Error('c')];
        const { render, onRetry, settled } = start(errors);

        // onRetry reports a failure before the wait, with the failed attempt.
        await jest.advanceTimersByTimeAsync(0);
        expect(onRetry.mock.calls).toEqual([[errors[0], 1]]);
        await jest.advanceTimersByTimeAsync(first - 1);
        expect(render).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(render).toHaveBeenCalledTimes(2);
        expect(onRetry.mock.calls[1]).toEqual([errors[1], 2]);

        await jest.advanceTimersByTimeAsync(second - 1);
        expect(render).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1);
        expect(render).toHaveBeenCalledTimes(3);

        // No report after the last attempt, no fourth attempt.
        await expect(settled).resolves.toEqual({ error: errors[2] });
        await jest.advanceTimersByTimeAsync(30_000);
        expect(render).toHaveBeenCalledTimes(3);
        expect(onRetry).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      { messages: ['a', 'b', 'c'], thrown: 2 },
      { messages: ['a', 'a', 'b'], thrown: 1 },
      { messages: ['a', 'b', 'a'], thrown: 2 },
      { messages: ['a', 'b', 'b'], thrown: 2 },
    ])(
      'throws the latest error with the most frequent message of $messages',
      async ({ messages, thrown }) => {
        const errors = messages.map((message) => new Error(message));
        const { settled } = start(errors);
        await jest.advanceTimersByTimeAsync(10_000);
        const outcome = await settled;
        expect('error' in outcome && outcome.error).toBe(errors[thrown]);
      },
    );

    it('throws a client error of a later attempt at once', async () => {
      const clientError = Object.assign(new Error('gone'), { status: 410 });
      const { render, onRetry, settled } = start([
        new Error('network'),
        clientError,
      ]);
      await jest.advanceTimersByTimeAsync(2000);
      await expect(settled).resolves.toEqual({ error: clientError });
      await jest.advanceTimersByTimeAsync(30_000);
      expect(render).toHaveBeenCalledTimes(2);
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });
});
