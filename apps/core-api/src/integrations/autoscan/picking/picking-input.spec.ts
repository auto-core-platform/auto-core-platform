import { describe, expect, it } from 'vitest';
import { parsePickInput, readListNumber } from './picking-input.js';

const request = (fields: Record<string, string>) => ({
  PickingLineItemId: 'line-1',
  PickingListId: 'DO:2026-12-11:WH-1',
  PickedQuantity: '1.000',
  ...fields,
});

describe('PickLineItem input (AUT-2443)', () => {
  it('reads the list, the line and the optional set number', () => {
    expect(parsePickInput(request({ Number: ' TS-1 ' }))).toEqual({
      listNumber: 'DO:2026-12-11:WH-1',
      lineId: 'line-1',
      setNumber: 'TS-1',
    });
  });

  it.each(['0', '2', '0.5', '', 'abc'])(
    'refuses the quantity %o: only one whole set is picked',
    (PickedQuantity) => {
      expect(() => parsePickInput(request({ PickedQuantity }))).toThrow(
        expect.objectContaining({ soapStatusCode: 'A10604' }),
      );
    },
  );

  it('refuses a request without a line', () => {
    expect(() => parsePickInput(request({ PickingLineItemId: ' ' }))).toThrow(
      'PickingLineItemId is required',
    );
  });

  it('accepts the list number alone and refuses two different list identities', () => {
    expect(
      readListNumber({ PickingListNumber: 'DO:x' }, [
        'PickingListId',
        'PickingListNumber',
      ]),
    ).toBe('DO:x');
    expect(() =>
      readListNumber({ PickingListId: 'DO:a', PickingListNumber: 'DO:b' }, [
        'PickingListId',
        'PickingListNumber',
      ]),
    ).toThrow(expect.objectContaining({ soapStatusCode: 'A10604' }));
    expect(() => readListNumber({}, ['Id', 'Number'])).toThrow(
      'The picking list is required',
    );
  });
});
