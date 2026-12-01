'use client';

import { useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cx, Button } from './ui';
import { fieldClass } from './sources-panel';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function monthRange(year: number, month: number): [string, string] {
  const first = `${year}-${pad(month + 1)}-01`;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const through = `${year}-${pad(month + 1)}-${pad(last)}`;
  return [first, through];
}

function parseSelected(from: string, to: string): { year: number; month: number } | null {
  if (!from || !to) return null;
  const fMatch = /^(\d{4})-(\d{2})-01$/.exec(from);
  if (!fMatch) return null;
  const year = parseInt(fMatch[1], 10);
  const month = parseInt(fMatch[2], 10) - 1;
  const [, expected] = monthRange(year, month);
  if (to !== expected) return null;
  return { year, month };
}

export function MonthPicker({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const selected = parseSelected(from, to);
  const [viewYear, setViewYear] = useState(selected?.year ?? currentYear);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const isAllDates = !from && !to;
  const isCustom = !isAllDates && !selected;
  const isThisMonth = selected?.year === currentYear && selected?.month === currentMonth;

  function selectMonth(year: number, month: number) {
    const [f, t] = monthRange(year, month);
    onChange(f, t);
    setDropdownOpen(false);
  }

  const displayText = selected
    ? `${MONTHS[selected.month]} ${selected.year}`
    : isAllDates
      ? 'All dates'
      : `${from} to ${to}`;

  return (
    <div className="space-y-3">
      {/* Quick actions row */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={isThisMonth ? 'primary' : 'secondary'}
          onClick={() => {
            selectMonth(currentYear, currentMonth);
            setCustomOpen(false);
          }}
        >
          This month
        </Button>

        {/* Month/Year dropdown */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className={cx(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              'border border-input bg-card hover:bg-muted',
              selected ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {displayText}
            <ChevronDown className="size-4" />
          </button>

          {dropdownOpen && (
            <div className="absolute top-full left-0 mt-1 z-50 rounded-md border border-input bg-background p-3 shadow-md w-80">
              {/* Year navigation */}
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setViewYear(viewYear - 1)}
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Previous year"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <span className="text-sm font-semibold">{viewYear}</span>
                <button
                  type="button"
                  onClick={() => setViewYear(viewYear + 1)}
                  disabled={viewYear >= currentYear}
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                  aria-label="Next year"
                >
                  <ChevronRight className="size-4" />
                </button>
              </div>

              {/* Month grid */}
              <div className="grid grid-cols-6 gap-1.5">
                {MONTHS.map((label, i) => {
                  const isSelected = selected?.year === viewYear && selected?.month === i;
                  const isFuture = viewYear > currentYear || (viewYear === currentYear && i > currentMonth);
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={isFuture}
                      onClick={() => selectMonth(viewYear, i)}
                      className={cx(
                        'rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        'disabled:pointer-events-none disabled:opacity-30',
                        isSelected
                          ? 'bg-primary text-primary-foreground'
                          : 'hover:bg-muted',
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <Button
          variant={isAllDates ? 'primary' : 'secondary'}
          onClick={() => {
            onChange('', '');
            setDropdownOpen(false);
            setCustomOpen(false);
          }}
        >
          All dates
        </Button>

        <Button
          variant={isCustom || customOpen ? 'primary' : 'ghost'}
          onClick={() => {
            setCustomOpen(!customOpen);
            setDropdownOpen(false);
          }}
        >
          Custom range
        </Button>
      </div>

      {/* Custom range (collapsible) */}
      {customOpen && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-medium">
            From
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => onChange(e.target.value, to)}
              className={cx(fieldClass(false), 'mt-1')}
            />
          </label>
          <label className="text-xs font-medium">
            Through
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => onChange(from, e.target.value)}
              className={cx(fieldClass(false), 'mt-1')}
            />
          </label>
        </div>
      )}
    </div>
  );
}
