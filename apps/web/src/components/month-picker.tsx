'use client';

import { useEffect, useRef, useState } from 'react';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, cx } from './ui';
import { fieldClass } from './sources-panel';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function monthRange(year: number, month: number): [string, string] {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return [`${year}-${pad(month + 1)}-01`, `${year}-${pad(month + 1)}-${pad(last)}`];
}

function parseSelected(from: string, to: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})-01$/.exec(from);
  if (!match || !to) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  return monthRange(year, month)[1] === to ? { year, month } : null;
}

function MenuItem({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm',
        'hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'font-semibold text-primary',
      )}
    >
      {children}
      {active && <Check className="size-4" aria-hidden />}
    </button>
  );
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
  const lastMonth = currentMonth === 0 ? 11 : currentMonth - 1;
  const lastMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

  const selected = parseSelected(from, to);
  const [open, setOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [viewYear, setViewYear] = useState(selected?.year ?? currentYear);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const isAllDates = !from && !to;
  const isMonth = (year: number, month: number) =>
    selected?.year === year && selected?.month === month;
  const isCustom = !isAllDates && !selected;

  const label = isAllDates
    ? 'All dates'
    : selected
      ? isMonth(currentYear, currentMonth)
        ? `This month · ${MONTHS[selected.month]} ${selected.year}`
        : `${MONTHS[selected.month]} ${selected.year}`
      : `${from || '…'} → ${to || '…'}`;

  const pickMonth = (year: number, month: number) => {
    const [f, t] = monthRange(year, month);
    onChange(f, t);
    setCustomOpen(false);
    setOpen(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative inline-block" ref={rootRef}>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={cx(
              'inline-flex items-center gap-2 rounded-md border border-input bg-card px-3.5 py-2 text-sm font-medium transition-colors hover:bg-muted',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
            )}
          >
            <Calendar className="size-4 text-muted-foreground" aria-hidden />
            {label}
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
          </button>

          {open && (
            <div
              role="dialog"
              aria-label="Choose report dates"
              className="absolute left-0 top-full z-50 mt-1 w-72 rounded-md border border-input bg-card p-2 shadow-md"
            >
              <MenuItem
                active={isMonth(currentYear, currentMonth)}
                onClick={() => pickMonth(currentYear, currentMonth)}
              >
                This month
              </MenuItem>
              <MenuItem
                active={isMonth(lastMonthYear, lastMonth)}
                onClick={() => pickMonth(lastMonthYear, lastMonth)}
              >
                Last month
              </MenuItem>
              <MenuItem
                active={isAllDates}
                onClick={() => {
                  onChange('', '');
                  setCustomOpen(false);
                  setOpen(false);
                }}
              >
                All dates
              </MenuItem>
              <div className="my-2 border-t border-border" />

              <div className="mb-1 flex items-center justify-between px-1">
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
              <div className="grid grid-cols-4 gap-1">
                {MONTHS.map((name, month) => {
                  const future = viewYear === currentYear && month > currentMonth;
                  return (
                    <button
                      key={name}
                      type="button"
                      disabled={future}
                      onClick={() => pickMonth(viewYear, month)}
                      className={cx(
                        'rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        'disabled:pointer-events-none disabled:opacity-30',
                        isMonth(viewYear, month)
                          ? 'bg-primary text-primary-foreground'
                          : 'hover:bg-muted',
                      )}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <Button
          variant={isCustom || customOpen ? 'primary' : 'secondary'}
          onClick={() => {
            setCustomOpen(!customOpen);
            setOpen(false);
          }}
        >
          Custom range
        </Button>
      </div>

      {(customOpen || isCustom) && (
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
