import { BadRequestException } from '@nestjs/common';
import type { HistoryEntry } from '@haulbook/shared';
import { PROMILES_HEADER } from '../conversion/promiles';
import { selectReportTrips, type ReportPeriod } from './company-report';

const line = (cells: string[]) =>
  cells.map((s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)).join(',');
const date = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(m)}/${Number(d)}/${y}`;
};

/** Filtered downloads use stored trip snapshots, never current truck settings or odometers. */
export function mileageCsv(
  entries: HistoryEntry[],
  period: ReportPeriod,
  promiles: boolean,
): string {
  const selected = selectReportTrips(entries, period);
  if (
    promiles &&
    (!selected.trips.length ||
      selected.overlap ||
      selected.trips.some(({ trip }) => !trip.promiles))
  ) {
    throw new BadRequestException(
      'ProMiles export requires at least one complete trip, available state detail, and no overlapping periods. Adjust the dates or use the mileage CSV/PDF to review.',
    );
  }
  if (promiles) {
    // Two historical trucks may have used the same exported number before a move or edit.
    const owners = new Map<string, string>();
    for (const { entry, trip } of selected.trips) {
      const unit = trip.promiles!.unit;
      const owner = entry.truckId ?? entry.unit;
      if (owners.has(unit) && owners.get(unit) !== owner)
        throw new BadRequestException(
          'Multiple trucks used the same ProMiles unit number. Export each truck separately.',
        );
      owners.set(unit, owner);
    }
    const rows = [line(['###TRIPSUMMARY2', ...Array<string>(11).fill('')]), line(PROMILES_HEADER)];
    for (const { trip } of selected.trips) {
      const saved = trip.promiles!;
      [...saved.legs]
        .sort((a, b) => a.state.localeCompare(b.state))
        .forEach((leg, i) => {
          const head = i
            ? Array<string>(6).fill('')
            : [
                saved.unit,
                date(saved.beginDate),
                date(saved.endDate),
                saved.beginOdo,
                saved.mode,
                saved.distanceUnit,
              ];
          rows.push(
            line([
              ...head,
              leg.state,
              leg.distance,
              leg.tollDistance,
              leg.empty,
              leg.offRoad,
              leg.permitting,
            ]),
          );
        });
    }
    return rows.join('\n') + '\n';
  }
  const rows = [
    line([
      'Company',
      'Truck #',
      'ProMiles unit #',
      'Begin date',
      'End date',
      'State',
      'State distance',
      'Distance unit',
      'Begin odometer',
      'End odometer',
      'Notes',
    ]),
  ];
  // Spreadsheet-safe text for this human-readable CSV; ProMiles machine fields remain exact.
  const safe = (s: string) => (/^[\s]*[=+@-]/.test(s) ? `'${s}` : s);
  for (const { entry, trip } of selected.trips) {
    const notes = [
      selected.overlap && 'Overlapping periods: do not sum',
      !trip.promiles && `State mileage unavailable; trip total ${trip.distance}`,
    ]
      .filter(Boolean)
      .join('; ');
    const legs = trip.promiles
      ? [...trip.promiles.legs].sort((a, b) => a.state.localeCompare(b.state))
      : [{ state: '', distance: '' }];
    for (const leg of legs)
      rows.push(
        line([
          safe(entry.company),
          safe(entry.unit),
          safe(entry.promilesUnit),
          trip.beginDate,
          trip.endDate,
          leg.state,
          leg.distance,
          entry.distanceUnit,
          trip.beginOdo ?? '',
          trip.endOdo ?? '',
          notes,
        ]),
      );
  }
  return rows.join('\n') + '\n';
}
