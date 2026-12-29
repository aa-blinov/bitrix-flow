#!/usr/bin/env bash
# Выкатить стек Portainer по webhook: portainer-webhook.sh <стек> <required|optional>.
# URL работает без авторизации, поэтому приходит из секрета в PORTAINER_WEBHOOK, а не аргументом.
set -euo pipefail

stack="$1"
mode="$2"

if [ -z "${PORTAINER_WEBHOOK:-}" ]; then
  if [ "$mode" = "required" ]; then
    echo "::error::Не задан webhook стека ${stack}: опрос у него выключен, стенд не обновится"
    exit 1
  fi
  echo "::warning::Стек ${stack} обновляется опросом Portainer: переключи его на webhook и задай секрет"
  exit 0
fi

if ! curl -fsS --retry 3 --retry-all-errors --max-time 120 --retry-max-time 360 \
    -X POST -o /dev/null "$PORTAINER_WEBHOOK"; then
  echo "::error::Portainer не принял webhook стека ${stack}. Выкати стенд кнопкой Redeploy у стека в Portainer, а не перезапуском прогона"
  exit 1
fi
echo "стек ${stack}: Portainer принял webhook"

sleep "${PORTAINER_WEBHOOK_REPEAT_DELAY_S:-30}"
if ! curl -fsS --max-time 30 -X POST -o /dev/null "$PORTAINER_WEBHOOK"; then
  echo "::warning::Повторный webhook стека ${stack} не принят: если стенд не обновится, нажми Redeploy в Portainer"
fi
