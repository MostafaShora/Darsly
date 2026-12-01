# Phase 8 Module 3 — OTP Verification and Teacher Approval

## Scope and implementation status

This module adds the backend redemption lifecycle for a Phase 8.2 invitation. A `StudentAccountLink` is activated only after the Student's stored email has been verified and an active Workspace owner or teacher has approved the request. Existing teacher registration, login, JWT, cookies, Passport, Workspace membership, and authorization behavior are unchanged.

**Email delivery uses a single Nodemailer SMTP provider.** The provider implements the injectable `StudentInvitationEmailProvider` interface and lazily creates/caches its SMTP transport when a message is sent. Applications can start without SMTP configuration; OTP requests fail closed with HTTP 503 when configuration is invalid, and the OTP challenge is marked `failed`, not `sent`, after a delivery error. Invitation delivery keeps its existing API status behavior and does not change invitation state on mail failure.

SMTP connection, greeting, and socket operations use a 10-second timeout. A successful `sendMail` result must list the recipient as accepted; a rejected recipient is treated as a delivery failure. Diagnostics include SMTP error codes and sanitized responses without logging credentials, recipient addresses, OTPs, invitation links, or SMTP commands. The OTP message remains English and includes the access explanation, five-minute expiry, and do-not-share warning. There is no backend email localization convention, so template localization remains future work.

## Lifecycle and stored state

`StudentInvitationRedemption` stores the invitation, Workspace, and Student references; a one-way claim-token hash; optional authenticated `userId`; OTP challenge metadata; and terminal approval/rejection metadata. It does not store raw claim tokens, OTP values, or Student email addresses. OTP and email bindings are HMACs using a domain-separated key derived from the existing `JWT_SECRET`.

The state sequence is:

1. `claimed` — a valid invitation secret has created the unique redemption record.
2. `otp_pending` — an OTP challenge is reserved for email delivery.
3. `otp_verified` — the current code was verified and consumed; teacher approval is now possible.
4. `approved` — a teacher approved, but no authenticated or newly registered User is bound yet.
5. `consumed` — both OTP verification and teacher approval succeeded, the StudentAccountLink is active, and the invitation is consumed.
6. `rejected` — a teacher rejected the request and the invitation is revoked. A new invitation is required.

OTP delivery status is separately tracked as `none`, `sending`, `sent`, `failed`, `locked`, or `verified`. Resending replaces the previous hash and increments a challenge version, so an older delayed email cannot produce a valid code. Verification increments the attempt counter atomically; the fifth incorrect attempt locks the challenge and clears its hash. Successful verification clears the OTP hash. The code expires after five minutes. Per-redemption resend remains limited to once per 60 seconds and three sends in a rolling hour.

### Shared OTP abuse limits

MongoDB-backed shared event counters additionally prevent creating another redemption or invitation from resetting the OTP budget. The subject key combines the Student record ID and normalized Student email; a separate key applies to the IP address obtained from Express `req.ip`. Request-body identity and IP fields are never used. Keys are HMACed with a domain-separated key derived from the existing `JWT_SECRET`; raw email addresses and IP addresses are not persisted.

Each configurable limit is a rolling 60-minute window, updated with one conditional MongoDB pipeline using MongoDB server time (`$$NOW`). A unique key-hash index arbitrates concurrent first writes; concurrent updates to an existing key are atomic. Exceeding a limit returns HTTP 429. Invalid/missing client IP or limiter configuration/storage failure fails closed with HTTP 503. The existing per-redemption send cooldown and attempt lock remain additional checks.

Defaults and rationale:

| Environment variable | Default per hour | Rationale |
|---|---:|---|
| `STUDENT_OTP_SEND_LIMIT_EMAIL` | 3 | Preserves the existing three-send budget across redemptions for one Student/email. |
| `STUDENT_OTP_SEND_LIMIT_IP` | 15 | Allows five independent student flows behind a shared IP at the existing three-send budget each. |
| `STUDENT_OTP_FAIL_LIMIT_EMAIL` | 5 | Preserves the existing five-attempt ceiling across resends and redemptions for one Student/email. |
| `STUDENT_OTP_ATTEMPT_LIMIT_IP` | 25 | Allows five independent student flows behind a shared IP at the existing five-attempt ceiling each. |

Values must be positive integers no greater than 100. This cap bounds the per-key event array; expired counter documents are removed asynchronously by MongoDB's TTL monitor after their latest event's window ends. No cleanup job or in-memory per-instance state is needed. Both shared send quotas count requests attempted against the email provider, not confirmed deliveries: a timeout can happen after the provider accepted a message, so releasing that quota could enable duplicate sends and abuse. Failed delivery still clears the challenge and never marks it `sent`. The IP verification quota counts each valid challenge submission; the shared Student/email verification budget retains only incorrect-code attempts.

The approval queue contains only OTP-verified requests whose invitations and Students remain active in that Workspace. Approval and rejection conditionally update only `otp_verified` records, so simultaneous terminal decisions cannot both succeed.

## Account binding and authorization

- A new account can be created only after OTP verification. It uses the Student's current stored email/name and is explicitly created with `capabilities: ["student"]`; it is never passed through the legacy capability helper. Existing teacher registration remains unchanged.
- An existing account must authenticate through the existing JWT cookie flow and its normalized email must exactly match the Student's current stored email.
- Existing accounts receive the student capability only when access is activated. Legacy users without a capabilities field retain the existing implicit teacher capability when the student capability is added.
- A new or existing User may be bound before teacher approval, but this does not create access. StudentAccountLink activation occurs only after both conditions have passed.
- All redemption operations recheck the invitation, active Student, and active Workspace. Approval routes use the authorized Workspace context and require an active owner/teacher membership. Student data and email are not returned in public redemption responses.
- StudentAccountLink's unique indexes remain the final duplicate-claim protection. A duplicate-key error aborts the transaction and returns a generic conflict.

## Transaction and concurrency behavior

Creating a student account, binding it to an approved redemption, granting its student capability, creating the active link, consuming the invitation, and marking the redemption consumed are transactional. Approval is also transactional; it activates access in the same transaction when a User is already bound. Every query and write in these finalization flows receives the same MongoDB session, and no parallel operations are issued inside a transaction.

Unsupported transactions fail closed. There is no ordinary-read/write fallback. Session cleanup runs in `finally`. The schema declares a unique `{ invitationId: 1 }` index and a non-unique `{ workspaceId: 1, state: 1, createdAt: -1 }` index for redemption records. Schema declarations do not establish that deployed indexes exist; no index build or database connection was run.

## API routes

Public redemption endpoints are mounted under `/student-invitation-redemptions`:

- `POST /` — accepts an invitation secret and returns a redemption ID plus a one-time claim token.
- `POST /:redemptionId/otp` — requests email delivery and applies the per-redemption plus shared Student/email and IP limits.
- `POST /:redemptionId/verify` — verifies a six-digit OTP.
- `POST /:redemptionId/register` — creates a student-only User after verification.
- `POST /:redemptionId/claim-existing-account` — requires JWT authentication and binds only an account with the matching Student email.
- `POST /:redemptionId/status` — returns minimal lifecycle status to a caller with the claim token.

Teacher approval endpoints are mounted under `/workspaces/:workspaceId/student-invitation-approvals`:

- `GET /` — paginated, Workspace-scoped OTP-verified requests.
- `POST /:redemptionId/approve` — approves one pending request.
- `POST /:redemptionId/reject` — rejects one pending request and revokes its invitation.

## Tests and operational limitations

`backend/test/phase8-3.test.ts`, `backend/test/phase8-4.test.ts`, and `backend/test/phase8-6.test.ts` use mocked Mongoose methods and a mocked SMTP transport; none connects to MongoDB or sends email. They cover one redemption per invitation, claim-token hashing, OTP reservation and expiry, one-time verification/replay protection, lockout, transaction-session use during activation, SMTP configuration parsing, provider success and failure, safe diagnostic redaction, hashed shared limiter keys, cross-redemption subject budgets, IP budgets, concurrent conditional reservations, TTL cleanup declarations, fail-closed storage errors, and failed-delivery challenge cleanup. No real SMTP delivery was attempted.

## SMTP configuration and deployment

Configure these variables in the runtime secret manager. `backend/.env.example` contains placeholders only:

   ```text
   SMTP_HOST=<provider-smtp-host>
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=<provider-smtp-username>
   SMTP_PASS=<provider-smtp-password>
   SMTP_FROM_EMAIL=<sender-address-authorized-by-provider>
   SMTP_FROM_NAME=Darsly
   ```

`SMTP_SECURE` accepts only `true` or `false`; `SMTP_PORT` must be an integer from 1 through 65535. `SMTP_FROM_NAME` defaults to `Darsly`. Use the host, port, TLS mode, username, password, and allowed sender address supplied by your SMTP provider; do not assume port/TLS combinations or put credentials in source control.

To test, set these values locally or in a non-production Vercel environment using a mailbox you control, restart/redeploy, then use an existing student invitation to send a message and complete an OTP request. Confirm the recipient receives both messages and that OTP verification succeeds; never paste credentials into source code or test fixtures. In Vercel, add the seven SMTP variables to the backend project's **Settings → Environment Variables** for the target environment, then create a new deployment for the settings to take effect. For Production, use the backend deployment and test with an authorized mailbox before enabling the flow for users. Production sending was not tested as part of this implementation.

Troubleshooting: configuration logs identify which variable is missing/invalid using booleans and variable names only. Delivery logs contain the operation, error name/code, SMTP response code, a redacted response/message, and request ID when available. They never include SMTP_PASS, SMTP_USER, full recipient addresses, OTPs, or invitation URLs. OTP delivery failures remain HTTP 503 with the challenge marked failed; the invitation endpoint retains its existing error handling and does not mutate the invitation.

The supported OTP rate-limit variables remain `STUDENT_OTP_SEND_LIMIT_EMAIL`, `STUDENT_OTP_SEND_LIMIT_IP`, `STUDENT_OTP_FAIL_LIMIT_EMAIL`, and `STUDENT_OTP_ATTEMPT_LIMIT_IP`; their defaults and behavior are unchanged.
