# Database Schema & Entity-Relationship Blueprint

## 1. Design Principles

- **PostgreSQL as Authoritative Inventory**: `Event.availableSeats` is updated atomically inside ACID transactions (`UPDATE ... WHERE available_seats >= qty`).
- **Decimal Monetary Fields**: All prices, totals, and fees use `Decimal @db.Decimal(12, 2)` (never floating-point `Float`).
- **Explicit Enum Statuses**: Finite state machines enforced via PostgreSQL enums (`Role`, `EventStatus`, `HoldStatus`, `BookingStatus`, `PaymentStatus`, `TicketStatus`, `NotificationStatus`, `OutboxStatus`).
- **Referential Integrity & Indexes**: Explicit foreign keys, unique constraints for idempotency/webhooks, and composite indexes tailored for the expired-hold sweeper, outbox relay, and event discovery queries.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    User ||--o{ RefreshToken : "has sessions"
    User ||--o{ TicketHold : "reserves"
    User ||--o{ Booking : "places"
    User ||--o{ IdempotencyKey : "owns"
    User ||--o{ Notification : "receives"
    User ||--o{ AuditLog : "performs"

    Event ||--o{ TicketHold : "holds inventory"
    Event ||--o{ Booking : "booked for"

    TicketHold ||--o| Booking : "converts to"
    Booking ||--o{ Ticket : "issues QR tickets"
    Booking ||--o{ Payment : "paid via"
    Booking ||--o{ Notification : "triggers"

    User {
        uuid id PK
        string email UK
        string passwordHash
        string name
        enum role
        datetime createdAt
    }

    RefreshToken {
        uuid id PK
        uuid userId FK
        string tokenHash UK
        uuid familyId
        datetime expiresAt
        datetime revokedAt
    }

    Event {
        uuid id PK
        string eventCode UK
        string title
        string category
        string venue
        datetime startTime
        decimal price
        int totalSeats
        int availableSeats
        enum status
    }

    TicketHold {
        uuid id PK
        uuid userId FK
        uuid eventId FK
        int quantity
        enum status
        datetime expiresAt
        datetime releasedAt
    }

    Booking {
        uuid id PK
        string bookingReference UK
        uuid userId FK
        uuid eventId FK
        uuid holdId FK "UK"
        int quantity
        decimal totalAmount
        enum status
        datetime confirmedAt
        datetime cancelledAt
    }

    Ticket {
        uuid id PK
        uuid bookingId FK
        string ticketCode UK
        string qrPayloadHash
        enum status
        datetime checkedInAt
    }

    Payment {
        uuid id PK
        uuid bookingId FK
        string provider
        string providerOrderId UK
        string providerPaymentId UK
        string providerEventId UK
        decimal amount
        string currency
        enum status
    }

    IdempotencyKey {
        uuid id PK
        uuid userId FK
        string key
        string scope
        string requestHash
        int responseStatus
        json responseBody
        datetime expiresAt
    }

    Notification {
        uuid id PK
        uuid userId FK
        uuid bookingId FK
        string channel
        string template
        string dedupeKey UK
        enum status
        int attempts
    }

    AuditLog {
        uuid id PK
        uuid actorId FK
        string action
        string entityType
        string entityId
        json metadata
        string ipAddress
    }

    OutboxEvent {
        uuid id PK
        string aggregateType
        uuid aggregateId
        string eventType
        json payload
        enum status
        int retryCount
        datetime nextAttemptAt
    }
```

---

## 3. Model Relationship & Indexing Notes

1. **`User` & `RefreshToken`**:
   - One-to-many with `familyId` tracking token rotation chains. If a revoked `RefreshToken` is replayed, all tokens sharing `familyId` are revoked immediately.
2. **`Event` & `TicketHold`**:
   - Composite index `(status, expiresAt)` on `TicketHold` enables the periodic DB sweeper to find expired holds in O(log N) without scanning active/confirmed history.
   - Index `(userId, status)` supports fast retrieval of a user's active holds.
3. **`TicketHold` & `Booking`**:
   - Optional 1:1 link via unique `holdId` on `Booking` prevents two bookings from ever confirming the same hold.
4. **`Booking` & `Ticket`**:
   - Upon booking confirmation, `quantity` `Ticket` records are created with unique `ticketCode` and HMAC-signed QR payloads for digital ticket verification.
5. **`Booking` & `Payment`**:
   - 1:N relationship (supports retry attempts if a payment fails before hold expiry).
   - Unique `(provider, providerEventId)` guarantees duplicate payment webhooks are rejected cleanly.
6. **`IdempotencyKey`**:
   - Composite unique `(userId, scope, key)` prevents duplicate bookings or payment orders on client network retries. Stores `requestHash` to detect key reuse with mismatched payloads (`422/409`).
7. **`OutboxEvent` & `Notification`**:
   - `OutboxEvent` is written in the **same DB transaction** as booking confirmation/cancellation. The worker polls `status = 'PENDING' AND nextAttemptAt <= NOW()` (indexed) and enqueues BullMQ notification jobs.
   - `Notification.dedupeKey` (unique) prevents sending duplicate emails if a worker retries.
8. **`AuditLog`**:
   - Append-only security & administrative audit trail (`actorId` nullable for system/webhook actions).

---

## 4. Complete Prisma Schema Draft

> Note: This is the Phase 0 blueprint. In Phase 1, this schema will be placed in `backend/prisma/schema.prisma` and validated with `prisma validate` and initial migrations.

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role {
  USER
  ADMIN
}

enum EventStatus {
  DRAFT
  PUBLISHED
  CANCELLED
  COMPLETED
}

enum HoldStatus {
  ACTIVE
  CONFIRMED
  EXPIRED
  RELEASED
}

enum BookingStatus {
  PENDING
  CONFIRMED
  CANCELLED
  FAILED
}

enum TicketStatus {
  VALID
  USED
  CANCELLED
}

enum PaymentStatus {
  PENDING
  SUCCEEDED
  FAILED
  REFUND_REQUIRED
  REFUND_PENDING
  REFUNDED
}

enum NotificationStatus {
  PENDING
  SENT
  FAILED
}

enum OutboxStatus {
  PENDING
  PROCESSING
  PUBLISHED
  DEAD_LETTER
}

model User {
  id           String   @id @default(uuid()) @db.Uuid
  email        String   @unique
  passwordHash String   @map("password_hash")
  name         String
  role         Role     @default(USER)
  isActive     Boolean  @default(true) @map("is_active")
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")

  refreshTokens   RefreshToken[]
  ticketHolds     TicketHold[]
  bookings        Booking[]
  idempotencyKeys IdempotencyKey[]
  notifications   Notification[]
  auditLogs       AuditLog[]

  @@map("users")
}

model RefreshToken {
  id        String    @id @default(uuid()) @db.Uuid
  userId    String    @map("user_id") @db.Uuid
  tokenHash String    @unique @map("token_hash")
  familyId  String    @map("family_id") @db.Uuid
  expiresAt DateTime  @map("expires_at")
  revokedAt DateTime? @map("revoked_at")
  createdAt DateTime  @default(now()) @map("created_at")

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([familyId])
  @@map("refresh_tokens")
}

model Event {
  id             String      @id @default(uuid()) @db.Uuid
  eventCode      String      @unique @map("event_code")
  title          String
  description    String
  category       String
  venue          String
  city           String?
  startTime      DateTime    @map("start_time")
  endTime        DateTime?   @map("end_time")
  price          Decimal     @db.Decimal(12, 2)
  currency       String      @default("INR") @db.VarChar(3)
  totalSeats     Int         @map("total_seats")
  availableSeats Int         @map("available_seats")
  status         EventStatus @default(DRAFT)
  deletedAt      DateTime?   @map("deleted_at")
  createdAt      DateTime    @default(now()) @map("created_at")
  updatedAt      DateTime    @updatedAt @map("updated_at")

  ticketHolds TicketHold[]
  bookings    Booking[]

  @@index([status, startTime])
  @@index([category, status])
  @@index([venue])
  @@index([price])
  @@map("events")
}

model TicketHold {
  id         String     @id @default(uuid()) @db.Uuid
  userId     String     @map("user_id") @db.Uuid
  eventId    String     @map("event_id") @db.Uuid
  quantity   Int
  status     HoldStatus @default(ACTIVE)
  expiresAt  DateTime   @map("expires_at")
  releasedAt DateTime?  @map("released_at")
  createdAt  DateTime   @default(now()) @map("created_at")
  updatedAt  DateTime   @updatedAt @map("updated_at")

  user    User     @relation(fields: [userId], references: [id], onDelete: Restrict)
  event   Event    @relation(fields: [eventId], references: [id], onDelete: Restrict)
  booking Booking?

  @@index([status, expiresAt])
  @@index([userId, status])
  @@index([eventId, status])
  @@map("ticket_holds")
}

model Booking {
  id               String        @id @default(uuid()) @db.Uuid
  bookingReference String        @unique @map("booking_reference")
  userId           String        @map("user_id") @db.Uuid
  eventId          String        @map("event_id") @db.Uuid
  holdId           String        @unique @map("hold_id") @db.Uuid
  quantity         Int
  unitPrice        Decimal       @map("unit_price") @db.Decimal(12, 2)
  totalAmount      Decimal       @map("total_amount") @db.Decimal(12, 2)
  currency         String        @default("INR") @db.VarChar(3)
  status           BookingStatus @default(PENDING)
  confirmedAt      DateTime?     @map("confirmed_at")
  cancelledAt      DateTime?     @map("cancelled_at")
  createdAt        DateTime      @default(now()) @map("created_at")
  updatedAt        DateTime      @updatedAt @map("updated_at")

  user          User           @relation(fields: [userId], references: [id], onDelete: Restrict)
  event         Event          @relation(fields: [eventId], references: [id], onDelete: Restrict)
  hold          TicketHold     @relation(fields: [holdId], references: [id], onDelete: Restrict)
  tickets       Ticket[]
  payments      Payment[]
  notifications Notification[]

  @@index([userId, createdAt])
  @@index([eventId, status])
  @@map("bookings")
}

model Ticket {
  id            String       @id @default(uuid()) @db.Uuid
  bookingId     String       @map("booking_id") @db.Uuid
  ticketCode    String       @unique @map("ticket_code")
  qrPayloadHash String       @map("qr_payload_hash")
  status        TicketStatus @default(VALID)
  checkedInAt   DateTime?    @map("checked_in_at")
  createdAt     DateTime     @default(now()) @map("created_at")

  booking Booking @relation(fields: [bookingId], references: [id], onDelete: Cascade)

  @@index([bookingId])
  @@map("tickets")
}

model Payment {
  id                String        @id @default(uuid()) @db.Uuid
  bookingId         String        @map("booking_id") @db.Uuid
  provider          String
  providerOrderId   String?       @unique @map("provider_order_id")
  providerPaymentId String?       @unique @map("provider_payment_id")
  providerEventId   String?       @map("provider_event_id")
  amount            Decimal       @db.Decimal(12, 2)
  currency          String        @default("INR") @db.VarChar(3)
  status            PaymentStatus @default(PENDING)
  failureReason     String?       @map("failure_reason")
  metadata          Json?
  createdAt         DateTime      @default(now()) @map("created_at")
  updatedAt         DateTime      @updatedAt @map("updated_at")

  booking Booking @relation(fields: [bookingId], references: [id], onDelete: Restrict)

  @@unique([provider, providerEventId])
  @@index([bookingId])
  @@index([status])
  @@map("payments")
}

model IdempotencyKey {
  id             String   @id @default(uuid()) @db.Uuid
  userId         String   @map("user_id") @db.Uuid
  key            String
  scope          String
  requestHash    String   @map("request_hash")
  responseStatus Int?     @map("response_status")
  responseBody   Json?    @map("response_body")
  expiresAt      DateTime @map("expires_at")
  createdAt      DateTime @default(now()) @map("created_at")

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, scope, key])
  @@index([expiresAt])
  @@map("idempotency_keys")
}

model Notification {
  id        String             @id @default(uuid()) @db.Uuid
  userId    String             @map("user_id") @db.Uuid
  bookingId String?            @map("booking_id") @db.Uuid
  channel   String             @default("EMAIL")
  template  String
  recipient String
  dedupeKey String             @unique @map("dedupe_key")
  payload   Json
  status    NotificationStatus @default(PENDING)
  attempts  Int                @default(0)
  lastError String?            @map("last_error")
  sentAt    DateTime?          @map("sent_at")
  createdAt DateTime           @default(now()) @map("created_at")
  updatedAt DateTime           @updatedAt @map("updated_at")

  user    User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  booking Booking? @relation(fields: [bookingId], references: [id], onDelete: SetNull)

  @@index([userId, status])
  @@map("notifications")
}

model AuditLog {
  id         String   @id @default(uuid()) @db.Uuid
  actorId    String?  @map("actor_id") @db.Uuid
  action     String
  entityType String   @map("entity_type")
  entityId   String   @map("entity_id")
  metadata   Json?
  ipAddress  String?  @map("ip_address")
  userAgent  String?  @map("user_agent")
  createdAt  DateTime @default(now()) @map("created_at")

  actor User? @relation(fields: [actorId], references: [id], onDelete: SetNull)

  @@index([actorId, createdAt])
  @@index([entityType, entityId])
  @@index([action, createdAt])
  @@map("audit_logs")
}

model OutboxEvent {
  id            String       @id @default(uuid()) @db.Uuid
  aggregateType String       @map("aggregate_type")
  aggregateId   String       @map("aggregate_id") @db.Uuid
  eventType     String       @map("event_type")
  payload       Json
  status        OutboxStatus @default(PENDING)
  retryCount    Int          @default(0) @map("retry_count")
  nextAttemptAt DateTime     @default(now()) @map("next_attempt_at")
  processedAt   DateTime?    @map("processed_at")
  lastError     String?      @map("last_error")
  createdAt     DateTime     @default(now()) @map("created_at")

  @@index([status, nextAttemptAt])
  @@index([aggregateType, aggregateId])
  @@map("outbox_events")
}
```
