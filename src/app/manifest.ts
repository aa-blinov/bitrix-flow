import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'BitrixFlow',
    short_name: 'BitrixFlow',
    description: 'Задачи, проекты и сообщения Bitrix24.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    lang: 'ru',
    // Цвета нужны до загрузки CSS: заставка и строка состояния. Тему палитры знает только
    // страница, поэтому тут нейтральный тёплый фон набора по умолчанию.
    background_color: '#fbf1c7',
    theme_color: '#fbf1c7',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Мои задачи', url: '/my-tasks' },
      { name: 'Сообщения', url: '/messenger' },
      { name: 'Уведомления', url: '/notifications' },
    ],
  };
}
