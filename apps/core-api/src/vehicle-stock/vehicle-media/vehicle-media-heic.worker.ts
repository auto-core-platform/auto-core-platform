import sharp from 'sharp';

type HeicImage = {
  width: number;
  height: number;
  decode: () => Promise<{
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }>;
};

// The package ships no types, so it is loaded with the shape used here. The
// specifier is a plain string so that TypeScript does not look for them.
const HEIC_DECODE_PACKAGE: string = 'heic-decode';

type HeicDecodeModule = {
  default: { all: (input: { buffer: Uint8Array }) => Promise<HeicImage[]> };
};

export type HeicWorkerRequest = {
  bytes: Buffer;
  maxPixels: number;
  maxEdge: number;
};
export type HeicWorkerResponse =
  | { type: 'result'; bytes: Buffer }
  | { type: 'error'; reason: 'too_many_pixels' | 'unreadable' };

process.once('message', (message: HeicWorkerRequest) => {
  void convert(message);
});

async function convert({
  bytes,
  maxPixels,
  maxEdge,
}: HeicWorkerRequest): Promise<void> {
  try {
    // Loaded here so the message listener above is registered without delay.
    const { default: decodeHeic } = (await import(
      HEIC_DECODE_PACKAGE
    )) as HeicDecodeModule;
    const [image] = await decodeHeic.all({ buffer: bytes });
    if (image.width * image.height > maxPixels) {
      send({ type: 'error', reason: 'too_many_pixels' });
      return;
    }
    const { width, height, data } = await image.decode();
    const jpeg = await sharp(Buffer.from(data.buffer), {
      raw: { width, height, channels: 4 },
      limitInputPixels: maxPixels,
    })
      .removeAlpha()
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 92 })
      .toBuffer();
    send({ type: 'result', bytes: jpeg });
  } catch {
    send({ type: 'error', reason: 'unreadable' });
  }
}

function send(response: HeicWorkerResponse): void {
  process.send?.(response);
}
