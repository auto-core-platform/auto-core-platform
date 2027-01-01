import { createE2eApp } from './helpers/e2e-suite.js';

describe('createE2eApp start limit (AUT-4948)', () => {
  it('WHEN a suite starts a fourth app THEN it fails and names the fix', async () => {
    // Stops each start before the app is built: only the count matters here.
    const start = () =>
      createE2eApp(() => {
        throw new Error('start allowed');
      });

    for (let n = 1; n <= 3; n += 1) {
      await expect(start()).rejects.toThrow('start allowed');
    }
    await expect(start()).rejects.toThrow(
      /more than 3 times.*Start it once in beforeAll/,
    );
  });
});
