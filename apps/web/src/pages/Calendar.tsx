import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAppState } from '../lib/app-state';
import { useMonthly } from '../lib/queries';
import { ApiError } from '../lib/api';
import { formatMonthYear, todayIso, weekdayShort } from '../lib/format';
import { Card, ErrorNotice, Money, Spinner } from '../components/ui';
import { PeriodBar } from '../components/PeriodBar';

/**
 * Calendar.
 *
 * The month laid out as weeks, so the question "which days did we forget to enter?" is
 * answered by looking rather than by reading a list. Recorded days are filled and carry
 * their income; past days with nothing recorded are outlined in dashes; today is ringed.
 * Tapping any day up to today opens it on the daily-entry screen.
 *
 * Weeks start on Saturday, the Egyptian working week.
 */

/** Saturday first. Values are Date#getUTCDay() indices (0 = Sunday). */
const WEEK = [6, 0, 1, 2, 3, 4, 5];

function iso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 7,250 -> "7.3k"; small enough to fit under a day number on a phone. */
function compact(value: string): string {
  const amount = Number(value);
  if (amount >= 1000) return `${(amount / 1000).toFixed(amount >= 10000 ? 0 : 1)}k`;
  return String(Math.round(amount));
}

export default function Calendar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { clinicId, year, month, language } = useAppState();
  const monthly = useMonthly(clinicId, year, month);

  const today = todayIso();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const leadingBlanks = WEEK.indexOf(firstWeekday);

  const incomeByDate = new Map(
    (monthly.data?.rows ?? []).map((row) => [row.date, row.totalDailyIncome]),
  );

  const pastDays = Array.from({ length: daysInMonth }, (_, i) => iso(year, month, i + 1)).filter(
    (date) => date <= today,
  );
  const missing = pastDays.filter((date) => !incomeByDate.has(date)).length;

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-xl font-bold text-ink">{t('calendar.title')}</h1>

      <PeriodBar />

      {monthly.isPending && <Spinner />}

      {monthly.isError && (
        <ErrorNotice
          message={
            monthly.error instanceof ApiError ? monthly.error.message : t('common.somethingWrong')
          }
          onRetry={() => void monthly.refetch()}
        />
      )}

      {monthly.data && (
        <>
          {/* Month at a glance. */}
          <div className="grid grid-cols-3 gap-3">
            <Card className="p-3">
              <p className="text-xs text-muted">{t('dashboard.totalIncome')}</p>
              <p className="tabnum mt-0.5 truncate text-base font-bold text-ink">
                <Money value={monthly.data.totals.totalIncome} />
              </p>
            </Card>
            <Card className="p-3">
              <p className="text-xs text-muted">{t('calendar.recorded')}</p>
              <p className="tabnum mt-0.5 text-base font-bold text-brand-600">
                {incomeByDate.size}
              </p>
            </Card>
            <Card className="p-3">
              <p className="text-xs text-muted">{t('calendar.missing')}</p>
              <p
                className={`tabnum mt-0.5 text-base font-bold ${missing > 0 ? 'text-warn' : 'text-ink'}`}
              >
                {missing}
              </p>
            </Card>
          </div>

          <Card className="p-3">
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {WEEK.map((weekday) => (
                <div key={weekday} className="pb-1 text-[11px] font-semibold text-muted">
                  {weekdayShort(weekday, language)}
                </div>
              ))}

              {Array.from({ length: leadingBlanks }, (_, i) => (
                <div key={`blank-${i}`} />
              ))}

              {Array.from({ length: daysInMonth }, (_, i) => {
                const day = i + 1;
                const date = iso(year, month, day);
                const income = incomeByDate.get(date);
                const isFuture = date > today;
                const isToday = date === today;
                const isMissing = !income && !isFuture;

                return (
                  <button
                    key={date}
                    type="button"
                    disabled={isFuture}
                    onClick={() => navigate(`/daily?date=${date}`)}
                    aria-label={`${date}${income ? ` ${income}` : ''}`}
                    className={[
                      'flex aspect-[4/5] min-h-12 flex-col items-center justify-center rounded-xl text-sm transition-transform active:scale-95',
                      income
                        ? 'bg-brand-600 font-bold text-white shadow-[var(--shadow-float)]'
                        : isMissing
                          ? 'border border-dashed border-warn/50 bg-warn-bg/60 font-semibold text-ink'
                          : 'text-muted/60',
                      isToday ? 'ring-2 ring-brand-500 ring-offset-2 ring-offset-surface' : '',
                    ].join(' ')}
                  >
                    <span className="tabnum">{day}</span>
                    {income && (
                      <span className="tabnum text-[10px] leading-tight font-medium opacity-90">
                        {compact(income)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Legend. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded bg-brand-600" /> {t('calendar.recorded')}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-dashed border-warn/60 bg-warn-bg" />{' '}
              {t('calendar.missing')}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded ring-2 ring-brand-500" /> {t('calendar.today')}
            </span>
          </div>

          <p className="text-center text-xs text-muted">
            {t('calendar.hint', { month: formatMonthYear(year, month, language) })}
          </p>
        </>
      )}
    </div>
  );
}
