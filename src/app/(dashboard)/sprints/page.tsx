import { Suspense } from 'react';
import { cookies } from 'next/headers';
import LoadingState from '@/components/LoadingState';
import ProjectSprints from '@/components/project/ProjectSprints';
import SprintsPageClient from '@/components/project/SprintsPageClient';
import { createPersonCall } from '@/lib/messenger-api';
import { isMockEnabled } from '@/lib/mock-b24';
import { getSessionPerson } from '@/lib/people';
import { sessionCookie } from '@/lib/session';
import { loadSprintBoard } from '@/lib/sprints';
import type { SprintBoard } from '@/lib/sprint-shared';

async function SprintBoardData() {
  let initialBoard: SprintBoard | null = null;
  // UI-тесты мокают /api/sprints на клиенте: серверный мок не знает их фикстур.
  // В проде первую доску собираем рядом с источником и отдаём её в HTML.
  if (!isMockEnabled()) {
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
