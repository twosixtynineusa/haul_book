import { ConversionError, decodeText, stateCode, type SourceReport } from '../common';
import type { Importer } from './types';

/**
 * PC*MILER State/Country Report — two export variants:
 *
 * 1. **CSV** (`stateCountryDistances*.csv`): comma-separated stop-by-stop routing
 *    followed by a blank line and a `State/Country,Total,Toll,…` summary table.
 *    States are 2-letter codes, one row each (already aggregated).
 *
 * 2. **TXT** (`Route * State-Country.txt`): tab-delimited, starts with
 *    `PC*MILER State/Country Report`. Same summary table at the bottom, but
 *    a state can appear more than once (each pass through it is listed
 *    separately) — the importer sums them.
 *
 * Both variants carry **no company, no unit # and no dates**. The file produces
 * one dateless trip (like Motive's distance summary): the user supplies the
 * period, and company + unit come from the portal or the input subfolder.
 *
 * The stop-by-stop section is ignored; only the State/Country summary matters.
 */

const PCMILER_HEADER_RE = /^PC\*MILER\b/i;
const STATE_COUNTRY_RE = /^state\s*[/\\]\s*country\s*[,\t]\s*total\s*[,\t]\s*toll\b/i;
const TOTAL_RE = /^(us|total)\b/i;

function splitLine(line: string, sep: ',' | '\t'): string[] {
  if (sep === ',') {
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (const ch of line) {
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  }
  return line.split('\t').map((c) => c.trim());
}

function cleanLines(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd());
}

interface StateRow {
  code: string;
  total: number;
}

function parseStateSummary(lines: string[], sep: ',' | '\t', fileName: string): StateRow[] {
  let inSummary = false;
  const rows: StateRow[] = [];

  for (const [i, line] of lines.entries()) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inSummary) break;
      continue;
    }
    if (STATE_COUNTRY_RE.test(trimmed)) {
      inSummary = true;
      continue;
    }
    if (!inSummary) continue;
    if (TOTAL_RE.test(trimmed)) continue;

    const cols = splitLine(trimmed, sep);
    const rawState = cols[0] ?? '';
    const rawTotal = (cols[1] ?? '').replace(/,/g, '');
    const code = stateCode(rawState);
    if (!code) {
      throw new ConversionError(`${fileName}:${i + 1}: unknown state/province "${rawState}"`);
    }
    const total = parseFloat(rawTotal);
    if (isNaN(total) || total < 0) {
      throw new ConversionError(`${fileName}:${i + 1}: unrecognised distance "${cols[1]}"`);
    }
    if (total === 0) continue;
    rows.push({ code, total });
  }
  return rows;
}

function detectSep(text: string): ',' | '\t' | null {
  const head = text.slice(0, 4096);
  if (PCMILER_HEADER_RE.test(head)) return '\t';
  if (head.includes('State/Country,') || head.includes('state/country,')) return ',';
  const lower = text.toLowerCase();
  if (lower.includes('state/country\t') || lower.includes('state/country,total'))
    return lower.includes('state/country\t') ? '\t' : ',';
  return null;
}

export function detectPcMiler(bytes: Buffer): boolean {
  const text = decodeText(bytes.subarray(0, 8192));
  if (PCMILER_HEADER_RE.test(text)) return true;
  const lower = text.toLowerCase();
  if (lower.includes('state/country,total,toll') || lower.includes('state/country\ttotal\ttoll'))
    return true;
  return false;
}

export function readPcMiler(
  file: { name: string; bytes: Buffer },
  _warnings: string[],
): SourceReport {
  const text = decodeText(file.bytes);
  const all = cleanLines(text);
  const sep = detectSep(text);
  if (!sep) {
    throw new ConversionError(`${file.name}: not a PC*MILER State/Country report`);
  }

  const rows = parseStateSummary(all, sep, file.name);
  if (rows.length === 0) {
    throw new ConversionError(`${file.name}: no state mileage rows in the State/Country summary`);
  }

  const aggregated = new Map<string, number>();
  for (const row of rows) {
    aggregated.set(row.code, (aggregated.get(row.code) ?? 0) + row.total);
  }

  const legs = [...aggregated].map(([code, total]) => ({
    state: code,
    begin: new Date(0),
    end: new Date(0),
    distance: String(Math.round(total)),
  }));

  const exact = Math.round([...aggregated.values()].reduce((a, b) => a + b, 0) * 100) / 100;

  return {
    trips: [{ period: null, reportedTotal: exact, legs }],
    distanceUnit: 'M',
    detectedUnit: null,
    detectedCompany: null,
    needsPeriod: true,
  };
}

export const pcMilerImporter: Importer = {
  id: 'pc-miler',
  detect: (file) =>
    (/\.csv$/i.test(file.name) || /\.txt$/i.test(file.name)) && detectPcMiler(file.bytes),
  read: readPcMiler,
};
