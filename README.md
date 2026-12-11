# Event Ticket Booking Platform

A production-oriented, full-stack Event Ticket Booking System built with strict **PostgreSQL inventory consistency**, **10-minute temporary ticket holds** (BullMQ delayed expiration + periodic DB sweeper), **idempotent payment processing**, **transactional outbox notifications**, and a **React + TypeScript** frontend.

## Documentation

- [System Architecture & Blueprint](docs/architecture.md)
- [Database Schema & ER Diagram](docs/database-schema.md)
- [REST API Specification](docs/api-specification.md)
- [Environment Configuration](docs/environment.md)
- [Testing Strategy & Execution](docs/testing.md)
- [AI Prompt Log — Phase 0](prompts/phase-0-master-plan.md)
- [AI Prompt Log — Phase 1](prompts/phase-1-backend-infra.md)
- [AI Prompt Log — Phase 2](prompts/phase-2-auth.md)

## Tech Stack

- **Frontend**: React, TypeScript, Tailwind CSS v4, React Router, TanStack Query, Axios, React Hook Form, Zod
- **Backend**: Node.js, TypeScript, Express.js (Modular Monolith + Worker Process), PostgreSQL, Prisma ORM, Redis, BullMQ, JWT, Zod, Pino
- **Testing**: Jest, Supertest, Vitest, Playwright, Integration & Concurrency Tests
- **Infrastructure**: Docker, Docker Compose, GitHub Actions, Render/Railway, Vercel

## Development Phases

- [x] **Phase 0**: Architecture & Planning (Blueprint, ERD, Prisma Schema Draft, API Spec)
- [x] **Phase 1**: Backend Infrastructure & Docker Compose
- [x] **Phase 2**: Authentication, RBAC & Audit Logging
- [ ] **Phase 3**: Event Management & Inventory
- [ ] **Phase 4**: Temporary Ticket Reservation Engine & Concurrency Verification
- [ ] **Phase 5**: Booking & Payment Lifecycle
- [ ] **Phase 6**: Background Jobs, Transactional Outbox & Notifications
- [ ] **Phase 7**: Frontend Application
- [ ] **Phase 8**: Advanced Testing & Optimization
- [ ] **Phase 9**: Production Deployment & Smoke Verification

## Quick Start (Backend Infrastructure)

```powershell
# 1. Start PostgreSQL & Redis
docker-compose up -d

# 2. Configure backend environment
Copy-Item .env.example backend\.env

# 3. Install dependencies, generate Prisma client, and run migrations
cd backend
npm.cmd install
npx.cmd prisma generate
npx.cmd prisma migrate dev

# 4. Run dev server
npm.cmd run dev
```

## Environment Configuration

See [docs/environment.md](docs/environment.md) and [.env.example](.env.example).

## Testing

See [docs/testing.md](docs/testing.md). Run all backend tests:
```powershell
cd backend
npm.cmd test
```

## Deployment

*(Docker production setup and CI/CD instructions will be finalized in Phase 9.)*

## My AI Usage

- **Phase 0**: Used AI coding assistant to synthesize the system architecture blueprint, concurrency model for temporary ticket holds, relational ERD, Prisma schema draft, and REST API specification.
- **Phase 1**: Used AI coding assistant following TDD (RED -> GREEN -> REFACTOR) to scaffold the ESM TypeScript Express backend, Zod environment validation, Prisma schema, Redis (`ioredis`) client, Pino structured logger, centralized error handling, health/readiness endpoints, graceful shutdown, and Docker Compose setup.
- **Phase 2**: Used AI coding assistant following TDD to build JWT access tokens (`jsonwebtoken`), bcrypt password hashing (`bcryptjs`), opaque SHA-256-hashed refresh token rotation with reuse-detection family revocation, `authenticate`/`authorize` RBAC middleware, Redis Lua-script rate limiting (`429`), and PostgreSQL `AuditLog` tracking.
