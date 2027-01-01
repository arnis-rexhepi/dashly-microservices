#!/usr/bin/env bash
# Starts Dashly inside a GitHub Codespace.
#
# In a Codespace every port gets its own public https address, so the browser
# must be told where the gateway's live-updates socket is, and the gateway must
# accept requests from the web app's address. The settings go into .env, which
# Docker Compose reads; real API keys are never needed: without them payments
# use the built-in test provider and emails land in Mailpit.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${CODESPACE_NAME:-}" ]]; then
  echo "Not running in a GitHub Codespace; use 'make up' instead." >&2
  exit 1
fi

domain="${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
address() { echo "https://${CODESPACE_NAME}-$1.${domain}"; }
web_url="$(address 3000)"
gateway_url="$(address 8080)"

[[ -f .env ]] || cp .env.example .env

# Replaces a setting in .env, or adds it when it is missing.
set_env() {
  local key="$1" value="$2"
  if grep -q "^${key}=" .env; then
    sed -i "s|^${key}=.*|${key}=${value}|" .env
  else
    echo "${key}=${value}" >> .env
  fi
}
set_env WEB_PORT 3000
set_env GATEWAY_PORT 8080
set_env GRAFANA_PORT 3001
set_env PUBLIC_WEB_URL "$web_url"
set_env NEXT_PUBLIC_WS_URL "${gateway_url/https:/wss:}/api/ws"
set_env API_DOCS_URL "${gateway_url}/api/docs"
set_env GRAFANA_URL "$(address 3001)"

echo "Building and starting Dashly. The first start takes several minutes."
docker compose up -d --build --wait --wait-timeout 900

# The web app and the gateway must be public so visitors need no GitHub
# account. Grafana and the other tools stay private to the Codespace's owner.
# Ports are only known to Codespaces once forwarded, so this retries briefly.
for _ in 1 2 3 4 5 6; do
  if gh codespace ports visibility 3000:public 8080:public -c "$CODESPACE_NAME" >/dev/null 2>&1; then
    public=yes
    break
  fi
  sleep 10
done

echo
echo "Dashly is running: ${web_url}"
if [[ "${public:-}" != yes ]]; then
  echo "Make it public in the Ports tab: right-click ports 3000 and 8080,"
  echo "then choose Port Visibility > Public."
fi
