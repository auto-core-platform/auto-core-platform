import { describe, expect, it } from 'vitest';
import {
  expectConforms,
  resultOf,
} from '../soap/contract-conformance.spec.support.js';
import { serializeGroup, serializeResult } from '../soap/soap-response.js';
import {
  serializePickingLine,
  serializePickingList,
  serializePickingSummary,
  type PickingTexts,
} from './picking-serializer.js';
import type { PickingLineView, PickingListView } from './picking-view.js';

const base = { statusCode: '0', message: 'OK', displayMessage: '' };
const texts: PickingTexts = {
  type: () => 'Tyre hotel pick list',
  unit: () => 'Set',
  listName: (list) => `Today, ${list.date} – ${list.warehouseName}`,
};

const line = (overrides: Partial<PickingLineView> = {}): PickingLineView => ({
  id: 'assignment-1',
  setNumber: 'TS-000001',
  setLabel: 'Winter <205/55> & rims',
  rackCode: 'R-1',
  rackName: 'Rack 1',
  binLabel: 'B1',
  plate: 'W-1234X',
  orderNumber: 'WO-1',
  startsAt: '2026-12-11T09:00:00.000Z',
  time: '10:00',
  pickedAt: null,
  ...overrides,
});

const list = (lines: PickingLineView[]): PickingListView => ({
  number: 'DO:2026-12-11:WH-1',
  date: '2026-12-11',
  kind: 'today',
  warehouseName: 'Tyre hotel',
  lines,
  picked: lines.filter((l) => l.pickedAt).length,
});

describe('tyre hotel picking responses conform to the WSDL types (AUT-2441)', () => {
  it('GetPickingListSummaries counts whole sets and an empty category is an empty collection', () => {
    const open = serializeResult('GetPickingListSummaries', base, [
      '<Type>DepotOrder</Type>',
      '<DescriptiveType>Tyre hotel pick list</DescriptiveType>',
      serializeGroup('PickingListSummaries', [
        serializePickingSummary(
          list([
            line(),
            line({ id: 'a2', pickedAt: '2026-12-11T08:00:00.000Z' }),
          ]),
          texts,
        ),
      ]),
    ]);
    expectConforms(
      resultOf(open, 'GetPickingListSummaries'),
      'GetPickingListSummariesResponse',
    );
    expect(open).toContain('<Number>DO:2026-12-11:WH-1</Number>');
    expect(open).toContain('<ActualQuantity>1.000</ActualQuantity>');
    expect(open).toContain('<TargetQuantity>2.000</TargetQuantity>');

    const empty = serializeResult('GetPickingListSummaries', base, [
      '<Type>DepotOrder</Type>',
      '<DescriptiveType>Tyre hotel pick list</DescriptiveType>',
      serializeGroup('PickingListSummaries', []),
    ]);
    expectConforms(
      resultOf(empty, 'GetPickingListSummaries'),
      'GetPickingListSummariesResponse',
    );
    expect(empty).toContain('<PickingListSummaries></PickingListSummaries>');
  });

  it('GetPickingLists and InitPickingList carry stable ids, the label code and no pick-all', () => {
    const picked = line({ id: 'a2', pickedAt: '2026-12-11T08:00:00.000Z' });
    const detail = serializePickingList(list([line(), picked]), texts);

    const many = serializeResult('GetPickingLists', base, [
      serializeGroup('PickingLists', [detail]),
    ]);
    expectConforms(
      resultOf(many, 'GetPickingLists'),
      'GetPickingListsResponse',
    );
    const one = serializeResult('InitPickingList', base, [detail]);
    expectConforms(resultOf(one, 'InitPickingList'), 'InitPickingListResponse');

    expect(one).toContain('<Id>DO:2026-12-11:WH-1</Id>');
    expect(one).toContain('<Id>assignment-1</Id>');
    expect(one).toContain('<EnablePickAll>false</EnablePickAll>');
    expect(one).toContain('Winter &lt;205/55&gt; &amp; rims');
    expect(one).toContain('<Value>TS-000001</Value>');
    expect(one).toContain('<ReferenceNumber>WO-1</ReferenceNumber>');
    expect(one).toContain(
      '<AdditionalInfo>W-1234X · WO-1 · 10:00</AdditionalInfo>',
    );
    expect(one).toContain('<DescriptiveCode>R-1 / B1</DescriptiveCode>');
    // Open line: 0/1 and still to pick; picked line: 1/1, finished, nothing left to pick from.
    expect(one).toContain('<ActualQuantity>0.000</ActualQuantity>');
    expect(one).toContain('<IsPickingFinished>false</IsPickingFinished>');
    expect(one).toContain('<ActualQuantity>1.000</ActualQuantity>');
    expect(one).toContain('<IsPickingFinished>true</IsPickingFinished>');
    expect(one).toContain('<PickingRecord>');
  });

  it('PickLineItem returns the updated typed line as 1/1 and FinishPickingList is a bare acknowledgement (AUT-2443)', () => {
    const picked = serializePickingLine(
      line({ pickedAt: '2026-12-11T08:00:00.000Z' }),
      'Set',
    );
    const pick = serializeResult('PickLineItem', base, [
      picked,
      serializeGroup('RelatedLineItems', []),
    ]);
    expectConforms(resultOf(pick, 'PickLineItem'), 'PickLineItemResponse');
    expect(pick).toContain('<ActualQuantity>1.000</ActualQuantity>');
    expect(pick).toContain('<TargetQuantity>1.000</TargetQuantity>');
    expect(pick).toContain('<IsPickingFinished>true</IsPickingFinished>');
    expect(pick).toContain('<RelatedLineItems></RelatedLineItems>');

    const finish = serializeResult('FinishPickingList', base, []);
    expectConforms(
      resultOf(finish, 'FinishPickingList'),
      'FinishPickingListResponse',
    );
  });
});
