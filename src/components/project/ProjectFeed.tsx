'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import BitrixText from '@/components/BitrixText';
import LoadingState from '@/components/LoadingState';
import BoardHeader from '@/components/BoardHeader';
import { Avatar } from '@/components/monos/Avatar';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { dateFormat, t } from '@/lib/i18n';
import type { FeedPost } from '@/lib/project-life';
import { useKanbanStore } from '@/store/kanban';

const WHEN = dateFormat({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Лента проекта из живой ленты портала: посты группы и новый пост в неё. */
export default function ProjectFeed({
  projectId,
  toolbar,
  createAction,
}: {
  projectId: string;
  toolbar: ReactNode;
  createAction?: ReactNode;
}) {
  const users = useKanbanStore((state) => state.users);
  const [posts, setPosts] = useState<FeedPost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const currentProject = useRef(projectId);
  currentProject.current = projectId;

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPosts(null);
    setFailed(false);
    try {
      const response = await fetch(`/api/projects/feed?projectId=${projectId}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const data = (await response.json()) as { posts?: FeedPost[] };
      if (!controller.signal.aborted) setPosts(data.posts || []);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [projectId]);
  useEffect(() => {
    currentProject.current = projectId;
    setSending(false);
    setError('');
    setTitle('');
    setText('');
    void load();
    return () => request.current?.abort();
  }, [load]);

  const publish = async () => {
    if (!text.trim()) return;
    const target = projectId;
    const isCurrent = () => currentProject.current === target;
    setSending(true);
    setError('');
    try {
      const response = await fetch('/api/projects/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: target, title, text }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || '');
      if (!isCurrent()) return;
      setTitle('');
      setText('');
      await load();
    } catch (failure) {
      if (isCurrent())
        setError(
          failure instanceof Error && failure.message
            ? failure.message
            : t('Не удалось опубликовать пост'),
        );
    } finally {
      if (isCurrent()) setSending(false);
    }
  };

  return (
    <div>
      <BoardHeader leading={toolbar} actions={createAction} loading={posts === null && !failed} />
      <div className="max-w-3xl space-y-4 px-4 pb-8 lg:px-6">
        <form
          aria-label={t('Новый пост')}
          className="space-y-2 rounded-ui border border-line bg-surface p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void publish();
          }}
        >
          <TextField
            variant="underline"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('Заголовок, если нужен')}
            aria-label={t('Заголовок поста')}
          />
          <TextArea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={t('Напишите участникам проекта…')}
            aria-label={t('Текст поста')}
          />
          {error && (
            <p role="alert" className="text-sm text-danger-text">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!text.trim() || sending}>
              {t('Опубликовать')}
            </Button>
          </div>
        </form>

        {failed ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-2 py-6 text-center text-danger-text"
          >
            <p>{t('Не удалось загрузить ленту проекта.')}</p>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              {t('Повторить')}
            </Button>
          </div>
        ) : !posts ? (
          <LoadingState />
        ) : posts.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-soft">
            {t('В ленте проекта пока пусто. Первый пост увидят все участники.')}
          </p>
        ) : (
          <ul aria-label={t('Лента проекта')} className="space-y-3">
            {posts.map((post) => {
              const author = users.find((user) => user.id === post.authorId);
              const name = author?.name || t('Пользователь #{0}', post.authorId);
              return (
                <li key={post.id} className="rounded-ui border border-line bg-canvas p-3">
                  <div className="mb-2 flex items-center gap-2 text-sm">
                    <Avatar name={name} src={author?.icon} size="sm" />
                    <span className="font-medium text-ink">{name}</span>
                    {post.important && <Badge tone="warning">{t('Важное')}</Badge>}
                    {post.date && (
                      <span className="ml-auto text-xs text-ink-soft">
                        {WHEN.format(new Date(post.date))}
                      </span>
                    )}
                  </div>
                  {post.title && <h2 className="mb-1 font-bold text-ink">{post.title}</h2>}
                  <div className="text-sm break-words text-ink">
                    <BitrixText text={post.text} />
                  </div>
                  {post.comments > 0 && (
                    <p className="mt-2 text-xs text-ink-soft">
                      {t('Комментариев: {0}', post.comments)}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
