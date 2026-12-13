# Docker build trust

If `go mod download` or `apk` fail inside `docker compose build` with  
`x509: certificate signed by unknown authority`, your network re-signs TLS.

From `backend/` run once (or before each build if your CA bundle changes):

```bash
make docker-trust
```

That copies your machine’s `/etc/ssl/certs/ca-certificates.crt` to  
`build-ca-bundle.crt` (gitignored). The Dockerfile installs it in both build
and runtime stages.

On CI, add the same `cp` step before `docker build` if the runner sits behind
the same intercept; public runners can use their default system bundle.