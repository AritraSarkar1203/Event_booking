# REST API Specification (`/api/v1`)

## 1. Conventions

- **Base URL**: `/api/v1`
- **Content-Type**: `application/json` (except webhook signature verification, which reads raw request body bytes before JSON parsing).
- **Authentication**: `Authorization: Bearer <accessToken>`
- **Idempotency**: Mutating booking/payment endpoints require `Idempotency-Key: <uuid>` header.
- **Standard Success Envelope**:
  ```json
  {
    "success": true,
    "data": { },
    "meta": { "page": 1, "limit": 20, "total": 100, "totalPages": 5 }
  }
  ```
- **Standard Error Envelope**:
  ```json
  {
    "success": false,
    "error": {
      "code": "INSUFFICIENT_INVENTORY",
      "message": "Only 2 seats remaining for this event.",
      "details": [],
      "requestId": "req_01J..."
    }
  }
  ```

---

## 2. Health & Readiness

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Liveness probe (`200 OK`, uptime, service version) |
| `GET` | `/api/v1/ready` | Public | Readiness probe verifying PostgreSQL (`SELECT 1`) and Redis (`PING`); returns `503` if degraded |

---

## 3. Authentication & Profile (`/auth`)

| Method | Endpoint | Auth | Rate Limit | Description |
|---|---|---|---|---|
| `POST` | `/auth/register` | Public | Strict | Register user (`name`, `email`, `password`). Returns user + tokens. |
| `POST` | `/auth/login` | Public | Strict | Authenticate credentials. Returns `accessToken` + sets/returns `refreshToken`. |
| `POST` | `/auth/refresh` | Public (Refresh Token) | Standard | Rotate refresh token; revokes family on reuse detection. |
| `POST` | `/auth/logout` | Auth | Standard | Revoke current refresh token family. |
| `GET` | `/auth/me` | Auth | Standard | Return authenticated user profile. |

---

## 4. Events & Inventory (`/events`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/events` | Public | List upcoming published events. Query params: `search`, `category`, `venue`, `city`, `dateFrom`, `dateTo`, `minPrice`, `maxPrice`, `sortBy` (`startTime\|price\|createdAt`), `sortOrder` (`asc\|desc`), `page`, `limit`. |
| `GET` | `/events/:id` | Public | Get event details including live `availableSeats` and `totalSeats`. |
| `POST` | `/events` | `ADMIN` | Create event (`eventCode`, `title`, `description`, `category`, `venue`, `startTime`, `price`, `totalSeats`, `status`). |
| `PATCH` | `/events/:id` | `ADMIN` | Update event metadata, status, or price (cannot reduce capacity below sold+held seats). |
| `DELETE` | `/events/:id` | `ADMIN` | Soft-delete/cancel event (prevented or triggers refund workflow if active bookings exist). |
| `POST` | `/events/:id/seats` | `ADMIN` | Atomically add seats (`additionalSeats > 0`), incrementing both `totalSeats` and `availableSeats`. |

---

## 5. Temporary Ticket Holds (`/holds`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/holds` | Auth | Request temporary hold (`{ eventId, quantity }`). Atomically reserves inventory and schedules BullMQ expiry. Returns `201 { id, eventId, quantity, status, expiresAt }`. |
| `GET` | `/holds/active` | Auth | List current user's `ACTIVE` unexpired holds with server `expiresAt`. |
| `GET` | `/holds/:id` | Auth | Get specific hold details (owner or `ADMIN`). |
| `DELETE` | `/holds/:id` | Auth | Manually release an `ACTIVE` hold; atomically restores `availableSeats`. |

---

## 6. Bookings & Digital Tickets (`/bookings`)

| Method | Endpoint | Auth | Headers | Description |
|---|---|---|---|---|
| `POST` | `/bookings/checkout` | Auth | `Idempotency-Key` | Initialize checkout from an `ACTIVE` hold (`{ holdId }`). Creates `PENDING` booking + gateway payment order. |
| `GET` | `/bookings` | Auth | — | List authenticated user's booking history (paginated). |
| `GET` | `/bookings/:id` | Auth | — | Get booking details, payment status, and tickets. |
| `POST` | `/bookings/:id/cancel` | Auth | `Idempotency-Key` | Cancel a `CONFIRMED` booking, restore seats atomically, invalidate tickets, and initiate refund. |
| `GET` | `/bookings/:id/tickets` | Auth | — | Return digital tickets (`ticketCode`, signed QR payload, status). |

---

## 7. Payments & Webhooks (`/payments`)

| Method | Endpoint | Auth | Headers | Description |
|---|---|---|---|---|
| `POST` | `/payments/orders` | Auth | `Idempotency-Key` | Create/retrieve payment order for a `PENDING` booking if retrying payment within hold window. |
| `POST` | `/payments/verify` | Auth | `Idempotency-Key` | Server-side verification call against payment gateway (`{ bookingId, providerOrderId, providerPaymentId, signature }`). Never trusts client flag alone. |
| `POST` | `/payments/webhooks/:provider` | Gateway Signature | Provider signature header | Verifies cryptographic webhook signature on raw body, deduplicates `providerEventId`, confirms booking or triggers late-payment refund recovery. |
| `POST` | `/payments/:id/refund` | `ADMIN` | `Idempotency-Key` | Admin-triggered refund for eligible payments. |

---

## 8. Admin Analytics & Operations (`/admin`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/admin/analytics/revenue` | `ADMIN` | Gross revenue, refunded amount, net revenue by event/date range. |
| `GET` | `/admin/analytics/bookings` | `ADMIN` | Booking counts by status, conversion rate (holds -> confirmed), occupancy rates. |
| `GET` | `/admin/audit-logs` | `ADMIN` | Paginated filterable audit logs (`actorId`, `action`, `entityType`, `dateFrom`, `dateTo`). |
| `GET` | `/admin/jobs` | `ADMIN` | BullMQ queue depths (waiting, active, delayed, failed) and outbox pending counts. |
