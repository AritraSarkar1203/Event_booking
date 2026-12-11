# AI Prompt & Decision Log — Phase 1 (Backend Infrastructure)

## Phase 1 Prompt Summary

- **Objective**: Initialize Node.js + TypeScript + Express modular backend infrastructure with PostgreSQL (Prisma), Redis (`ioredis`), Zod environment & request validation, Pino structured logging, centralized error handling, `/health` & `/ready` endpoints, graceful shutdown, and Docker Compose.
- **Methodology**: Strict TDD (RED -> GREEN -> REFACTOR) with ESM (`"type": "module"`, `"module": "NodeNext"`).

## Key Engineering Decisions

1. **ESM Configuration (`NodeNext`)**:
   - Backend uses native ES modules (`"type": "module"` in `package.json`) with `.js` relative import specifiers and `jest.config.mjs` + `ts-jest` ESM preset.
2. **Unified Redis Client (`ioredis`)**:
   - Chose `ioredis` so the same Redis connection library powers readiness checks, Phase 2 rate limiting, and Phase 4/6 BullMQ queues.
3. **Dependency-Injected Readiness Checks**:
   - `createApp(deps)` accepts optional `checkDatabase` and `checkRedis` callbacks so integration tests can verify both healthy `200` and degraded `503` readiness states deterministically.
4. **Prisma v6**:
   - Pinned `prisma` / `@prisma/client` `^6.5.0` for stable PostgreSQL datasource & migration behavior.
