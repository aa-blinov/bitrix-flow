#!/usr/bin/env bash
# Деплой прода на этот хост: workflow CI после зелёных проверок заходит по SSH
# с ключом с forced command и передаёт SHA коммита из main.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p backups
exec 9>/tmp/bitrix-flow-deploy.lock
flock 9

LOG="$PWD/backups/deploy.log"
exec > >(tee -a "$LOG") 2>&1
log() {
  printf '[%s] %s\n' "$(date -Is)" "$*"
}

raw="${SSH_ORIGINAL_COMMAND:-}"
target=""
if [ -n "$raw" ]; then
  case "$raw" in
    deploy\ *) target="${raw#deploy }" ;;
    *)
      echo "Неизвестная команда для deploy-ключа: $raw" >&2
      exit 2
      ;;
  esac
  if [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then
    echo "Ожидается deploy <40 hex SHA>, получено: $target" >&2
    exit 2
  fi
else
  target="${1:-}"
  if [ -n "$target" ] && [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then
    echo "Ожидается 40 hex SHA, получено: $target" >&2
    exit 2
  fi
fi

[ -f .env.local ] || {
  echo "Нет .env.local в $PWD" >&2
  exit 1
}

log "fetch origin main"
git fetch --prune origin main
if [ -n "$target" ]; then
  git cat-file -e "${target}^{commit}" 2>/dev/null || {
    echo "Коммит $target не найден после fetch" >&2
    exit 1
  }
  if ! git merge-base --is-ancestor "$target" origin/main; then
    echo "Коммит $target не входит в origin/main" >&2
    exit 1
  fi
  git reset --hard "$target"
else
  git reset --hard origin/main
fi

sha="$(git rev-parse HEAD)"
log "deploy $sha"
APP_RELEASE="$sha" docker compose --env-file .env.local up -d --build app

status=""
for _ in $(seq 1 48); do
  status="$(docker inspect --format '{{.State.Health.Status}}' bitrix-kanban-app-1 2>/dev/null || true)"
  [ "$status" = healthy ] && break
  sleep 5
done
if [ "$status" != healthy ]; then
  echo "Контейнер не стал healthy: ${status:-нет контейнера}" >&2
  docker compose --env-file .env.local logs --tail=120 app >&2 || true
  exit 1
fi

curl -fsS --max-time 10 \
  --resolve bitrix-flow.duckdns.org:443:127.0.0.1 \
  https://bitrix-flow.duckdns.org/api/health >/dev/null
log "deploy ok $sha"
