import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppState } from '../lib/app-state';
import { formatMonthYear, monthName } from '../lib/format';

/**
 * The pill-shaped "‹ label ›" selector used for every period in the app: a day, a month or
 * a year. One look everywhere, so switching between the daily, monthly and yearly reports
 * never changes how the period is picked.
 *
 * The arrows are the common case (one step at a time is most of real use). The label in
 * the middle opens a way to jump further: the caller supplies it as `jump`.
 */
export function PillStepper({
  label,
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
  onLabelClick,
  labelExpanded,
  labelNode,
}: {
  label: ReactNode;
  onPrev: () => void;
  onNext: () => void;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  /** When set, the label is a button (e.g. to reveal month/year dropdowns). */
  onLabelClick?: () => void;
  labelExpanded?: boolean;
  /** Replaces the label entirely, e.g. with a date picker whose trigger is the label. */
  labelNode?: ReactNode;
}) {
  const arrow =
    'tap flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-canvas text-xl font-semibold text-brand-600 transition-colors hover:bg-brand-50 disabled:opacity-30 disabled:hover:bg-canvas';

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-surface p-1.5 shadow-[var(--shadow-card)]">
      <button type="button" onClick={onPrev} disabled={prevDisabled} className={arrow} aria-label="previous">
        <span aria-hidden="true">&#8249;</span>
      </button>

      <div className="flex min-w-0 flex-1 justify-center">
        {labelNode ??
          (onLabelClick ? (
            <button
              type="button"
              onClick={onLabelClick}
              aria-expanded={labelExpanded}
              className="tap w-full truncate rounded-full text-center text-base font-semibold text-ink"
            >
              {label}
              <span className="ms-1.5 text-xs text-muted" aria-hidden="true">
                {labelExpanded ? '▴' : '▾'}
              </span>
            </button>
          ) : (
            <span className="truncate text-base font-semibold text-ink">{label}</span>
          ))}
      </div>

      <button type="button" onClick={onNext} disabled={nextDisabled} className={arrow} aria-label="next">
        <span aria-hidden="true">&#8250;</span>
      </button>
    </div>
  );
}

const JUMP_SELECT =
  'tap flex-1 rounded-2xl border-0 bg-surface px-3 py-2 text-sm text-ink shadow-[var(--shadow-card)] focus:outline-none';

/** Month selector, with month/year dropdowns behind the label for jumping far. */
export function PeriodBar({ showJump = true, trailing }: { showJump?: boolean; trailing?: ReactNode }) {
  const { year, month, setPeriod, stepMonth, language } = useAppState();
  const { t } = useTranslation();
  const [jumpOpen, setJumpOpen] = useState(false);

  // 3 years back, 10 years ahead, ascending (oldest first).
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 14 }, (_, index) => currentYear - 3 + index);

  return (
    <div className="no-print flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <PillStepper
          label={formatMonthYear(year, month, language)}
          onPrev={() => stepMonth(-1)}
          onNext={() => stepMonth(1)}
          onLabelClick={showJump ? () => setJumpOpen((open) => !open) : undefined}
          labelExpanded={showJump ? jumpOpen : undefined}
        />
        {trailing}
      </div>

      {showJump && jumpOpen && (
        <div className="flex gap-2">
          <select
            aria-label={t('common.month')}
            value={month}
            onChange={(event) => setPeriod(year, Number(event.target.value))}
            className={JUMP_SELECT}
          >
            {Array.from({ length: 12 }, (_, index) => index + 1).map((value) => (
              <option key={value} value={value}>
                {monthName(value, language)}
              </option>
            ))}
          </select>

          <select
            aria-label={t('common.year')}
            value={year}
            onChange={(event) => setPeriod(Number(event.target.value), month)}
            className={JUMP_SELECT}
          >
            {years.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
