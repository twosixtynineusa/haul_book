import Link from 'next/link';
import { Download } from 'lucide-react';
import { sourceName, type HistoryEntry } from '@haulbook/shared';
import { downloadUrl } from '@/lib/api';
import { formatDateTime, formatDistance, plural } from '@/lib/format';
import { formatOdo, rangeText } from '@/lib/history';
import { Badge, buttonClass } from './ui';

/** Always-visible trip and state mileage, scoped by the page's saved history links. */
export function ConvertedReports({
  entries,
  showTruck = true,
  reportHref,
  compact = false,
}: {
  entries: HistoryEntry[];
  showTruck?: boolean;
  reportHref?: string;
  compact?: boolean;
}) {
  return (
    <div className="space-y-6">
      {entries.map((entry) => (
        <article key={entry.id} className="overflow-hidden rounded-lg border border-border">
          <header className="flex flex-wrap items-start justify-between gap-4 bg-muted/40 p-4">
            <div className="min-w-0 space-y-1">
              <h3 className="font-semibold">
                {showTruck && (
                  <>
                    {entry.truckId ? (
                      <Link
                        href={`/trucks/${entry.truckId}`}
                        className="text-primary hover:underline"
                      >
                        Truck {entry.unit}
                      </Link>
                    ) : (
                      <>Truck {entry.unit}</>
                    )}
                    {' · '}
                  </>
                )}
                {rangeText(entry.beginDate, entry.endDate)}
              </h3>
              <p className="text-xs text-muted-foreground">
                {entry.source ? sourceName(entry.source) : 'Source unavailable'}
                {' · '}Converted {formatDateTime(entry.convertedAt)}
              </p>
              <p className="break-all text-xs text-muted-foreground">{entry.sourceFile}</p>
              {entry.promilesUnit !== entry.unit && (
                <p className="text-xs text-muted-foreground">
                  ProMiles unit # {entry.promilesUnit}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-right">
                <p className="text-lg font-semibold tabular-nums">
                  {formatDistance(entry.distance, entry.distanceUnit)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {plural(entry.trips.length, 'trip')}
                </p>
              </div>
              {reportHref ? (
                <Link
                  href={`${reportHref}?from=${entry.beginDate}&to=${entry.endDate}`}
                  className={buttonClass('secondary')}
                >
                  View details
                </Link>
              ) : compact ? (
                <a
                  href={downloadUrl(entry.outputFile)}
                  download={entry.outputFile}
                  className={buttonClass('secondary')}
                  aria-label={`Download ${entry.outputFile}`}
                >
                  <Download className="size-4" aria-hidden /> Original ProMiles CSV
                </a>
              ) : null}
            </div>
          </header>
          {!compact && (
            <div className="divide-y divide-border">
              {entry.trips.map((trip, index) => (
                <section
                  key={`${trip.beginDate}:${trip.endDate}:${index}`}
                  className="space-y-4 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-semibold">
                        {rangeText(trip.beginDate, trip.endDate)}
                      </h4>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Begin odometer: {formatOdo(trip.beginOdo)}
                        {' · '}End odometer: {formatOdo(trip.endOdo)}
                      </p>
                    </div>
                    <Badge tone="primary">
                      {formatDistance(trip.distance, entry.distanceUnit)}
                    </Badge>
                  </div>
                  {trip.promiles ? (
                    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                      {[...trip.promiles.legs]
                        .sort((a, b) => a.state.localeCompare(b.state))
                        .map((leg, legIndex) => (
                          <div
                            key={`${leg.state}:${legIndex}`}
                            className="rounded-md border border-border px-3 py-2"
                          >
                            <dt className="text-xs font-semibold text-muted-foreground">
                              {leg.state}
                            </dt>
                            <dd className="mt-1 font-medium tabular-nums">
                              {formatDistance(Number(leg.distance), trip.promiles!.distanceUnit)}
                            </dd>
                          </div>
                        ))}
                    </dl>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-2">
                        {[...trip.states].sort().map((state) => (
                          <Badge key={state}>{state}</Badge>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        State mileage is unavailable for this older report. The trip total is shown
                        above.
                      </p>
                    </div>
                  )}
                  {trip.beginOdo === null && (
                    <p className="text-xs text-muted-foreground">
                      No starting odometer was known; ProMiles used the placeholder 1.
                    </p>
                  )}
                </section>
              ))}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
