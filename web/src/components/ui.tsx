import { Check, ChevronDown, LoaderCircle, RotateCw, Search, TriangleAlert, X } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ───────────────────────────────── Buttons ─────────────────────────────────

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'soft';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover border-transparent font-medium',
  secondary: 'bg-surface text-fg border-line-strong hover:bg-raised',
  soft: 'bg-primary-soft text-primary-ink border-transparent hover:brightness-95 dark:hover:brightness-125 font-medium',
  ghost: 'bg-transparent text-muted border-transparent hover:bg-sunken hover:text-fg',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  icon?: ReactNode;
}

export function Button({ variant = 'secondary', size = 'md', icon, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-8 px-3 text-[13px]',
        BUTTON_VARIANTS[variant],
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name (also the tooltip). */
  label: string;
  pressed?: boolean;
  size?: 'sm' | 'md';
}

export function IconButton({ label, pressed, size = 'md', className, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      {...rest}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-md transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'size-7' : 'size-8',
        pressed ? 'bg-primary-soft text-primary-ink' : 'text-subtle hover:bg-sunken hover:text-fg',
        className,
      )}
    >
      {children}
    </button>
  );
}

// ───────────────────────────────── Form bits ─────────────────────────────────

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  /** Hide the visible label (it stays as the accessible name). */
  hideLabel?: boolean;
  tone?: 'default' | 'header';
}

export function Select({ label, hideLabel, tone = 'default', className, children, ...rest }: SelectProps) {
  const id = useId();
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-[11px] font-medium tracking-wide text-subtle uppercase'}>
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          {...rest}
          className={cx(
            'h-8 w-full min-w-0 appearance-none truncate rounded-md border pr-7 pl-2.5 text-[13px] transition-colors',
            'disabled:cursor-not-allowed disabled:opacity-55',
            tone === 'header'
              ? 'border-header-line bg-header-control text-header-fg hover:bg-header-control-hover [&>option]:bg-surface [&>option]:text-fg'
              : 'border-line-strong bg-surface text-fg hover:bg-raised',
          )}
        >
          {children}
        </select>
        <ChevronDown
          aria-hidden
          className={cx('pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2', tone === 'header' ? 'text-header-muted' : 'text-subtle')}
        />
      </div>
    </div>
  );
}

interface TextFieldProps {
  label: string;
  hideLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  onEnter?: () => void;
  search?: boolean;
  invalid?: boolean;
  hint?: string;
}

export function TextField({ label, hideLabel, value, onChange, placeholder, className, onEnter, search, invalid, hint }: TextFieldProps) {
  const id = useId();
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-[11px] font-medium tracking-wide text-subtle uppercase'}>
        {label}
      </label>
      <div className="relative">
        {search && <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle" />}
        <input
          id={id}
          type={search ? 'search' : 'text'}
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) onEnter();
          }}
          className={cx(
            'h-8 w-full min-w-0 rounded-md border bg-surface pr-2.5 text-[13px] text-fg transition-colors placeholder:text-subtle',
            '[&::-webkit-search-cancel-button]:hidden',
            search ? 'pl-8' : 'pl-2.5',
            invalid ? 'border-danger' : 'border-line-strong hover:border-subtle',
          )}
        />
        {search && value !== '' && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => onChange('')}
            className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded text-subtle hover:bg-sunken hover:text-fg"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
      {hint && (
        <span id={`${id}-hint`} className="sr-only">
          {hint}
        </span>
      )}
    </div>
  );
}

/** A pill-shaped checkbox, used for on/off filters. */
export function TogglePill({
  checked,
  onChange,
  children,
  title,
  testId,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  title?: string;
  testId?: string;
}) {
  return (
    <label
      title={title}
      className={cx(
        'relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border pr-3 pl-2 text-[13px] whitespace-nowrap transition-colors select-none',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
        checked
          ? 'border-transparent bg-primary-soft font-medium text-primary-ink'
          : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-fg',
      )}
    >
      {/* Invisible but covering the whole pill, so it is the real click and focus target. */}
      <input
        type="checkbox"
        className="absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full opacity-0"
        checked={checked}
        data-testid={testId}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden
        className={cx(
          'inline-flex size-3.5 items-center justify-center rounded-[4px] border',
          checked ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface',
        )}
      >
        {checked && <Check className="size-3" strokeWidth={3} />}
      </span>
      {children}
    </label>
  );
}

// ───────────────────────────────── Popover ─────────────────────────────────

interface PopoverProps {
  /** Renders the trigger; spread `props` on a <button>. */
  trigger: (props: {
    onClick: () => void;
    'aria-expanded': boolean;
    'aria-haspopup': 'dialog';
    'aria-controls': string | undefined;
  }, open: boolean) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  label: string;
  className?: string;
  panelClassName?: string;
}

/** Anchored panel that closes on outside click / Escape and stays inside the viewport. */
export function Popover({ trigger, children, label, className, panelClassName }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) rootRef.current?.querySelector<HTMLElement>('button')?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(true);
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Nudge the panel left if it would overflow the viewport.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    panel.style.transform = '';
    const rect = panel.getBoundingClientRect();
    const overflow = rect.right - (window.innerWidth - 8);
    if (overflow > 0) panel.style.transform = `translateX(${-Math.min(overflow, rect.left - 8)}px)`;
  }, [open]);

  return (
    <div ref={rootRef} className={cx('relative', className)}>
      {trigger(
        { onClick: () => setOpen((v) => !v), 'aria-expanded': open, 'aria-haspopup': 'dialog', 'aria-controls': open ? id : undefined },
        open,
      )}
      {open && (
        <div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-label={label}
          className={cx('absolute top-full left-0 z-30 mt-1.5 rounded-lg border border-line bg-surface shadow-pop', panelClassName)}
        >
          <div className="pop-in">{typeof children === 'function' ? children(() => close(true)) : children}</div>
        </div>
      )}
    </div>
  );
}

// ───────────────────────────────── MultiSelect ─────────────────────────────────

export interface Option<V extends string | number> {
  value: V;
  label: string;
  count?: number;
}

interface MultiSelectProps<V extends string | number> {
  label: string;
  options: Option<V>[];
  selected: V[];
  onChange: (selected: V[]) => void;
  searchable?: boolean;
  /** Shown instead of the options when there are none. */
  emptyText?: string;
  testId?: string;
  disabled?: boolean;
  disabledReason?: string;
}

/** Facet dropdown: a pill that opens a checklist. The pill is highlighted while a selection is active. */
export function MultiSelect<V extends string | number>({
  label,
  options,
  selected,
  onChange,
  searchable,
  emptyText = 'No values in the loaded courses.',
  testId,
  disabled,
  disabledReason,
}: MultiSelectProps<V>) {
  const [query, setQuery] = useState('');
  const active = selected.length > 0 && !disabled;
  const q = query.trim().toLowerCase();
  const visible = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  // Selected values that are not among the loaded options stay listed so they can be unticked.
  const missing = selected.filter((v) => !options.some((o) => o.value === v));
  const toggle = (value: V) =>
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  const summary = active
    ? selected.length === 1
      ? (options.find((o) => o.value === selected[0])?.label ?? String(selected[0]))
      : `${selected.length} selected`
    : null;

  return (
    <Popover
      label={label}
      panelClassName="w-72 max-w-[calc(100vw-1rem)]"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
          data-testid={testId}
          className={cx(
            'inline-flex h-7 max-w-64 shrink-0 items-center gap-1 rounded-full border pr-2 pl-3 text-[13px] whitespace-nowrap transition-colors',
            'disabled:cursor-not-allowed disabled:opacity-50',
            active
              ? 'border-transparent bg-primary-soft font-medium text-primary-ink'
              : 'border-line-strong bg-surface text-muted hover:bg-raised hover:text-fg',
          )}
        >
          <span className="truncate">
            {label}
            {summary && <span className="font-normal">: {summary}</span>}
          </span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 opacity-70" />
        </button>
      )}
    >
      <div className="flex max-h-[min(22rem,60vh)] flex-col">
        {searchable && (
          <div className="border-b border-line p-2">
            <TextField label={`Search ${label.toLowerCase()}`} hideLabel search value={query} onChange={setQuery} placeholder={`Search ${label.toLowerCase()}…`} />
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto p-1" role="group" aria-label={label}>
          {[...missing.map((value) => ({ value, label: String(value), count: 0 })), ...visible].map((option) => {
            const checked = selected.includes(option.value);
            return (
              <li key={String(option.value)}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-sunken has-[:focus-visible]:bg-sunken">
                  <input
                    type="checkbox"
                    className="size-3.5 shrink-0 accent-(--primary)"
                    checked={checked}
                    onChange={() => toggle(option.value)}
                  />
                  <span className="min-w-0 flex-1 truncate" title={option.label}>
                    {option.label}
                  </span>
                  {option.count != null && <span className="tnum text-xs text-subtle">{option.count.toLocaleString()}</span>}
                </label>
              </li>
            );
          })}
          {visible.length === 0 && missing.length === 0 && (
            <li className="px-2 py-3 text-center text-[13px] text-subtle">{options.length === 0 ? emptyText : 'No matches.'}</li>
          )}
        </ul>
        <div className="flex items-center justify-between border-t border-line px-2 py-1.5">
          <span className="text-xs text-subtle">{selected.length === 0 ? 'All shown' : `${selected.length} selected`}</span>
          <Button size="sm" variant="ghost" disabled={selected.length === 0} onClick={() => onChange([])}>
            Clear
          </Button>
        </div>
      </div>
    </Popover>
  );
}

// ───────────────────────────────── Status bits ─────────────────────────────────

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle aria-hidden className={cx('size-4 animate-spin', className)} />;
}

export function Badge({
  tone = 'neutral',
  children,
  title,
  className,
}: {
  tone?: 'neutral' | 'primary' | 'ok' | 'warn' | 'danger';
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  const tones = {
    neutral: 'bg-sunken text-muted',
    primary: 'bg-primary-soft text-primary-ink',
    ok: 'bg-ok-soft text-ok',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
  };
  return (
    <span
      title={title}
      className={cx('inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium whitespace-nowrap', tones[tone], className)}
    >
      {children}
    </span>
  );
}

/** Inline error with a retry action, for a section that failed to load. */
export function ErrorNote({ message, onRetry, className }: { message: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cx('flex items-start gap-2 rounded-md border border-danger-line bg-danger-soft px-3 py-2 text-[13px] text-danger', className)}>
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1 text-fg">{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline">
          <RotateCw aria-hidden className="size-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function SkeletonLines({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-2', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton h-3.5" style={{ width: `${[92, 100, 74, 86, 60][i % 5]}%` }} />
      ))}
    </div>
  );
}
