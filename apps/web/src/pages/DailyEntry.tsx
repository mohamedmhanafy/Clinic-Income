import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { DailyEntryViewDto } from '@clinic/shared';
import { useAppState } from '../lib/app-state';
import { useDailyEntry, useDeleteDaily, useMonthly, useSaveDaily } from '../lib/queries';
import { ApiError } from '../lib/api';
import {
  addDaysIso,
  formatCount,
  formatRelative,
  monthName,
  todayIso,
  weekdayShort,
} from '../lib/format';
import { Button, Card, ErrorNotice, Money, Notice, Sheet, Spinner } from '../components/ui';
import { DatePicker } from '../components/DatePicker';
import { CalendarIcon } from '../components/icons';

/**
 * Daily income entry - the screen the app exists for.
 *
 * It is built so that the common case needs almost no input: the clinic is remembered from
 * last time, the date defaults to today, and the fees come from the price schedule. In
 * practice the user opens the app, taps two counts and saves.
 *
 * Fee and income are read-only. The figures shown while typing are a local preview for
 * immediate feedback; the values that get stored are recomputed on the server, and the
 * totals shown after saving come back from it.
 */

interface EntryRow {
  serviceId: number;
  nameEn: string;
  nameAr: string;
  sortOrder: number;
  /** Fee that would be applied to a new line on this date. */
  scheduleFee: string | null;
  /** Fee already frozen onto a saved line, which takes precedence. */
  savedFee: string | null;
  quantity: number;
  existsOnRecord: boolean;
}

function buildRows(view: DailyEntryViewDto): EntryRow[] {
  const savedByService = new Map(view.activity.lines.map((line) => [line.serviceId, line]));
  const rows = new Map<number, EntryRow>();

  for (const price of view.effectivePrices) {
    rows.set(price.serviceId, {
      serviceId: price.serviceId,
      nameEn: price.serviceNameEn,
      nameAr: price.serviceNameAr,
      sortOrder: price.sortOrder,
      scheduleFee: price.fee,
      savedFee: savedByService.get(price.serviceId)?.unitFee ?? null,
      quantity: savedByService.get(price.serviceId)?.quantity ?? 0,
      existsOnRecord: savedByService.has(price.serviceId),
    });
  }

  // A saved line whose service has since been deactivated still belongs to this record and
  // must remain visible and editable, so it is merged in even though the price schedule no
  // longer lists it.
  for (const line of view.activity.lines) {
    if (rows.has(line.serviceId)) continue;
    rows.set(line.serviceId, {
      serviceId: line.serviceId,
      nameEn: line.serviceNameEn,
      nameAr: line.serviceNameAr,
      sortOrder: line.sortOrder,
      scheduleFee: null,
      savedFee: line.unitFee,
      quantity: line.quantity,
      existsOnRecord: true,
    });
  }

  return [...rows.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.serviceId - b.serviceId);
}

/** The fee that will actually be applied when this row is saved. */
function appliedFee(row: EntryRow): string | null {
  return row.savedFee ?? row.scheduleFee;
}

export default function DailyEntry() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { clinicId, language } = useAppState();
  const today = todayIso();

  // A ?date=YYYY-MM-DD link (from the calendar) opens that day; otherwise today.
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(() => {
    const requested = searchParams.get('date');
    return requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= todayIso()
      ? requested
      : todayIso();
  });
  const [rows, setRows] = useState<EntryRow[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const entry = useDailyEntry(clinicId, date);
  const save = useSaveDaily();
  const remove = useDeleteDaily();

  // Re-seed the form whenever the server view changes (clinic, date, or after a save).
  useEffect(() => {
    if (entry.data) setRows(buildRows(entry.data));
  }, [entry.data]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(timer);
  }, [flash]);

  const setQuantity = (serviceId: number, quantity: number) => {
    setRows((current) =>
      current.map((row) => (row.serviceId === serviceId ? { ...row, quantity } : row)),
    );
  };

  /**
   * Local preview only. Displayed while typing so the numbers respond immediately; the
   * stored figures are computed server-side from the same formula.
   */
  const previewTotal = useMemo(
    () =>
      rows.reduce((total, row) => {
        const fee = appliedFee(row);
        return fee === null ? total : total + row.quantity * Number(fee);
      }, 0),
    [rows],
  );

  const missingFee = rows.filter((row) => appliedFee(row) === null);
  const savable = rows.filter((row) => appliedFee(row) !== null);
  const exists = entry.data?.activity.exists ?? false;

  const submit = async (reapplyPriceSchedule = false) => {
    if (clinicId === null || savable.length === 0) return;
    setFlash(null);
    try {
      // If all quantities are zero and a record already exists, delete it rather than
      // saving a blank record - zero counts mean "nothing happened that day".
      const allZero = savable.every((row) => row.quantity === 0);
      if (allZero && exists) {
        const id = entry.data?.activity.id;
        if (id !== null && id !== undefined) {
          await remove.mutateAsync(id);
          setFlash(t('daily.deleted'));
        }
        return;
      }

      await save.mutateAsync({
        clinicId,
        date,
        lines: savable.map((row) => ({ serviceId: row.serviceId, quantity: row.quantity })),
        reapplyPriceSchedule,
      });
      setFlash(exists ? t('daily.updated') : t('daily.saved'));
    } catch {
      // Surfaced through save.error below.
    }
  };

  const stepDate = (delta: number) =>
    setDate((current) => {
      const next = addDaysIso(current, delta);
      // Income is recorded for days that have happened; the future stays closed.
      return next > today ? current : next;
    });

  const saveError = save.error instanceof ApiError ? save.error.message : null;

  /* Seven-day strip centred on the selected date (never past today), with a dot on each day
     that already has a record. It can straddle two months, so both are looked up; when the
     strip sits inside one month the second query is the same cached one. */
  const stripEnd = addDaysIso(date, 3) > today ? today : addDaysIso(date, 3);
  const strip = Array.from({ length: 7 }, (_, i) => addDaysIso(stripEnd, i - 6));
  const [firstYear, firstMonth] = strip[0]!.split('-').map(Number) as [number, number];
  const [lastYear, lastMonth] = strip[6]!.split('-').map(Number) as [number, number];
  const monthA = useMonthly(clinicId, firstYear, firstMonth);
  const monthB = useMonthly(clinicId, lastYear, lastMonth);
  const recordedDates = new Set(
    [...(monthA.data?.rows ?? []), ...(monthB.data?.rows ?? [])].map((row) => row.date),
  );

  const [year, monthNumber, day] = date.split('-').map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay();
  const updatedAt = entry.data?.activity.updatedAt ?? null;

  const totalCases = rows.reduce((sum, row) => sum + row.quantity, 0);
  const isAr = language === 'ar';

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink">{t('daily.title')}</h1>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${exists ? 'bg-success' : 'bg-brand-300'}`}
              aria-hidden="true"
            />
            <span className="truncate">
              {exists && updatedAt
                ? t('daily.savedRecord', { when: formatRelative(updatedAt, language) })
                : t('daily.newRecord')}
            </span>
          </p>
        </div>
        {exists && (
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={t('common.actions')}
            className="tap flex h-11 w-11 items-center justify-center rounded-full bg-surface text-xl text-muted shadow-[var(--shadow-card)]"
          >
            &#8942;
          </button>
        )}
      </header>

      {/*
       * Date card: the selected day with prev/next, then the week strip. Pinned to LTR so
       * "previous" and "next" always sit on the same side in both languages - chronology reads
       * left-to-right here regardless of UI direction. Text inside is set back to the UI
       * direction.
       */}
      <section dir="ltr" className="hero-brand rounded-[var(--radius-card)] p-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => stepDate(-1)}
            aria-label="previous day"
            className="tap flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-2xl text-white transition-colors hover:bg-white/15"
          >
            <span aria-hidden="true">&#8249;</span>
          </button>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
            <span className="truncate text-base font-bold" dir="auto">
              {weekdayShort(weekday, language)} {day} {monthName(monthNumber, language)} {year}
            </span>
            <label className="shrink-0">
              <span className="sr-only">{t('common.date')}</span>
              <DatePicker
                value={date}
                onChange={(value) => value && value <= today && setDate(value)}
                customInput={
                  <button
                    type="button"
                    aria-label={t('daily.changeDate')}
                    title={t('daily.changeDate')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
                  >
                    <CalendarIcon className="h-4 w-4" />
                  </button>
                }
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => stepDate(1)}
            disabled={date >= today}
            aria-label="next day"
            className="tap flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-2xl text-white transition-colors hover:bg-white/15 disabled:opacity-30"
          >
            <span aria-hidden="true">&#8250;</span>
          </button>
        </div>

        {/* The week around the selected day: one tap to move, a dot where a record exists. */}
        <div className="mt-2 grid grid-cols-7 gap-1">
          {strip.map((iso) => {
            const [, , d] = iso.split('-').map(Number) as [number, number, number];
            const wd = new Date(`${iso}T00:00:00Z`).getUTCDay();
            const selected = iso === date;
            return (
              <button
                key={iso}
                type="button"
                onClick={() => setDate(iso)}
                aria-current={selected ? 'date' : undefined}
                className={[
                  'flex flex-col items-center gap-0.5 rounded-2xl py-2 transition-colors',
                  selected ? 'bg-white text-brand-700 shadow-md' : 'text-white hover:bg-white/10',
                ].join(' ')}
              >
                <span
                  className={`text-[10px] font-medium ${selected ? 'text-brand-600' : 'text-white/70'}`}
                >
                  {weekdayShort(wd, language)}
                </span>
                <span className="tabnum text-base font-bold">{d}</span>
                <span
                  className={[
                    'h-1.5 w-1.5 rounded-full',
                    recordedDates.has(iso)
                      ? selected
                        ? 'bg-accent-500'
                        : 'bg-white'
                      : 'bg-transparent',
                  ].join(' ')}
                />
              </button>
            );
          })}
        </div>

        {date !== today && (
          <div className="mt-2 flex justify-center">
            <button
              type="button"
              onClick={() => setDate(today)}
              className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white hover:bg-white/25"
            >
              {t('common.today')}
            </button>
          </div>
        )}
      </section>

      {entry.isPending && <Spinner />}
      {entry.isError && (
        <ErrorNotice
          message={entry.error instanceof ApiError ? entry.error.message : t('common.somethingWrong')}
          onRetry={() => void entry.refetch()}
        />
      )}

      {entry.data && (
        <>
          {missingFee.length > 0 && (
            <Notice
              title={t('daily.noPriceTitle')}
              action={
                <Button variant="secondary" onClick={() => navigate('/settings/pricing')}>
                  {t('daily.goToPricing')}
                </Button>
              }
            >
              {t('daily.noPriceBody', {
                service: missingFee.map((row) => (isAr ? row.nameAr : row.nameEn)).join('، '),
                clinic: entry.data.activity.clinicName,
              })}
            </Notice>
          )}

          <section>
            <div className="mb-2 flex items-baseline justify-between px-1">
              <h2 className="text-sm font-semibold text-muted">{t('daily.cases')}</h2>
              <span className="tabnum text-sm font-semibold text-ink">{formatCount(totalCases)}</span>
            </div>

            <Card className="divide-y divide-line overflow-hidden p-0">
              {rows.map((row, index) => {
                const fee = appliedFee(row);
                const disabled = fee === null;
                const income = fee === null ? null : String(row.quantity * Number(fee));
                const inputId = `service-${row.serviceId}`;
                const active = row.quantity > 0;
                const brand = index % 2 === 0;

                return (
                  <div
                    key={row.serviceId}
                    className={[
                      'relative flex items-center gap-3 py-3 ps-4 pe-3 transition-colors',
                      active ? (brand ? 'bg-brand-50/60' : 'bg-accent-50/60') : '',
                    ].join(' ')}
                  >
                    <span
                      aria-hidden="true"
                      className={[
                        'absolute inset-y-3 start-0 w-1 rounded-e-full transition-opacity',
                        brand ? 'bg-brand-500' : 'bg-accent-500',
                        active ? 'opacity-100' : 'opacity-0',
                      ].join(' ')}
                    />
                    <label htmlFor={inputId} className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold text-ink">
                        {isAr ? row.nameAr : row.nameEn}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {fee === null ? (
                          '—'
                        ) : (
                          <>
                            <Money value={fee} /> {t('daily.perCase')}
                          </>
                        )}
                      </span>
                      {active && income !== null && (
                        <span
                          className={`tabnum mt-0.5 block text-sm font-bold ${
                            brand ? 'text-brand-600' : 'text-accent-600'
                          }`}
                        >
                          <Money value={income} />
                        </span>
                      )}
                    </label>

                    <CompactStepper
                      id={inputId}
                      value={row.quantity}
                      disabled={disabled}
                      onChange={(quantity) => setQuantity(row.serviceId, quantity)}
                    />
                  </div>
                );
              })}
            </Card>
          </section>

          {saveError && <ErrorNotice message={saveError} />}

          {/* Floating summary, offset to sit above the fixed bottom navigation. */}
          <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-20 mt-1 lg:bottom-4">
            {flash && (
              <p
                role="status"
                className="mx-auto mb-2 w-fit rounded-full bg-success px-4 py-1.5 text-sm font-semibold text-white shadow-lg"
              >
                ✓ {flash}
              </p>
            )}
            <div className="flex items-center gap-3 rounded-[var(--radius-card)] bg-ink p-3 ps-4 text-white shadow-[0_10px_40px_-10px_rgb(16_24_40/0.5)]">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-white/60">
                  {t('daily.dailyTotal')} · {formatCount(totalCases)}{' '}
                  {t(totalCases === 1 ? 'dashboard.caseOne' : 'dashboard.caseMany')}
                </p>
                <p className="tabnum truncate text-2xl font-bold">
                  <Money value={String(previewTotal)} />
                </p>
              </div>
              <Button
                size="lg"
                className="min-w-32"
                disabled={save.isPending || savable.length === 0}
                onClick={() => void submit(false)}
              >
                {save.isPending ? t('common.saving') : exists ? t('common.update') : t('common.save')}
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Rare actions, kept off the main surface. */}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t('common.actions')}>
        <div className="flex flex-col gap-3">
          <div>
            <Button
              variant="secondary"
              block
              onClick={() => {
                if (!confirm(t('daily.reapplyConfirm'))) return;
                setMenuOpen(false);
                void submit(true);
              }}
            >
              {t('daily.reapply')}
            </Button>
            <p className="mt-2 text-xs text-muted">{t('daily.reapplyHint')}</p>
          </div>

          <Button
            variant="danger"
            block
            onClick={async () => {
              const id = entry.data?.activity.id;
              if (id === null || id === undefined) return;
              if (!confirm(t('daily.deleteConfirm'))) return;
              await remove.mutateAsync(id);
              setMenuOpen(false);
              setFlash(null);
            }}
          >
            {t('daily.deleteRecord')}
          </Button>
        </div>
      </Sheet>

      <p className="sr-only" aria-live="polite">
        {formatCount(previewTotal)}
      </p>
    </div>
  );
}

/** Inline quantity control sized to sit beside a service name in a list row. */
function CompactStepper({
  value,
  onChange,
  id,
  disabled,
  max = 100000,
}: {
  value: number;
  onChange: (value: number) => void;
  id: string;
  disabled?: boolean;
  max?: number;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(0, next));
  const button =
    'tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl font-semibold transition-transform active:scale-95 disabled:bg-canvas disabled:text-muted/40 disabled:shadow-none';

  return (
    <div dir="ltr" className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        aria-label="decrease"
        disabled={disabled || value <= 0}
        onClick={() => onChange(clamp(value - 1))}
        className={`${button} bg-canvas text-ink`}
      >
        &minus;
      </button>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        pattern="[0-9]*"
        min={0}
        max={max}
        disabled={disabled}
        value={String(value)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const digits = event.target.value.replace(/[^\d]/g, '');
          onChange(digits === '' ? 0 : clamp(Number(digits)));
        }}
        className="tabnum h-11 w-14 rounded-xl border border-line bg-white text-center text-xl font-bold text-ink focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none disabled:text-muted"
      />
      <button
        type="button"
        aria-label="increase"
        disabled={disabled || value >= max}
        onClick={() => onChange(clamp(value + 1))}
        className={`${button} bg-brand-600 text-white shadow-[var(--shadow-float)]`}
      >
        +
      </button>
    </div>
  );
}
