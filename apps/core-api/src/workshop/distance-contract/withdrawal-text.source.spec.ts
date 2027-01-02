import { renderWithdrawalTexts } from './withdrawal-text.render.js';
import { fakeSeller } from './distance-contract.spec.support.js';
import { CodeWithdrawalTextSource } from './withdrawal-text.source.js';

describe('CodeWithdrawalTextSource (AUT-4239)', () => {
  const source = new CodeWithdrawalTextSource();

  it('has no bundle for DE until the official wording is in', () => {
    expect(source.find('DE')).toBeNull();
  });

  it('keeps the Austrian wording of version at-fagg-2026-10-01 unchanged', () => {
    // A changed hash means changed legal wording: ship it under a new version, after comparing with the annex.
    expect(renderWithdrawalTexts(source, fakeSeller())).toMatchObject({
      version: 'at-fagg-2026-10-01',
      sha256:
        '4c257799b20e49692c71fa68eb3bef0e72b36cc69741b42392921981b7c5655d',
    });
  });

  it('renders no Austrian texts for a seller without a phone number', () => {
    expect(
      renderWithdrawalTexts(source, fakeSeller({ phone: null })),
    ).toBeNull();
  });
});
