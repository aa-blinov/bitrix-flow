// Часы размера задачи: XXS 1, XS 3, S 6, M 18, L 30 по умолчанию, админ меняет их в
// настройках. Размер это тег портала, поэтому часы это наша трактовка тега, а не поле
// Битрикса: храним в app_settings рядом с остальными настройками установки.
import { invalidateByPrefix, serverCache } from '@/lib/server-cache';
import { getDb } from './mongo';
import { SIZE_HOURS, SPRINT_SIZES, type SizeHours } from './sprint-shared';

const ID = 'sizes';
const CACHE_KEY = 'size-hours';
const CACHE_TTL = 30_000;

type Doc = { _id: string; hours?: Partial<SizeHours> };

const validHours = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100;

/** Чистит присланное: неизвестные размеры и мусор в часах отбрасываются. */
export function normalizeSizeHours(input: unknown): SizeHours | null {
  const body = (input || {}) as Record<string, unknown>;
  const source = (body.hours || body) as Record<string, unknown>;
  const next = { ...SIZE_HOURS };
  let any = false;
  for (const size of SPRINT_SIZES) {
    if (source[size] === undefined) continue;
    const hours = Number(source[size]);
    if (!validHours(hours)) return null;
    next[size] = hours;
    any = true;
  }
  return any ? next : null;
}

export async function sizeHoursSettings(): Promise<SizeHours> {
  return serverCache(
    CACHE_KEY,
    async () => {
      const saved = await (await getDb()).collection<Doc>('app_settings').findOne({ _id: ID });
      const clean = saved ? normalizeSizeHours(saved.hours) : null;
      return clean || { ...SIZE_HOURS };
    },
    CACHE_TTL,
  );
}

export async function saveSizeHoursSettings(hours: SizeHours) {
  await (
    await getDb()
  )
    .collection<Doc>('app_settings')
    .updateOne({ _id: ID }, { $set: { hours } }, { upsert: true });
  invalidateByPrefix(CACHE_KEY);
}
