import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { HistoryEntrySchema } from '@haulbook/shared';
import { fixture } from '../../test/helpers/wialon-report';
import { companyReportPdf, selectReportTrips } from './company-report';
import { parseProMilesCsv } from './promiles-snapshot';
import { mileageCsv } from './report-csv';
import { parse } from 'csv-parse/sync';

const promiles = parseProMilesCsv(fixture('promiles_expected_big_road_oct2026.csv').toString())[0];
const entry = HistoryEntrySchema.parse({
  id: 'one',
  convertedAt: '2026-11-01T10:00:00Z',
  origin: 'portal',
  company: 'ACME TRUCKING LLC',
  companyId: 'company',
  unit: '007',
  promilesUnit: '007',
  truckId: 'truck',
  source: 'big-road',
  sourceFile: 'Vehicle Mileage.xls',
  outputFile: 'ACME_unit-007.csv',
  beginDate: '2026-10-01',
  endDate: '2026-10-31',
  beginOdo: null,
  endOdo: null,
  distance: 351,
  distanceUnit: 'M',
  states: ['OR', 'WA'],
  trips: [
    {
      beginDate: '2026-10-01',
      endDate: '2026-10-31',
      beginOdo: null,
      endOdo: null,
      distance: 351,
      states: ['OR', 'WA'],
      promiles,
    },
  ],
});
describe('Company PDF report', () => {
  it('exports only selected saved trips with the exact odometer and alphabetical states', () => {
    const newer = {
      ...entry,
      id: 'newer',
      convertedAt: '2026-11-03T10:00:00Z',
      trips: [
        {
          ...entry.trips[0],
          promiles: { ...promiles, beginOdo: '12345.6', legs: [...promiles.legs].reverse() },
        },
      ],
    };
    const csv = mileageCsv([entry, newer], { from: '2026-10-01', to: '2026-10-31' }, true);
    const trips = parseProMilesCsv(csv);
    expect(trips).toHaveLength(1);
    expect(trips[0]).toMatchObject({ unit: '007', beginOdo: '12345.6', beginDate: '2026-10-01' });
    expect(trips[0].legs.map((leg) => [leg.state, leg.distance])).toEqual([
      ['OR', '121'],
      ['WA', '230'],
    ]);
    expect(csv.endsWith('\n')).toBe(true);
    expect(() => mileageCsv([entry], { from: '2026-10-02' }, true)).toThrow(/complete trip/);
  });
  it('refuses incomplete, overlapping and conflicting truck exports to ProMiles', () => {
    const missing = { ...entry, trips: [{ ...entry.trips[0], promiles: undefined }] };
    expect(() => mileageCsv([missing], {}, true)).toThrow(/state detail/);
    expect(() =>
      mileageCsv(
        [
          entry,
          { ...entry, id: 'overlap', trips: [{ ...entry.trips[0], beginDate: '2026-09-01' }] },
        ],
        {},
        true,
      ),
    ).toThrow(/overlapping/);
    expect(() =>
      mileageCsv([entry, { ...entry, id: 'second', truckId: 'other' }], {}, true),
    ).toThrow(/same ProMiles unit/);
  });
  it('writes an escaped state-by-state CSV and explicitly discloses missing detail', () => {
    const rows: string[][] = parse(
      mileageCsv([{ ...entry, company: '=ACME,"example"' }], {}, false),
    );
    expect(rows).toHaveLength(3);
    expect(rows[1][0]).toBe('\'=ACME,"example"');
    expect(rows[1].slice(5, 8)).toEqual(['OR', '121', 'M']);
    const missing = { ...entry, trips: [{ ...entry.trips[0], promiles: undefined }] };
    const summary: string[][] = parse(mileageCsv([missing], {}, false));
    expect(summary[1].slice(5, 7)).toEqual(['', '']);
    expect(summary[1][10]).toContain('State mileage unavailable; trip total 351');
  });
  it('uses the newest exact-period conversion, preserves separate trucks and excludes partial periods', () => {
    const newer = { ...entry, id: 'new', convertedAt: '2026-11-02T10:00:00Z' };
    expect(selectReportTrips([entry, newer], {}).trips.map((t) => t.entry.id)).toEqual(['new']);
    expect(selectReportTrips([entry, { ...newer, truckId: 'other' }], {}).trips).toHaveLength(2);
    expect(selectReportTrips([entry], { from: '2026-10-02' })).toMatchObject({
      trips: [],
      partial: 1,
    });
    expect(selectReportTrips([entry], { from: '2026-11-01' })).toMatchObject({
      trips: [],
      partial: 0,
    });
  });
  it('flags different overlapping periods for the same truck', () => {
    const quarter = {
      ...entry,
      id: 'quarter',
      trips: [{ ...entry.trips[0], beginDate: '2026-09-01' }],
    };
    expect(selectReportTrips([entry, quarter], {}).overlap).toBe(true);
    expect(selectReportTrips([entry, { ...quarter, truckId: 'other' }], {}).overlap).toBe(false);
  });
  it('renders a multipage report for visual QA, including missing detail and long names', async () => {
    const entries = Array.from({ length: 12 }, (_, i) => ({
      ...entry,
      id: `${i}`,
      unit: `${i + 1}`,
      truckId: `truck-${i}`,
      sourceFile: 'Fictional_report_with_a_long_filename_for_layout_verification_2026_10.csv',
      trips: entry.trips.map((t) => (i === 11 ? { ...t, promiles: undefined } : t)),
    }));
    const pdf = await companyReportPdf(
      { name: 'ACME TRUCKING LLC', dotNumber: '1234567', iftaAccount: 'ACME-2026' },
      entries,
      {},
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(3000);
    // Jest supplies a per-suite temporary output folder on every platform.
    const directory = path.join(process.env.OUTPUT_PATH!, 'pdf');
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'company-report-qa.pdf'), pdf);
  });
});
