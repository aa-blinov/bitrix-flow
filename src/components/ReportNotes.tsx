import { t } from '@/lib/i18n';

/**
 * Пояснения и оговорки к цифрам одной строкой. Развёрнутыми они занимали весь первый экран
 * телефона раньше самих чисел. Неполные данные видны и в свёрнутом виде: иначе заниженное
 * число читалось бы как настоящее.
 */
export default function ReportNotes({
  notes = [],
  warnings = [],
}: {
  notes?: Array<string | false | null | undefined>;
  warnings?: Array<string | false | null | undefined>;
}) {
  const problems = warnings.filter(Boolean);
  const texts = notes.filter(Boolean);
  if (!problems.length && !texts.length) return null;
  return (
    <details className="min-w-0 text-xs text-ink-soft">
      <summary className="cursor-pointer py-1 max-sm:py-3">
        {t('Как считаем')}
        {problems.length > 0 && (
          <span className="font-medium text-warning-text">
            {' - '}
            {t('данные неполные: {0}', problems.length)}
          </span>
        )}
      </summary>
      <ul className="mt-1 max-w-3xl space-y-1.5 pb-1">
        {problems.map((text) => (
          <li key={String(text)} className="text-warning-text">
            {text}
          </li>
        ))}
        {texts.map((text) => (
          <li key={String(text)}>{text}</li>
        ))}
      </ul>
    </details>
  );
}
