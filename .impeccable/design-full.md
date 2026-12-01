---
name: BitrixFlow
description: Быстрое рабочее пространство для задач и проектов поверх Bitrix24
colors:
  canvas: 'var(--ui-bg)'
  surface: 'var(--ui-surface)'
  surface-2: 'var(--ui-surface-2)'
  ink: 'var(--ui-ink)'
  ink-soft: 'var(--ui-ink-soft)'
  ink-faint: 'var(--ui-ink-faint)'
  ink-muted: 'var(--ui-ink-muted)'
  line: 'var(--ui-line)'
  line-strong: 'var(--ui-line-strong)'
  accent: 'var(--ui-accent)'
  danger: 'var(--ui-danger)'
  warning: 'var(--ui-warning)'
  success: 'var(--ui-success)'
  info: 'var(--ui-info)'
  accent-text: 'var(--ui-accent-text)'
  danger-text: 'var(--ui-danger-text)'
  warning-text: 'var(--ui-warning-text)'
  success-text: 'var(--ui-success-text)'
  info-text: 'var(--ui-info-text)'
typography:
  display:
    fontFamily: 'var(--ui-font)'
    fontSize: '1.625rem'
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: '-0.025em'
  headline:
    fontFamily: 'var(--ui-font)'
    fontSize: '1.125rem'
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: '-0.025em'
  title:
    fontFamily: 'var(--ui-font)'
    fontSize: '1rem'
    fontWeight: 700
    lineHeight: 1.5556
    letterSpacing: '-0.025em'
  body:
    fontFamily: 'var(--ui-font)'
    fontSize: '0.8125rem'
    fontWeight: 400
    lineHeight: 1.4286
    letterSpacing: '0em'
  label:
    fontFamily: 'var(--ui-font)'
    fontSize: '0.6875rem'
    fontWeight: 400
    lineHeight: 1.3333
    letterSpacing: '0.1em'
  control:
    fontFamily: 'var(--ui-font)'
    fontSize: '0.8125rem'
    fontWeight: 700
    lineHeight: 1.4286
    letterSpacing: '0.1em'
  badge:
    fontFamily: 'var(--ui-font)'
    fontSize: '0.6875rem'
    fontWeight: 700
    lineHeight: 1.45
    letterSpacing: '0.1em'
  dense:
    fontFamily: 'var(--ui-font)'
    fontSize: '0.6875rem'
    fontWeight: 400
    lineHeight: 1.3333
    letterSpacing: '0em'
rounded:
  ui: '6px'
  full: 'calc(infinity * 1px)'
spacing:
  hair: '2px'
  tight: '4px'
  field: '6px'
  snug: '8px'
  input: '10px'
  base: '12px'
  comfortable: '16px'
  roomy: '24px'
  section: '32px'
components:
  button-primary:
    textColor: '{colors.ink}'
    rounded: '{rounded.ui}'
    padding: '0 16px'
    height: '32px'
  button-secondary:
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.ui}'
    padding: '0 16px'
    height: '32px'
  button-text:
    textColor: '{colors.ink}'
    rounded: '{rounded.ui}'
    padding: '0 16px'
    height: '32px'
  button-quiet:
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.ui}'
    padding: '0 16px'
    height: '32px'
  button-danger:
    textColor: '{colors.danger-text}'
    rounded: '{rounded.ui}'
    padding: '0 16px'
    height: '32px'
  icon-button-outline:
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.ui}'
    height: '32px'
    width: '32px'
  input-boxed:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.ink}'
    typography: '{typography.body}'
    rounded: '{rounded.ui}'
    padding: '0 12px'
    height: '32px'
  navigation-item:
    textColor: '{colors.ink-soft}'
    typography: '{typography.body}'
    rounded: '{rounded.ui}'
    padding: '0 10px'
    height: '32px'
  navigation-item-active:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.ink}'
    typography: '{typography.body}'
    rounded: '{rounded.ui}'
    padding: '0 10px'
    height: '32px'
  badge:
    textColor: '{colors.ink-soft}'
    typography: '{typography.badge}'
  kanban-card:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.ink}'
    typography: '{typography.body}'
    rounded: '{rounded.ui}'
    padding: '12px'
---

# Design System: BitrixFlow

## Overview

**Creative North Star: "Диспетчерский пульт"**

BitrixFlow смотрит на работу команды так, как диспетчер на пульт: плотная спокойная поверхность, одна моноширинная гарнитура и цвет только у сигналов. Стадия, приоритет, просрочка и ошибка получают семантический цвет; всё остальное держится на чернилах, бумаге и тонких линиях.

Токены и палитры приходят из [Monos UI](https://github.com/aa-blinov/monos-ui). Импорт стилей пакета в `src/app/globals.css` разрешается через package exports в `node_modules/@monos/ui/src/styles/index.css`, который собирает шрифты, токены, темы, базовые стили и профили устройств. Локальный мост в `src/app/globals.css` переводит те же роли в `@theme inline` Tailwind 4, добавляет переопределения читаемости части ролей, гарнитуру приложения и правила движения.

Набор написан на Svelte, поэтому примитивы перенесены в React в `src/components/monos/`. Палитра и режим переключаются атрибутами `data-theme` и `data-mode` на `<html>`; по умолчанию используется Gruvbox и системный режим. Правила переноса и таблица замен классов находятся в `docs/monos-ui-porting.md`.

**Key Characteristics:**

- Одна гарнитура JetBrains Mono на всё приложение
- Цвет обозначает состояние, а не украшение
- Плотная сканируемая сетка и короткие подписи
- Один радиус прямоугольных поверхностей, круги только у круглых сущностей
- Шесть палитр в светлом и тёмном режиме
- Тонкие линии и уровни теней вместо декоративной глубины

## Colors

Цвет в приложении является семантической ролью из Monos UI, а не фиксированным оттенком. Frontmatter сохраняет живые ссылки на `--ui-*`, поэтому одна и та же роль корректно меняется во всех шести палитрах и двух режимах.

### Primary

- **Accent:** единственный акцент палитры. Используется для выбранного состояния, ссылок и смысловых меток, но не становится фоном больших поверхностей.

### Secondary

- **Danger, warning, success, info:** сигнальные роли. Заливка и точка усиливают статус, а текст читается через соответствующие `*-text` роли.

### Neutral

- **Canvas, surface, surface-2:** фон страницы, обычная поверхность и приподнятая поверхность.
- **Ink, ink-soft, ink-faint, ink-muted:** основной текст, вторичный текст, метаданные и неактивные элементы.
- **Line, line-strong:** волосяные границы и более заметная граница выбранного или наведённого элемента.

Палитры: Gruvbox, GitHub, Dracula, Nord, Solarized и Catppuccin. Выбор хранится в `localStorage` под ключом `bitrix-flow-theme` в формате `палитра:режим`; режим `auto` хранится отдельно, а на `<html>` всегда стоит конкретный `light` или `dark`. Переопределения контраста для части ролей живут в `src/app/globals.css` и проверяются `npm run check:contrast` для всех 12 сочетаний.

### Named Rules

**The Signal Only Rule.** Цвет на экране означает состояние. Если элемент цветной, у пользователя должен быть ответ на вопрос, что он означает; декоративного цвета нет.

**The Semantic Text Rule.** Сигнал читается через текстовую роль `*-text`; фон и точка только усиливают его. Цвет никогда не остаётся единственным носителем состояния.

## Typography

**Display Font:** JetBrains Mono через загрузчик шрифтов Next.js, с системным моноширинным запасным
**Body Font:** та же JetBrains Mono
**Label/Mono Font:** отдельной гарнитуры нет

**Character:** моноширинная рабочая типографика даёт плотность и выравнивает цифры в таблицах. Иерархия строится на кегле, насыщенности и разрядке, а не на разных семействах.

### Hierarchy

- **Display:** крупные числовые показатели дашбордов.
- **Headline:** заголовки страниц и секций.
- **Title:** заголовки диалогов и компактных панелей.
- **Body:** основной текст интерфейса, названия карточек и строки навигации.
- **Label:** подписи полей и вспомогательные подписи капсом с разрядкой.
- **Control:** кнопки по умолчанию, капс с разрядкой.
- **Badge:** статусы и метки, капс с разрядкой и более высокой строкой.
- **Dense:** метаданные и второстепенные подписи без капса.

Точные кегли, веса и высоты строк заданы во frontmatter. Числа в таблицах и метриках используют `tabular-nums`.

### Named Rules

**The One Face Rule.** Во всём приложении используется JetBrains Mono. Новую гарнитуру вводить только отдельным решением, а не для декоративного заголовка.

**The Whisper Rule.** Шёпот служит метками, статусам и метаданными. Основной читаемый текст набирается body, а не уменьшается до размера шёпота ради плотности.

## Layout

Десктопное меню занимает 256px и становится постоянным с `lg` при 1024px; основной поток получает такой же левый отступ. На узком экране меню открывается отдельным drawer, а кнопка меню остаётся над контентом.

Шаг отступов задаёт шкала `hair`, `tight`, `field`, `snug`, `input`, `base`, `comfortable`, `roomy`, `section`. Страница использует 16px по бокам на телефоне и 24px на десктопе, диалог 24px с переходом к 32px, карточка 12px, панель 16px. Канбан держит колонки шириной 320px на телефоне и от 224px до 352px на десктопе с зазором 12px, на широком экране 16px.

Интерактивные элементы на телефоне получают минимальную цель 44px. Липкая шапка страницы остаётся на полупрозрачном canvas с тонкой нижней линией и размытием фона.

## Elevation & Depth

Система использует приглушённые тени как уровни, а не как украшение. `shadow-rest` обозначает обычную поверхность, `shadow-lift` появляется при наведении или перетаскивании, `shadow-overlay` принадлежит меню, диалогам, подсказкам и тостам. Временные окна добавляют полупрозрачную тёмную подложку с размытием фона.

### Shadow Vocabulary

- **Rest:** базовая тень карточки и переключателя.
- **Lift:** подъём интерактивной карточки под курсором.
- **Overlay:** отделение временного слоя от содержимого под ним.

Точные значения находятся в `.impeccable/design.json`.

### Named Rules

**The Layer Rule.** Тень соответствует слою или состоянию. Не добавлять декоративные тени поверхности, которая просто лежит на странице.

## Shapes

Прямоугольные поверхности используют `rounded-ui`. Круг остаётся только у аватаров, точек статуса, кнопок воспроизведения и круглых счётчиков. Граница обычно в один пиксель цвета `line`; выбранное и наведённое состояние усиливает её до `line-strong` или `ink-soft`. Пустая колонка канбана использует пунктирную границу.

Иконки набора рисуются Lucide со `strokeWidth={1.7}` и размерами 12, 14, 16, 20 или 24px.

### Named Rules

**The One Radius Rule.** Новый прямоугольный компонент использует `rounded-ui`. Пилюли и мягкие карточки с большим радиусом не вводятся без отдельного решения.

## Components

Примитивы находятся в `src/components/monos/` и повторяют разметку и поведение Monos UI. Полные самодостаточные фрагменты для панели Impeccable находятся в `.impeccable/design.json`.

### Buttons

Кнопка по умолчанию является словом без заливки и обводки. `primary` использует жирные чернила, `secondary` обычный вес и `ink-soft`, `text` отличается более тихим нажатием, `quiet` не переводит текст в капс, `danger` использует `danger-text`. Высоты 28, 32 и 36px являются минимальными; на телефоне кнопка получает 44px. Фокус использует общий тонкий контур.

**The Filled Exception Rule.** Сплошная заливка остаётся у входа и подключения Bitrix24, компактной кнопки воспроизведения и явно выбранных состояний. Она не становится общим видом кнопок действий внутри рабочего интерфейса.

### Icon Buttons

Квадратная кнопка использует тот же радиус и высоты. `outline` получает тонкую границу, `ghost` меняет фон только при наведении. Доступное имя обязательно и живёт в `aria-label`, подсказка его дублирует, но не заменяет.

### Badges and Chips

Badge является словом-статусом капсом с разрядкой; точка появляется только там, где сигнал нужно заметить в мелком кегле. Chip является компактной прямоугольной меткой с фоном `canvas` и линией `line`, а не пилюлей. Тон меняет текст, форма остаётся тихой.

### Cards / Containers

Обычная карточка использует `surface`, линию `line` и `shadow-rest`. Внутренние отступы 12, 16 или 24px. Интерактивная карточка при наведении приподнимается на 2px, усиливает границу и переходит на `shadow-lift`; при reduced motion подъём отключается.

### Inputs / Fields

Поле бывает строкой формы `underline` или отдельным предметом `boxed`. Подпись капсом находится сверху, подсказка или ошибка снизу. `boxed` использует `surface` и `rounded-ui`, фокус усиливает границу до `ink-soft`, ошибка переводит её в `danger`. Высота 28, 32 или 36px, на телефоне 44px.

### Navigation

Строка навигации имеет минимальную высоту 32px и 44px на телефоне. Активный пункт получает `surface`, жирный текст и `aria-current="page"`; остальные используют `ink-soft` и подсвечиваются фоном при наведении. Десктопный сайдбар постоянно виден с 1024px, мобильный открывается отдельной панелью.

### Kanban card (signature)

Карточка задачи использует `surface`, прозрачную границу в покое и `shadow-rest`. При наведении граница становится `line-strong`, тень переходит на `shadow-lift`; завершённая задача получает `surface-2` и приглушённый текст, перетаскивание снижает непрозрачность и слегка поворачивает карточку. Приоритет и теги собраны сверху, название ограничено двумя строками, на широком экране тремя, метаданные и аватар находятся снизу. Цветная точка стадии в заголовке колонки всегда сопровождается названием, а приоритет читается текстом внутри карточки.

### Overlays

Диалог использует `canvas`, `rounded-ui`, линию `line` и `shadow-overlay`. Меню, popover и tooltip используют тот же язык слоёв. Появление диалога и тостов сопровождается коротким подъёмом, оверлей появляется через fade; reduced motion оставляет состояние без большого движения.

## Do's and Don'ts

### Do:

- Do брать цвет из ролей `bg-surface`, `text-ink-soft`, `border-line`, а не из палитры Tailwind.
- Do собирать новый экран из примитивов `src/components/monos/`.
- Do проверять каждую новую поверхность в обеих темах.
- Do держать цель касания не меньше 44px на телефоне.
- Do подписывать состояние текстом рядом с цветом.
- Do использовать `rounded-ui`, шкалу отступов и общий фокус.
- Do сохранять контраст после смены палитры и режима.

### Don't:

- Don't вводить `dark:`-варианты: режим задаёт палитра.
- Don't использовать сырые цвета и shadcn-имена в обычных компонентах.
- Don't возвращать удалённый слой shadcn/ui вместо примитивов набора.
- Don't заливать обычные кнопки действий: заливка допустима только для исключений из раздела Components.
- Don't вводить вторую гарнитуру, новый радиус или декоративную тень без отдельного решения.
- Don't означать состояние одним цветом без подписи или другого текстового сигнала.
