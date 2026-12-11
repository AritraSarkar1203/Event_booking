# System Architecture & Engineering Blueprint

## 1. Executive Summary

The **Event Ticket Booking Platform** is a full-stack, production-oriented ticketing system built as a **modular monolith** backend with a **dedicated background worker process**, backed by **PostgreSQL** (authoritative transactional state and inventory) and **Redis + BullMQ** (rate limiting, caching, delayed hold-expiration jobs, and asynchronous notifications).

The core engineering challenge is **preventing ticket overselling under high concurrency** while supporting **10-minute temporary ticket holds** without holding database locks open during user checkout.

---

## 2. Complete Functional Requirements

### 2.1 Authentication & Authorization
- **User Registration & Login**: Email/password registration and login with Argon2/bcrypt password hashing (`bcrypt` or `argon2`).
- **Token Management**: Short-lived JWT Access Tokens (15m) + long-lived Refresh Tokens (7d) with **rotation and reuse detection** stored hashed in PostgreSQL.
- **Logout & Revocation**: Explicit logout revokes the active refresh token family; password/security events invalidate sessions.
- **Role-Based Access Control (RBAC)**: `USER` and `ADMIN` roles enforced via middleware.
- **Abuse Protection**: Redis-backed sliding-window/token-bucket rate limiting on auth and booking endpoints.
- **Audit Logging**: Record security-sensitive actions (registrations, failed logins, role changes, admin mutations).

### 2.2 Event Management & Inventory (Admin + Public Discovery)
- **Admin CRUD**: Create, update, publish/cancel, and soft-delete events (`ADMIN` only).
- **Unique Event Codes**: Enforce unique `eventCode` (slug/code) per event; validate future start dates and non-negative prices.
- **Dynamic Seat Additions**: Admins can add seats to existing events (`totalSeats` and `availableSeats` incremented atomically; guards prevent reducing capacity below already-sold + held seats).
- **Discovery & Search**: Public listing of upcoming published events with full-text/keyword search, filters (`category`, `venue`, `dateFrom`, `dateTo`, `minPrice`, `maxPrice`), sorting (`startTime`, `price`, `createdAt`), and cursor/offset pagination.
- **Availability Display**: Real-time `availableSeats` reflecting committed bookings and active holds.

### 2.3 Temporary Ticket Reservation Engine
- **Hold Creation**: Authenticated user requests `N` tickets for an eligible event (`PUBLISHED`, future date, within per-user/per-order max limit).
- **Configurable Duration**: Default hold duration is `10 minutes` (`HOLD_DURATION_SECONDS=600`), configurable via environment/event config.
- **Atomic Inventory Deduction**: Single conditional SQL/Prisma atomic update decrements `availableSeats` only if `availableSeats >= N`, paired with `TicketHold` creation (`ACTIVE`, `expiresAt`) in the same DB transaction.
- **Dual-Layer Expiration**:
  1. **Primary**: Delayed BullMQ job scheduled after DB commit for `expiresAt`.
  2. **Fallback**: Periodic DB sweeper cron/interval scanning `TicketHold` where `status = 'ACTIVE' AND expiresAt <= NOW()`.
- **Manual Release & Active Retrieval**: Users can inspect their active holds (`expiresAt` from server) and manually release a hold before expiration.
- **Exactly-Once Restoration**: Conditional status transition (`WHERE id = $1 AND status = 'ACTIVE'`) guarantees inventory is restored at most once even if delayed jobs duplicate or race with the sweeper or confirmation.

### 2.4 Booking & Payment Lifecycle
- **Idempotent Checkout**: Client supplies `Idempotency-Key` to convert an `ACTIVE` hold into a `PENDING` `Booking` + gateway `Payment` order.
- **Server-Side Payment Verification**: Frontend status is never trusted; confirmation happens only after cryptographic webhook signature verification or server-to-server gateway verification.
- **Duplicate Webhook Protection**: Unique constraint on `(provider, providerEventId)` and idempotency keys prevent double-processing.
- **Late Payment Safety**: If a payment webhook succeeds *after* a hold has already expired (`EXPIRED`), the booking is **not** silently confirmed; instead, the system transitions the payment to a controlled recovery/auto-refund workflow (`REFUND_REQUIRED` / automated refund + notification + audit log).
- **Cancellations & Refunds**: Confirmed bookings can be cancelled (subject to event cutoff policy), transitioning booking to `CANCELLED`, restoring `availableSeats` atomically, invalidating digital tickets, and triggering a gateway refund.

### 2.5 Digital Tickets, Notifications & Admin Analytics
- **Digital Tickets with QR Codes**: Each confirmed booking generates signed/verifiable ticket codes rendered as QR codes on the frontend.
- **Transactional Outbox & Notifications**: Important domain events (`BOOKING_CONFIRMED`, `BOOKING_CANCELLED`, `PAYMENT_FAILED`, `EVENT_REMINDER`) are written to `OutboxEvent` inside the business transaction, relayed to BullMQ, and delivered via email with exponential backoff retries and deduplication.
- **Admin Dashboard**: Revenue analytics, booking statistics, event occupancy rates, audit log viewer, and BullMQ job health visibility.

---

## 3. Non-Functional Requirements

| Category | Target / Requirement | Mechanism |
|---|---|---|
| **Inventory Consistency** | **0 overselling incidents** under concurrent load | PostgreSQL atomic conditional updates (`availableSeats >= qty`) & ACID transactions |
| **Concurrency** | Handle bursts of 100+ concurrent hold/checkout requests on the final ticket | Short-lived row-level lock during atomic decrement only; zero locks held during 10m checkout |
| **Latency** | P95 < 200ms for event read/search; P95 < 400ms for hold creation | DB indexes on filter columns & `(status, expiresAt)`; connection pooling; optional Redis read cache |
| **Availability & Resilience** | Graceful degradation if Redis is temporarily unavailable | PostgreSQL remains source of truth; DB sweeper recovers expired holds if BullMQ misses jobs |
| **Idempotency** | Safe client retries and duplicate gateway webhooks | `IdempotencyKey` table + unique `providerEventId` on `Payment` |
| **Security** | OWASP API Top 10 alignment | Argon2/bcrypt, JWT + rotating refresh tokens, Zod validation, Helmet, CORS, rate limiting, HMAC webhook verification, Pino PII redaction |
| **Observability** | Traceable requests & background jobs | Structured JSON logs (Pino) with `requestId`, `/health` & `/ready` probes, audit logs |
| **Maintainability** | Strict separation of concerns & TDD | Modular monolith layers, TypeScript strict mode, ESM, unit/integration/concurrency/E2E tests |

---

## 4. System Architecture Diagram

```mermaid
flowchart TB
    Client["React 19 + TypeScript SPA\n(Tailwind v4, TanStack Query, React Router)"]
    GW["External Payment Gateway\n(Stripe / Razorpay Test Mode)"]
    SMTP["Email Provider\n(SMTP / Resend)"]

    subgraph Backend["Backend Modular Monolith (Express + TypeScript)"]
        API["API Server Process\nRoutes -> Controllers -> Services -> Repositories"]
        MW["Middleware\nAuth, RBAC, Zod, Rate Limit, Idempotency, Pino, Error Handler"]
        Worker["Background Worker Process\nBullMQ Consumers + Outbox Relay + Hold Sweeper"]
    end

    subgraph Data["Data & Messaging Tier"]
        PG[("PostgreSQL\nAuthoritative Inventory, ACID Tx,\nHolds, Bookings, Outbox, Audit")]
        Redis[("Redis\nBullMQ Queues, Rate Limits,\nOptional Read Cache")]
    end

    Client -- "HTTPS REST + JWT + Idempotency-Key" --> MW
    MW --> API
    API -- "Prisma / Atomic SQL" --> PG
    API -- "Enqueue Delayed Hold Expiry /\nCheck Rate Limits" --> Redis
    Worker -- "Consume Hold Expiry &\nNotification Jobs" --> Redis
    Worker -- "Sweeper & Outbox Poll /\nTransactional State Updates" --> PG
    API -- "Create Payment Order /\nVerify Payment" --> GW
    GW -- "Signed Webhooks" --> MW
    Worker -- "Send Emails / Reminders" --> SMTP
```

---

## 5. Temporary Ticket Reservation Workflow

### 5.1 Core Invariant
No database transaction or `SELECT ... FOR UPDATE` lock is ever kept open across the 10-minute checkout window. Inventory is **reserved immediately** via an atomic counter update and released by an **idempotent state transition**.

### 5.2 Sequence Flow

```mermaid
sequenceDiagram
    actor U as User
    participant API as Express API (HoldService)
    participant DB as PostgreSQL
    participant Q as Redis / BullMQ
    participant W as Worker (Expiry + Sweeper)

    U->>API: POST /api/v1/holds { eventId, quantity }
    API->>API: Auth + Zod validate + check max per-order
    API->>DB: BEGIN TRANSACTION
    API->>DB: UPDATE events SET available_seats = available_seats - qty<br/>WHERE id = :eventId AND status = 'PUBLISHED'<br/>AND start_time > NOW() AND available_seats >= qty
    alt rowCount == 0
        DB-->>API: ROLLBACK (Insufficient seats or ineligible)
        API-->>U: 409 Conflict (INSUFFICIENT_INVENTORY)
    else rowCount == 1
        API->>DB: INSERT INTO ticket_holds (status='ACTIVE', expires_at=NOW()+10m)
        API->>DB: COMMIT
        API->>Q: Add delayed job "expire-hold" (delay=10m, jobId="hold:"+id)
        API-->>U: 201 Created { holdId, expiresAt, quantity }
    end

    alt User completes payment in time
        U->>API: Checkout & Payment Confirmed
        API->>DB: BEGIN TRANSACTION
        API->>DB: UPDATE ticket_holds SET status='CONFIRMED'<br/>WHERE id=:holdId AND status='ACTIVE' AND expires_at > NOW()
        API->>DB: INSERT booking + tickets + outbox_event -> COMMIT
    else Hold expires (Job fires OR Sweeper catches)
        W->>DB: BEGIN TRANSACTION
        W->>DB: UPDATE ticket_holds SET status='EXPIRED'<br/>WHERE id=:holdId AND status='ACTIVE' AND expires_at <= NOW()
        alt rowCount == 1
            W->>DB: UPDATE events SET available_seats = available_seats + qty WHERE id=:eventId
            W->>DB: COMMIT (Inventory restored exactly once)
        else rowCount == 0
            W->>DB: ROLLBACK (Already confirmed, released, or expired)
        end
    end
```

### 5.3 Concurrency & Failure Edge-Case Matrix

| Scenario | Outcome | Guarantee Mechanism |
|---|---|---|
| Two users race for last 1 ticket | First atomic `UPDATE` gets `rowCount=1`; second gets `rowCount=0` (`409`) | PostgreSQL row lock on `events` row during single `UPDATE` |
| Confirmation & Expiration job run simultaneously | Whichever executes `UPDATE ticket_holds ... WHERE status='ACTIVE'` first wins; loser sees `rowCount=0` and rolls back | Conditional status transition inside `READ COMMITTED` / `REPEATABLE READ` tx |
| Duplicate BullMQ expiration jobs | Second job sees `status != 'ACTIVE'` (`rowCount=0`), exits as no-op | Idempotent conditional transition + deterministic `jobId` |
| Redis unavailable during hold creation | DB hold still commits; BullMQ enqueue failure is logged; **DB Sweeper** expires the hold on schedule | Periodic DB sweeper every 30s (`status='ACTIVE' AND expires_at <= NOW()`) |
| Worker crashes mid-expiration | DB transaction rolls back automatically; BullMQ retries or DB Sweeper cleans up | ACID transaction rollback |

---

## 6. Authentication & Authorization Flow

```mermaid
sequenceDiagram
    actor C as Client
    participant Auth as AuthService
    participant DB as PostgreSQL
    participant R as Redis

    C->>Auth: POST /auth/login (email, password)
    Auth->>R: Check rate limit (IP + email)
    Auth->>DB: Fetch user by email, verify Argon2/bcrypt hash
    Auth->>DB: Store SHA-256 hash of RefreshToken (familyId, expiresAt)
    Auth-->>C: 200 OK { accessToken (15m JWT), refreshToken (HttpOnly cookie / body) }

    C->>Auth: POST /auth/refresh
    Auth->>DB: Lookup hashed refreshToken
    alt Token already rotated / revoked (Reuse detected!)
        Auth->>DB: Revoke entire token familyId + write AuditLog
        Auth-->>C: 401 Unauthorized (TOKEN_REUSE_DETECTED)
    else Valid active token
        Auth->>DB: Mark old token revoked, issue new token in same family
        Auth-->>C: 200 OK { new accessToken, new refreshToken }
    end
```

- **Access Token**: Stateless JWT signed with `JWT_ACCESS_SECRET`, payload `{ sub: userId, role: 'USER' | 'ADMIN', type: 'access' }`, TTL `15m`.
- **Refresh Token**: Cryptographically random opaque token (or signed JWT with `jti`), stored as SHA-256 hash in `RefreshToken` table so DB leaks cannot mint sessions, TTL `7d`.
- **RBAC Middleware**: `requireAuth` verifies access token; `requireRole('ADMIN')` checks `req.user.role`.

---

## 7. Payment Lifecycle

```mermaid
stateDiagram-v2
    [*] --> HoldActive: POST /holds (Seats locked in DB)
    HoldActive --> HoldExpired: 10m Elapsed / Manual Release
    HoldActive --> BookingPending: POST /bookings/checkout (Idempotent)
    BookingPending --> PaymentInitiated: Gateway Order Created
    PaymentInitiated --> Confirmed: Webhook / Verify Success AND Hold Still Valid
    PaymentInitiated --> PaymentFailed: Gateway Failed -> Hold stays active if time remains, else expires
    PaymentInitiated --> LatePaymentRecovery: Gateway Succeeded AFTER Hold Expired -> Auto-Refund Triggered
    Confirmed --> Cancelled: User/Admin Cancel -> Atomic Seat Restore + Refund
```

1. **Checkout Initialization**: Client sends `holdId` + `Idempotency-Key`. Service validates hold belongs to `userId`, is `ACTIVE`, and `expiresAt > NOW()`. Creates `Booking` (`PENDING`) and `Payment` (`PENDING`) + calls Payment Gateway to create an order/PaymentIntent.
2. **Webhook / Verification**:
   - Gateway webhook hits `POST /api/v1/payments/webhooks/:provider` with raw body preserved for HMAC-SHA256 signature verification.
   - `providerEventId` is checked/inserted uniquely to prevent duplicate processing.
   - Inside a DB transaction:
     - Re-verify hold is `ACTIVE` (or `PENDING` checkout) and not `EXPIRED`.
     - If **valid**: transition `TicketHold -> CONFIRMED`, `Booking -> CONFIRMED`, `Payment -> SUCCEEDED`, generate `Ticket` records (with unique QR payload), and insert `OutboxEvent` (`BOOKING_CONFIRMED`).
     - If **hold already `EXPIRED`**: do **not** oversell or confirm! Transition `Payment -> REFUND_REQUIRED`, `Booking -> FAILED`, insert `OutboxEvent` (`PAYMENT_LATE_REFUND`) and `AuditLog` so the worker initiates an automatic refund and emails the user.
3. **Cancellation & Refund**: User cancels a `CONFIRMED` booking before event cutoff -> transaction marks `Booking -> CANCELLED`, `Ticket -> CANCELLED`, atomically increments `Event.availableSeats += quantity`, marks `Payment -> REFUND_PENDING`, and enqueues gateway refund + notification via `OutboxEvent`.

---

## 8. Folder Structures

### 8.1 Backend (`backend/`)
```text
backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── src/
│   ├── config/              # Env validation (Zod), DB, Redis, logger (Pino)
│   ├── common/              # AppError, asyncHandler, pagination, types, constants
│   ├── middleware/          # auth, rbac, validate (Zod), rateLimit, idempotency, errorHandler, requestLogger
│   ├── modules/
│   │   ├── health/          # /health, /ready routes & checks
│   │   ├── auth/            # routes, controller, service, repository, schema
│   │   ├── events/          # routes, controller, service, repository, schema
│   │   ├── holds/           # routes, controller, service, repository, schema
│   │   ├── bookings/        # routes, controller, service, repository, schema
│   │   ├── payments/        # routes, controller, service, repository, webhook handler, gateway adapter
│   │   ├── notifications/   # email templates, notification service & repository
│   │   ├── audit/           # audit log service & repository
│   │   └── admin/           # analytics, booking stats, job monitoring
│   ├── infrastructure/
│   │   ├── queue/           # BullMQ connection, queue definitions (holdExpiry, notifications, refunds)
│   │   ├── payment/         # PaymentGateway interface + Stripe/Razorpay/Mock adapters
│   │   └── mail/            # Mailer interface + SMTP/Resend adapter
│   ├── workers/
│   │   ├── index.ts         # Standalone worker entrypoint (BullMQ workers + outbox relay + hold sweeper)
│   │   ├── holdExpiry.worker.ts
│   │   ├── holdSweeper.job.ts
│   │   ├── notification.worker.ts
│   │   └── outboxRelay.job.ts
│   ├── app.ts               # Express app wiring (no listen)
│   └── server.ts            # HTTP server startup & graceful shutdown
├── tests/
│   ├── unit/
│   ├── integration/
│   └── concurrency/
├── Dockerfile
├── Dockerfile.worker
├── package.json
└── tsconfig.json
```

### 8.2 Frontend (`frontend/`)
```text
frontend/
├── src/
│   ├── api/                 # Axios client with interceptors (JWT refresh) + typed API modules
│   ├── components/
│   │   ├── ui/              # Reusable primitives (Button, Card, Input, Badge, Modal, CountdownTimer)
│   │   ├── layout/          # Navbar, Footer, ProtectedRoute, AdminRoute
│   │   └── events/          # EventCard, EventFilters, SeatSelector
│   ├── features/
│   │   ├── auth/            # Login, Register, AuthContext / token state
│   │   ├── events/          # Discovery, EventDetails
│   │   ├── booking/         # HoldSummary, Checkout, PaymentStatus, BookingConfirmation, QR Ticket
│   │   └── admin/           # Dashboard, AnalyticsCharts, EventForm, AuditLogs
│   ├── hooks/               # useCountdown (synced to server expiresAt), useDebounce
│   ├── pages/               # Route-level page components
│   ├── routes/              # React Router v7/v6 router config
│   ├── schemas/             # Zod schemas shared with React Hook Form
│   ├── types/               # API DTO types
│   ├── App.tsx
│   └── main.tsx
├── tests/                   # Vitest unit/component + Playwright E2E
├── Dockerfile
├── package.json
└── tsconfig.json
```

---

## 9. Technology Justification

| Technology | Role | Justification |
|---|---|---|
| **Node.js + TypeScript + Express** | Backend API & Workers | Mature ecosystem, shared TypeScript types with frontend, clean middleware pipeline, low-overhead modular monolith |
| **PostgreSQL + Prisma ORM** | Primary Database | Strong ACID guarantees, row-level locking, conditional atomic updates, decimal precision for currency, typed schema & migrations |
| **Redis + BullMQ** | Queues & Rate Limiting | Reliable delayed jobs (`holdExpiry`), retries with exponential backoff, distributed rate limiting |
| **Zod** | Validation | Single source of truth for env config, API payloads, and frontend forms |
| **Pino** | Structured Logging | High-throughput JSON logging with automatic secret redaction and correlation IDs |
| **React + TS + Tailwind v4** | Frontend UI | Fast component development, responsive utility styling, strict type safety |
| **TanStack Query + Axios** | Server State & HTTP | Caching, background inventory refetching, optimistic UI where safe, automatic token refresh interceptors |
| **Jest/Supertest + Vitest + Playwright** | Testing Stack | Full pyramid: backend unit/integration/concurrency tests, frontend component tests, and browser E2E tests |

---

## 10. Development Milestones

| Phase | Milestone | Key Exit Criteria |
|---|---|---|
| **Phase 0** | Architecture & Planning | Approved blueprint, ERD, Prisma draft, API spec |
| **Phase 1** | Backend Infrastructure | Express + TS + Prisma + Redis + Pino + Docker Compose + `/health` & `/ready` tests passing |
| **Phase 2** | Authentication & Security | Register/login/refresh rotation/logout, RBAC, rate limits, audit logs, tests passing |
| **Phase 3** | Event Management & Inventory | Admin CRUD, seat additions, search/filter/pagination/sort, tests passing |
| **Phase 4** | Temporary Ticket Reservation | Atomic holds, BullMQ expiry + DB sweeper, manual release, concurrency report (0 oversells) |
| **Phase 5** | Booking & Payment | Idempotent checkout, gateway order, signed webhooks, late-payment recovery, refunds |
| **Phase 6** | Background Jobs & Notifications | Outbox pattern, BullMQ notification worker, emails, reminders, retries & DLQ handling |
| **Phase 7** | Frontend Development | Full React SPA: auth, discovery, server-synced countdown checkout, QR tickets, admin dashboard |
| **Phase 8** | Advanced Testing & Optimization | Load tests, concurrency benchmarks, security checks, Playwright E2E suite |
| **Phase 9** | Production Deployment | Prod Dockerfiles, separate worker, CI/CD, managed PG/Redis, live smoke tests |
