# Bechedaw Server

Backend API for **Bechedaw**, a community buy-and-sell marketplace.

Express 5 · native MongoDB driver · ES modules · Better Auth JWT verification · Stripe Checkout

---

## Contents

- [Setup](#setup)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
- [Authentication and authorization](#authentication-and-authorization)
- [Response format](#response-format)
- [API contract](#api-contract)
- [MongoDB collections](#mongodb-collections)
- [Stripe Checkout flow](#stripe-checkout-flow)
- [Testing](#testing)

---

## Setup

```bash
npm install
cp .env.example .env     # then fill in the real values
npm run dev              # development, with reload
npm start                # production
npm test                 # end-to-end API tests
```

The server listens on `PORT` (default `5000`). `GET /health` is a liveness check.

---

## Environment variables

Copy `.env.example` and fill it in. **Never commit `.env`.**

| Variable | Required | Purpose |
|---|---|---|
| `DB_USERNAME` | yes* | MongoDB Atlas user |
| `DB_PASSWORD` | yes* | MongoDB Atlas password |
| `DB_NAME` | no | Database name. Default `bechedaw_db` |
| `MONGODB_URI` | no | Full connection string. Replaces the username/password pair |
| `PORT` | no | Default `5000` |
| `NODE_ENV` | no | `development` / `production` |
| `CLIENT_URL` | yes in production | Frontend origin(s), comma-separated. Drives CORS and Stripe redirects. Must be a valid `http(s)` URL; localhost is allowed. Defaults to `http://localhost:3000` in development only |
| `BETTER_AUTH_URL` | yes in production | Frontend Better Auth base URL. The JWKS endpoint is derived from it. Defaults to `CLIENT_URL` |
| `BETTER_AUTH_JWKS_URL` | no | Override the derived `<BETTER_AUTH_URL>/api/auth/jwks` |
| `JWT_ISSUER` | no | Expected `iss`. Blank skips the check |
| `JWT_AUDIENCE` | no | Expected `aud`. Blank skips the check |
| `STRIPE_SECRET_KEY` | for payments | Stripe **test** secret key |
| `CURRENCY` | no | Checkout currency. Default `bdt` |

\* unless `MONGODB_URI` is set.

Missing variables are reported in the startup log by **name only**. Payments degrade to `503` rather than preventing startup.

### Local development vs. production

No production URL is hardcoded anywhere in `src/`. `CLIENT_URL` is the single source of truth for the frontend origin, and `BETTER_AUTH_URL` falls back to it.

* **Development** — both default to `http://localhost:3000`, so `npm run dev` works with no URL configuration.
* **Production** (`NODE_ENV=production`) — there is no fallback: `CLIENT_URL` must be set, and it must be a well-formed `http` or `https` URL. A missing or malformed value **throws on startup** rather than serving traffic with CORS, Stripe redirects and login verification all quietly broken.

A **localhost URL is accepted in production**, so the backend can be deployed and smoke-tested on its own before any frontend exists. `CLIENT_URL=http://localhost:3000` is a perfectly valid production value; it simply means no browser client is configured yet, so public endpoints such as `/health` and `GET /api/listings` work while browser requests from a deployed frontend will not be allowed by CORS until `CLIENT_URL` names that frontend.

A trailing slash is stripped from every configured URL, because a browser never sends one in the `Origin` header and Stripe rejects redirect URLs containing a double slash. The CORS check itself stays an exact match against the allowlist — there is no wildcard and no prefix matching.

Set these in the hosting provider's environment (for Vercel, Project Settings → Environment Variables):

```
CLIENT_URL=https://your-frontend.vercel.app
BETTER_AUTH_URL=https://your-frontend.vercel.app
NODE_ENV=production
```

> The Bechedaw Assistant now runs in the Next.js frontend, so `GEMINI_API_KEY` belongs in the frontend's environment. This service holds no Gemini configuration.

---

## Architecture

```
src/
  index.js                 app setup, middleware order, startup, shutdown
  config/
    env.js                 all environment reading, with defaults
    db.js                  Mongo client, getDb(), collection handles
    indexes.js             index creation on startup
    stripe.js              lazily created Stripe client
  middleware/
    auth.js                JWT verification and authorization guards
    errorHandler.js        JSON 404 and central error handler
    rateLimit.js           shared in-memory limiter (currently unmounted)
  utils/
    apiError.js            ApiError, helpers, asyncHandler
    validate.js            input validation, ObjectId checks, pagination
    response.js            success and pagination envelopes
  routes/index.js          mounts every module under /api
  module/<feature>/
    model.js               collection handle, document builders, validation
    controller.js          request handlers
    route.js               routes and the middleware each one needs
tests/api.test.mjs         end-to-end suite
```

Modules: `users`, `categories`, `listings`, `orders`, `payments`, `reviews`, `sellerApplications`.

There is no service layer and no ORM — controllers talk to collections through the native driver.

---

## Authentication and authorization

The frontend uses **Better Auth with the JWT plugin**. The backend verifies tokens; it never issues them.

**How a request is authenticated**

1. The token is read from `Authorization: Bearer <token>`.
2. The signature is verified with `jose`'s `createRemoteJWKSet` against the **public JWKS endpoint**. No shared secret, and the private signing key is never read.
3. Expiry is checked automatically; `iss` and `aud` are checked when configured.
4. The user id is taken from the `sub` claim and converted to an `ObjectId`.
5. The canonical user record is loaded from the `user` collection.
6. **Role and seller status come from that database record** — never from the token payload or the request body.

Step 6 is the key rule: a stale or tampered token cannot grant privileges, and `role`, `sellerStatus`, `userId` or ownership fields sent in a request body are always ignored.

**Guards** (`src/middleware/auth.js`)

| Guard | Effect |
|---|---|
| `requireAuth` | Valid token required. Suspended accounts get `403` |
| `optionalAuth` | Attaches `req.user` when a token is present; anonymous otherwise |
| `requireRole(...)` | Restricts to the listed roles |
| `requireAdmin` | `admin` only |
| `requireApprovedSeller` | `role === 'seller'` **and** `sellerStatus === 'approved'`. Admins pass |

**Roles:** `user`, `seller`, `admin`
**Seller status:** `not_applicable`, `pending`, `approved`, `rejected`
**Account status:** `active`, `suspended`

Ownership is enforced per resource: sellers only touch their own listings, buyers and the relevant seller only see their own orders, reviewers only delete their own reviews.

### What the frontend must provide

`BETTER_AUTH_URL` must point at the frontend so `<BETTER_AUTH_URL>/api/auth/jwks` resolves. Set `JWT_ISSUER` and `JWT_AUDIENCE` to whatever the Better Auth JWT plugin actually emits (both default to the Better Auth base URL); leave them blank to skip those checks.

The frontend obtains a token from Better Auth's token endpoint and sends it as `Authorization: Bearer <token>`.

---

## Response format

Every endpoint answers with the same envelope.

**Success**
```json
{ "success": true, "data": { } }
```

**Paginated**
```json
{
  "success": true,
  "data": [],
  "pagination": {
    "page": 1, "limit": 12, "total": 57,
    "totalPages": 5, "hasNextPage": true, "hasPreviousPage": false
  }
}
```

**Error**
```json
{ "success": false, "message": "Human readable reason" }
```

Stack traces and database internals are never sent to clients.

| Status | Meaning |
|---|---|
| `400` | Validation failed, or an illegal state change |
| `401` | Missing, malformed, expired or forged token |
| `402` | Payment not complete |
| `403` | Authenticated but not allowed (role, ownership, suspension) |
| `404` | Not found, or hidden from this caller |
| `409` | Duplicate |
| `500` | Unexpected server error |
| `503` | Payments not configured |

**Pagination query params:** `page` (default 1), `limit` (default 12, max 100).

---

## API contract

Base path: `/api`. "Auth" shows what each route requires.

### Users — `/api/users`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/me` | user | Own profile |
| PATCH | `/me` | user | Update `name`, `image`, `phone`, `address` only |
| GET | `/` | admin | List users. `?search=&role=&sellerStatus=&accountStatus=&page=&limit=` |
| GET | `/:id` | admin | One user |
| PATCH | `/:id/role` | admin | `{ "role": "user" \| "seller" \| "admin" }` |
| PATCH | `/:id/status` | admin | `{ "accountStatus": "active" \| "suspended" }` |

`PATCH /me` ignores `role`, `sellerStatus`, `accountStatus`, `email`. Admins cannot change their own role or status.

### Categories — `/api/categories`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | public | Active categories. Admins may add `?includeInactive=true` |
| GET | `/:id` | public | One category |
| POST | `/` | admin | `{ name, description?, icon?, isActive? }` |
| PATCH | `/:id` | admin | Any of the above |
| DELETE | `/:id` | admin | Refused (`409`) while listings reference it |

### Listings — `/api/listings`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | public | Browse active + approved listings |
| GET | `/:id` | public | Details. Non-public listings return `404` unless you own them or are admin |
| GET | `/my/listings` | seller | Own listings. `?status=&moderationStatus=` |
| GET | `/admin/all` | admin | Every listing. `?status=&moderationStatus=&seller=` |
| POST | `/` | approved seller | Create |
| PATCH | `/:id` | owner seller | Edit |
| PATCH | `/:id/status` | owner seller | `{ "status": "active" \| "inactive" \| "sold" }` |
| DELETE | `/:id` | owner seller / admin | Refused while orders are in progress |
| PATCH | `/:id/moderate` | admin | `{ "moderationStatus": "pending" \| "approved" \| "rejected", "moderationNote"? }` |

**Browse query params**

`search`, `category` (id), `minPrice`, `maxPrice`, `condition`, `location`, `inStock` (`true` hides sold-out), `page`, `limit`,
`sort` = `newest` (default) · `oldest` · `price_asc` · `price_desc` · `title_asc`

**Create / edit body**

```json
{
  "title": "Used iPhone 13",
  "description": "Good condition, 128GB, with charger and box.",
  "price": 55000,
  "quantity": 2,
  "categoryId": "<ObjectId>",
  "condition": "new | like_new | used | refurbished",
  "location": "Dhaka",
  "images": ["https://..."]
}
```

A new listing starts `status: "active"`, `moderationStatus: "pending"` and is **not** publicly visible until an admin approves it. Editing `title`, `description` or `images` returns it to the moderation queue, so approved content cannot be swapped out afterwards.

#### Public field boundary

Public listing responses are built from an explicit allowlist (`PUBLIC_LISTING_PROJECTION` in [src/module/listings/model.js](src/module/listings/model.js)), not an exclusion list, so a field added to the listing document later is private until it is opted in. `moderationNote` is deliberately excluded. Sellers and admins still receive the full record on their own routes.

#### Availability vs moderation

These are two independent things, and stock never affects visibility.

| Field | Meaning | Who sets it |
|---|---|---|
| `moderationStatus` | `pending` / `approved` / `rejected` — whether an admin cleared it | admin |
| `status` | `active` / `inactive` / `sold` — whether the seller is offering it | seller |
| `quantity` | stock on hand | seller, and payment verification |

Public browsing returns listings with `moderationStatus: "approved"` and `status` of `active` or `sold`. **Only `inactive`, which the seller chooses, hides a listing.** An approved listing with `quantity: 0` stays in the browse results and is simply labelled sold out; it is never un-approved, and no admin re-approval is needed when the seller restocks.

Every listing response carries two derived fields for the frontend:

```json
{ "quantity": 0, "inStock": false, "availability": "sold_out" }
```

`availability` is `"in_stock"` when `quantity > 0`, otherwise `"sold_out"`. Raising `quantity` above zero makes the listing purchasable again immediately, and restores `status` to `active` if a previous build had left it at `sold`.

Listing responses also embed a review summary so a page of cards needs no extra requests:

```json
{ "reviewSummary": { "averageRating": 4.5, "totalReviews": 12 } }
```

### Seller applications — `/api/seller-applications`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/` | user | `{ shopName, description, phone, address, website? }` |
| GET | `/me` | user | Own applications |
| GET | `/me/status` | user | `{ hasApplied, applicationStatus, adminNote, role, sellerStatus, canSell }` |
| GET | `/` | admin | All applications, applicant attached. `?status=` |
| GET | `/:id` | admin | One application |
| PATCH | `/:id/approve` | admin | Promotes the user to an approved seller |
| PATCH | `/:id/reject` | admin | Returns the user to `role: "user"`, `sellerStatus: "rejected"` |

One pending application per user (`409` otherwise). Rejection keeps buyer functionality intact and allows re-applying.

### Orders — `/api/orders`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/` | **buyer only** | Create an order |
| GET | `/my` | user | Buyer history. `?status=` |
| GET | `/seller` | approved seller | Orders for own listings |
| GET | `/admin/all` | admin | Every order |
| GET | `/:id` | buyer / seller / admin | Details, with the payment summary |
| PATCH | `/:id/status` | buyer / seller / admin | Change status |

**Create body**

```json
{
  "listingId": "<ObjectId>",
  "quantity": 1,
  "shippingAddress": {
    "fullName": "...", "phone": "...", "addressLine": "...",
    "city": "...", "postalCode": "?", "note": "?"
  }
}
```

Any price field in the body is **ignored**. `unitPrice` and `totalAmount` are computed from the listing record.

**Purchasing is restricted to the `user` role.** Admin and seller accounts receive `403` from `POST /api/orders` and `POST /api/payments/checkout-session`, with a message naming the account type. This changes nothing else: admins keep every management route, and sellers keep their listing and order-management permissions.

**Statuses:** `pending_payment` → `paid` → `processing` → `shipped` → `completed`, plus `cancelled`.

| Actor | Allowed transitions |
|---|---|
| Buyer | `pending_payment → cancelled`, `shipped → completed` |
| Seller | `paid → processing \| cancelled`, `processing → shipped \| cancelled`, `shipped → completed` |
| Admin | Any |

### Payments — `/api/payments`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/checkout-session` | **buyer only** | `{ orderId }` → `{ sessionId, url, orderId, amount, currency }` |
| POST | `/verify` | buyer | `{ sessionId }` → verified order and payment |
| GET | `/my` | user | Own payment records |
| GET | `/order/:orderId` | buyer / seller / admin | Payment for one order |
| GET | `/admin/all` | admin | Every payment |

### Reviews — `/api/reviews`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/` | buyer | `{ orderId, rating: 1-5, comment }` |
| GET | `/my` | user | Own reviews |
| GET | `/listing/:listingId` | public | Reviews + `summary` |
| GET | `/listing/:listingId/summary` | public | `{ averageRating, totalReviews }` |
| GET | `/seller/:sellerId` | public | Seller reviews |
| GET | `/seller/:sellerId/summary` | public | Seller rating summary |
| DELETE | `/:id` | reviewer / admin | Delete |
| GET | `/admin/all` | admin | All reviews, including hidden. `?status=` |
| PATCH | `/:id/moderate` | admin | `{ "status": "visible" \| "hidden" }` |

A review requires an order that belongs to the reviewer and is both **paid** and **completed**. One review per order.

Every review response embeds the product name, the seller and the reviewer, read from the existing `listingId`, `sellerId` and `reviewerId` references — nothing is denormalised into the review document:

```json
{
  "rating": 5,
  "comment": "Great seller, fast delivery!",
  "listing": { "_id": "...", "title": "Used iPhone 13" },
  "seller":  { "_id": "...", "name": "Rahim", "shopName": "Rahim Electronics" },
  "reviewer":{ "_id": "...", "name": "Karim", "image": "" }
}
```

Listing images are deliberately excluded. A deleted listing or user resolves to `null` rather than breaking the response. Only `status: "visible"` reviews count toward any public rating summary, including the `reviewSummary` on listing cards.

### Bechedaw Assistant — moved to the frontend

The Gemini-powered assistant **is no longer part of this service.** It now runs as a Next.js server-side API route in the frontend repository:

```
Visitor (guest or signed in) → Next.js /api/chat → Gemini API
                                      ↓
                        GET /api/listings on this backend
```

`GET /api/assistant/chat` and `GET /api/assistant/status` are **removed** and now return `404`. `GEMINI_API_KEY` is no longer read here.

**What the Next.js route should call.** Use the existing public listings endpoint — there is no separate AI endpoint, and none is needed:

```http
GET /api/listings?search=iphone&limit=20
GET /api/listings?category=<categoryId>&minPrice=1000&maxPrice=60000&sort=price_asc
GET /api/listings?search=camera&inStock=true&limit=10
```

No `Authorization` header is required, and none should be sent. Each row contains everything needed to describe a listing truthfully:

```json
{
  "_id": "6951...",
  "title": "Used iPhone 13",
  "description": "Good condition, 128GB, with charger and box.",
  "price": 55000,
  "currency": "bdt",
  "quantity": 2,
  "condition": "used",
  "location": "Dhaka",
  "status": "active",
  "moderationStatus": "approved",
  "inStock": true,
  "availability": "in_stock",
  "category": { "_id": "...", "name": "Electronics", "slug": "electronics" },
  "seller":   { "_id": "...", "name": "Rahim", "shopName": "Rahim Electronics" },
  "reviewSummary": { "averageRating": 4.5, "totalReviews": 12 }
}
```

**Guarantees the assistant can rely on**

- Only `moderationStatus: "approved"` listings are returned. Pending and rejected listings never appear, in the feed or in detail.
- Seller-deactivated (`inactive`) listings never appear.
- `availability` is `"sold_out"` whenever `quantity` is `0`. **A sold-out listing is still returned, so it must not be offered as purchasable** — check `inStock` before recommending a purchase, or request `?inStock=true`.
- The seller object carries only `_id`, `name`, `image` and `shopName`. No email, phone, address or role.
- `moderationNote` (admin review commentary) is never in a public response. Only the listing's owner and admins see it.

**What the assistant cannot reach.** Every private route requires a Bearer token, so an unauthenticated Next.js route cannot read buyer orders, payment records, the user directory, seller dashboards, admin listings or seller applications, and cannot create or modify any record. This is covered by tests.

---

## MongoDB collections

Database: `bechedaw_db`.

### Owned by Better Auth (do not duplicate)

`user`, `session`, `account`, `verification`, `jwks`

**`user` is the single source of truth for identity, `role` and `sellerStatus`.** There is deliberately no separate `users` collection — a second user store would mean two copies of role data that could disagree. The backend reads it and writes only marketplace fields onto it: `role`, `sellerStatus`, `accountStatus`, `phone`, `address`, `shopName`.

### Marketplace collections

| Collection | Key fields |
|---|---|
| `categories` | `name`, `slug` (unique), `description`, `icon`, `isActive` |
| `listings` | `title`, `description`, `price`, `currency`, `quantity`, `categoryId`, `sellerId`, `condition`, `location`, `images[]`, `status`, `moderationStatus`, `moderationNote` |
| `orders` | `listingId`, `buyerId`, `sellerId`, `listingTitle`, `listingImage`, `unitPrice`, `quantity`, `totalAmount`, `currency`, `status`, `paymentStatus`, `shippingAddress` |
| `payments` | `orderId`, `buyerId`, `sellerId`, `stripeSessionId` (unique), `stripePaymentIntentId`, `amount`, `currency`, `status` |
| `reviews` | `orderId`, `listingId`, `sellerId`, `reviewerId`, `rating`, `comment`, `status` |
| `sellerApplications` | `userId`, `shopName`, `description`, `phone`, `address`, `website`, `status`, `adminNote`, `reviewedBy`, `reviewedAt` |

Orders keep a **snapshot** of title, image and unit price so purchase history survives later listing edits.

### Indexes

Created on every startup by `src/config/indexes.js` (idempotent):

- `categories`: `slug` (unique), `isActive`
- `listings`: `{status, moderationStatus}`, `sellerId`, `categoryId`, `price`, `createdAt`, text on `title`+`description`
- `orders`: `{buyerId, createdAt}`, `{sellerId, createdAt}`, `listingId`, `status`
- `payments`: `stripeSessionId` (unique), `orderId`, `buyerId`
- `reviews`: `{listingId, createdAt}`, `{sellerId, createdAt}`, `{orderId, reviewerId}` (unique)
- `sellerApplications`: `{userId, createdAt}`, `status`, `userId` (unique where `status: "pending"`)

All ids are MongoDB `ObjectId`s and are validated before any query, so a malformed id returns `400` rather than throwing.

---

## Stripe Checkout flow

Test mode, buyer checkout only. **No webhooks, no Connect, no payouts, no subscriptions, no paid listing plans.** Verification happens by retrieving the session from Stripe directly.

1. Buyer creates an order → `POST /api/orders`.
2. Buyer requests checkout → `POST /api/payments/checkout-session` with `{ orderId }`.
3. Backend loads the order, confirms the caller owns it and that it is still `pending_payment`.
4. Backend builds a Checkout Session with dynamic `price_data` from the order's own stored amount, and sets `customer_email` from the **verified user record** so the buyer's registered email is pre-filled on the hosted page. There is no `STRIPE_PRICE_ID`, and neither the price nor the email is taken from the request body.
5. Backend writes a `payments` record with status `created` and returns `{ sessionId, url }`.
6. Frontend redirects the buyer to `url`.
7. Stripe redirects back to `CLIENT_URL/payment/success?session_id={CHECKOUT_SESSION_ID}` or `/payment/cancel?orderId=...`.
8. Frontend posts the session id → `POST /api/payments/verify`.
9. Backend retrieves the session from Stripe and checks: the session's `metadata.orderId` matches the payment record, the caller is the buyer, `payment_status === "paid"`, and `amount_total` and `currency` match the order.
10. On success the order becomes `paid`, the payment record becomes `paid` and listing stock is reduced. Stock is clamped at zero and the **moderation status is left untouched**, so a sold-out listing stays publicly visible and approved.

Verification is **idempotent**: the status transition is an atomic conditional update, so repeated calls cannot reduce stock twice. The response reports `alreadyVerified`.

### Currency

`CURRENCY` defaults to `bdt`. Both `bdt` and `usd` were verified against this project's Stripe test account. Stripe requires every total to convert to **at least USD 0.50**, so very small BDT totals (under roughly ৳60) are rejected by Stripe. `payments/model.js` handles zero-decimal currencies correctly.

---

## Testing

```bash
npm test
```

The suite runs the real server against a **disposable `bechedaw_test_db`**, which it drops afterwards, and against a **local JWKS endpoint** using a freshly generated Ed25519 keypair. The production database and Better Auth's real signing key are never touched.

168 checks cover token forgery, expiry, wrong issuer and unknown signing keys; privilege-escalation attempts; admin-only routes; the buyer-only purchase restriction; seller approval gating; listing and order ownership; moderation visibility; sold-out visibility and restocking; server-side price calculation; Stripe session creation and `customer_email`; review content and rating summaries; and input validation. A dedicated section checks the public listing data boundary the Next.js assistant route depends on: approved-only results, hidden pending/rejected listings, flagged sold-out rows, no moderation notes, seller fields limited to public ones, and every private read and write route refusing an unauthenticated caller.

Stripe session creation runs against the live test-mode API. Completing a payment needs Stripe's hosted page, so the "paid" branch of `/verify` is exercised manually rather than automatically.
