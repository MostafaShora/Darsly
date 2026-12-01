# Student Invitation & Teacher Approval Workflow Implementation

## 1. Architecture

The existing Phase 8 implementation remains the source of truth:

- Backend models: `StudentInvitation`, `StudentInvitationRedemption`, `StudentAccountLink`.
- Backend services: invitation creation/revoke, redemption/OTP, provider delivery, approval/rejection.
- Backend authorization: JWT/Workspace context plus `requireWorkspaceAccess()`.
- Frontend: existing public student sign-up, Student Invitation Angular service, Students page, Dashboard layout.
- Email: shared Nodemailer SMTP provider with environment-driven transport and sender settings.

The implementation did not replace authentication, Workspace isolation, or existing Student/Account models.

## 2. Gap analysis

Before implementation, the backend already supported:

- Secure 7-day invitation creation and raw-secret one-time creation responses.
- Workspace-scoped invitation list/detail/revoke.
- One redemption per invitation, claim-token hashing, OTP sending/verification and resend limits.
- Teacher approval/rejection and transactional `StudentAccountLink` activation.
- Public student invitation sign-up, existing-account linking, and waiting/active/rejected states.

The gaps were:

- No active-invitation reuse policy in the creation service.
- No explicit rejection of invitation creation for Students without email.
- No invitation-email endpoint or Arabic invitation email template.
- No Angular management dialog on the Students page.
- No dedicated Angular approval page or route.
- No approval badge/count in teacher navigation.
- No `secret` query parameter handling in the existing Student sign-up page.
- Missing root `base href`, causing nested routes to resolve assets relative to `/sign-up/`.
- No SMTP `.env.example` at that stage (added with the SMTP migration).

## 3. APIs

Existing APIs remain unchanged:

- `POST /api/workspaces/:workspaceId/student-invitations`
- `GET /api/workspaces/:workspaceId/student-invitations`
- `GET /api/workspaces/:workspaceId/student-invitations/:invitationId`
- `PATCH /api/workspaces/:workspaceId/student-invitations/:invitationId/revoke`
- `GET /api/workspaces/:workspaceId/student-invitation-approvals`
- `POST /api/workspaces/:workspaceId/student-invitation-approvals/:redemptionId/approve`
- `POST /api/workspaces/:workspaceId/student-invitation-approvals/:redemptionId/reject`
- `POST /api/student-invitation-redemptions`
- `POST /api/student-invitation-redemptions/:redemptionId/otp`
- `POST /api/student-invitation-redemptions/:redemptionId/verify`
- `POST /api/student-invitation-redemptions/:redemptionId/register`
- `POST /api/student-invitation-redemptions/:redemptionId/claim-existing-account`
- `POST /api/student-invitation-redemptions/:redemptionId/status`

Added API:

- `POST /api/workspaces/:workspaceId/student-invitations/:invitationId/send-email`

The creation body now accepts:

```json
{
  "studentId": "<ObjectId>",
  "replaceActive": false
}
```

`replaceActive` is optional. Its default is `false`. An active invitation is reused and no raw secret is returned in a reuse response. When `replaceActive=true`, an active invitation is revoked and a replacement secret is returned once.

The email endpoint accepts the raw secret only in the authenticated teacher request and never stores or logs it. It sends the registration URL and expiration date to the active Student's stored email.

## 4. Invitation and approval states

Invitation effective states remain:

- `active`
- `expired`
- `revoked`
- `consumed`

The frontend also expresses lifecycle guidance:

- No invitation created.
- Active invitation.
- Email delivery succeeded.
- Expired, revoked, or consumed invitation.
- Waiting for teacher approval.
- Student account activated.

Approval states:

- `pending` in the queue
- `approved`
- `rejected`
- `consumed`

Only OTP-verified, Workspace-active, Student-active requests enter the approval queue.

## 5. Teacher journey

1. Open a Student detail page.
2. Choose **دعوة الطالب**.
3. The app loads existing invitations for that Student.
4. An active invitation is reused by default.
5. The dialog presents Student name, email, status, expiration, copy-link, email, cancel, and replacement actions.
6. Because the backend never stores or exposes an old secret, reusing an active invitation does not recover a secret. The teacher can explicitly replace it to receive a new link.
7. A confirmation is required before revocation.
8. A dedicated **طلبات انضمام الطلاب** page lists OTP-verified requests for the active Workspace.
9. Approve/reject actions use confirmation dialogs and prevent repeated submission.
10. The Dashboard and teacher navigation show the queue count only when it is greater than zero.

## 6. Student journey

1. Open `/sign-up/student?secret=<raw-secret>`.
2. The page extracts the query secret into the invitation form.
3. The backend validates the invitation, expiry, revocation, consumption, Workspace, and Student.
4. The student requests OTP delivery to the email already stored on the Student record.
5. The student verifies the six-digit OTP.
6. The student creates a student-only account or authenticates and links an existing matching account.
7. Existing matching account linking requires the authenticated account email to match the Student email.
8. The page waits for teacher approval.
9. Approval activates the `StudentAccountLink` if the account is already bound or leaves approval pending if registration is still absent.
10. The Student Portal remains unavailable until activation.

## 7. Email configuration

Configure the backend SMTP transport with these runtime environment variables:

```text
SMTP_HOST
SMTP_PORT
SMTP_SECURE
SMTP_USER
SMTP_PASS
SMTP_FROM_EMAIL
SMTP_FROM_NAME
FRONTEND_ORIGIN
```

`backend/.env.example` contains placeholders only. `SMTP_FROM_NAME` defaults to `Darsly`; all other SMTP values are required and validated before delivery.

The backend also supports these optional OTP budget variables (defaults are applied when they are unset):

```text
STUDENT_OTP_SEND_LIMIT_EMAIL
STUDENT_OTP_SEND_LIMIT_IP
STUDENT_OTP_FAIL_LIMIT_EMAIL
STUDENT_OTP_ATTEMPT_LIMIT_IP
```

Email delivery:

- Uses the single shared Nodemailer SMTP transport.
- Fails closed with HTTP 503/409 when configuration or delivery is unavailable.
- Uses 10-second SMTP connection, greeting, and socket timeouts.
- Does not return or log OTP or invitation secrets. Provider diagnostics redact recipient addresses and codes.
- Does not create an invalid invitation as a side effect of delivery failure.

SMTP configuration and delivery diagnostics use the settings documented above; no provider credentials or recipient data are logged. Environment changes in Vercel require a new deployment to take effect. Never copy production secrets into source control.

The SMTP migration updates `backend/src/services/student-invitation-email.service.ts`, both invitation/OTP service paths, the invitation controller's request-ID forwarding, backend dependencies, and `backend/test/phase8-4.test.ts`. The legacy invitation and OTP API contracts remain unchanged.

## 8. Files changed

Backend:

- `backend/src/services/student-invitation.service.ts`
- `backend/src/controllers/student-invitation.controller.ts`
- `backend/src/routes/student-invitation.route.ts`
- `backend/src/validators/student-invitation.validation.ts`
- `backend/src/services/student-invitation-email.service.ts`
- `backend/src/services/student-invitation-approval.service.ts`
- `backend/test/phase8-2.test.ts`

Frontend:

- `client/src/index.html`
- `client/src/app/app.routes.ts`
- `client/src/app/core/models/student-invitation.models.ts`
- `client/src/app/core/services/student-invitation.service.ts`
- `client/src/app/core/services/student-invitation.service.spec.ts`
- `client/src/app/features/students/students.component.ts`
- `client/src/app/features/students/students.component.html`
- `client/src/app/features/auth/pages/student-invitation-sign-up/student-invitation-sign-up.component.ts`
- `client/src/app/features/student-approvals/student-approvals.component.ts`
- `client/src/app/features/student-approvals/student-approvals.component.html`
- `client/src/app/features/dashboard/dashboard.component.ts`
- `client/src/app/features/dashboard/dashboard.component.html`

## 9. Tests and verification

Backend:

- 37 focused invitation/redemption/OTP/approval tests passed.
- Backend source type-check passed.
- Existing tests cover active/expired/revoked invitations, OTP success/failure/lock, shared limits, Workspace isolation, transactions, duplicate links, and pre-approval access denial.

Frontend:

- Angular 167 tests passed across 15 test files.
- Angular application type-check passed.
- Angular production build passed.
- Initial bundle is 516.80 kB, 16.80 kB above the existing 500 kB warning budget.
- `git diff --check` passed.

Browser:

- `/students` was loaded in an authorized teacher session at 390px and showed no page horizontal overflow.
- `/student-approvals` was loaded in the authorized session at 390px and displayed the real Empty State.
- `/sign-up/student?secret=<64-hex>` was loaded and confirmed the secret field received the query value.
- The public route initially exposed missing `/sign-up/main.js` and `/sign-up/styles.css` asset URLs; adding the root `<base href="/">` fixed nested-route asset resolution.
- No real invitation, OTP, account, approval, or email was created or sent.

## 10. Project settings required

The project owner must configure:

1. `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASS` from the chosen SMTP provider.
2. `SMTP_FROM_EMAIL` authorized by that provider and optional `SMTP_FROM_NAME`.
3. `FRONTEND_ORIGIN` for production registration links.
4. MongoDB transaction support and deployed schema indexes.
5. Any optional OTP limits different from the defaults documented above.

Set all SMTP variables in the backend Vercel project's Production environment and redeploy after changing them. Test first with a designated mailbox and inspect the sanitized SMTP diagnostic if delivery fails. No real Production SMTP delivery was performed for this change.

The existing backend `.env` was not modified.
