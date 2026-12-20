import Link from 'next/link';
import { Fragment, useMemo, type ReactNode } from 'react';
import { parseBitrixNodes, type BitrixNode } from '@/lib/bitrix-markup';
import { parseMessageNodes } from '@/lib/message-markdown';
import { internalHref, internalLabel, ownPortalHost } from '@/lib/portal-links';
import { dateLocale, t } from '@/lib/i18n';
import { safeHref, safeImageSrc } from '@/lib/safe-url';
import { cn } from '@/lib/utils';
import { StableImage } from '@/components/monos/MediaFrame';

function render(nodes: BitrixNode[], stableImages: boolean): ReactNode[] {
  return nodes.map((node, index) => {
    const children = render('children' in node ? node.children : [], stableImages);
    if (node.type === 'text') return <Fragment key={index}>{node.text}</Fragment>;
    if (node.type === 'link') {
      // Задача или проект портала открываются у нас, остальное во внешней вкладке.
      const internal = internalHref(node.href);
      if (internal)
        return (
          <Link
            key={index}
            href={internal}
            className="text-ink underline underline-offset-2 hover:decoration-2"
          >
            {node.children.length === 1 &&
            node.children[0].type === 'text' &&
            node.children[0].text.trim() === node.href
              ? internalLabel(internal)
              : children}
          </Link>
        );
      return (
        <a
          key={index}
          // Текст задачи приходит из Битрикса: ссылка вида javascript:… выполнила
          // бы скрипт в нашем контексте, поэтому схемы фильтруем.
          href={safeHref(node.href)}
          target="_blank"
          rel="noreferrer"
          className="text-ink underline underline-offset-2 hover:decoration-2"
        >
          {children}
        </a>
      );
    }
    if (node.type === 'image') {
      const src = safeImageSrc(node.src);
      if (!src) return null;
      return stableImages ? (
        <StableImage key={index} src={src} alt={t('Изображение')} />
      ) : (
        <img
          key={index}
          src={src}
          alt={t('Изображение')}
          className="my-1 inline-block max-h-80 max-w-full rounded-ui"
        />
      );
    }
    if (node.type === 'code' && node.block)
      return (
        <pre
          key={index}
          className="my-2 overflow-x-auto rounded-ui bg-surface-2 p-2 font-ui text-xs whitespace-pre"
        >
          {node.text}
        </pre>
      );
    if (node.type === 'code')
      return (
        <code key={index} className="rounded-ui bg-surface-2 px-1 py-0.5 font-ui text-xs">
          {node.text}
        </code>
      );
    if (node.type === 'quote')
      return (
        // Ответ в чате уходит цитатой: на фоне своего сообщения тонкая серая черта
        // сливалась, и ответ читался как обычная строка. Карточка с акцентной чертой
        // отделяет цитату от текста на любом фоне.
        <blockquote
          key={index}
          className="my-2 rounded-r-ui border-l-2 border-accent bg-canvas/60 px-2.5 py-1 text-ink-soft"
        >
          {children}
        </blockquote>
      );
    if (node.type === 'list') {
      const List = node.ordered ? 'ol' : 'ul';
      return (
        <List
          key={index}
          className={`my-2 list-inside ${node.ordered ? 'list-decimal' : 'list-disc'} pl-2 marker:text-ink-faint`}
        >
          {node.items.map((item, itemIndex) => (
            <li key={itemIndex}>{render(item, stableImages)}</li>
          ))}
        </List>
      );
    }
    const Tag =
      node.format === 'b' ? 'strong' : node.format === 'i' ? 'em' : node.format === 'u' ? 'u' : 's';
    return <Tag key={index}>{children}</Tag>;
  });
}

// Признак разметки в тексте: Markdown (жир, заголовки, списки, ссылки, код)
// или теги Битрикса. Обычный текст предпросмотр не дублирует.
const MARKUP_RE =
  /(\*\*|__|`|^#{1,6}\s|^\s*[-*+]\s|^\s*\d{1,3}[.)]\s|\[[^\]\n]+\]\([^)\s]+\)|\[(b|i|u|s|url|code|quote|list|img|user)([=\]]))/m;

/**
 * Предпросмотр результата под полем ввода: тот же текст, но с разметкой.
 * Нужен полям R&D, где пишут и Markdown, и тегами Битрикса, а портал и
 * обычная форма показывают сырой текст. Без разметки ничего не рендерит:
 * дублировать обычный текст под полем бессмысленно.
 */
export function MarkupPreview({ text, className }: { text?: string; className?: string }) {
  if (!text?.trim() || !MARKUP_RE.test(text)) return null;
  return (
    <div
      className={cn(
        'mt-1.5 rounded-ui border border-line bg-surface px-2.5 py-1.5 text-sm text-ink-soft',
        className,
      )}
    >
      <BitrixText text={text} markdown />
    </div>
  );
}

// Единый рендер текста везде: теги Битрикса и Markdown разбираются оба.
// Раньше задачи и комментарии шли без Markdown, и один и тот же текст
// выглядел по-разному в чате и в задаче.
export default function BitrixText({
  text,
  className,
  markdown = true,
  stableImages = false,
}: {
  text?: string;
  className?: string;
  markdown?: boolean;
  stableImages?: boolean;
}) {
  // text приходит из событий портала и бывает undefined — парсер ждёт строку.
  const source = typeof text === 'string' ? text : '';
  const locale = dateLocale();
  const portalHost = ownPortalHost();
  const nodes = useMemo(
    () => (markdown ? parseMessageNodes(source) : parseBitrixNodes(source)),
    [source, markdown, locale, portalHost],
  );
  const content = useMemo(() => render(nodes, stableImages), [nodes, portalHost, stableImages]);
  return <span className={cn('whitespace-pre-wrap wrap-anywhere', className)}>{content}</span>;
}
