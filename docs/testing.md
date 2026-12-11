# Testing Strategy & Execution Guide

## Test Pyramid

1. **Unit Tests (`backend/tests/unit/`)**:
   - Fast, isolated tests using Jest + Supertest against Express middleware/routes without external network dependencies.
   - Phase 1 covers environment validation (`env.test.ts`), centralized error formatting (`errorHandler.test.ts`), and Zod request validation (`validate.test.ts`).
   - Phase 2 adds JWT/RBAC middleware verification (`authMiddleware.test.ts`) and Redis rate-limit middleware (`rateLimit.test.ts`).
2. **Integration Tests (`backend/tests/integration/`)**:
   - Executed against real local PostgreSQL and Redis instances (via `docker-compose up -d`).
   - Phase 1 covers database connectivity, Redis `PING` connectivity, `/api/v1/health`, and `/api/v1/ready` (`health.test.ts`).
   - Phase 2 adds end-to-end registration, duplicate prevention, login + audit logs, refresh token rotation, token reuse family revocation, expired refresh tokens, logout, and Redis-backed rate limiting (`auth.test.ts`).
3. **Concurrency Tests (`backend/tests/concurrency/`)**: *(Phase 4+)*
   - Parallel request bursts verifying zero overselling and idempotent hold expiration/confirmation.
4. **Frontend & E2E Tests**: *(Phase 7–8)*
   - Vitest component tests + Playwright end-to-end checkout flows.

## Running Backend Tests

```powershell
cd backend
npm.cmd test
```

Targeted suites:
```powershell
npm.cmd run test:unit
npm.cmd run test:integration
```
