'use client';

import type { ReactNode } from 'react';
import type { Element } from 'hast';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { WikiHeading } from '@/lib/wiki-types';
import { safeHref } from '@/lib/safe-url';

const headingClass = {
  1: 'mt-8 mb-4 text-2xl font-bold text-ink first:mt-0',
  2: 'mt-8 mb-4 border-b border-line pb-2 text-xl font-bold text-ink first:mt-0',
  3: 'mt-6 mb-3 text-lg font-semibold text-ink',
  4: 'mt-5 mb-2 text-base font-semibold text-ink',
  5: 'mt-4 mb-2 text-sm font-semibold text-ink',
  6: 'mt-4 mb-2 text-sm font-semibold text-ink',
};

export function WikiMarkdown({
  markdown,
  headings,
}: {
  markdown: string;
  headings: WikiHeading[];
}) {
  const headingIds = new Map(headings.map((heading) => [heading.line, heading.id]));
  const heading = (level: 1 | 2 | 3 | 4 | 5 | 6) => {
    const Tag = `h${level}` as const;
    return function WikiHeading({ children, node }: { children?: ReactNode; node?: Element }) {
      const data = node?.data as
        { hProperties?: { id?: string; className?: string | string[] } } | undefined;
      const generated =
        data?.hProperties ||
        (node?.properties as { id?: string; className?: string | string[] } | undefined);
      if (generated?.id) {
        const className = Array.isArray(generated.className)
          ? generated.className.join(' ')
          : generated.className;
        return (
          <Tag id={generated.id} className={className}>
            {children}
          </Tag>
        );
      }
      const line = node?.position?.start?.line || 0;
      const id = headingIds.get(line) || `section-${line}`;
      return (
        <Tag id={id} className={`${headingClass[level]} scroll-mt-[var(--page-header-h,80px)]`}>
          {children}
        </Tag>
      );
    };
  };

  const components: Components = {
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(4),
    h5: heading(5),
    h6: heading(6),
    p: ({ children }) => <p className="my-3 leading-7 text-ink-soft">{children}</p>,
    a: ({ href, children }) => {
      const safe = safeHref(href);
      if (!safe) return <span>{children}</span>;
      const external = /^https?:\/\//i.test(safe);
      return (
        <a
          href={safe}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
          className="text-accent-text underline underline-offset-2 hover:opacity-70"
        >
          {children}
        </a>
      );
    },
    ul: ({ children }) => (
      <ul className="my-3 list-disc space-y-1 pl-6 text-ink-soft">{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className="my-3 list-decimal space-y-1 pl-6 text-ink-soft">{children}</ol>
    ),
    li: ({ children }) => <li className="leading-7">{children}</li>,
    blockquote: ({ children }) => (
      <blockquote className="my-4 border-l-2 border-line-control bg-surface-2 px-4 py-2 text-ink-soft">
        {children}
      </blockquote>
    ),
    code: ({ children, className }) => (
      <code
        className={
          className
            ? 'block overflow-x-auto rounded-ui bg-surface-2 p-3 font-mono text-xs text-ink'
            : 'rounded-ui bg-surface-2 px-1.5 py-0.5 font-mono text-[0.9em] text-ink'
        }
      >
        {children}
      </code>
    ),
    pre: ({ children }) => <pre className="my-4 overflow-x-auto">{children}</pre>,
    table: ({ children }) => (
      <div className="my-4 overflow-x-auto rounded-ui border border-line">
        <table className="w-full border-collapse text-left text-sm">{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className="bg-surface-2 text-ink">{children}</thead>,
    th: ({ children, style }) => (
      <th style={style} className="border-b border-line px-3 py-2 font-semibold text-ink">
        {children}
      </th>
    ),
    td: ({ children, style }) => (
      <td style={style} className="border-b border-line px-3 py-2 text-ink-soft">
        {children}
      </td>
    ),
    hr: () => <hr className="my-6 border-line" />,
    input: ({ checked, disabled }) => (
      <input type="checkbox" checked={checked} disabled={disabled} className="mr-2" />
    ),
  };

  return (
    <div className="max-w-none">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={components}
        urlTransform={(url) => safeHref(url) || ''}
      >
        {markdown}
      </Markdown>
    </div>
  );
}
