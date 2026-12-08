import { useTranslation } from 'react-i18next';
import { DownloadIcon } from './icons';

/**
 * Export controls.
 *
 * PDF is the browser's own Print to PDF driven by the print stylesheet, which handles
 * Arabic text shaping correctly and avoids shipping a headless browser or embedded fonts on
 * the server.
 */
export function ExportBar() {
  const { t } = useTranslation();

  // Styled as the period selector it sits beside: a white pill on a soft shadow, with the
  // icon in a round tinted well like the selector's arrows.
  const linkClass =
    'tap inline-flex h-[3.25rem] items-center gap-2 rounded-full bg-surface p-1.5 pe-4 text-sm font-semibold text-ink shadow-[var(--shadow-card)] transition-colors hover:bg-brand-50';

  return (
    <div className="no-print flex flex-wrap items-center gap-2">
      <button type="button" className={linkClass} onClick={() => window.print()}>
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-canvas text-brand-600">
          <DownloadIcon />
        </span>
        {t('common.print')}
      </button>
    </div>
  );
}
