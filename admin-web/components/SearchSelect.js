'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

/**
 * A select with a search box (ARIA combobox + listbox). Same look as the native filter selects.
 *   options:  [{ value, label, hint? }]  (hint is searched and shown muted, e.g. an employee number)
 *   value:    selected value, '' = the "all" entry
 *   allLabel: text of the '' entry and of the closed control when nothing is chosen, e.g. "Employee: All"
 *   prefix:   shown before the chosen label in the closed control, e.g. "Employee: "
 */
export default function SearchSelect({ options, value, onChange, allLabel, prefix = '', ariaLabel, placeholder = 'Search…', emptyText = 'No matches', className = '' }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const id = useId();

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = { value: '', label: allLabel };
    if (!q) return [all, ...options];
    return options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q));
  }, [options, query, allLabel]);

  const chosen = options.find((o) => o.value === value);

  const openList = () => {
    setQuery('');
    setActive(Math.max(0, value ? options.findIndex((o) => o.value === value) + 1 : 0));
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };
  const pick = (v) => {
    close();
    if (v !== value) onChange(v);
  };

  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  // Keep the highlighted option in view while moving with the arrow keys.
  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);
  // Close on a click outside.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) close(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(items.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) pick(items[active].value); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close(false);
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button ref={buttonRef} type="button" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openList(); } }}
        className={`w-full inline-flex items-center justify-between gap-sm rounded-md bg-light-surface border px-md py-sm font-body text-body-md text-light-text text-left ${open ? 'border-light-primary ring-1 ring-light-primary' : 'border-light-border'}`}>
        <span className="truncate">{chosen ? `${prefix}${chosen.label}${chosen.hint ? ` (${chosen.hint})` : ''}` : allLabel}</span>
        <ChevronDown className="w-base h-base shrink-0 text-light-text-muted" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute z-30 mt-xs left-0 min-w-full w-max max-w-[min(420px,90vw)] bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.12)]">
          <div className="flex items-center gap-sm px-md py-sm border-b border-light-border">
            <Search className="w-base h-base shrink-0 text-light-text-muted" aria-hidden="true" />
            <input ref={inputRef} type="text" role="combobox" aria-label={`${ariaLabel}: search`} aria-expanded="true"
              aria-controls={`${id}-list`} aria-activedescendant={items[active] ? `${id}-opt-${active}` : undefined} aria-autocomplete="list"
              value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKeyDown} placeholder={placeholder}
              autoComplete="off" spellCheck={false}
              className="flex-1 min-w-0 bg-transparent font-body text-body-md text-light-text placeholder:text-light-text-muted focus:outline-none" />
          </div>
          <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-auto py-xs">
            {items.length === 0 && <li className="px-md py-sm font-body text-body-md text-light-text-muted">{emptyText}</li>}
            {items.map((o, i) => {
              const selected = o.value === (value ?? '');
              return (
                <li key={o.value || '__all'} id={`${id}-opt-${i}`} data-index={i} role="option" aria-selected={selected}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.value)} onMouseMove={() => setActive(i)}
                  className={`flex items-center gap-sm px-md py-sm cursor-pointer font-body text-body-md ${i === active ? 'bg-light-surface-muted' : ''} ${selected ? 'text-light-primary' : 'text-light-text'}`}>
                  <Check className={`w-base h-base shrink-0 ${selected ? '' : 'invisible'}`} aria-hidden="true" />
                  <span className="truncate">{o.label}</span>
                  {o.hint && <span className="ml-auto pl-md shrink-0 font-body text-body-sm text-light-text-muted">{o.hint}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
