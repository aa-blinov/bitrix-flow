import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { WikiHeading } from './wiki-types';

type MarkdownNode = {
  type: string;
  value?: string;
  alt?: string;
  depth?: number;
  children?: MarkdownNode[];
  position?: { start?: { line?: number } };
};

const parser = unified().use(remarkParse).use(remarkGfm);
const RESERVED_IDS = new Set(['footnote-label']);

function nodeText(node: MarkdownNode): string {
  if (node.type === 'break') return ' ';
  if (node.type === 'image') return node.alt || '';
  if (typeof node.value === 'string') return node.value;
  return (node.children || []).map(nodeText).join('');
}

function slugify(value: string): string {
  return (
    value
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export function extractWikiHeadings(markdown: string): WikiHeading[] {
  const tree = parser.parse(markdown) as MarkdownNode;
  const headings: WikiHeading[] = [];
  const used = new Set<string>();

  const visit = (node: MarkdownNode) => {
    if (node.type === 'heading') {
      const text = nodeText(node).replace(/\s+/g, ' ').trim();
      if (text) {
        const base = slugify(text);
        let id = RESERVED_IDS.has(base) ? `${base}-document` : base;
        let suffix = 2;
        while (used.has(id)) id = `${base}-${suffix++}`;
        used.add(id);
        headings.push({
          id,
          text,
          level: Math.min(6, Math.max(1, node.depth || 1)),
          line: node.position?.start?.line || 0,
        });
      }
    }
    for (const child of node.children || []) visit(child);
  };

  visit(tree);
  return headings;
}
