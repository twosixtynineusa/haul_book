import { ConversionError, stateCode, type Leg, type SourceReport } from '../common';
import type { Importer } from './types';

/**
 * OneStep GPS IFTA Report — PDF export, two layout variants:
 *
 * **Layout A** (per-truck combined mileage + fuel report):
 *
 *     Vyrado Logistics LLC  Truck #  1  Month  Oct  Year  2026
 *     State  Roads  State Miles
 *     Or  84  181
 *     Wa  90  295
 *     …
 *     (followed by a fuel-purchases table)
 *
 * Company, truck #, month and year are in the header line. State codes are mixed-case
 * abbreviations (Or, Wa, Az); "I'd" is a known rendering artefact for ID. The Roads
 * column (route numbers) is ignored; State Miles is the mileage for ProMiles.
 *
 * **Layout B** (standalone IFTA Report with OneStepGPS branding):
 *
 *     IFTA Report
 *     Start Time: 10/01/2026 12:00:00 AM PDT
 *     End Time: 11/01/2026 12:00:00 AM PDT
 *     Colorado (mi): 302.8
 *     …
 *     Device  258
 *     Total Distance (mi)  12723.5
 *     (followed by a state table with Distance/Odometer columns)
 *
 * Both variants produce one dateless trip with one leg per state. No company in layout B.
 */

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const HEADER_A_RE = /^(.+?)\s+Truck\s*#\s*(\S+)\s+Month\s+(\w+)\s+Year\s+(\d{4})\s*$/i;

const STATE_MILES_HEADER_RE = /^State\s+Roads\s+State\s*Miles$/i;

const IFTA_REPORT_RE = /^IFTA\s+Report$/im;
const START_TIME_RE = /^Start\s+Time:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/im;
const END_TIME_RE = /^End\s+Time:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/im;
const STATE_MI_RE = /^(.+?)\s*\(mi\):\s*([\d,.]+)\s*$/;
const DEVICE_RE = /^Device\s+(\S+)/im;

function fixStateCode(raw: string): string | null {
  let s = raw.trim();
  if (/^I['']d$/i.test(s)) s = 'ID';
  if (/^Il$/i.test(s)) s = 'IL';
  if (/^In$/i.test(s)) s = 'IN';
  if (/^Mi$/i.test(s)) s = 'MI';
  return stateCode(s);
}

interface LayoutAResult {
  company: string | null;
  unit: string | null;
  period: [Date, Date] | null;
  legs: Leg[];
}

function parseLayoutA(text: string, _fileName: string): LayoutAResult | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim());

  let company: string | null = null;
  let unit: string | null = null;
  let period: [Date, Date] | null = null;
  let inStateTable = false;
  const legs: Leg[] = [];
  const stateMiles = new Map<string, number>();

  for (const line of lines) {
    if (!line) continue;

    const headerMatch = HEADER_A_RE.exec(line);
    if (headerMatch) {
      company = headerMatch[1].trim() || null;
      unit = headerMatch[2].trim() || null;
      const monthName = headerMatch[3].toLowerCase();
      const year = parseInt(headerMatch[4], 10);
      const monthNum = MONTHS[monthName];
      if (monthNum !== undefined) {
        const begin = new Date(Date.UTC(year, monthNum, 1));
        const end = new Date(Date.UTC(year, monthNum + 1, 0));
        period = [begin, end];
      }
      continue;
    }

    if (STATE_MILES_HEADER_RE.test(line)) {
      inStateTable = true;
      continue;
    }

    if (inStateTable) {
      if (/^TransactionP/i.test(line) || /^[\d/]+\s/.test(line)) {
        inStateTable = false;
        continue;
      }

      const parts = line.split(/\s+/);
      if (parts.length >= 2) {
        const rawState = parts[0];
        const rawMiles = parts[parts.length - 1].replace(/,/g, '');
        const miles = parseFloat(rawMiles);
        if (isNaN(miles)) continue;
        const code = fixStateCode(rawState);
        if (!code) continue;
        if (miles <= 0) continue;
        stateMiles.set(code, (stateMiles.get(code) ?? 0) + miles);
      }
    }
  }

  if (stateMiles.size === 0) return null;

  for (const [code, miles] of stateMiles) {
    legs.push({
      state: code,
      begin: new Date(0),
      end: new Date(0),
      distance: String(Math.round(miles)),
    });
  }

  return { company, unit, period, legs };
}

interface LayoutBResult {
  unit: string | null;
  period: [Date, Date] | null;
  legs: Leg[];
}

function parseLayoutB(text: string, _fileName: string): LayoutBResult | null {
  if (!IFTA_REPORT_RE.test(text)) return null;

  let unit: string | null = null;
  let period: [Date, Date] | null = null;
  const stateMiles = new Map<string, number>();

  const deviceMatch = DEVICE_RE.exec(text);
  if (deviceMatch) unit = deviceMatch[1].trim();

  const startMatch = START_TIME_RE.exec(text);
  const endMatch = END_TIME_RE.exec(text);
  if (startMatch && endMatch) {
    const begin = new Date(
      Date.UTC(
        parseInt(startMatch[3], 10),
        parseInt(startMatch[1], 10) - 1,
        parseInt(startMatch[2], 10),
      ),
    );
    const end = new Date(
      Date.UTC(
        parseInt(endMatch[3], 10),
        parseInt(endMatch[1], 10) - 1,
        parseInt(endMatch[2], 10) - 1,
      ),
    );
    if (end >= begin) period = [begin, end];
  }

  const lines = text.split(/\r?\n/).map((l) => l.trim());
  for (const line of lines) {
    const m = STATE_MI_RE.exec(line);
    if (m) {
      const rawState = m[1].trim();
      const miles = parseFloat(m[2].replace(/,/g, ''));
      if (isNaN(miles) || miles <= 0) continue;
      const code = stateCode(rawState);
      if (!code) continue;
      stateMiles.set(code, (stateMiles.get(code) ?? 0) + miles);
    }
  }

  if (stateMiles.size === 0) return null;

  const legs: Leg[] = [];
  for (const [code, miles] of stateMiles) {
    legs.push({
      state: code,
      begin: new Date(0),
      end: new Date(0),
      distance: String(Math.round(miles)),
    });
  }

  return { unit, period, legs };
}

async function extractPdfText(bytes: Buffer): Promise<string> {
  const pdfParse = (await import('pdf-parse')).default;
  const data = await pdfParse(bytes);
  return data.text as string;
}

export function detectOneStepGps(bytes: Buffer): boolean {
  const head = bytes.subarray(0, Math.min(bytes.length, 8192)).toString('latin1');
  if (head.startsWith('%PDF')) {
    const ascii = bytes.toString('latin1');
    if (/Truck\s*#.*Month.*Year/i.test(ascii)) return true;
    if (/OneStep/i.test(ascii)) return true;
    if (/IFTA\s+Report/i.test(ascii) && /Device\s+\d/i.test(ascii)) return true;
  }
  return false;
}

export async function readOneStepGps(
  file: { name: string; bytes: Buffer },
  _warnings: string[],
): Promise<SourceReport> {
  let text: string;
  try {
    text = await extractPdfText(file.bytes);
  } catch (err) {
    throw new ConversionError(
      `${file.name}: could not extract text from PDF — ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const layoutA = parseLayoutA(text, file.name);
  const layoutB = parseLayoutB(text, file.name);
  const result = layoutA ?? layoutB;

  if (!result) {
    throw new ConversionError(`${file.name}: no state mileage data found in this PDF`);
  }

  if (result.legs.length === 0) {
    throw new ConversionError(`${file.name}: no state mileage rows`);
  }

  const exact = Math.round(result.legs.reduce((s, l) => s + Number(l.distance), 0) * 100) / 100;

  const trip = {
    period: result.period ?? null,
    reportedTotal: exact,
    legs: result.legs,
  };

  const hasCompany = 'company' in result;
  return {
    trips: [trip],
    distanceUnit: 'M',
    detectedUnit: result.unit,
    detectedCompany: hasCompany ? (result as LayoutAResult).company : null,
    needsPeriod: !result.period,
  };
}

// PDF parsing is async; ConversionService.read awaits the result at runtime.
export const oneStepGpsImporter: Importer = {
  id: 'onestep-gps',
  detect: (file) => /\.pdf$/i.test(file.name) && detectOneStepGps(file.bytes),
  read: (file, warnings) => readOneStepGps(file, warnings) as unknown as SourceReport,
};
