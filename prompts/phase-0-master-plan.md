# AI Prompt & Decision Log — Phase 0 (Architecture & Planning)

## Phase 0 Prompt Summary

- **Objective**: Act as a senior software architect and produce the complete architectural blueprint before writing implementation code.
- **Key Focus**:
  - Zero-overselling inventory consistency using PostgreSQL as the authoritative source of truth.
  - 10-minute temporary ticket holds without holding DB locks open during checkout.
  - Dual-layer expiration (BullMQ delayed jobs + periodic DB sweeper) with idempotent inventory restoration.
  - Modular monolith backend architecture + dedicated worker process.
  - Full relational schema (`User`, `RefreshToken`, `Event`, `TicketHold`, `Booking`, `Ticket`, `Payment`, `IdempotencyKey`, `Notification`, `AuditLog`, `OutboxEvent`).

## Architectural Tradeoffs & Open Questions for Confirmation Before Phase 1

1. **Seat Inventory Model**:
   - Blueprint uses **capacity-based general admission counters** (`totalSeats` / `availableSeats` on `Event`, generating individual QR `Ticket` rows upon confirmation).
   - Alternative: **numbered/assigned seat map** (`Seat` table with row/column status). Can be confirmed before Phase 3/4.
2. **Payment Gateway Sandbox (Phase 5)**:
   - Blueprint uses a `PaymentGateway` adapter interface supporting **Stripe Test Mode** or **Razorpay Test Mode** (default currency currently drafted as `INR`, easily configurable to `USD`).
3. **Email Provider (Phase 6)**:
   - Blueprint uses a `Mailer` interface supporting **Mailpit/SMTP** in local Docker and **Resend / SMTP** in production.
4. **Refresh Token Transport (Phase 2)**:
   - Blueprint supports `HttpOnly; Secure; SameSite` cookie (recommended for browser SPA) or JSON response body for API clients/tests.
