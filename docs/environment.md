# Environment Configuration

All configuration is loaded via `dotenv` and validated at startup using Zod (`backend/src/config/env.ts`). Missing or malformed variables fail fast before the HTTP server binds.

## Required & Optional Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | No | `development` | `development \| test \| production` |
| `PORT` | No | `4000` | HTTP server port |
| `LOG_LEVEL` | No | `info` | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`) |
| `CORS_ORIGIN` | No | `http://localhost:5173` | Allowed frontend origin (comma-separated for multiple origins) |
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection string (`postgresql://...`) |
| `REDIS_URL` | **Yes** | — | Redis connection string (`redis://...`) |
| `JWT_ACCESS_SECRET` | **Yes** | — | Signing secret for short-lived JWT access tokens (min 16 chars) |
| `JWT_REFRESH_SECRET` | **Yes** | — | Signing secret for refresh tokens (min 16 chars) |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Access token lifetime |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Refresh token lifetime |
| `HOLD_DURATION_SECONDS` | No | `600` | Temporary ticket hold TTL in seconds (default 10 minutes) |
| `HOLD_SWEEPER_INTERVAL_MS` | No | `30000` | Fallback DB expired-hold sweeper interval |
| `MAX_TICKETS_PER_HOLD` | No | `10` | Maximum tickets allowed per hold request |

## Setup

1. Copy `.env.example` to `backend/.env`:
   ```powershell
   Copy-Item .env.example backend\.env
   ```
2. Start local PostgreSQL & Redis via Docker Compose:
   ```powershell
   docker-compose up -d
   ```
