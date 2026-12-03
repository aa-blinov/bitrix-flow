import { bitrixPlainText } from '@/lib/bitrix-markup';
import { parseMessageNodes } from '@/lib/message-markdown';
import { usableAvatar } from '@/lib/utils';
import { dateFormat, relativeFormat, t } from '@/lib/i18n';

// Нормализация ответов im.* в то, что рисует мессенджер. Сырой ответ портала
// несёт десятки полей чата и пользователя, которые клиенту не нужны.

// status у пользователя Битрикса это выбранный им статус (online, dnd, away, break), а не
// присутствие: «online» стоит у всех, кто его не менял. Реально в сети тот, у кого свежая
// активность (веб, телефон или приложение); статус и метки «отошёл» уточняют, чем он занят.
const ONLINE_WINDOW_MS = 5 * 60_000;

export type PresenceState = 'online' | 'busy' | 'away' | 'offline';
export type Presence = { state: PresenceState; lastSeen?: number; female?: boolean };

export function presenceOf(user: any, now = Date.now()): Presence {
  const seen = [user?.last_activity_date, user?.mobile_last_date, user?.desktop_last_date]
    .map((value) => (value ? Date.parse(String(value)) : 0))
    .filter((time) => Number.isFinite(time) && time > 0);
  const lastSeen = seen.length ? Math.max(...seen) : undefined;
  const female = user?.gender === 'F';
  if (!user || !lastSeen || lastSeen <= now - ONLINE_WINDOW_MS)
    return { state: 'offline', lastSeen, female };
  if (user.status === 'dnd') return { state: 'busy', lastSeen, female };
  if (user.idle || user.absent || user.status !== 'online')
    return { state: 'away', lastSeen, female };
  return { state: 'online', lastSeen, female };
}

const AGO = relativeFormat({ numeric: 'always' });
const SEEN_DAY = dateFormat({ day: 'numeric', month: 'short' });
const SEEN_TIME = dateFormat({ hour: '2-digit', minute: '2-digit' });

/** Подпись под именем: «в сети», «не беспокоить», «отошёл» или когда был в последний раз. */
export function presenceText(presence: Presence | undefined, now = Date.now()): string {
  if (!presence) return '';
  if (presence.state === 'online') return t('в сети');
  if (presence.state === 'busy') return t('не беспокоить');
  if (presence.state === 'away') return presence.female ? t('отошла') : t('отошёл');
  if (!presence.lastSeen) return '';
  const verb = presence.female ? t('Была') : t('Был');
  const minutes = Math.max(1, Math.round((now - presence.lastSeen) / 60_000));
  if (minutes < 60) return t('{0} в сети {1}', verb, AGO.format(-minutes, 'minute'));
  if (minutes < 24 * 60)
    return t('{0} в сети {1}', verb, AGO.format(-Math.round(minutes / 60), 'hour'));
  const seen = new Date(presence.lastSeen);
  // Вчера календарное: вычитание суток ошибается в день перевода часов.
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return seen.toDateString() === yesterday.toDateString()
    ? t('{0} в сети вчера в {1}', verb, SEEN_TIME.format(seen))
    : t('{0} в сети {1}', verb, SEEN_DAY.format(seen));
}

export type DialogKind = 'user' | 'group' | 'task' | 'channel' | 'chat';

export type Dialog = {
  id: string;
  kind: DialogKind;
  title: string;
  avatar?: string;
  color?: string;
  unread: number;
  /** Номер чата для методов портала, которым нужен CHAT_ID. */
  chatId?: number;
  pinned?: boolean;
  /** Звук отключён: уведомления о сообщениях не показываем. */
  muted?: boolean;
  /** Присутствие собеседника (только личные диалоги). */
  presence?: Presence;
  /** Задача или проект, к которым привязан чат, для ссылки из шапки. */
  entityId?: string;
  /** Владелец группового чата (im.dialog.get), для передачи владения в настройках. */
  ownerId?: number;
  /** Описание группового чата (im.dialog.get), для настроек. */
  description?: string;
  lastMessage?: { id: number; text: string; date: string; authorId: number };
  /** Заготовка приложения до первого ответа портала: настоящая запись её всегда заменяет. */
  local?: boolean;
  date: string;
};

export type MessageFile = {
  id: number;
  name: string;
  size: number;
  kind: 'image' | 'audio' | 'video' | 'file';
};

// Вложение-карточка (params.ATTACH): уведомления систем мониторинга, ботов и
// интеграций приходят так, а не текстом.
export type AttachBlock =
  | { type: 'text'; text: string }
  | { type: 'user'; name: string }
  | { type: 'link'; name: string; link: string; desc?: string; preview?: string }
  | { type: 'grid'; rows: { name: string; value: string }[] }
  | { type: 'files'; names: string[] }
  | { type: 'delimiter' };
export type Attach = { description?: string; blocks: AttachBlock[] };

/**
 * Кнопка бота. Действие ровно одно: ссылка, команда боту или действие на стороне клиента
 * (PUT вставить в поле, SEND отправить, COPY скопировать, CALL позвонить, DIALOG открыть чат).
 * newline это служебный перенос ряда.
 */
export type KeyboardButton =
  | { kind: 'newline' }
  | {
      kind: 'button';
      text: string;
      disabled: boolean;
      link?: string;
      action?: 'PUT' | 'SEND' | 'COPY' | 'CALL' | 'DIALOG';
      value?: string;
      command?: string;
      params?: string;
      botId?: number;
    };

const KEYBOARD_ACTIONS = new Set(['PUT', 'SEND', 'COPY', 'CALL', 'DIALOG']);

// KEYBOARD приходит массивом кнопок или объектом { BOT_ID, BUTTONS }. Кнопку без
// понятного действия не рисуем: нажать её было бы нечем.
export function normalizeKeyboard(raw: unknown, authorId: number): KeyboardButton[] {
  type Raw = Record<string, unknown>;
  const box = (raw || {}) as Raw;
  const botId = Number(box.BOT_ID) || authorId;
  const list = (Array.isArray(raw) ? raw : Array.isArray(box.BUTTONS) ? box.BUTTONS : []) as Raw[];
  const buttons: KeyboardButton[] = [];
  for (const item of list) {
    if (item?.TYPE === 'NEWLINE') {
      buttons.push({ kind: 'newline' });
      continue;
    }
    const text = String(item?.TEXT || '').trim();
    if (!text || item?.CONTEXT === 'MOBILE') continue;
    const base = { kind: 'button' as const, text, disabled: item?.DISABLED === 'Y' };
    const link = String(item?.LINK || '');
    const action = String(item?.ACTION || '');
    if (/^(https?:\/\/|\/)/.test(link)) buttons.push({ ...base, link });
    else if (item?.COMMAND)
      buttons.push({
        ...base,
        command: String(item.COMMAND),
        params: item.COMMAND_PARAMS ? String(item.COMMAND_PARAMS) : '',
        botId: Number(item.BOT_ID) || botId,
      });
    else if (KEYBOARD_ACTIONS.has(action) && item?.ACTION_VALUE)
      buttons.push({
        ...base,
        action: action as 'PUT' | 'SEND' | 'COPY' | 'CALL' | 'DIALOG',
        value: String(item.ACTION_VALUE),
      });
  }
  return buttons.some((button) => button.kind === 'button') ? buttons : [];
}

export type Message = {
  id: number;
  authorId: number;
  text: string;
  date: string;
  edited: boolean;
  /** Кто поставил лайк: params.LIKE, список id пользователей. */
  likes: number[];
  /**
   * Реакции по коду: im.dialog.messages.get сводит любую реакцию в LIKE, поэтому коды
   * догружаются из im.v2. Нет поля: подробностей нет, показываем likes как лайки.
   */
  reactions?: Record<string, number[]>;
  /** Сообщение закреплено в чате (params.IS_PINNED). */
  pinned?: boolean;
  /** Кнопки под сообщением бота (params.KEYBOARD). */
  keyboard?: KeyboardButton[];
  files: MessageFile[];
  attach: Attach[];
  /** Локальное сообщение ещё ждёт ответа портала. */
  sending?: boolean;
};

/** Кто из участников прочитал диалог и до какого сообщения. */
export type Reader = { id: number; name: string; messageId: number };

export type Person = { id: number; name: string; avatar?: string; presence?: Presence };

// Допустимый DIALOG_ID: человек это голое число, чат это chat<число>. Всё
// остальное (user12, sg5, произвольная строка) в портал не отправляем.
export const MESSAGE_ID = /^[1-9]\d{0,11}$/;

export const DIALOG_ID = /^(chat)?[1-9]\d{0,11}$/;

function kindOf(item: any): DialogKind {
  if (item.type === 'user') return 'user';
  const entity = String(item.chat?.entity_type || '');
  // Каналы Битрикса: channel, openChannel и общий канал компании generalChannel.
  if (/channel$/i.test(String(item.chat?.type || ''))) return 'channel';
  if (entity === 'SONET_GROUP') return 'group';
  if (/^TASKS/.test(entity)) return 'task';
  return 'chat';
}

// Страницы im.recent.list перекрываются: портал сначала выбирает записи, а потом
// схлопывает их в диалоги, и один диалог может попасть на соседние страницы.
// Свежая версия записи вытесняет старую.
export function mergeDialogs(current: Dialog[], incoming: Dialog[]): Dialog[] {
  const byId = new Map(current.map((dialog) => [dialog.id, dialog]));
  // Поздний ответ другой страницы не откатывает диалог к более старому сообщению.
  for (const dialog of incoming) {
    const known = byId.get(dialog.id);
    if (!known || known.local || Date.parse(dialog.date) >= Date.parse(known.date) || !known.date)
      byId.set(dialog.id, dialog);
  }
  // Закреплённые наверху, как в самом Битриксе, внутри групп по свежести.
  return [...byId.values()].sort(
    (a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
      Date.parse(b.date) - Date.parse(a.date),
  );
}

// Новые сообщения (FIRST_ID) и более ранние (LAST_ID) приходят отдельными
// запросами и могут пересечься по границе: дубли отсекаются по id.
// replaceRange: incoming это последняя страница диалога целиком. Тогда она заменяет свой
// диапазон: сообщение, которое портал удалил совсем, иначе висело бы в открытом чате.
export function mergeMessages(
  current: Message[],
  incoming: Message[],
  replaceRange = false,
): Message[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  // Пустая последняя страница значит пустую историю: последнее сообщение удалили.
  if (replaceRange && !incoming.length) return [];
  if (replaceRange) {
    const from = Math.min(...incoming.map((message) => message.id));
    for (const id of byId.keys()) if (id >= from) byId.delete(id);
  }
  for (const message of incoming) byId.set(message.id, message);
  const next = [...byId.values()].sort((a, b) => a.id - b.id);
  // Портал каждые несколько секунд отдаёт те же сообщения новыми объектами.
  // Без сравнения опрос без изменений перерисовывал всю переписку на телефоне.
  const same = (a: Message, b: Message) => a === b || JSON.stringify(a) === JSON.stringify(b);
  return next.length === current.length &&
    next.every((message, index) => same(message, current[index]))
    ? current
    : next;
}

// Свои голосовые мы отправляем файлом с этим началом имени: портал не даёт
// REST-приложению выставить признак голосового сообщения, а Chrome пишет звук
// в webm, который портал считает видео. По имени плеер узнаёт запись.
export const VOICE_NAME = 'Голосовое сообщение';

// Потолок вложения: файл идёт через память приложения в base64. Тот же предел
// у загрузки файлов в задачи; proxyClientMaxBodySize в next.config.ts выше него.
export const MAX_FILE_SIZE = 20 * 1024 * 1024;

export const DIALOGS_PAGE = 50;

// Цвета чата, которые принимает im.chat.updateColor: портал знает только эти имена.
// Значения сверены с тем, что портал отдаёт в im.dialog.get после смены цвета.
export const CHAT_COLORS: { name: string; hex: string }[] = [
  { name: 'RED', hex: '#df532d' },
  { name: 'GREEN', hex: '#64a513' },
  { name: 'MINT', hex: '#4ba984' },
  { name: 'LIGHT_BLUE', hex: '#4ba5c3' },
  { name: 'DARK_BLUE', hex: '#3e99ce' },
  { name: 'PURPLE', hex: '#8474c8' },
  { name: 'AQUA', hex: '#1eb4aa' },
  { name: 'PINK', hex: '#f76187' },
  { name: 'LIME', hex: '#58cc47' },
  { name: 'BROWN', hex: '#ab7761' },
  { name: 'AZURE', hex: '#29619b' },
  { name: 'KHAKI', hex: '#728f7a' },
  { name: 'SAND', hex: '#ba9c7b' },
  { name: 'MARENGO', hex: '#556574' },
  { name: 'GRAY', hex: '#909090' },
  { name: 'GRAPHITE', hex: '#5e5f5e' },
];
// LIMIT метода im.dialog.messages.get: больше 50 портал не отдаёт.
export const MESSAGES_PAGE = 50;

export function normalizeDialogs(result: any, me = 0): Dialog[] {
  const items: any[] = Array.isArray(result?.items) ? result.items : [];
  return items
    .filter((item) => item?.id && item.type !== 'notify')
    .map((item): Dialog => {
      const kind = kindOf(item);
      const latest = item.message;
      // У проектного чата Bitrix может показать последнее сообщение из вложенного
      // чата задачи. Собственное сообщение проекта приходит отдельно в ownMessage.
      const nested =
        Boolean(item.nestedChat) ||
        (item.chat_id != null &&
          latest?.chat_id != null &&
          Number(latest.chat_id) !== Number(item.chat_id));
      const message = nested ? item.ownMessage : latest;
      return {
        id: String(item.id),
        kind,
        title: String(item.title || item.user?.name || item.chat?.name || t('Без названия')),
        avatar: usableAvatar(kind === 'user' ? item.user?.avatar : item.avatar?.url),
        color: item.avatar?.color || item.user?.color,
        // unread без счётчика значит «отмечен непрочитанным вручную».
        unread: Number(item.counter) || (item.unread ? 1 : 0),
        chatId: Number(item.chat_id) || undefined,
        pinned: Boolean(item.pinned),
        // mute_list приходит объектом {userId: true} или списком id.
        muted:
          me > 0 &&
          (Array.isArray(item.chat?.mute_list)
            ? item.chat.mute_list.map(Number).includes(me)
            : Boolean(item.chat?.mute_list?.[me])),
        presence: kind === 'user' ? presenceOf(item.user) : undefined,
        entityId: item.chat?.entity_id ? String(item.chat.entity_id) : undefined,
        lastMessage: message?.id
          ? {
              id: Number(message.id),
              text:
                bitrixPlainText(String(message.text || ''), parseMessageNodes) ||
                (message.file ? t('Файл') : message.attach ? t('Вложение') : ''),
              date: String(message.date || ''),
              authorId: Number(message.author_id) || 0,
            }
          : undefined,
        date: String(item.date_last_activity || item.date_update || message?.date || ''),
      };
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

function fileKind(file: any): MessageFile['kind'] {
  if (file.isVoiceNote || String(file.name || '').startsWith(VOICE_NAME)) return 'audio';
  return ['image', 'audio', 'video'].includes(file.type) ? file.type : 'file';
}

function normalizeAttach(raw: any): Attach[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item): Attach => {
    const blocks: AttachBlock[] = [];
    for (const block of Array.isArray(item?.BLOCKS) ? item.BLOCKS : []) {
      if (block.MESSAGE) blocks.push({ type: 'text', text: String(block.MESSAGE) });
      else if (block.USER?.NAME) blocks.push({ type: 'user', name: String(block.USER.NAME) });
      else if (block.LINK?.LINK)
        blocks.push({
          type: 'link',
          name: String(block.LINK.NAME || block.LINK.LINK),
          link: String(block.LINK.LINK),
          desc: block.LINK.DESC ? String(block.LINK.DESC) : undefined,
        });
      // Превью ссылки портал строит сам и кладёт блоком RICH_LINK.
      else if (Array.isArray(block.RICH_LINK) && block.RICH_LINK[0]?.LINK) {
        const rich = block.RICH_LINK[0];
        blocks.push({
          type: 'link',
          name: String(rich.NAME || rich.LINK),
          link: String(rich.LINK),
          desc: rich.DESC ? String(rich.DESC) : undefined,
          preview: /^https:\/\//.test(String(rich.PREVIEW || ''))
            ? String(rich.PREVIEW)
            : undefined,
        });
      } else if (Array.isArray(block.GRID))
        blocks.push({
          type: 'grid',
          rows: block.GRID.map((cell: any) => ({
            name: String(cell.NAME || ''),
            value: String(cell.VALUE || ''),
          })),
        });
      else if (Array.isArray(block.FILE) || Array.isArray(block.IMAGE))
        blocks.push({
          type: 'files',
          names: [...(block.FILE || []), ...(block.IMAGE || [])].map((f: any) =>
            String(f.NAME || f.LINK || ''),
          ),
        });
      else if (block.DELIMITER) blocks.push({ type: 'delimiter' });
    }
    return { description: item?.DESCRIPTION ? String(item.DESCRIPTION) : undefined, blocks };
  });
}

export function normalizeMessages(result: any): {
  messages: Message[];
  people: Record<string, Person>;
} {
  const raw: any[] = Array.isArray(result?.messages) ? result.messages : [];
  const people: Record<string, Person> = {};
  for (const user of Array.isArray(result?.users) ? result.users : []) {
    people[String(user.id)] = {
      id: Number(user.id),
      name: String(user.name || ''),
      avatar: usableAvatar(user.avatar),
      presence: presenceOf(user),
    };
  }
  const files = new Map<number, MessageFile>();
  for (const file of Array.isArray(result?.files) ? result.files : []) {
    files.set(Number(file.id), {
      id: Number(file.id),
      name: String(file.name || t('Файл')),
      size: Number(file.size) || 0,
      kind: fileKind(file),
    });
  }
  return {
    // Портал отдаёт новые сообщения первыми, а читают сверху вниз.
    messages: raw
      .map((m): Message => ({
        id: Number(m.id),
        authorId: Number(m.author_id) || 0,
        text: String(m.text || ''),
        date: String(m.date || ''),
        edited: m.params?.IS_EDITED === 'Y',
        likes: Array.isArray(m.params?.LIKE) ? m.params.LIKE.map(Number) : [],
        pinned: m.params?.IS_PINNED === 'Y',
        keyboard: m.params?.KEYBOARD
          ? normalizeKeyboard(m.params.KEYBOARD, Number(m.author_id) || 0)
          : undefined,
        // params приходит пустым массивом, а не объектом, если параметров нет.
        // Портал не прислал запись файла: вложение не выкидываем, а показываем по номеру.
        // Скачивание и пересылка идут по id, поэтому файл остаётся доступным.
        files: ((m.params?.FILE_ID as unknown[]) || [])
          .map(Number)
          .filter((id) => Number.isInteger(id) && id > 0)
          .map(
            (id): MessageFile => files.get(id) || { id, name: t('Файл'), size: 0, kind: 'file' },
          ),
        attach: normalizeAttach(m.params?.ATTACH),
      }))
      .sort((a, b) => a.id - b.id),
    people,
  };
}

// readed_list из im.dialog.get: у каждого участника id последнего прочитанного
// им сообщения. Поля нет в документации метода, но портал отдаёт его всегда.
export function normalizeReaders(result: any, me: number): Reader[] {
  const list: any[] = Array.isArray(result?.readed_list) ? result.readed_list : [];
  return list
    .filter((entry) => Number(entry.user_id) !== me && Number(entry.message_id) > 0)
    .map((entry) => ({
      id: Number(entry.user_id),
      name: String(entry.user_name || ''),
      messageId: Number(entry.message_id),
    }));
}

/** Участники, прочитавшие сообщение: те, чей последний прочитанный не раньше него. */
export function readersOf(message: Message, readers: Reader[]): Reader[] {
  return readers.filter((reader) => reader.messageId >= message.id);
}

// Файл отдаёт наш роут, а не ссылка портала: та без cookie портала ведёт на вход.
export function fileUrl(dialogId: string, file: MessageFile, download = false): string {
  return `/api/messenger/file?dialogId=${encodeURIComponent(dialogId)}&fileId=${file.id}&name=${encodeURIComponent(file.name)}${download ? '&download=1' : ''}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return t('{0} Б', bytes);
  if (bytes < 1024 * 1024) return t('{0} КБ', Math.round(bytes / 1024));
  return t('{0} МБ', (bytes / 1024 / 1024).toFixed(1));
}

export type UserHit = {
  id: number;
  name: string;
  position?: string;
  avatar?: string;
  presence: Presence;
};

// im.search.user.list отдаёт объект по id, im.dialog.users.list массив: оба вида
// приводятся к одному списку, боты и отключённые пользователи отсеиваются.
export function normalizeUsers(result: any): UserHit[] {
  const list: any[] = Array.isArray(result) ? result : Object.values(result || {});
  return list
    .filter((user) => user?.id && !user.bot && user.active !== false)
    .map((user) => ({
      id: Number(user.id),
      name: String(user.name || ''),
      position: user.work_position ? String(user.work_position) : undefined,
      avatar: usableAvatar(user.avatar),
      presence: presenceOf(user),
    }));
}

// REST не возвращает связь «ответ на сообщение» (REPLY_ID приходит пустым в
// params), поэтому ответ и пересылка уходят цитатой в тексте. Чат Битрикса рисует
// цитатой строки с >>, а [QUOTE] показывает сырым текстом.
export function quoteBlock(
  author: string,
  message: Pick<Message, 'text' | 'files'>,
  label = '',
  // Ответ цитирует начало реплики, а пересылка обязана донести текст целиком: каждая
  // строка идёт своей строкой цитаты, иначе после первой цитата бы обрывалась.
  full = false,
): string {
  if (full && message.text.trim()) {
    // Пересылаем исходный текст: разбор для превью съедал бы нумерацию списков, отступы
    // и код. Снимаем только упоминания, чтобы людям не пришло повторное уведомление.
    const lines = message.text.replace(/\[USER=[^\]]*\]([\s\S]*?)\[\/USER\]/gi, '$1').split('\n');
    const [first, ...rest] = lines;
    return `>>${label}${author}: ${first}\n${rest.map((line) => `>>${line}\n`).join('')}`;
  }
  const plain = bitrixPlainText(message.text, parseMessageNodes).slice(0, 300);
  const snippet = plain || message.files.map((file) => file.name).join(', ') || 'Сообщение';
  return `>>${label}${author}: ${snippet}\n`;
}

// В поле ввода упоминание выглядит как @Имя, а в тег Битрикса превращается при отправке.
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function applyMentions(
  text: string,
  mentions: { id: number | 'all'; name: string }[],
): string {
  // Каждое вхождение, а не первое: одного человека упоминают и дважды. Длинные имена
  // раньше коротких, иначе «@Анна» съела бы начало «@Анна Петрова».
  return [...mentions]
    .sort((a, b) => b.name.length - a.name.length)
    .reduce(
      (result, mention) =>
        // Только имя целиком: «@АннаПетрова» не начинается с упоминания Анны.
        result.replace(
          new RegExp(`@${escapeRegExp(mention.name)}(?![\\p{L}\\p{N}])`, 'gu'),
          () => `[USER=${mention.id}]${mention.name}[/USER]`,
        ),
      text,
    );
}

const POST_RANK: Record<string, number> = { member: 1, manager: 2, owner: 3 };

// В канале писать могут не все: правило лежит в permissions.canPost, роль
// пользователя в role. Если чего-то из этого нет, решает сам портал при отправке.
export function canPostIn(dialog: any): boolean {
  const need = POST_RANK[String(dialog?.permissions?.canPost || '')];
  const have = POST_RANK[String(dialog?.role || '')];
  return !need || !have || have >= need;
}

// Сведения об одном диалоге из im.dialog.get: нужны, когда диалог открыт по адресу
// страницы, а в первой странице списка его нет.
export function normalizeDialogInfo(result: any, id: string): Dialog | null {
  if (!result?.id) return null;
  const entity = String(result.entity_type || '');
  const type = String(result.type || '');
  const kind: DialogKind =
    type === 'private'
      ? 'user'
      : /channel$/i.test(type)
        ? 'channel'
        : entity === 'SONET_GROUP'
          ? 'group'
          : /^TASKS/.test(entity)
            ? 'task'
            : 'chat';
  return {
    id,
    kind,
    title: String(result.name || t('Без названия')),
    avatar: usableAvatar(result.avatar),
    chatId: Number(result.id) || undefined,
    entityId: result.entity_id ? String(result.entity_id) : undefined,
    ownerId: Number(result.owner) || undefined,
    description: result.description ? String(result.description) : undefined,
    color: result.color ? String(result.color) : undefined,
    unread: Number(result.counter) || 0,
    date: String(result.date_create || new Date().toISOString()),
  };
}

// Результат im.search.chat.list: чаты по названию, в том числе давно не писавшие.
export function normalizeChatHits(result: any): Dialog[] {
  const list: any[] = Array.isArray(result) ? result : [];
  return list
    .filter((chat) => chat?.id)
    .map((chat): Dialog => {
      const type = String(chat.type || '');
      const entity = String(chat.entity_type || '');
      const kind: DialogKind = /channel$/i.test(type)
        ? 'channel'
        : type === 'sonetGroup' || entity === 'SONET_GROUP'
          ? 'group'
          : /^TASKS/.test(entity)
            ? 'task'
            : 'chat';
      return {
        id: `chat${Number(chat.id)}`,
        kind,
        title: String(chat.name || t('Без названия')),
        avatar: usableAvatar(chat.avatar),
        chatId: Number(chat.id),
        entityId: chat.entity_id ? String(chat.entity_id) : undefined,
        unread: 0,
        date: String(chat.date_create || '1970-01-01T00:00:00Z'),
      };
    });
}

// Сбои портала, у которых есть понятная причина и понятное действие. Остальное остаётся
// общим «не удалось загрузить»: догадка в тексте ошибки хуже честного «не знаем».
export function portalErrorHint(message: unknown): string | null {
  const text = String(message || '');
  if (/дисковый ресурс|disk (space|quota)/i.test(text))
    return t(
      'Портал Битрикс24 отклоняет все запросы: на нём закончилось место на диске. Нужно освободить место или расширить тариф.',
    );
  if (/expired_token|invalid_token|NO_AUTH/i.test(text))
    return t('Доступ приложения к порталу истёк. Откройте приложение из Битрикс24 заново.');
  return null;
}

// Реакции портала (коды im.v2.Chat.Message.Reaction.add). Эмодзи собираются из кодовых
// точек: эмодзи в исходниках запрещены стилем репозитория.
export const REACTIONS: { code: string; points: number[] }[] = [
  { code: 'like', points: [0x1f44d] },
  { code: 'redHeart', points: [0x2764, 0xfe0f] },
  { code: 'faceWithTearsOfJoy', points: [0x1f602] },
  { code: 'fire', points: [0x1f525] },
  { code: 'clappingHands', points: [0x1f44f] },
  { code: 'wonder', points: [0x1f62e] },
  { code: 'cry', points: [0x1f622] },
  { code: 'thinkingFace', points: [0x1f914] },
  { code: 'foldedHands', points: [0x1f64f] },
  { code: 'okHand', points: [0x1f44c] },
  { code: 'eyes', points: [0x1f440] },
  { code: 'whiteHeavyCheckMark', points: [0x2705] },
];
const REACTION_CODES = new Set(REACTIONS.map((reaction) => reaction.code));
export const isReaction = (code: unknown): code is string =>
  typeof code === 'string' && REACTION_CODES.has(code);
// Код, которого нет в нашем наборе (портал их добавляет без предупреждения), не теряется:
// показываем его как лайк, а не прячем чужую реакцию.
export const reactionEmoji = (code: string) =>
  String.fromCodePoint(
    ...(REACTIONS.find((reaction) => reaction.code === code)?.points || [0x1f44d]),
  );

/** Реакции сообщения: подробные из im.v2, иначе лайки. */
export const reactionsOf = (message: Message): Record<string, number[]> =>
  message.reactions || (message.likes.length ? { like: message.likes } : {});

/** Подмешивает реакции из ответа im.v2.Chat.Message.tail к сообщениям старого метода. */
export function applyReactions(messages: Message[], raw: unknown): Message[] {
  if (!Array.isArray(raw)) return messages;
  const byMessage = new Map<number, Record<string, number[]>>();
  for (const item of raw as { messageId?: unknown; reactionUsers?: unknown }[]) {
    const users = item?.reactionUsers;
    if (!item?.messageId || !users || typeof users !== 'object') continue;
    const map: Record<string, number[]> = {};
    for (const [code, ids] of Object.entries(users))
      if (Array.isArray(ids) && ids.length) map[code] = ids.map(Number);
    byMessage.set(Number(item.messageId), map);
  }
  // Сообщения с лайками, которых нет в ответе im.v2, оставляем как есть: ответ мог быть
  // неполным, и пустая карта стёрла бы видимые реакции.
  return messages.map((message) =>
    byMessage.has(message.id) ? { ...message, reactions: byMessage.get(message.id) } : message,
  );
}
