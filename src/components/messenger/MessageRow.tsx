'use client';

import {
  forwardRef,
  memo,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useState,
  type RefObject,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  CornerUpLeft,
  Ellipsis,
  Forward,
  Heart,
  ListPlus,
  Pencil,
  SmilePlus,
  Trash2,
} from 'lucide-react';
import BitrixText from '@/components/BitrixText';
import { Button } from '@/components/monos/Button';
import { IconButton } from '@/components/monos/IconButton';
import { Menu } from '@/components/monos/Menu';
import { Drawer } from '@/components/monos/Drawer';
import { Popover } from '@/components/monos/Popover';
import { AttachView, FileView, ReadMark } from '@/components/messenger/MessageParts';
import { PresenceDot } from '@/components/messenger/Presence';
import { Avatar } from '@/components/monos/Avatar';
import { when } from '@/components/messenger/util';
import {
  REACTIONS,
  reactionEmoji,
  reactionsOf,
  readersOf,
  type Dialog,
  type KeyboardButton,
  type Message,
  type Person,
  type Reader,
} from '@/lib/messenger';
import { t } from '@/lib/i18n';

const reactionLabel = (code: string): string =>
  ({
    like: t('Нравится'),
    redHeart: t('Сердце'),
    faceWithTearsOfJoy: t('Смешно'),
    fire: t('Огонь'),
    clappingHands: t('Аплодисменты'),
    wonder: t('Удивление'),
    cry: t('Грустно'),
    thinkingFace: t('Задумался'),
    foldedHands: t('Спасибо'),
    okHand: t('Хорошо'),
    eyes: t('Смотрю'),
    whiteHeavyCheckMark: t('Готово'),
  })[code] || t('Реакция');

export type MessageRowActions = {
  onToggleActions: (id: number) => void;
  onReactionPickerChange: (id: number, open: boolean) => void;
  onReply: (message: Message) => void;
  onLike: (message: Message) => void;
  onReaction: (message: Message, code: string) => void;
  onCreateTask: (message: Message) => void;
  onForward: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  onToggleMessagePin: (message: Message) => void;
  onShare: (message: Message, type: 'CALEND' | 'POST' | 'CHAT') => void;
  onUnread: (message: Message) => void;
  onSaveToDrive: (fileId: number, name: string) => void;
  onDeleteFile: (message: Message, fileId: number, name: string) => void;
  onOpenFile: (id: number) => void;
  onPressButton: (message: Message, button: Extract<KeyboardButton, { kind: 'button' }>) => void;
};

type Props = {
  message: Message;
  me: number;
  dialogId: string;
  dialogKind: Dialog['kind'];
  chatId?: number;
  people: Record<string, Person>;
  readers: Reader[] | null;
  role: string;
  pinned: boolean;
  highlighted: boolean;
  actionsOpen: boolean;
  reactionsOpen: boolean;
  pressingKey: string | null;
  actions: MessageRowActions;
};

export type MessageRowsHandle = {
  scrollToId: (id: number) => void;
};

type MessageRowsProps = {
  messages: Message[];
  scrollRef: RefObject<HTMLDivElement | null>;
  stickToBottomRef: RefObject<boolean>;
  me: number;
  dialogId: string;
  dialogKind: Dialog['kind'];
  chatId?: number;
  people: Record<string, Person>;
  readers: Reader[] | null;
  role: string;
  pins: Array<{ id: number }>;
  highlightId: number | null;
  actionsFor: number | null;
  reactingTo: number | null;
  pressing: string | null;
  actions: MessageRowActions;
};

// После нескольких подгрузок всё равно рисуем только окно сообщений: иначе длинная
// переписка превращается в сотни DOM-узлов и тормозит прокрутку на телефоне.
const VIRTUAL_THRESHOLD = 120;

const MessageList = forwardRef<MessageRowsHandle, MessageRowsProps>(function MessageList(
  {
    messages,
    scrollRef,
    stickToBottomRef,
    me,
    dialogId,
    dialogKind,
    chatId,
    people,
    readers,
    role,
    pins,
    highlightId,
    actionsFor,
    reactingTo,
    pressing,
    actions,
  },
  ref,
) {
  const virtual = messages.length > VIRTUAL_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: virtual ? messages.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 128,
    overscan: 6,
    getItemKey: (index) => messages[index]?.id ?? index,
  });
  const totalSize = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    if (!virtual || !stickToBottomRef.current) return;
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [totalSize, virtual, scrollRef, stickToBottomRef]);
  useImperativeHandle(
    ref,
    () => ({
      scrollToId(id) {
        const index = messages.findIndex((message) => message.id === id);
        if (index < 0) return;
        if (virtual) virtualizer.scrollToIndex(index, { align: 'center' });
        else document.getElementById(`message-${id}`)?.scrollIntoView({ block: 'center' });
      },
    }),
    [messages, virtual, virtualizer],
  );
  const row = (message: Message) => (
    <MessageRow
      message={message}
      me={me}
      dialogId={dialogId}
      dialogKind={dialogKind}
      chatId={chatId}
      people={people}
      readers={message.authorId === me ? readers : null}
      role={role}
      pinned={pins.some((pin) => pin.id === message.id)}
      highlighted={highlightId === message.id}
      actionsOpen={actionsFor === message.id}
      reactionsOpen={reactingTo === message.id}
      pressingKey={pressing?.startsWith(`${message.id}:`) ? pressing : null}
      actions={actions}
    />
  );
  if (!virtual)
    return (
      <div className="animate-fade-in space-y-2">
        {messages.map((message) => (
          <div key={message.id}>{row(message)}</div>
        ))}
      </div>
    );
  return (
    <div className="relative w-full animate-fade-in" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((item) => (
        <div
          key={item.key}
          data-index={item.index}
          ref={virtualizer.measureElement}
          className="pb-2"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            transform: `translateY(${item.start}px)`,
          }}
        >
          {row(messages[item.index])}
        </div>
      ))}
    </div>
  );
});

export const MessageRows = memo(MessageList);

export const MessageRow = memo(function MessageRow({
  message,
  me,
  dialogId,
  dialogKind,
  chatId,
  people,
  readers,
  role,
  pinned,
  highlighted,
  actionsOpen,
  reactionsOpen,
  pressingKey,
  actions,
}: Props) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const mine = message.authorId === me;
  const authorName =
    people[String(message.authorId)]?.name || t('Пользователь {0}', message.authorId);
  const liked = message.likes.includes(me);
  const deleted = message.text === 'Это сообщение было удалено.';
  const seen = readers ? readersOf(message, readers) : [];
  const unread = readers ? readers.filter((reader) => reader.messageId < message.id) : [];

  const menuItems = useMemo(
    () => [
      {
        label: pinned ? t('Открепить сообщение') : t('Закрепить сообщение'),
        onSelect: () => void actions.onToggleMessagePin(message),
      },
      {
        label: t('Создать встречу'),
        onSelect: () => void actions.onShare(message, 'CALEND'),
      },
      {
        label: t('Пост в ленту'),
        onSelect: () => void actions.onShare(message, 'POST'),
      },
      {
        label: t('Обсудить в ветке'),
        onSelect: () => void actions.onShare(message, 'CHAT'),
      },
      ...(mine
        ? []
        : [
            {
              label: t('Непрочитано отсюда'),
              onSelect: () => void actions.onUnread(message),
            },
          ]),
      ...message.files.flatMap((file) => [
        {
          label: t('Сохранить на Диск: {0}', file.name),
          onSelect: () => void actions.onSaveToDrive(file.id, file.name),
        },
        ...((mine || role === 'owner' || role === 'manager') && chatId
          ? [
              {
                label: t('Удалить файл: {0}', file.name),
                danger: true,
                onSelect: () => void actions.onDeleteFile(message, file.id, file.name),
              },
            ]
          : []),
      ]),
    ],
    [actions, chatId, message, mine, pinned, role],
  );

  const mobileMenuItems = useMemo(
    () => [
      {
        label: t('Создать задачу'),
        onSelect: () => void actions.onCreateTask(message),
      },
      ...(mine && message.text
        ? [
            {
              label: t('Изменить'),
              onSelect: () => void actions.onEdit(message),
            },
          ]
        : []),
      ...(mine || role === 'owner' || role === 'manager'
        ? [
            {
              label: t('Удалить'),
              danger: true,
              onSelect: () => void actions.onDelete(message),
            },
          ]
        : []),
      ...menuItems,
    ],
    [actions, menuItems, message, mine, role],
  );

  if (message.authorId === 0)
    return (
      <p className="text-center text-xs text-ink-soft">
        <BitrixText text={message.text} stableImages />
      </p>
    );

  return (
    <div id={`message-${message.id}`} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div
        tabIndex={0}
        role="group"
        aria-label={t(
          'Сообщение {0}, {1}',
          message.authorId === me ? 'от вас' : `от ${authorName}`,
          when(message.date),
        )}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            actions.onToggleActions(message.id);
          }
        }}
        onClick={() => actions.onToggleActions(message.id)}
        className={`group relative max-w-[80%] rounded-ui border px-3 py-2 transition-opacity ${
          highlighted ? 'border-ink' : 'border-line'
        } ${mine ? 'bg-surface-2' : 'bg-surface'} ${message.sending ? 'opacity-60' : ''}`}
      >
        {!deleted && (
          <div
            className={`absolute ${mine ? 'right-2' : 'left-2'} bottom-full z-10 mb-1 gap-0.5 rounded-ui border border-line bg-canvas p-0.5 shadow-overlay [@media(hover:hover)]:group-focus-within:flex [@media(hover:hover)]:group-hover:flex ${
              actionsOpen ? 'flex' : 'hidden'
            }`}
            onClick={(event) => event.stopPropagation()}
          >
            <IconButton
              label={t('Ответить')}
              variant="ghost"
              size="sm"
              className="max-sm:h-11 max-sm:w-11"
              onClick={() => actions.onReply(message)}
            >
              <CornerUpLeft className="size-3.5" strokeWidth={1.7} />
            </IconButton>
            <IconButton
              label={liked ? t('Убрать лайк') : t('Нравится')}
              variant="ghost"
              size="sm"
              className="max-sm:h-11 max-sm:w-11"
              pressed={liked}
              onClick={() => void actions.onLike(message)}
            >
              <Heart
                className={`size-3.5 ${liked ? 'fill-current text-accent-text' : ''}`}
                strokeWidth={1.7}
              />
            </IconButton>
            <Popover
              open={reactionsOpen}
              onOpenChange={(open) => actions.onReactionPickerChange(message.id, open)}
              placement="top"
              align="end"
              panelClassName="w-60 p-1"
              trigger={
                <IconButton
                  label={t('Реакция')}
                  variant="ghost"
                  size="sm"
                  tooltipText=""
                  className="max-sm:h-11 max-sm:w-11"
                >
                  <SmilePlus className="size-3.5" strokeWidth={1.7} />
                </IconButton>
              }
            >
              <div role="group" aria-label={t('Реакции')} className="grid grid-cols-6 gap-0.5">
                {REACTIONS.map((reaction) => (
                  <button
                    key={reaction.code}
                    type="button"
                    aria-label={reactionLabel(reaction.code)}
                    aria-pressed={(reactionsOf(message)[reaction.code] || []).includes(me)}
                    onClick={() => void actions.onReaction(message, reaction.code)}
                    className="flex size-9 items-center justify-center rounded-ui text-lg hover:bg-surface-2 aria-pressed:bg-surface-2"
                  >
                    {reactionEmoji(reaction.code)}
                  </button>
                ))}
              </div>
            </Popover>
            <IconButton
              label={t('Создать задачу')}
              variant="ghost"
              size="sm"
              className="max-sm:hidden"
              onClick={() => actions.onCreateTask(message)}
            >
              <ListPlus className="size-3.5" strokeWidth={1.7} />
            </IconButton>
            <IconButton
              label={t('Переслать')}
              variant="ghost"
              size="sm"
              className="max-sm:h-11 max-sm:w-11"
              onClick={() => actions.onForward(message)}
            >
              <Forward className="size-3.5" strokeWidth={1.7} />
            </IconButton>
            {mine && message.text && (
              <IconButton
                label={t('Изменить')}
                variant="ghost"
                size="sm"
                className="max-sm:hidden"
                onClick={() => actions.onEdit(message)}
              >
                <Pencil className="size-3.5" strokeWidth={1.7} />
              </IconButton>
            )}
            {(mine || role === 'owner' || role === 'manager') && (
              <IconButton
                label={t('Удалить')}
                variant="ghost"
                size="sm"
                className="max-sm:hidden"
                onClick={() => actions.onDelete(message)}
              >
                <Trash2 className="size-3.5" strokeWidth={1.7} />
              </IconButton>
            )}
            <Menu
              label={t('Ещё')}
              align="end"
              width="auto"
              portal
              className="hidden sm:inline-block"
              trigger={
                <IconButton label={t('Ещё')} variant="ghost" size="sm" tooltipText="">
                  <Ellipsis className="size-3.5" strokeWidth={1.7} />
                </IconButton>
              }
              items={menuItems}
            />
            {/* На телефоне «Ещё» открывает нижнюю шторку действий вместо
                поповера: строки 56px под палец, удаление красным внизу. */}
            <IconButton
              label={t('Ещё')}
              variant="ghost"
              size="sm"
              tooltipText=""
              className="max-sm:h-11 max-sm:w-11 sm:hidden"
              onClick={() => setSheetOpen(true)}
            >
              <Ellipsis className="size-3.5" strokeWidth={1.7} />
            </IconButton>
          </div>
        )}
        {!mine && dialogKind !== 'user' && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-accent-text">
            <span className="relative inline-flex">
              <Avatar name={authorName} src={people[String(message.authorId)]?.avatar} size="xs" />
              <PresenceDot
                presence={people[String(message.authorId)]?.presence}
                className="absolute right-0 bottom-0 size-2"
              />
            </span>
            {authorName}
          </p>
        )}
        {message.text && (
          <div className="break-words text-base leading-relaxed text-ink sm:text-sm sm:leading-normal">
            <BitrixText text={message.text} markdown stableImages />
          </div>
        )}
        {message.files.map((file) => (
          <FileView key={file.id} file={file} dialogId={dialogId} onOpen={actions.onOpenFile} />
        ))}
        {message.attach.map((attach, index) => (
          <AttachView key={index} attach={attach} />
        ))}
        {message.keyboard && message.keyboard.length > 0 && (
          <div
            role="group"
            aria-label={t('Кнопки бота')}
            className="mt-2 flex flex-wrap gap-1.5"
            onClick={(event) => event.stopPropagation()}
          >
            {message.keyboard.map((button, index) =>
              button.kind === 'newline' ? (
                <span key={index} className="basis-full" />
              ) : button.link || button.action === 'CALL' ? (
                <a
                  key={index}
                  href={button.link || `tel:${button.value}`}
                  target={button.link?.startsWith('/') || !button.link ? undefined : '_blank'}
                  rel="noreferrer"
                  aria-disabled={button.disabled || undefined}
                  className={`inline-flex min-h-8 items-center rounded-ui border border-line bg-canvas px-3 text-xs text-ink hover:bg-surface-2 ${
                    button.disabled ? 'pointer-events-none opacity-40' : ''
                  }`}
                >
                  {button.text}
                </a>
              ) : (
                <Button
                  key={index}
                  size="sm"
                  variant="secondary"
                  disabled={button.disabled || pressingKey === `${message.id}:${button.text}`}
                  onClick={() => void actions.onPressButton(message, button)}
                >
                  {button.text}
                </Button>
              ),
            )}
          </div>
        )}
        {!message.text && !message.files.length && !message.attach.length && (
          <p className="text-sm text-ink-soft">{t('Сообщение без текста')}</p>
        )}
        <div className="mt-1 flex items-center justify-end gap-1.5 text-xs text-ink-soft">
          {message.reactions
            ? Object.keys(message.reactions).length > 0 && (
                <span className="mr-auto flex flex-wrap gap-1">
                  {Object.entries(message.reactions).map(([code, ids]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void actions.onReaction(message, code);
                      }}
                      aria-pressed={ids.includes(me)}
                      aria-label={t('{0}: {1}', reactionLabel(code), ids.length)}
                      title={ids
                        .map((id) => people[String(id)]?.name || t('Пользователь {0}', id))
                        .join(', ')}
                      className={`inline-flex items-center gap-1 rounded-ui border px-1.5 py-0.5 ${
                        ids.includes(me) ? 'border-accent-text text-ink' : 'border-line'
                      }`}
                    >
                      <span aria-hidden="true">{reactionEmoji(code)}</span>
                      {ids.length}
                    </button>
                  ))}
                </span>
              )
            : message.likes.length > 0 && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    void actions.onLike(message);
                  }}
                  aria-pressed={liked}
                  aria-label={t('Нравится: {0}', message.likes.length)}
                  className="mr-auto inline-flex items-center gap-1 rounded-ui border border-line px-1.5 py-0.5"
                >
                  <Heart
                    className={`size-3 ${liked ? 'fill-current text-accent-text' : ''}`}
                    strokeWidth={1.7}
                  />
                  {message.likes.length}
                </button>
              )}
          {message.edited && <span>{t('изменено')}</span>}
          <time dateTime={message.date}>{when(message.date)}</time>
          {mine && readers && !message.sending && dialogKind !== 'channel' && (
            <ReadMark readers={seen} unread={unread} group={dialogKind !== 'user'} />
          )}
        </div>
      </div>
      <Drawer
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        side="bottom"
        title={t('Ещё')}
        className="lg:hidden"
      >
        <div className="flex flex-col">
          {mobileMenuItems.map((item, index) => (
            <button
              key={`${item.label}-${index}`}
              type="button"
              onClick={() => {
                setSheetOpen(false);
                item.onSelect?.();
              }}
              className={`flex min-h-14 items-center border-b border-line px-2 text-left text-sm last:border-b-0 ${
                'danger' in item && item.danger ? 'font-semibold text-danger-text' : 'text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </Drawer>
    </div>
  );
});
