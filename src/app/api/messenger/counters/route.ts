import { NextRequest, NextResponse } from 'next/server';
import { portalDomain, withMessenger } from '@/lib/messenger-api';
import { serverCache } from '@/lib/server-cache';

export const dynamic = 'force-dynamic';

// Число непрочитанных для значка в меню: TYPE.MESSENGER это все чаты без
// уведомлений портала (те считаются отдельно и в мессенджере не нужны).
export function GET(req: NextRequest) {
  return withMessenger(req, async (call, memberId, userId) => {
    // Кто я и портал установки не меняются, а счётчик спрашивают каждую минуту на
    // каждой странице: два лишних похода в портал на ровном месте.
    const [counters, me, portal] = await Promise.all([
      call('im.counters.get'),
      serverCache(
        `messenger:me:${memberId}:${userId}`,
        () => call('user.current'),
        10 * 60_000,
      ),
      portalDomain(memberId),
    ]);
    // Без счётчика в ответе число неизвестно: ноль погасил бы значок при непрочитанном.
    const unread = Number(counters?.TYPE?.MESSENGER);
    if (counters?.TYPE?.MESSENGER === undefined || !Number.isFinite(unread))
      return NextResponse.json({ error: 'BAD_PORTAL_RESPONSE' }, { status: 502 });
    return NextResponse.json({
      unread,
      me: Number(me?.ID) || 0,
      // Свой портал для ссылок в тексте: счётчик грузится на каждой странице.
      portal,
    });
  });
}
