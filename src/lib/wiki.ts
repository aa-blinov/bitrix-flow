import { getDb } from '@/lib/mongo';
import { bx24OAuth } from '@/lib/oauth-client';
import { refreshServerCache, serverCache } from '@/lib/server-cache';

export type WikiKind = 'product' | 'technical';

export type WikiDocument = {
  id: number;
  title: string;
  markdown: string;
  updatedAt: string;
  url: string;
};

// Контент живёт в базе знаний Bitrix24. Здесь только ID и короткий memory-кэш,
// чтобы открытие страницы не запрашивало портал на каждый переход.
const DOCUMENT_IDS: Record<WikiKind, number> = {
  product: Number(process.env.WIKI_PRODUCT_DOC_ID || 5),
  technical: Number(process.env.WIKI_TECH_DOC_ID || 7),
};
const WIKI_TTL_MS = 5 * 60 * 1000;

function splitRow(line: string): string[] {
  const raw = line.trim();
  let end = raw.length;
  if (raw.endsWith('|')) {
    let slashes = 0;
    for (let index = end - 2; index >= 0 && raw[index] === '\\'; index -= 1) slashes += 1;
    if (slashes % 2 === 0) end -= 1;
  }
  const body = raw.slice(raw.startsWith('|') ? 1 : 0, end);
  const cells: string[] = [];
  let cell = '';
  let inCode = false;
  let escaped = false;
  for (const char of body) {
    if (escaped) {
      cell += char === '|' ? '|' : `\\${char}`;
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === '`') {
      inCode = !inCode;
      cell += char;
    } else if (char === '|' && !inCode) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

// Штатный рендер не рисует Markdown-таблицы. Превращаем их в списки на сервере,
// чтобы не тащить дополнительный код в клиентский бандл каждой страницы.
function tablesToLists(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fenceChar = '';
  let fenceLength = 0;
  for (let i = 0; i < lines.length; i++) {
    const opening = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (!fenceChar && opening) {
      fenceChar = opening[1][0];
      fenceLength = opening[1].length;
      out.push(lines[i]);
      continue;
    }
    if (fenceChar) {
      out.push(lines[i]);
      const closing = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLength},}\\s*$`);
      if (closing.test(lines[i])) {
        fenceChar = '';
        fenceLength = 0;
      }
      continue;
    }
    const separator = lines[i + 1] || '';
    if (!lines[i].includes('|') || !separator.includes('|')) {
      out.push(lines[i]);
      continue;
    }
    const headers = splitRow(lines[i]);
    const separators = splitRow(separator);
    const isTable =
      headers.length === separators.length && separators.every((cell) => /^:?-{3,}:?$/.test(cell));
    if (!isTable) {
      out.push(lines[i]);
      continue;
    }
    i += 2;
    let rows = 0;
    while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
      const cells = splitRow(lines[i]);
      const parts = headers
        .map((header, index) => `**${header}:** ${cells[index] || ''}`)
        .filter((part) => part !== '**:**');
      out.push(`- ${parts.join('; ')}`);
      rows += 1;
      i++;
    }
    out.push(rows ? '' : `- ${headers.map((header) => `**${header}:**`).join('; ')}`);
    i--;
  }
  return out.join('\n');
}

async function documentDomain(memberId: string): Promise<string> {
  const token = await (
    await getDb()
  )
    .collection('user_tokens')
    .findOne({ member_id: memberId }, { projection: { domain: 1 } });
  if (!token?.domain) throw new Error('WIKI_TOKEN_MISSING');
  return String(token.domain);
}

async function fetchDocument(memberId: string, id: number): Promise<WikiDocument> {
  if (!Number.isInteger(id) || id <= 0) throw new Error('WIKI_DOCUMENT_ID_INVALID');
  // База знаний портального уровня, поэтому читаем её токеном установки.
  // bx24OAuth сам обновляет просроченный токен и соблюдает контракт REST 3.0.
  const data = await bx24OAuth(
    memberId,
    'note.document.get',
    { id },
    {
      v3: true,
      json: true,
      parallel: true,
    },
  );
  const item = data?.item;
  if (!item?.id || typeof item.markdown !== 'string') throw new Error('WIKI_DOCUMENT_EMPTY');
  if (Number(item.id) !== id) throw new Error('WIKI_DOCUMENT_ID_MISMATCH');
  if (item.state && item.state !== 'live') throw new Error('WIKI_DOCUMENT_UNAVAILABLE');
  if (item.isArchived || item.isTrashed) throw new Error('WIKI_DOCUMENT_UNAVAILABLE');
  const domain = await documentDomain(memberId);
  return {
    id: Number(item.id),
    title: String(item.title || ''),
    markdown: tablesToLists(item.markdown),
    updatedAt: String(item.updatedAt || item.contentUpdatedAt || ''),
    url: `https://${domain}/note/document/${item.id}/`,
  };
}

export function loadWikiDocument(
  memberId: string,
  kind: WikiKind,
  force = false,
): Promise<WikiDocument> {
  const id = DOCUMENT_IDS[kind];
  const key = `${memberId}:wiki:${kind}:${id}`;
  const fetcher = () => fetchDocument(memberId, id);
  return force
    ? refreshServerCache(key, fetcher, WIKI_TTL_MS)
    : serverCache(key, fetcher, WIKI_TTL_MS);
}

export async function loadWikiDocuments(memberId: string, force = false) {
  const [product, technical] = await Promise.all([
    loadWikiDocument(memberId, 'product', force),
    loadWikiDocument(memberId, 'technical', force),
  ]);
  return { product, technical };
}
