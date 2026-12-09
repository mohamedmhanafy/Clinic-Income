import { useTranslation } from 'react-i18next';
import { DownloadIcon } from './icons';

/**
 * Export controls.
 *
 * PDF is the browser's own Print to PDF driven by the print stylesheet, which handles
 * Arabic text shaping correctly and avoids shipping a headless browser or embedded fonts on
 * the server.
 */
const pad = (n: number) => String(n).padStart(2, '0');

/** "Daily - 09-12-2026" from an ISO date (YYYY-MM-DD). */
export const dailyPdfName = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-');
  return `Daily - ${d}-${m}-${y}`;
};
/** "Monthly - 11-2026". */
export const monthlyPdfName = (year: number, month: number) => `Monthly - ${pad(month)}-${year}`;
/** "Annual - 2026". */
export const annualPdfName = (year: number) => `Annual - ${year}`;

/**
 * @param pdfName The report part of the saved PDF's name, e.g. "Monthly - 11-2026"; the file
 *   becomes "Yasmeen Clinics Income - Monthly - 11-2026.pdf".
 */
export function ExportBar({ pdfName }: { pdfName: string }) {
  const { t } = useTranslation();

  // The browser names the saved PDF after document.title, so swap it in for the print and
  // put the original back afterwards. Slashes are not allowed in file names, hence dashes.
  const printReport = () => {
    const original = document.title;
    const restore = () => {
      document.title = original;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    document.title = `Yasmeen Clinics Income - ${pdfName}`;
    window.print();
  };

  // Styled as the period selector it sits beside: a white pill on a soft shadow, with the
  // icon in a round tinted well like the selector's arrows.
  const linkClass =
    'tap inline-flex h-[3.25rem] items-center gap-2 rounded-full bg-surface p-1.5 pe-4 text-sm font-semibold text-ink shadow-[var(--shadow-card)] transition-colors hover:bg-brand-50';

  return (
    <div className="no-print flex flex-wrap items-center gap-2">
      <button type="button" className={linkClass} onClick={printReport}>
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-canvas text-brand-600">
          <DownloadIcon />
        </span>
        {t('common.print')}
      </button>
    </div>
  );
}
