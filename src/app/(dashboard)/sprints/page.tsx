import { Suspense } from 'react';
import { cookies, headers } from 'next/headers';
import LoadingState from '@/components/LoadingState';
import ProjectSprints from '@/components/project/ProjectSprints';
import SprintsPageClient from '@/components/project/SprintsPageClient';
import { createPersonCall } from '@/lib/messenger-api';
import { isMockEnabled } from '@/lib/mock-b24';
import { getSessionPerson } from '@/lib/people';
import { sessionCookie } from '@/lib/session';
import { loadSprintBoard } from '@/lib/sprints';
import { SPRINT_BACKLOG_PAGE, type SprintBoard } from '@/lib/sprint-shared';

async function SprintBoardData() {
  let initialBoard: SprintBoard | null = null;
  // UI-тесты мокают /api/sprints на клиенте: серверный мок не знает их фикстур.
  // В проде первую доску собираем рядом с источником и отдаём её в HTML.
  // На телефоне SSR проигрывал клиентскому пути: hydration 2700 узлов на 4x CPU
  // занимал около секунды, поэтому там остаётся прежний fetch после монтирования.
  if (!isMockEnabled()) {
    const requestHeaders = await headers();
    const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(
      requestHeaders.get('user-agent') || '',
    );
    if (mobileUa || requestHeaders.get('sec-ch-ua-mobile') === '?1')
      return <ProjectSprints initialBoard={null} />;
    const cookie = (await cookies()).get(sessionCookie.name)?.value;
    const person = await getSessionPerson(cookie).catch(() => null);
    if (person) {
      try {
        initialBoard = await loadSprintBoard(
          createPersonCall(person),
          person.memberId,
          '',
          person.userId,
          person.user.role === 'admin',
        );
        // В HTML отправляем только первую порцию: полный бэклог на 256 задач
        // делал hydration телефона длинной задачей почти в секунду.
        const backlog = initialBoard.backlog;
        initialBoard = {
          ...initialBoard,
          backlog: backlog.slice(0, SPRINT_BACKLOG_PAGE),
          backlogPartial: backlog.length > SPRINT_BACKLOG_PAGE,
        };
      } catch (error) {
        // Клиент повторит обычный GET и покажет свою ошибку, если сервер не смог собрать доску.
        console.error('[sprints] initial board failed', error);
      }
    }
  }
  return <ProjectSprints initialBoard={initialBoard} />;
}

export default function SprintsPage() {
  return (
    <SprintsPageClient>
      <Suspense fallback={<LoadingState />}>
        <SprintBoardData />
      </Suspense>
    </SprintsPageClient>
  );
}
