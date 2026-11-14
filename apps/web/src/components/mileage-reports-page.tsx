'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import {
  MileageReportSchema,
  MileageReportQuerySchema,
  quarterOf,
  type MileageReport,
  type Company,
} from '@haulbook/shared';
import { getTruck, listCompanies } from '@/lib/api';
import { ConvertedReports } from './converted-reports';
import { fieldClass } from './sources-panel';
import { Alert, Button, Card } from './ui';

export function MileageReportsPage({
  companyId,
  truckId,
  initialFrom = '',
  initialTo = '',
}: {
  companyId?: string;
  truckId?: string;
  initialFrom?: string;
  initialTo?: string;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [scope, setScope] = useState(companyId);
  const [selectedTruck, setSelectedTruck] = useState(truckId ?? '');
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companiesError, setCompaniesError] = useState<string | null>(null);
  const [truckNumber, setTruckNumber] = useState('');
  const [report, setReport] = useState<MileageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const parsed = MileageReportQuerySchema.safeParse({
    from: from || undefined,
    to: to || undefined,
    truckId: selectedTruck || undefined,
  });
  const valid = parsed.success;
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (selectedTruck) params.set('truckId', selectedTruck);
  const query = params.toString();
  const base = scope ? `/api/v1/history/companies/${encodeURIComponent(scope)}` : null;
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const current = report && loadedQuery === `${base}?${query}` && valid && !error;

  useEffect(() => {
    let active = true;
    void listCompanies()
      .then((result) => {
        if (active) setCompanies(result.companies);
      })
      .catch((reason) => {
        if (active) setCompaniesError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const url = new URLSearchParams(query);
    if (scope) url.set('companyId', scope);
    window.history.replaceState(null, '', `/reports${url.size ? `?${url}` : ''}`);
  }, [scope, query]);

  useEffect(() => {
    let active = true;
    if (truckId)
      void getTruck(truckId)
        .then((detail) => {
          if (active) {
            setScope(detail.company.id);
            setTruckNumber(detail.truck.unit);
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [truckId]);

  useEffect(() => {
    if (!base || !valid) return;
    let active = true;
    setError(null);
    setDownloadError(null);
    void fetch(`${base}/report?${query}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.message || 'Could not load reports');
        const result = MileageReportSchema.parse(body);
        if (active) {
          setReport(result);
          setLoadedQuery(`${base}?${query}`);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [base, query, valid]);

  const download = async (format: 'report.pdf' | 'report.csv' | 'promiles.csv') => {
    if (!current || !base) return;
    setBusy(format);
    setDownloadError(null);
    try {
      const response = await fetch(`${base}/${format}?${query}`);
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.message || 'Download failed');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${selectedTruck ? 'truck' : 'company'}-${from || 'all'}-to-${to || 'latest'}-${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const groups = new Map<string, MileageReport['entries']>();
  if (current)
    for (const entry of report.entries) {
      const key = entry.beginDate.slice(0, 7);
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
  const quarters = new Set(
    current
      ? report.entries.flatMap((entry) => [quarterOf(entry.beginDate), quarterOf(entry.endDate)])
      : [],
  );

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Reports</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Browse saved mileage by company, truck and reporting dates. Download PDF, mileage CSV or
          ProMiles CSV.
        </p>
      </header>
      <Card title="Report filters & downloads">
        <div className="space-y-4">
          {companiesError && <Alert tone="danger">{companiesError}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">
              Company
              <select
                value={scope ?? ''}
                disabled={!companies}
                className={fieldClass(false)}
                onChange={(event) => {
                  setScope(event.target.value || undefined);
                  setSelectedTruck('');
                  setTruckNumber('');
                  setReport(null);
                  setError(null);
                }}
              >
                <option value="">{companies ? 'Select a company…' : 'Loading companies…'}</option>
                {scope && companies && !companies.some((company) => company.id === scope) && (
                  <option value={scope}>Company unavailable</option>
                )}
                {companies?.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium">
              Truck
              <select
                value={selectedTruck}
                disabled={!scope || !companies}
                className={fieldClass(false)}
                onChange={(event) => {
                  setSelectedTruck(event.target.value);
                  setReport(null);
                  setTruckNumber('');
                }}
              >
                <option value="">All trucks</option>
                {selectedTruck &&
                  !companies
                    ?.find((company) => company.id === scope)
                    ?.trucks.some((truck) => truck.id === selectedTruck) && (
                    <option value={selectedTruck}>{truckNumber || 'Selected truck'}</option>
                  )}
                {companies
                  ?.find((company) => company.id === scope)
                  ?.trucks.map((truck) => (
                    <option key={truck.id} value={truck.id}>
                      {truck.unit}
                      {truck.promilesUnit !== truck.unit ? ` · ProMiles ${truck.promilesUnit}` : ''}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium">
              From
              <input
                type="date"
                value={from}
                max={to || undefined}
                onChange={(e) => setFrom(e.target.value)}
                className={fieldClass(false)}
              />
            </label>
            <label className="text-xs font-medium">
              Through
              <input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
                className={fieldClass(false)}
              />
            </label>
            <Button
              variant="ghost"
              onClick={() => {
                setFrom('');
                setTo('');
              }}
            >
              All dates
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Only complete trips inside these dates are included. Repeated conversions of the same
            truck and period use the latest version. Reports below are grouped by trip start month.
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['report.pdf', 'PDF'],
                ['report.csv', 'Mileage CSV'],
                ['promiles.csv', 'ProMiles CSV'],
              ] as const
            ).map(([format, label]) => (
              <Button
                key={format}
                variant="secondary"
                disabled={
                  !current ||
                  !!busy ||
                  (format === 'promiles.csv' &&
                    (!report.entries.length || report.overlap || report.missing > 0))
                }
                onClick={() => void download(format)}
              >
                {busy === format ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="size-4" aria-hidden />
                )}
                {label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            All downloads use the selected dates and {selectedTruck ? 'this truck' : 'this company'}
            . Mileage CSV is a state-by-state table; ProMiles CSV is the import-ready TRIPSUMMARY2
            format.
          </p>
          {!valid && (
            <Alert tone="warning">Enter valid dates with the end on or after the start.</Alert>
          )}
          {downloadError && <Alert tone="danger">{downloadError}</Alert>}
        </div>
      </Card>
      {error ? (
        <Alert tone="danger">{error}</Alert>
      ) : scope && valid && !current ? (
        <p className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading reports…
        </p>
      ) : null}
      {!scope && !error && (
        <Card title="Choose a company">
          <p className="text-sm text-muted-foreground">
            {companies?.length === 0
              ? 'No companies saved yet. Convert a mileage report on the Dashboard to get started.'
              : 'Select a company above to view its reports and downloads.'}
          </p>
        </Card>
      )}
      {current && (
        <>
          {report.partial > 0 && (
            <Alert tone="warning">
              {report.partial} partially overlapping trip records excluded. Widen the dates to
              include their complete periods.
            </Alert>
          )}
          {report.overlap && (
            <Alert tone="warning">
              Some periods overlap for the same truck. Review the trips before adding totals.
              ProMiles export is unavailable for this selection.
            </Alert>
          )}
          {report.missing > 0 && (
            <Alert tone="warning">
              {report.missing} older trips lack state mileage. PDF and mileage CSV disclose the
              gaps; ProMiles export is unavailable.
            </Alert>
          )}
          {quarters.size > 1 && (
            <Alert tone="warning">
              This selection spans multiple reporting quarters. Do not force these trips into a
              single year/quarter in ProMiles.
            </Alert>
          )}
          {!report.entries.length && (
            <Card title="No matching trips">
              <p className="text-sm text-muted-foreground">
                No complete trips fall inside these dates.
              </p>
            </Card>
          )}
          {[...groups].map(([month, entries]) => (
            <Card
              key={month}
              title={new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', {
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              })}
            >
              <ConvertedReports entries={entries} showTruck={!selectedTruck} />
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
