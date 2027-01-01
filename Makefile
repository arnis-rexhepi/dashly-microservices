# Common tasks for the whole repo. Run `make help` to list them.

SHELL := /bin/bash

# dotenv reads one variable from .env, if the file exists. Only the few values the
# messages below need are read this way: including the whole .env would parse it
# as Makefile syntax, which breaks on values with spaces, quotes or $ signs.
dotenv = $(shell test -f .env && sed -n 's/^$(1)=//p' .env | tail -n 1)

# A value from the shell wins, then .env, then the default.
WEB_PORT ?= $(or $(call dotenv,WEB_PORT),3000)
GATEWAY_PORT ?= $(or $(call dotenv,GATEWAY_PORT),8080)
GRAFANA_PORT ?= $(or $(call dotenv,GRAFANA_PORT),3001)
GO_MODULES := packages/contracts packages/go-kit services/auth services/order

.PHONY: help
help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

.env:
	cp .env.example .env

.PHONY: up
up: .env ## Build and start the whole platform
	docker compose up --build -d
	@echo "Web app: http://localhost:$(WEB_PORT)  ·  API docs: http://localhost:$(GATEWAY_PORT)/api/docs  ·  Grafana: http://localhost:$(GRAFANA_PORT)"

.PHONY: infra
infra: .env ## Start only Postgres, Redis, RabbitMQ and the observability tools
	docker compose up -d postgres redis rabbitmq otel-collector jaeger prometheus grafana mailpit

.PHONY: down
down: ## Stop everything (keeps data)
	docker compose down

.PHONY: reset
reset: ## Stop everything and delete local data volumes
	docker compose down -v

.PHONY: logs
logs: ## Follow the logs of every service
	docker compose logs -f --tail=50

.PHONY: install
install: ## Install Node, Go and Python dependencies
	pnpm install
	go work sync
	cd services/delivery && uv sync

.PHONY: lint
lint: ## Lint every service
	pnpm lint
	@for m in $(GO_MODULES); do (cd $$m && go vet ./... && test -z "$$(gofmt -l .)") || exit 1; done
	cd services/delivery && uv run ruff check . && uv run ruff format --check . && uv run mypy

.PHONY: typecheck
typecheck: ## Type-check the TypeScript packages
	pnpm typecheck

.PHONY: test
test: ## Run unit tests of every service
	pnpm test
	@for m in $(GO_MODULES); do (cd $$m && go test -race ./...) || exit 1; done
	cd services/delivery && uv run pytest

.PHONY: build
build: ## Build every service
	pnpm build
	@for m in services/auth services/order; do (cd $$m && go build ./...) || exit 1; done

.PHONY: test-e2e
test-e2e: ## Run the end-to-end order flow against a running stack (make up first)
	E2E_GATEWAY_URL=http://localhost:$(GATEWAY_PORT) pnpm test:e2e

.PHONY: test-chaos
test-chaos: ## Stop the payment service mid-order and check the platform recovers (make up first)
	E2E_CHAOS=1 E2E_GATEWAY_URL=http://localhost:$(GATEWAY_PORT) pnpm test:e2e

.PHONY: format-check
format-check: ## Check formatting of the TypeScript, JSON, YAML and Markdown files
	pnpm format:check

# A fingerprint of the generated files, to see whether regenerating changes them.
# It needs no git, so the check also works in a plain copy of the repo.
contracts_fingerprint = find packages/contracts/src/generated asyncapi.yaml -type f | sort | xargs cat | cksum

.PHONY: contracts-check
contracts-check: ## Check the generated event types still match the schemas
	@before="$$($(contracts_fingerprint))"; \
	pnpm contracts:generate >/dev/null; \
	if [ "$$before" != "$$($(contracts_fingerprint))" ]; then \
		echo "The generated contracts were out of date and have been regenerated. Review and commit them."; \
		exit 1; \
	fi

.PHONY: check
check: format-check contracts-check lint typecheck test build ## What CI runs, except the Docker image builds and the end-to-end test

.PHONY: contracts
contracts: ## Regenerate TypeScript types from the event schemas
	pnpm contracts:generate

.PHONY: k8s-up
k8s-up: ## Create a kind cluster and deploy Dashly to it
	./infra/k8s/scripts/up.sh

.PHONY: k8s-down
k8s-down: ## Delete the kind cluster
	./infra/k8s/scripts/down.sh
