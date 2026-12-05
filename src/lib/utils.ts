import { ownPortalHost } from './portal-links';
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { getLocale, t } from './i18n';

// Свои размеры шрифта из globals.css tailwind-merge не знает и считает text-whisper
// цветом: рядом с text-ink он молча выкидывал размер, и мелкие подписи становились 16px.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: ['whisper', 'whisper-lg'] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Проект помечается инициалами на приподнятой поверхности, а не цветом:
// в наборе @monos/ui цвет означает состояние, и радуга оттенков просто
// съедала бы внимание у сигналов — «просрочено» и «в работе».

export function getBitrixTaskUrl(taskId: string): string {
  return `https://eora.bitrix24.ru/company/personal/user/0/tasks/task/view/${encodeURIComponent(taskId)}/`;
}

// Портал берётся тот, к которому подключено приложение (его сообщает сервер); до этого
// остаётся портал по умолчанию.
export function getBitrixUserUrl(userId: string): string {
  return `https://${ownPortalHost() || 'eora.bitrix24.ru'}/company/personal/user/${encodeURIComponent(userId)}/`;
}

export function getProjectInitials(name: string): string {
  return (name.match(/\p{L}+/gu) ?? [])
    .map((word) => word[0]!.toUpperCase())
    .slice(0, 2)
    .join('');
}

// Битрикс отдаёт для пользователей без фото относительный путь
// /bitrix/images/tasks/default_avatar.png — браузер просит его с нашего домена
// и получает 404. Берём только абсолютные адреса реальных фото.
export function usableAvatar(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url) return undefined;
  if (!/^https?:\/\//i.test(url)) return undefined;
  if (/default_avatar/i.test(url)) return undefined;
  return url;
}

// Счётчик для значка: после 99 место в плашке кончается, и «100» её распирает.
// Одно правило на колокольчик, нижнее меню и вкладку Битрикса в уведомлениях.
export function unreadBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}

const RU_PLURAL = new Intl.PluralRules('ru');

// «1 задача, 3 задачи, 5 задач»: forms — [one, few, many].
export function pluralRu(count: number, forms: readonly [string, string, string]): string {
  // Формы передаются русскими, перевод берётся у выбранной: в английском их две
  // (один или много), и правила русского склонения к нему не подходят.
  if (getLocale() === 'en') return t(count === 1 ? forms[0] : forms[2]);
  const rule = RU_PLURAL.select(count);
  return rule === 'one' ? forms[0] : rule === 'few' ? forms[1] : forms[2];
}

// Дата проекта это день календаря, а не момент. Портал хранит её полночью в поясе того, кто
// записал (+05:00), а отдаёт в поясе сервера: 1 декабря приходит как «2026-11-30T22:00:00+03:00».
// Срез строки давал 30 ноября, перевод в пояс браузера тоже ошибался. Полночь любого пояса
// от -12 до +12 после сдвига на 12 часов попадает в свой день по UTC.
// Старые версии портала отдают дд.мм.гггг, это уже день.
export function portalDay(value: unknown): string {
  const raw = String(value || '').trim();
  const ru = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (ru) return `${ru[3]}-${ru[2]}-${ru[1]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const moment = new Date(raw).getTime();
  return Number.isNaN(moment) ? '' : new Date(moment + 12 * 3600 * 1000).toISOString().slice(0, 10);
}

// Значение для <input type="datetime-local"> / "date" в поясе браузера.
// Битрикс отдаёт время в поясе портала (+05:00), и срез строки показывал его
// как местное: дедлайн 16:00 по Москве в поле выглядел как 18:00.
export function toLocalInputValue(value: string | undefined, kind: 'datetime' | 'date'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return kind === 'date' ? day : `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
