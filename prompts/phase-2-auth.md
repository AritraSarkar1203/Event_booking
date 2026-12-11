# AI Prompt & Decision Log — Phase 2 (Authentication & Security)

## Phase 2 Prompt Summary

- **Objective**: Implement user registration, login, password hashing, JWT access tokens, refresh token rotation with reuse detection, logout/revocation, authentication & RBAC middleware, Zod validation, Redis-backed rate limiting, and audit logging, plus a student-friendly line-by-line code walkthrough.
- **Methodology**: Strict TDD (RED -> GREEN -> REFACTOR).

## Key Engineering Decisions

1. **Password Hashing (`bcryptjs`) & JWT (`jsonwebtoken`)**:
   - Chose pure-JS `bcryptjs` (`BCRYPT_SALT_ROUNDS = 10`) to avoid native build-tool issues across Windows and Alpine Docker while preserving standard bcrypt hashing.
2. **Opaque Hashed Refresh Tokens + Family Rotation**:
   - Refresh tokens are 48-byte `crypto.randomBytes` strings stored as SHA-256 digests (`tokenHash`) in `RefreshToken` with a shared `familyId`.
   - Rotation uses an atomic `prisma.$transaction` conditional update (`revokedAt: null`), preventing concurrent-refresh races and revoking the entire `familyId` if reuse is detected.
3. **Atomic Redis Lua Rate Limiter (`ioredis`)**:
   - Implemented an atomic `INCR` + `EXPIRE` + `TTL` Lua script in `rateLimit.ts`, returning standard `X-RateLimit-*` and `Retry-After` headers and failing open if Redis is temporarily unavailable.
4. **Audit Logging (`AuditService`)**:
   - Security events (`USER_REGISTERED`, `USER_LOGIN_SUCCESS`, `USER_LOGIN_FAILED`, `TOKEN_REFRESHED`, `REFRESH_TOKEN_REUSE_DETECTED`, `USER_LOGOUT`) persist to `audit_logs`.
