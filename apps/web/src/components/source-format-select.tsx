'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { SOURCE_FORMATS, type SourceFormatId } from '@haulbook/shared';
import { cx } from './ui';

const formats = [...SOURCE_FORMATS].sort((a, b) => a.label.localeCompare(b.label));

/** A selection-only picker with aligned provider and report-description columns. */
export function FormatSelect({
  value,
  empty,
  invalid,
  readOnly,
  onChange,
  label = 'Source format',
}: {
  value: SourceFormatId | '';
  empty: string;
  invalid: boolean;
  readOnly?: boolean;
  onChange: (format: SourceFormatId | undefined) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const options = [
    { id: '', name: empty, description: '', comingSoon: false },
    ...formats.map((format) => {
      const [name, description] = format.label.split(' — ');
      return {
        id: format.id,
        name,
        description: format.available ? description : '(coming soon)',
        comingSoon: !format.available,
      };
    }),
  ];
  const selected = options.find((option) => option.id === value) ?? options[0];
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const show = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((option) => option.id === value),
      ),
    );
    setOpen(true);
  };
  const pick = (index: number) => {
    if (options[index].comingSoon) return;
    onChange((options[index].id || undefined) as SourceFormatId | undefined);
    setOpen(false);
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (!open) {
        show();
        return;
      }
      setActive((index) =>
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? options.length - 1
            : (() => {
                const step = event.key === 'ArrowDown' ? 1 : -1;
                let next = (index + step + options.length) % options.length;
                while (options[next].comingSoon)
                  next = (next + step + options.length) % options.length;
                return next;
              })(),
      );
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) pick(active);
      else show();
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const match = options.findIndex(
        (option) =>
          !option.comingSoon && option.name.toLowerCase().startsWith(event.key.toLowerCase()),
      );
      if (match >= 0) {
        event.preventDefault();
        setActive(match);
        setOpen(true);
      }
    }
  };
  return (
    <div ref={root} className="relative mt-1 min-w-0">
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="listbox"
        aria-invalid={invalid}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={readOnly}
        title={selected.description ? `${selected.name} — ${selected.description}` : selected.name}
        onKeyDown={keyDown}
        onClick={() => (open ? setOpen(false) : show())}
        className={cx(
          'flex w-full items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          invalid ? 'border-danger' : 'border-input',
          readOnly && 'bg-muted text-muted-foreground',
        )}
      >
        <span className="truncate">{selected.name}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <ul
          id={id}
          role="listbox"
          aria-label={`${label} options`}
          className="absolute left-0 z-30 mt-1 max-h-80 w-[min(29rem,calc(100vw-3rem))] overflow-y-auto rounded-md border border-border bg-card py-1 text-sm shadow-lg"
        >
          {options.map((option, index) => (
            <li
              key={option.id}
              id={`${id}-${index}`}
              role="option"
              aria-selected={option.id === value}
              aria-disabled={option.comingSoon || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={(event) => {
                event.preventDefault();
                pick(index);
              }}
              className={cx(
                'grid grid-cols-[1rem_7.5rem_minmax(0,1fr)] items-center gap-x-2 px-3 py-2',
                option.comingSoon ? 'cursor-default' : 'cursor-pointer',
                active === index && 'bg-muted',
              )}
            >
              <Check
                aria-hidden
                className={cx('size-3.5 text-primary', option.id !== value && 'invisible')}
              />
              <span className={cx('font-medium', !option.id && 'col-span-2')}>{option.name}</span>
              {option.id && (
                <span
                  className={cx(
                    'text-xs',
                    option.comingSoon ? 'font-medium text-warning' : 'text-muted-foreground',
                  )}
                >
                  {option.description}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
