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
  line-control: 'var(--ui-line-control)'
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
  scrim: 'var(--ui-scrim)'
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
    backgroundColor: '{colors.ink}'
    textColor: '{colors.canvas}'
    rounded: '{rounded.ui}'
    padding: '0 16px'
    height: '32px'
  button-secondary:
    textColor: '{colors.ink}'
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
    backgroundColor: '{colors.danger-text}'
    textColor: '{colors.canvas}'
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

<!-- impeccable:design-map -->

Name: BitrixFlow
Colors: primary: accent var(--ui-accent); secondary: danger var(--ui-danger); neutral: canvas var(--ui-bg); primary: accent-text var(--ui-accent-text); secondary: warning var(--ui-warning) (+16 more in the sidecar)
Fonts: var(--ui-font) (display, headline, title, body, label, control, badge, dense)
Spacing: hair 2px, tight 4px, field 6px, snug 8px, input 10px, base 12px, comfortable 16px, roomy 24px, section 32px
Radius: ui 6px, full calc(infinity * 1px)
North Star: "Диспетчерский пульт"
Rules:

- The Signal Only Rule. Цвет на экране означает состояние.
- The Semantic Text Rule. Сигнал читается через текстовую роль `*-text`; фон и точка только усиливают его.
- The One Face Rule. Интерфейс — IBM Plex Sans, код и цифры — JetBrains Mono.
- The Whisper Rule. Шёпот служит меткам, статусам и метаданными.
- The Layer Rule. Тень соответствует слою или состоянию.
- The One Radius Rule. Новый прямоугольный компонент использует `rounded-ui`.
- (+1 more)
  Elevation:
- Rest: базовая тень карточки и переключателя.
- (+2 more)
  Don't:
- Don't вводить `dark:`-варианты: режим задаёт палитра.
- Don't использовать сырые цвета и shadcn-имена в обычных компонентах.
- Don't возвращать удалённый слой shadcn/ui вместо примитивов набора.
- Don't смешивать варианты Button: заливка у `primary` и `danger`, рамка у `secondary`, плита у `text` и `quiet`.
- Don't вводить вторую гарнитуру, новый радиус или декоративную тень без отдельного решения.
- Don't означать состояние одним цветом без подписи или другого текстового сигнала.
  Map: src/app/globals.css
  Map: node_modules/@monos/ui/src/styles/index.css
  Map: src/components/monos/
  Map: docs/monos-ui-porting.md
  Map: .impeccable/design.json
  Full: .impeccable/design-full.md (read a section when you need its detail)
