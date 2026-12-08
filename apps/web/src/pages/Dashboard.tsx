import type { ComponentType, ReactNode } from 'react';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAppState } from '../lib/app-state';
import { useAnnual, useDashboard } from '../lib/queries';
import { ApiError } from '../lib/api';
import { formatMonthYear, monthNameShort } from '../lib/format';
import { Card, EmptyState, ErrorNotice, Money, Spinner } from '../components/ui';
import { PeriodBar } from '../components/PeriodBar';
import { ClinicPicker, LanguageToggle } from '../components/AppShell';
import {
  ArrowEndIcon,
  ClinicIcon,
  PlusIcon,
  PriceIcon,
  ReportsIcon,
  ServiceIcon,
  StethoscopeIcon,
  TrendDownIcon,
  TrendUpIcon,
  WalletIcon,
} from '../components/icons';

// Recharts is large; the chart arrives after the figures rather than holding them up.
const YearBarsChart = lazy(() =>
  import('../components/charts').then((module) => ({ default: module.YearBarsChart })),
);

/**
 * Dashboard.
 *
 * Reads top to bottom as: who and when (greeting, clinic, month), the two numbers the
 * screen exists for (this month against last month), the year so far, shortcuts to the
 * things people do next, the shape of the year, and where this month's money came from.
 *
 * Every amount shown is a server-computed decimal string. The only arithmetic done here is
 * the month-on-month percentage, which is a display hint, not a figure anyone records.
 */

function greetingKey(hour: number): string {
  if (hour < 12) return 'dashboard.greetingMorning';
  if (hour < 18) return 'dashboard.greetingAfternoon';
  return 'dashboard.greetingEvening';
}

function previousMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/** Whole-percent change, or null when there is no previous figure to compare against. */
function percentChange(current: string, previous: string | undefined): number | null {
  const now = Number(current);
  const before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}

function ChangePill({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const up = value >= 0;
  const Icon = up ? TrendUpIcon : TrendDownIcon;
  return (
    <p className="mt-2 flex items-center gap-1 text-xs font-medium text-white/85">
      <span className="tabnum">
        {up ? '+' : ''}
        {value}%
      </span>
      <Icon className="h-3.5 w-3.5" />
      <span className="truncate opacity-80">{label}</span>
    </p>
  );
}

function HeroCard({
  tone,
  title,
  label,
  value,
  footer,
}: {
  tone: 'brand' | 'accent';
  title: string;
  label: string;
  value: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div
      className={`${tone === 'brand' ? 'hero-brand' : 'hero-accent'} flex min-w-0 flex-col rounded-[var(--radius-card)] p-4`}
    >
      <p className="text-sm font-semibold">{title}</p>
      <div className="mt-4 mb-3 h-px bg-white/15" />
      <p className="text-xs text-white/70">{label}</p>
      <p className="tabnum mt-0.5 truncate text-[1.6rem] leading-tight font-bold">{value}</p>
      {footer}
    </div>
  );
}

interface QuickLink {
  to: string;
  labelKey: string;
  Icon: ComponentType<{ className?: string }>;
}

const QUICK_LINKS: QuickLink[] = [
  { to: '/daily', labelKey: 'dashboard.recordDay', Icon: PlusIcon },
  { to: '/reports', labelKey: 'nav.reports', Icon: ReportsIcon },
  { to: '/settings/pricing', labelKey: 'nav.pricing', Icon: PriceIcon },
  { to: '/settings/services', labelKey: 'nav.services', Icon: ServiceIcon },
  { to: '/settings/clinics', labelKey: 'nav.clinics', Icon: ClinicIcon },
];

function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-base font-bold text-ink">{title}</h2>
      {action}
    </div>
  );
}

export default function Dashboard() {
  const { t } = useTranslation();
  const { clinicId, year, month, setPeriod, language } = useAppState();
  const prev = previousMonth(year, month);

  const summary = useDashboard(clinicId, year, month);
  const lastMonth = useDashboard(clinicId, prev.year, prev.month);
  const annual = useAnnual(clinicId, year);

  const header = (
    <header className="no-print flex items-start justify-between gap-3 pt-2">
      <div className="min-w-0">
        <p className="text-2xl font-bold tracking-tight text-ink">
          {t(greetingKey(new Date().getHours()))}
          {language === 'ar' ? '، ' : ', '}
          <span className="text-brand-600">{t('dashboard.userName')}</span>
        </p>
        <ClinicPicker className="-ms-1 [&_select]:text-sm [&_select]:font-medium [&_select]:text-muted" />
      </div>
      <LanguageToggle />
    </header>
  );

  if (summary.isPending) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        <Spinner />
      </div>
    );
  }

  if (summary.isError) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        <ErrorNotice
          message={
            summary.error instanceof ApiError ? summary.error.message : t('common.somethingWrong')
          }
          onRetry={() => void summary.refetch()}
        />
      </div>
    );
  }

  const data = summary.data;
  const hasIncome = Number(data.totalIncome) > 0;
  const change = percentChange(data.totalIncome, lastMonth.data?.totalIncome);

  const chartData =
    annual.data?.rows.map((row) => ({
      month: row.month,
      label: language === 'ar' ? String(row.month) : monthNameShort(row.month, language),
      income: row.total,
    })) ?? [];

  return (
    <div className="flex flex-col gap-6">
      {header}

      <PeriodBar />

      {/* This month and last month, side by side. */}
      <div className="grid grid-cols-2 gap-3">
        <HeroCard
          tone="brand"
          title={t('dashboard.thisMonth')}
          label={t('common.income')}
          value={<Money value={data.totalIncome} />}
          footer={<ChangePill value={change} label={t('dashboard.vsLastMonth')} />}
        />
        <HeroCard
          tone="accent"
          title={t('dashboard.lastMonth')}
          label={t('common.income')}
          value={lastMonth.data ? <Money value={lastMonth.data.totalIncome} /> : '…'}
          footer={
            <p className="mt-2 truncate text-xs font-medium text-white/80">
              {formatMonthYear(prev.year, prev.month, language)}
            </p>
          }
        />
      </div>

      {/* Year to date, with the way into the full reports. */}
      <Card className="flex items-center gap-3 p-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
          <WalletIcon />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted">
            {t('dashboard.thisYear')} · {year}
          </p>
          <p className="tabnum truncate text-xl font-bold text-ink">
            {annual.data ? <Money value={annual.data.totals.total} /> : '…'}
          </p>
        </div>
        <Link
          to="/reports"
          className="tap inline-flex shrink-0 items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
        >
          {t('dashboard.seeDetails')}
        </Link>
      </Card>

      {/* Shortcuts. */}
      <section className="no-print">
        <SectionHeader title={t('dashboard.quickAccess')} />
        <div className="grid grid-cols-5 gap-2">
          {QUICK_LINKS.map(({ to, labelKey, Icon }) => (
            <Link key={to} to={to} className="flex flex-col items-center gap-2 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface text-brand-600 shadow-[var(--shadow-card)] transition-transform active:scale-95">
                <Icon className="h-6 w-6" />
              </span>
              <span className="line-clamp-2 text-[11px] leading-tight font-medium text-ink">
                {t(labelKey)}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* The year at a glance; tapping a column moves the whole dashboard to that month. */}
      <section>
        <SectionHeader
          title={t('dashboard.incomeTrend')}
          action={
            <span className="text-xs font-medium text-muted">
              {formatMonthYear(year, month, language)}
            </span>
          }
        />
        <Card className="px-3 pt-4 pb-2">
          <p className="px-1 text-xs text-muted">{t('dashboard.thisMonth')}</p>
          <p className="tabnum px-1 text-2xl font-bold text-ink">
            <Money value={data.totalIncome} />
          </p>
          <p className="px-1 text-xs text-muted">
            {t('dashboard.workingDaysCount', { count: data.workingDays })}
          </p>
          <div className="mt-2">
            {chartData.length > 0 ? (
              <Suspense fallback={<div className="h-[180px]" />}>
                <YearBarsChart
                  data={chartData}
                  selectedMonth={month}
                  onSelect={(selected) => setPeriod(year, selected)}
                  rtl={language === 'ar'}
                />
              </Suspense>
            ) : (
              <div className="h-[180px]" />
            )}
          </div>
        </Card>
      </section>

      {/* Where this month's income came from, one row per configured service. */}
      {data.byService.length > 0 && (
        <section>
          <SectionHeader
            title={t('dashboard.byService')}
            action={
              <Link
                to="/reports"
                className="inline-flex items-center gap-1 text-sm font-semibold text-brand-600"
              >
                {t('dashboard.seeAll')}
                <ArrowEndIcon className="h-4 w-4 rtl:rotate-180" />
              </Link>
            }
          />
          <Card className="divide-y divide-line px-4">
            {data.byService.map((row, index) => (
              <div key={row.serviceId} className="flex items-center gap-3 py-3.5">
                <span
                  className={[
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-full',
                    index % 2 === 0 ? 'bg-brand-50 text-brand-600' : 'bg-accent-50 text-accent-600',
                  ].join(' ')}
                >
                  <StethoscopeIcon />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">
                    {language === 'ar' ? row.serviceNameAr : row.serviceNameEn}
                  </p>
                  <p className="text-xs text-muted">
                    {row.quantity} {t(row.quantity === 1 ? 'dashboard.caseOne' : 'dashboard.caseMany')}
                  </p>
                </div>
                <p className="tabnum shrink-0 text-base font-bold text-brand-600">
                  <Money value={row.income} />
                </p>
              </div>
            ))}
          </Card>
        </section>
      )}

      {!hasIncome && (
        <EmptyState
          title={t('common.noData')}
          hint={t('dashboard.emptyHint')}
          action={
            <Link
              to="/daily"
              className="tap mt-1 inline-flex items-center justify-center rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white"
            >
              {t('dashboard.recordDay')}
            </Link>
          }
        />
      )}
    </div>
  );
}
