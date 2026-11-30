import { fixture } from '../../../test/helpers/wialon-report';
import { ConversionError, type UploadedFile } from '../common';
import { writeProMiles } from '../promiles';
import { detectFormats } from '.';
import { pcMilerImporter } from './pc-miler';

const CSV_NAME = 'pc_miler_state_country.csv';
const TXT_NAME = 'pc_miler_route_state_country.txt';
const csvSample: UploadedFile = { name: CSV_NAME, bytes: fixture(CSV_NAME) };
const txtSample: UploadedFile = { name: TXT_NAME, bytes: fixture(TXT_NAME) };

const read = (file: UploadedFile, warnings: string[] = []) => pcMilerImporter.read(file, warnings);

function stateSummaryFile(rows: string[], ext: 'csv' | 'txt' = 'csv'): UploadedFile {
  if (ext === 'txt') {
    const text = [
      'PC*MILER State/Country Report',
      'Route 1 : test',
      '',
      'State/Country\tTotal\tToll\tFree\tFerry\tLoaded\tEmpty\tEnergy',
      ...rows,
      'TOTAL\t100.0\t0.0\t100.0\t0.0\t100.0\t0.0\t0.0',
    ].join('\n');
    return { name: 'test.txt', bytes: Buffer.from(text + '\n') };
  }
  const text = [
    'Stop,Leg Miles,Total Miles',
    '"Test, IL , US",0,0',
    '',
    'State/Country,Total,Toll,Freeway,Ferry,Loaded,Empty',
    ...rows,
    'US,100.0,0.0,100.0,0.0,100.0,0.0',
    'TOTAL,100.0,0.0,100.0,0.0,100.0,0.0',
  ].join('\n');
  return { name: 'test.csv', bytes: Buffer.from(text + '\n') };
}

describe('PC Miler — CSV variant (stateCountryDistances)', () => {
  it('is recognised as pc-miler only', () => {
    expect(detectFormats(csvSample)).toEqual(['pc-miler']);
  });

  it('reads state miles from the summary section; no company/unit/period', () => {
    const r = read(csvSample);
    expect(r.detectedUnit).toBeNull();
    expect(r.detectedCompany).toBeNull();
    expect(r.needsPeriod).toBe(true);
    expect(r.distanceUnit).toBe('M');
    expect(r.trips).toHaveLength(1);
    expect(r.trips[0].legs.map((l) => [l.state, l.distance])).toEqual([
      ['IL', '143'],
      ['IN', '215'],
      ['OH', '393'],
    ]);
    expect(r.trips[0].reportedTotal).toBe(750);
  });

  it('converts to the expected ProMiles file with a provided period', () => {
    const warnings: string[] = [];
    const report = read(csvSample, warnings);
    report.trips[0].period = [new Date(Date.UTC(2026, 9, 1)), new Date(Date.UTC(2026, 9, 31))];
    report.needsPeriod = false;
    const out = writeProMiles([
      { company: 'ACME TRUCKING LLC', unit: '7', sourceFile: CSV_NAME, report },
    ]);
    expect(out.outputs[0].csv).toBe(
      fixture('promiles_expected_pc_miler_oct2026.csv').toString('utf8'),
    );
    expect([...warnings, ...out.warnings]).toEqual([]);
  });
});

describe('PC Miler — TXT variant (Route State-Country)', () => {
  it('is recognised as pc-miler only', () => {
    expect(detectFormats(txtSample)).toEqual(['pc-miler']);
  });

  it('aggregates duplicate state rows and reads state miles', () => {
    const r = read(txtSample);
    expect(r.detectedUnit).toBeNull();
    expect(r.detectedCompany).toBeNull();
    expect(r.needsPeriod).toBe(true);
    expect(r.trips[0].legs.map((l) => [l.state, l.distance])).toEqual([
      ['IL', '143'],
      ['IN', '215'],
      ['OH', '393'],
    ]);
  });

  it('does not detect non-.txt/.csv files', () => {
    expect(pcMilerImporter.detect({ name: 'report.xlsx', bytes: txtSample.bytes })).toBe(false);
  });
});

describe('PC Miler — edge cases', () => {
  it('skips states with zero miles', () => {
    const file = stateSummaryFile([
      'TX,100.0,0.0,100.0,0.0,100.0,0.0',
      'OK,0.0,0.0,0.0,0.0,0.0,0.0',
    ]);
    const r = read(file);
    expect(r.trips[0].legs.map((l) => l.state)).toEqual(['TX']);
  });

  it('handles CRLF and BOM', () => {
    const file = stateSummaryFile(['TX,100.0,0.0,100.0,0.0,100.0,0.0']);
    file.bytes = Buffer.from('﻿' + file.bytes.toString().replace(/\n/g, '\r\n'));
    const r = read(file);
    expect(r.trips[0].legs).toHaveLength(1);
  });

  it('sums duplicate states in the TXT variant', () => {
    const file = stateSummaryFile(
      [
        'WA\t50.0\t0.0\t50.0\t0.0\t50.0\t0.0\t0.0',
        'OR\t30.0\t0.0\t30.0\t0.0\t30.0\t0.0\t0.0',
        'WA\t20.0\t0.0\t20.0\t0.0\t20.0\t0.0\t0.0',
      ],
      'txt',
    );
    const r = read(file);
    expect(r.trips[0].legs.map((l) => [l.state, l.distance])).toEqual([
      ['WA', '70'],
      ['OR', '30'],
    ]);
  });

  it.each([
    [stateSummaryFile([]), /no state mileage rows/],
    [
      (() => {
        const f = stateSummaryFile(['Narnia,100.0,0.0,100.0,0.0,100.0,0.0']);
        return f;
      })(),
      /unknown state\/province "Narnia"/,
    ],
    [
      (() => {
        const f = stateSummaryFile(['TX,lots,0.0,0.0,0.0,0.0,0.0']);
        return f;
      })(),
      /unrecognised distance/,
    ],
  ])('refuses a broken file with a reason (%#)', (file, reason) => {
    expect(() => read(file)).toThrow(ConversionError);
    expect(() => read(file)).toThrow(reason);
  });
});
