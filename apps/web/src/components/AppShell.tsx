import { useState, type ComponentType } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppState } from '../lib/app-state';
import { useClinics } from '../lib/queries';
import { EmptyState, Sheet, Spinner } from './ui';
import {
  CalendarIcon,
  ClinicIcon,
  DashboardIcon,
  PlusIcon,
  PriceIcon,
  ReportsIcon,
  ServiceIcon,
  SettingsIcon,
} from './icons';

/**
 * Application shell.
 *
 * Phones get a fixed bottom bar - the reachable part of the screen - with the daily-entry
 * action raised in the middle, because recording a day is what the app is opened for.
 * From `lg` upwards the same destinations become a persistent side rail. The routes are
 * identical either way; only the chrome changes.
 */

export function ClinicPicker({ className = '' }: { className?: string }) {
  const { clinicId, setClinicId } = useAppState();
  const { data: clinics } = useClinics();
  const { t } = useTranslation();

  if (!clinics || clinics.length === 0) return null;

  return (
    <label className={`flex min-w-0 items-center gap-1.5 ${className}`}>
      <span className="sr-only">{t('common.clinic')}</span>
      <select
        value={clinicId ?? ''}
        onChange={(event) => setClinicId(Number(event.target.value))}
        className="tap max-w-[45vw] truncate rounded-lg border-0 bg-transparent py-1 ps-1 pe-6 text-lg font-semibold text-ink focus:outline-none sm:max-w-none"
      >
        {clinics.map((clinic) => (
          <option key={clinic.id} value={clinic.id}>
            {clinic.name}
            {clinic.status === 'INACTIVE' ? ` (${t('common.inactive')})` : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LanguageToggle() {
  const { language, setLanguage } = useAppState();
  const { t } = useTranslation();

  return (
    <div
      role="group"
      aria-label={t('nav.language')}
      className="flex shrink-0 overflow-hidden rounded-full bg-surface p-0.5 shadow-[var(--shadow-card)]"
    >
      {(['en', 'ar'] as const).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLanguage(code)}
          aria-pressed={language === code}
          className={[
            'h-9 min-w-9 rounded-full px-3 text-sm font-semibold transition-colors',
            language === code ? 'bg-brand-600 text-white' : 'text-muted',
          ].join(' ')}
        >
          {code === 'en' ? 'EN' : 'ع'}
        </button>
      ))}
    </div>
  );
}

function TopBar() {
  const location = useLocation();
  // The clinics settings page manages the whole list of clinics rather than one clinic's
  // data, so a picker that scopes everything else to a single clinic has nothing to do
  // here - showing it anyway just invites the "why doesn't switching clinics change
  // anything" confusion. The page's own heading already says "Clinics".
  const isClinicsSettings = location.pathname === '/settings/clinics';

  // The dashboard carries its own greeting header with the same two controls.
  if (location.pathname === '/') return null;

  return (
    <header className="no-print sticky top-0 z-30 bg-canvas/90 backdrop-blur">
      <div
        className={[
          'mx-auto flex h-14 max-w-5xl items-center gap-3 px-4',
          isClinicsSettings ? 'justify-end' : 'justify-between',
        ].join(' ')}
      >
        {!isClinicsSettings && <ClinicPicker />}
        <LanguageToggle />
      </div>
    </header>
  );
}

const NAV_LINK_BASE =
  'tap flex flex-1 flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium transition-colors';

function BottomNav({ onMore }: { onMore: () => void }) {
  const { t } = useTranslation();
  const location = useLocation();
  // The settings button opens a sheet rather than navigating, so it can't rely on NavLink's
  // own active detection - it has to check the route itself to highlight correctly.
  const isSettingsActive = location.pathname.startsWith('/settings');

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    [NAV_LINK_BASE, isActive ? 'text-brand-600' : 'text-muted'].join(' ');

  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-40 lg:hidden">
      <div className="mx-auto max-w-lg rounded-t-3xl bg-surface shadow-[0_-8px_30px_-12px_rgb(16_24_40/0.18)]">
        <div className="flex h-[4.25rem] items-stretch justify-between px-2">
          <NavLink to="/" end className={linkClass}>
            <DashboardIcon />
            <span>{t('nav.dashboard')}</span>
          </NavLink>

          <NavLink to="/reports" className={linkClass}>
            <ReportsIcon />
            <span>{t('nav.reports')}</span>
          </NavLink>

          {/* Raised primary action: recording a day is what the app is opened for. */}
          <div className="flex flex-1 items-start justify-center">
            <NavLink to="/daily" aria-label={t('nav.add')}>
              {({ isActive }) => (
                <span
                  className={[
                    'tap -mt-7 flex h-16 w-16 items-center justify-center rounded-full text-white ring-[6px] ring-canvas transition-transform active:scale-95',
                    isActive ? 'bg-brand-700' : 'bg-brand-600',
                  ].join(' ')}
                  style={{ boxShadow: 'var(--shadow-float)' }}
                >
                  <PlusIcon className="h-8 w-8" />
                </span>
              )}
            </NavLink>
          </div>

          <NavLink to="/calendar" className={linkClass}>
            <CalendarIcon className="h-6 w-6" />
            <span>{t('nav.calendar')}</span>
          </NavLink>

          {/* Pricing, services and clinics all live in the settings sheet. */}
          <button
            type="button"
            onClick={onMore}
            aria-current={isSettingsActive ? 'page' : undefined}
            className={[NAV_LINK_BASE, isSettingsActive ? 'text-brand-600' : 'text-muted'].join(' ')}
          >
            <SettingsIcon className="h-6 w-6" />
            <span>{t('nav.settings')}</span>
          </button>
        </div>
        <div className="pb-safe" />
      </div>
    </nav>
  );
}

interface RailLink {
  to: string;
  labelKey: string;
  Icon: ComponentType<{ className?: string }>;
  end?: boolean;
}

const RAIL_LINKS: RailLink[] = [
  { to: '/', end: true, labelKey: 'nav.dashboard', Icon: DashboardIcon },
  { to: '/daily', labelKey: 'nav.dailyIncome', Icon: PlusIcon },
  { to: '/reports', labelKey: 'nav.reports', Icon: ReportsIcon },
  { to: '/calendar', labelKey: 'nav.calendar', Icon: CalendarIcon },
];

const SETTINGS_LINKS: RailLink[] = [
  { to: '/settings/clinics', labelKey: 'nav.clinics', Icon: ClinicIcon },
  { to: '/settings/services', labelKey: 'nav.services', Icon: ServiceIcon },
  { to: '/settings/pricing', labelKey: 'nav.pricing', Icon: PriceIcon },
];

function SideRail() {
  const { t } = useTranslation();

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    [
      'tap flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
      isActive ? 'bg-brand-600 text-white shadow-[var(--shadow-float)]' : 'text-muted hover:bg-canvas hover:text-ink',
    ].join(' ');

  return (
    <aside className="no-print fixed inset-y-0 start-0 hidden w-60 flex-col bg-surface p-4 shadow-[var(--shadow-card)] lg:flex">
      <div className="mb-6 flex items-center gap-2.5 px-3 py-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white">
          <PlusIcon className="h-5 w-5" />
        </span>
        <p className="text-base font-bold text-ink">{t('appName')}</p>
      </div>

      <nav className="flex flex-col gap-1">
        {RAIL_LINKS.map(({ to, end, labelKey, Icon }) => (
          <NavLink key={to} to={to} end={end} className={linkClass}>
            <Icon className="h-5 w-5" />
            <span>{t(labelKey)}</span>
          </NavLink>
        ))}
      </nav>

      <div className="mt-6">
        <p className="flex items-center gap-2 px-3 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">
          <SettingsIcon className="h-4 w-4" />
          {t('nav.settings')}
        </p>
        <nav className="flex flex-col gap-1">
          {SETTINGS_LINKS.map(({ to, labelKey, Icon }) => (
            <NavLink key={to} to={to} className={linkClass}>
              <Icon className="h-5 w-5" />
              <span>{t(labelKey)}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </aside>
  );
}

/** The low-frequency destinations, kept off the four-item bottom bar. */
function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <Sheet open={open} onClose={onClose} title={t('nav.settings')}>
      <div className="flex flex-col gap-2">
        {SETTINGS_LINKS.map(({ to, labelKey, Icon }) => {
          const isActive = location.pathname === to;
          return (
            <button
              key={to}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              className={[
                'tap flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-start text-base font-medium transition-colors',
                isActive ? 'bg-brand-50 text-brand-700' : 'bg-canvas text-ink hover:bg-brand-50',
              ].join(' ')}
              onClick={() => go(to)}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-brand-600 shadow-[var(--shadow-card)]">
                <Icon className="h-5 w-5" />
              </span>
              {t(labelKey)}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/**
 * Every screen except Settings > Clinics assumes at least one clinic exists (it's what
 * `clinicId` gets set to, and every query keys off it). On a brand new install there are
 * none yet, so those screens would otherwise sit on a query that's permanently disabled -
 * gate here, once, instead of teaching every page about the empty case.
 */
function ClinicGate() {
  const { t } = useTranslation();
  const location = useLocation();
  const { data: clinics, isPending } = useClinics();

  if (isPending) return <Spinner />;

  if (clinics && clinics.length === 0 && location.pathname !== '/settings/clinics') {
    return (
      <EmptyState
        title={t('dashboard.noClinicsTitle')}
        hint={t('dashboard.noClinicsHint')}
        action={
          <Link
            to="/settings/clinics"
            className="tap mt-1 inline-flex items-center justify-center rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white"
          >
            {t('dashboard.addClinic')}
          </Link>
        }
      />
    );
  }

  return <Outlet />;
}

export function AppShell() {
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <div className="min-h-dvh">
      <SideRail />
      <div className="lg:ms-60">
        <TopBar />
        {/* Bottom padding clears the fixed nav bar so the last row is never trapped under it. */}
        <main className="mx-auto max-w-5xl px-4 pt-4 pb-32 lg:pb-10">
          <ClinicGate />
        </main>
      </div>
      <BottomNav onMore={() => setMoreOpen(true)} />
      <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} />
    </div>
  );
}
