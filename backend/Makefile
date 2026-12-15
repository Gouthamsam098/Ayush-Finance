# Anush LMS Backend — developer tasks.
# All configuration comes from .env; nothing here hardcodes secrets.

.PHONY: help deps keys db-up db-down docker-trust run build test vet seed-admin

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN{FS=":.*?## "}{printf "  %-14s %s\n", $$1, $$2}'

deps: ## Download and tidy Go modules
	go mod tidy

keys: ## Generate the RS256 JWT key pair into ./secrets
	go run ./cmd/genkeys

docker-trust: ## Copy host CA bundle for Docker builds (TLS-intercepting networks)
	@mkdir -p docker
	cp /etc/ssl/certs/ca-certificates.crt docker/build-ca-bundle.crt

db-up: docker-trust ## Start Postgres + backend (builds images; run docker-trust if COPY fails)
	docker compose up -d --build

db-down: ## Stop the local PostgreSQL container
	docker compose down

run: ## Run the API server (applies migrations on boot)
	go run ./cmd/server

build: ## Compile all binaries into ./bin
	go build -o bin/ ./...

test: ## Run all tests
	go test ./...

vet: ## Run go vet
	go vet ./...

seed-admin: ## Create/rotate the bootstrap admin (needs ADMIN_* env vars)
	go run ./cmd/seedadmin
