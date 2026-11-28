# Darsly Responsive Design Audit

## Scope and audit method

Baseline audit of the Angular 22 standalone frontend before responsive changes.
The repository is on `main` at `fed1ce575630adc05f11c34b7aa7cb56aaf05b82` with a clean
working tree. The frontend has 36 Angular HTML templates: the landing page and its sections,
authentication and workspace onboarding, teacher workspace pages, and the student portal.

Routes are declared in `client/src/app/app.routes.ts`; student routes are lazy-loaded from
`client/src/app/features/student-portal/student-portal.routes.ts`, and the landing page is
provided by `client/src/app/features/landing/landing.routes.ts`. Pages are standalone and
mostly use Tailwind utility classes directly in their templates. Global CSS and Tailwind v4
imports are in `client/src/styles.css`; there is no separate Tailwind config or shared breakpoint
configuration. The default utility breakpoints in use are `sm` (640px), `md` (768px), `lg`
(1024px), and `xl` (1280px). The only reusable UI component under `shared` is the custom select.
No component-specific stylesheet files were found.

The UI is Arabic and RTL throughout. LTR direction is applied locally to email addresses,
identifiers, dates, and monetary values; an English UI/localization mode was not found.
Tables already use overflow-contained horizontal scrolling rather than forcing the whole page
wide. Detail/create flows are routed sections rather than modal dialogs. No chart library or
canvas-based chart component was found.

The findings below are from static inspection unless stated otherwise. The production frontend
is protected by authentication/workspace guards and depends on backend data, so authenticated
visual verification requires a working test account and reachable API.

## Findings by feature

### 1. Landing Page

- **LP-1 — Low — static inspection.** `client/src/app/features/landing/components/hero/hero.component.html`
  and `client/src/styles.css`: the hero keeps a 600px minimum height and a 330px-tall visual
  below the `md` breakpoint; the floating cards and decorative orbits use absolute positioning.
  Browser checks at 320×568, 375×812, 430×932 and 768×1024 found no clipped hero text or
  horizontal overflow. The minimum height makes the opening section tall on short screens, but
  the content remains naturally scrollable; no change was warranted.
- **LP-2 — Low — static inspection.** `client/src/app/features/landing/components/features/features.component.html`:
  feature cards remain two columns below 640px. Checked at 320×568; Arabic headings and content
  wrap and remain legible.
- The landing navigation is sticky and its mobile menu is viewport-bounded from the preceding
  navbar work. At 320px, the mobile menu opened and closed with Escape; the header remained
  sticky at the top after scrolling.

### 2. Authentication

- `sign-in`, teacher sign-up, account-type selection, and student invitation sign-up use fluid
  `w-full` containers with maximum widths, stacked mobile forms, and minimum-height controls.
  No clear fixed-width or overflowing form issue was identified statically.
- **Not visually verified:** long validation/API messages and the multi-step invitation form at
  320×568, landscape/short-height screens, and 200% zoom.

### 3. Teacher Dashboard

- **TD-1 — High — static inspection.** `client/src/app/features/dashboard/dashboard.component.html`:
  the teacher sidebar is viewport-height (`h-dvh` on mobile and `h-screen` on desktop) and
  contains primary navigation, seven management links, workspace selection, and sign-out, but
  has no vertical overflow container. On short screens such as 320×568 or 1024×768 the lower
  links/actions may be below the visible sidebar and unreachable. Internal vertical scrolling
  with overscroll containment was added. **Authenticated visual verification of the drawer and
  footer remains pending.**
- Dashboard main content uses a bounded `minmax(0,1fr)` layout, responsive statistic grids, and
  `min-w-0`; no specific chart overflow issue was found. There is no chart library/canvas to
  audit.

### 4. Students

- **ST-1 — Low — static inspection.** `client/src/app/features/students/students.component.html`:
  the student table has a 720px minimum width. Its dedicated `overflow-x-auto` container keeps
  page width intact, but the table requires horizontal panning on phones (320–430px). Keep all
  data/actions accessible and verify the scroll affordance and touch use.
- List filters and edit forms stack on small screens; no fixed-width issue found.
- **ST-2 — Medium — static inspection.** The guardian search results in the student detail
  picker combine a potentially long name and contact value in one flex row; the name did not
  have a wrapping/min-width constraint. Added `min-w-0`, word wrapping, and bounded contact text.
  The picker pagination row now wraps. **Not visually reproduced.**

### 5. Guardians

- **GU-1 — Low — static inspection.** `client/src/app/features/guardians/guardians.component.html`:
  the 640px-minimum guardian table is horizontally scrollable inside its own container. Verify
  discoverability and touch scrolling at 320–430px.
- Guardian forms and details use responsive grids and wrapping; no concrete overflow found.

### 6. Subjects

- **SU-1 — Low — static inspection.** `client/src/app/features/subjects/subjects.component.html`:
  the 560px-minimum subjects table is contained in an `overflow-x-auto` wrapper. Verify scroll
  affordance at 320–430px.
- The subject filters and form stack at narrow widths.

### 7. Groups

- **GR-1 — Low — static inspection.** `client/src/app/features/groups/groups.component.html`:
  the 760px-minimum groups table is locally horizontally scrollable. Verify horizontal scrolling
  and access to row actions on 320–430px screens.
- Group filters and forms use one-column layouts below their breakpoints. Search result pickers
  are vertically scrollable; no wider page overflow was identified.
- **GR-2 — Medium — static inspection.** Subject and enrollment result buttons combined labels,
  statuses, and (for students) phone numbers in unbounded flex items. Long values could exceed
  the narrow picker width. Added shrink/wrap constraints while preserving all values/actions.
- **GR-3 — Medium — static inspection.** The subject and student-option pagination strips used
  non-wrapping three-item flex rows. They now wrap with a consistent gap on narrow screens.
  **Neither issue was visually reproduced.**

### 8. Enrollments

- **EN-1 — Low — static inspection.** Enrollment controls and roster/detail content are part of
  `client/src/app/features/groups/groups.component.html`. The enrollment detail is in a
  responsive grid, while any group roster table uses its containing horizontal-scroll strategy.
  Verify all row actions and enrollment controls at 320–430px; no enrollment-specific
  fixed-width layout was found.

### 9. Sessions

- **SE-1 — Low — static inspection.** `client/src/app/features/sessions/sessions.component.html`:
  the 760px-minimum sessions table uses a dedicated horizontal-scroll wrapper. Verify the table
  can be panned without page-level overflow at 320–430px.
- Filters and create/edit forms switch from one to two columns at `sm`; no fixed-width form
  issue found.
- **SE-2 — Medium — static inspection.** Group search results and their pagination used flex
  rows without wrapping constraints. Long group names could compete with status labels, and the
  three-item pagination row could exceed the available width on small phones. Added label wrapping
  and pagination wrapping. **Not visually reproduced.**

### 10. Attendance

- **AT-1 — Low — static inspection.** `client/src/app/features/attendance/attendance.component.html`:
  three attendance/session tables use 700–760px minimum widths in dedicated scroll wrappers.
  Verify horizontal panning and row-edit actions at 320–430px.
- Filter and record forms stack on small screens; no modal is used.

### 11. Invoices

- **IN-1 — Low — static inspection.** `client/src/app/features/finance/invoices.component.html`:
  the invoice list table is 880px minimum width and the allocations table is 500px minimum width;
  both are locally horizontally scrollable. Verify controls and financial columns at 320–430px.
- Invoice form/detail sections use responsive grids; no modal or fixed-width panel was identified.
- **IN-2 — Medium — static inspection.** Invoice/student selection values and the allocation
  section header lacked wrapping safeguards for long identifiers/contact values and narrow widths.
  Added wrapping constraints and allowed the section header and pagination to wrap. **Not visually
  reproduced.**

### 12. Payments

- **PA-1 — Low — static inspection.** `client/src/app/features/finance/payments.component.html`:
  the payments list is 900px minimum width and allocations are 500px minimum width, inside
  dedicated horizontal-scroll wrappers. Verify touch panning and details/actions at 320–430px.
- Create/detail form sections use responsive grids.
- **PA-2 — Low — static inspection.** Payment and invoice identifiers and financial summary
  amounts can be long single LTR text runs; the payment student picker also combined a name and
  phone in a fixed row. Added wrapping for identifiers/amounts and constrained picker text so
  values remain within narrow summary/detail cards. **Not visually reproduced.**

### 13. Reports

- **RE-1 — High — static inspection.** `client/src/app/features/reports/reports.component.html`:
  the sticky top header has a title, a seven-link wrapping navigation, and a workspace selector,
  but the header itself has no wrapping or gap strategy. At mobile/tablet widths the combined
  intrinsic widths can exceed the viewport or collide. The outer header now wraps and the
  navigation uses the available width below `xl`. Authenticated visual verification remains
  pending.
- **RE-2 — Low — static inspection.** The same template has two export buttons in a non-wrapping
  `flex gap-2` row. At 320px, labels and button padding may exceed the available content width.
  The action row now allows wrapping. Authenticated visual verification remains pending.
- Four report tables use 720px minimum widths with their own horizontal scroll containers.
  This preserves the page width; verify the scroll behavior on touch devices.
- Report summary/filter grids collapse at smaller sizes.

### 14. Student Portal

- **SP-1 — Medium — static inspection.** `client/src/app/features/student-portal/layout/student-portal-layout.component.html`:
  the mobile drawer has fixed viewport height and navigation plus a bottom context card, but no
  vertical overflow container. On short screens (320×568) the lower navigation/context actions
  may be clipped. Internal vertical scrolling with overscroll containment was added.
  **Authenticated visual verification that the context switch remains reachable is pending.**
- Portal cards and profile details use responsive grids. No portal table or chart overflow found.

### 15. Shared Components

- `client/src/app/shared/components/custom-select/custom-select.component.html` uses a fixed,
  viewport-positioned panel with a trigger-derived width, horizontal viewport clamping, and a
  bounded max-height. Static inspection found viewport-aware positioning; long-label and
  edge-of-viewport interaction still need visual testing.
- `client/src/app/features/workspace/workspace-selector.component.html` constrains the custom
  select to `w-56 max-w-full`; the small-mode status/name uses truncation. No fixed page width
  issue found.
- No shared modal/dialog component was found in the inspected feature/shared templates. Forms
  and edit flows render as routed or inline sections. The account menu is part of the landing
  navbar and is outside this authenticated-page implementation pass.
- Shared page content generally uses `max-w-*` containers. `client/src/styles.css` sets
  `body { min-width: 320px; }` and `html { overflow-x: clip; }`, which supports the requested
  320px minimum but can conceal root-level overflow; responsive checks should inspect element
  bounds and nested horizontal scrollers, not only document scroll width.

## Audit status before implementation

This baseline audit was completed before source changes. The implementation was limited to the
teacher/student sidebar scroll containers and reports header/action wrapping. Remaining
low-severity table findings are already isolated from page-level overflow; authenticated touch
verification is still needed before drawing conclusions about their usability.

## Responsive test matrix

Requested viewports: 320×568, 375×812, 430×932, 768×1024, 1024×768, 1280×720, 1440×900,
and 1920×1080, plus widths around 640/768/1024/1280 breakpoints. Test Arabic RTL throughout.
An English locale was not found; test LTR only for existing `dir="ltr"` fields and values.

| Area | Verification status |
|---|---|
| Landing page | Visually checked at all eight requested viewports; 640px breakpoint width also measured |
| Authentication | Pending; account flows and backend-dependent states |
| Teacher dashboard and authenticated feature pages | Pending; require a working authenticated browser session/API |
| Student portal | Pending; require an authenticated student context/API |
| Shared custom select | Pending long-option and near-edge viewport checks |

## Post-implementation record

### Changes made

- `client/src/app/features/dashboard/dashboard.component.html`: added vertical scrolling and
  overscroll containment to the teacher sidebar so its navigation remains reachable on short
  screens.
- `client/src/app/features/student-portal/layout/student-portal-layout.component.html`: added
  the same contained scrolling behavior to the student portal sidebar.
- `client/src/app/features/reports/reports.component.html`: allowed the sticky header/navigation
  and export actions to wrap at narrow widths.
- No routes, authentication behavior, data fetching, business rules, or backend files changed.

### Verification

- `npm test -- --watch=false`: passed, 165 tests across 15 files.
- `npm run build`: succeeded. The existing initial-bundle budget warning remains (512.58 kB
  against the 500 kB warning budget).
- Browser visual checks and page-width measurements were performed on the public landing page at
  320×568, 375×812, 430×932, 768×1024, 1024×768, 1280×720, 1440×900, and 1920×1080.
  The 640px breakpoint was also measured. At all tested widths, document scroll width did not
  exceed the viewport. Screenshots were captured after changes at the eight requested sizes;
  no before-change screenshots were captured.
- The mobile landing navigation opened at 320px, closed on Escape, and the header remained at
  the top after scrolling. The feature cards were visually checked at 320px; text wrapped
  without clipping.
- The browser was unauthenticated: the account-status request returned HTTP 401. Therefore
  authenticated dashboard, report, student portal, table, custom-select, and form interactions
  were not visually verified. No authentication bypass or test account was used.
- Browser console also showed Angular NG0913 warnings for the existing logo image dimensions.
  These and the unauthenticated 401 were not caused by the responsive template edits.

### Remaining verification

- Visually verify the teacher/student drawers, report header and export actions, data tables,
  dialogs, forms, and custom-select behavior with an authorized test session.
- Verify LTR rendering for the existing direction-specific values; the application does not
  expose an English UI locale.
- Table horizontal scrolling remains intentionally contained within table wrappers and needs
  authenticated touch-device usability checks.

## Authenticated-page implementation phase

### Pages and components inspected

Static inspection covered the teacher dashboard; student and guardian lists, detail views, and
forms; subjects; groups and enrollment; sessions; attendance; invoice, payment, and finance
overview pages; reports; student-portal layout and overview/groups/schedule/attendance/profile
views; the shared custom select and workspace selector; and the global Tailwind/CSS setup.
Tables, forms, search-result pickers, pagination, navigation, loading/error/empty states, and
responsive width/overflow utilities were reviewed. No backend, route, or business-logic changes
were made.

### Changes in this phase

- `client/src/app/features/groups/groups.component.html`: made narrow pagination rows wrap and
  constrained long subject/student result labels and contact values.
- `client/src/app/features/sessions/sessions.component.html`: made the group-option pagination
  responsive and allowed long group names to wrap beside their statuses.
- `client/src/app/features/students/students.component.html`: constrained guardian result text
  and allowed its pagination controls to wrap.
- `client/src/app/features/finance/invoices.component.html`: constrained long student/contact
  values and invoice identifiers; allowed pagination and the allocation header to wrap; made
  invoice amounts wrap within detail cards.
- `client/src/app/features/finance/finance-overview.component.html` and
  `client/src/app/features/finance/payments.component.html`: allowed long financial amounts and
  payment identifiers to wrap within narrow summary/detail cards; constrained long student
  picker values and wrapped pagination rows.

### Verification state

| Classification | Areas |
|---|---|
| Audited and visually verified | Landing page at the eight prior requested viewports; mobile menu and sticky header behavior (recorded above). |
| Audited, not visually verified | Authenticated dashboard, students/guardians, academic management, finance, reports, student portal, shared select/workspace selector, and the template changes in this phase. |
| Not yet audited | No additional authenticated template area in the stated scope was identified as unaudited by static inspection. English UI localization is not present. Authenticated data-dependent states and touch behavior still require manual testing. |

No valid authenticated browser session was available, and the browser returned HTTP 401 for the
account-status request. The authenticated-page changes therefore have **not** been visually
verified at the requested 320, 375, 430, 640, 768, 1024, 1280, or 1440px widths. No test account
was created and no authentication bypass was used. Previous public-page viewport measurements
must not be treated as verification of these authenticated changes.

### Tests and build for this phase

- `npm test -- --watch=false`: passed, 165 tests across 15 files.
- `npm run build`: succeeded; initial bundle is 512.68 kB, 12.68 kB above the existing 500 kB
  warning budget.
- `git diff --check`: passed.

## Authenticated visual verification attempt — 2026-11-28

- The frontend was already running at `http://localhost:4200/`; the backend was already running
  on port 3000 and `GET /health` returned HTTP 200. No duplicate services were started.
- The browser opened the public landing page and showed sign-in/sign-up links. Its account-status
  request returned HTTP 401, confirming there is no authenticated session in the available
  browser.
- No authorized teacher test account credentials or authenticated teacher session were available.
  A historical production account mentioned in an earlier task is not a test account and was not
  used. No account was created, no credentials were requested or entered, and no authentication
  behavior was bypassed.
- Consequently, the Dashboard, Students, Guardians, Groups, Sessions, Attendance, Finance,
  Invoices, Payments, and Reports pages were not opened. No authenticated viewport checks or
  screenshots were produced at 320, 375, 430, 768, 1024, or 1440px.
- No authorized student session or selected student context was available; the Student Portal
  was not opened.

**Access needed to resume:** an already-authenticated browser session for a designated teacher
test account (or local access to that pre-provisioned non-production account so the user can sign
in). The Student Portal additionally requires an authorized student session with a valid selected
student context. Do not send passwords in chat.

## Priority Teacher Dashboard audit

### Audit scope and findings

Static inspection covered `client/src/app/features/dashboard/dashboard.component.html` and
`dashboard.component.ts`, the dashboard summary/activity contracts in
`client/src/app/core/services/report.service.ts`, session/group/subject lookups in
`client/src/app/core/services/learning.service.ts`, workspace selection, and global responsive
styles. The dashboard is a standalone Angular component using Signals and RxJS. It has no
component-specific stylesheet, chart, canvas, or data table; its summary, upcoming sessions,
and recent activity are loaded from existing services. No backend or API contract changes are
needed.

- **TD-2 — High — static inspection.** The existing dashboard summary contract includes
  attendance counts, denominator, and attendance rate, but the dashboard rendered only student,
  group, session, and payment cards. Teachers therefore could not see the supported attendance
  summary on the dashboard. Root cause: the dashboard metric list and renderer omitted the
  already-supported attendance fields. Affected: all viewport widths. Files:
  `dashboard.component.ts`, `dashboard.component.html`, and the existing contract in
  `report.service.ts`. **Fixed:** added a fifth card using the existing attendance rate and
  attended/denominator values; the statistic and skeleton grids now both use five columns at
  `xl`. No endpoint, data contract, or calculation changed. Verification: build and existing
  tests pass; no visual verification.
- **TD-3 — Medium — rendered copy/static inspection.** The welcome text says summaries will
  appear when data integration becomes available, while the authenticated dashboard view showed
  populated summary cards. This stale copy implied the displayed API-backed data was not
  connected. Root cause: outdated welcome copy. Affected: all viewport widths. File:
  `dashboard.component.html`. **Fixed:** replaced it with neutral guidance about the dashboard
  sections and indicators. Verification: the contradiction was observed in the rendered
  dashboard context; no screenshot or viewport verification.
- **TD-4 — Low — static inspection.** The outstanding-balance value is an LTR-formatted amount
  inside a narrow statistic card without a wrapping rule. A long amount/currency string could
  exceed the card at 320px. Root cause: the amount had no wrapping constraint. Affected:
  320–430px, especially 320px. File: `dashboard.component.html`. **Fixed:** the amount now wraps
  within its card. Verification: static inspection and build only.
- **TD-5 — Medium — static inspection.** The mobile sidebar appears before the menu trigger in
  DOM order, but opening it did not move keyboard focus into the drawer; Escape and backdrop
  dismissal also did not return focus to the trigger. Keyboard users could tab into page content
  while the drawer was open. Root cause: the drawer's DOM position did not match the trigger's
  keyboard order and no focus handling was implemented. Affected: mobile/tablet widths below
  1024px. Files: `dashboard.component.ts` and `dashboard.component.html`. **Fixed:** focus moves
  to the first primary navigation link when the drawer opens, Tab/Shift+Tab stay within the mobile
  drawer, and dismissal restores focus to the trigger. The trap is released when the viewport
  enters the desktop breakpoint. Verification: build and existing tests pass; no visual or
  interactive browser verification.

The existing responsive structure was also reviewed: the sidebar has contained vertical
scrolling; desktop uses a 260px sidebar with a `minmax(0,1fr)` content column; the header and
welcome section constrain/truncate or wrap identity text; session and activity content use
flexible columns; feature cards collapse to one column and tables/charts are absent. No additional
static horizontal-overflow defect was confirmed in those areas. Sidebar/header interaction,
long Arabic names, and narrow-screen card sizing still require visual testing.

### Fixes and verification status

- TD-2 through TD-5 are implemented in
  `client/src/app/features/dashboard/dashboard.component.ts` and
  `client/src/app/features/dashboard/dashboard.component.html`. The new attendance card renders
  the existing API rate (or an em dash when the rate is null) and the existing attended and
  denominator counts (or the no-counted-records state). The payment amount is allowed to wrap.
  The mobile drawer now manages keyboard focus and cleans up a pending focus callback if it closes
  or is destroyed.
- `npm test -- --watch=false`: passed, 165 tests across 15 files. There is no dashboard-specific
  spec file; no new spec was added.
- `npm run build`: succeeded. The existing initial-bundle budget warning remains at 512.68 kB,
  12.68 kB over the 500 kB warning budget.
- `git diff --check`: passed. No backend, route, authentication, or business-rule changes were
  made.
- The available browser context is signed in, but it is not confirmed to be an authorized
  non-production test account (prior audit notes identify the account as a production account).
  Although the development frontend proxies `/api` to the local backend, the account/data
  authorization is not established. No structured viewport/interactions testing, screenshot
  capture, or data-changing action was performed after recognizing this limitation.
- **No responsive viewport has been visually verified in this pass.** The 320, 375, 430, 640,
  768, 1024, 1280, and 1440px checks remain pending an authorized teacher test session.
- No English UI locale was found; RTL is the supported dashboard direction. LTR amount handling
  is covered by static inspection only.

## Select and dropdown layout audit

### Components and pages inspected

- The shared `app-custom-select` in
  `client/src/app/shared/components/custom-select/custom-select.component.html` and
  `custom-select.component.ts` is used by Students (including Add/Edit Student and the guardian
  relationship forms), Guardians, Subjects, Groups/Enrollments, Sessions, Attendance,
  Invoices, Payments, and the shared workspace selector.
- No native HTML `<select>` controls were found in the application templates.
- Add Student is a routed form in `client/src/app/features/students/students.component.html`.
  Its fields include name, phone, email, school, grade, status, and notes. Status is its only
  select. The form and its ancestors have no clipping/scroll container or transform; the select
  trigger is full-width and the menu is removed from normal flow.
- The landing account menu and mobile navigation are separate dropdown patterns in
  `client/src/app/features/landing/components/navbar/navbar.component.html`. The account panel
  is absolutely positioned, viewport-width bounded, and internally scrollable; the mobile nav
  is an absolute full-width panel. No common shared-select logic is used there.

### Findings and root causes

- **SD-1 — Medium — static inspection.** The shared select uses a fixed-position listbox, which
  does not add page height or resize its form. However, the listbox remains a DOM descendant of
  the select. A transformed ancestor establishes a containing block for fixed descendants, and
  an overflow container can then clip the panel. This applies to the workspace selector inside
  the translated, `overflow-y-auto` teacher dashboard drawer. The Add Student form itself has no
  such ancestor, but it shares this component. Affected: pages using `app-custom-select`,
  especially the dashboard drawer at widths below 1024px. Files: shared custom-select template
  and component TypeScript; dashboard and workspace-selector templates provide the affected
  ancestor context. Fix: use the browser top layer for the existing listbox where supported,
  retaining the current fixed positioning as a fallback. Selection, search, validation, and
  keyboard logic remain unchanged.
- **SD-2 — Low — static inspection.** `updatePanelPosition()` clamps the menu to 240px but also
  imposes an 80px minimum even when the actual free space is smaller. This can overlap the
  trigger or exceed the available viewport space on short screens. Affected: narrow-height
  viewports and triggers near a viewport edge. File: shared custom-select component TypeScript.
  Fix: account for the menu gap and clamp the maximum height to the actual available space,
  without an 80px floor.
- No Add Student-specific width, overflow, or form-layout defect was found statically. Long
  option labels already wrap; the panel already uses internal vertical scrolling and clamps its
  width to the trigger and viewport.

### Fixes and verification status

- **SD-1 fixed:** the existing listbox now uses the native manual Popover top layer when supported,
  so it can overlay transformed or overflow-clipping ancestors. The existing fixed-position
  behavior remains as a fallback. Trigger-relative width, viewport clamping, RTL label wrapping,
  internal scrolling, selection, validation, and keyboard handlers are preserved.
- **SD-2 fixed:** panel positioning now accounts for the trigger gap and viewport padding, and
  caps height to available space instead of forcing an 80px minimum. Added a focused positioning
  test to the existing `client/src/app/app.spec.ts`; no new spec file was created.
- The Add Student form was inspected statically. Its status menu uses the shared component, and
  its form ancestry has no clipping/transform issue. No page-specific workaround was needed.
- `npm test -- --watch=false`: passed, 166 tests across 15 files, including the new narrow-space
  and near-viewport-edge positioning case and existing selection/keyboard coverage.
- `npm run build`: succeeded. The initial bundle is 512.70 kB, 12.70 kB over the existing 500 kB
  warning budget.
- `git diff --check`: passed.
- Static inspection covered RTL direction, parent overflow/transform contexts, option wrapping,
  panel width, maximum height, and existing keyboard/selection tests.
- No authorized teacher test session is available for this phase. No menu was opened in the
  authenticated application, and no screenshots or actual browser viewport checks were made.
  The requested 320, 375, 430, 768, 1024, and 1280px-and-above checks remain pending, including
  document scroll-width comparisons with the menu both open and closed.
- The fixed-position fallback for browsers without the Popover API was not visually verified;
  its behavior under transformed, overflow-clipping ancestors remains a compatibility risk.

## Select overflow and workspace navigation follow-up

### Select root cause

The shared-select menu already leaves normal document flow, but its fixed-position panel remains
inside the component DOM unless promoted to the Popover top layer. In the mobile teacher drawer,
the workspace select is inside a translated, vertically scrollable sidebar, so a fixed panel can
be positioned relative to that ancestor or clipped. Its viewport-width calculation also used
`window.innerWidth`, which can include a desktop scrollbar, and the short-space height floor could
overlap the trigger. Add Student uses the same component, but its form ancestors have no clipping
or transform styles; no Add Student-specific cause was found.

The shared menu uses the Popover API top layer when supported, so it overlays transformed or
clipping ancestors. Its fixed-position fallback remains for browsers without Popover support.
Horizontal positioning now uses `document.documentElement.clientWidth` (falling back to
`window.innerWidth`) so scrollbar width is not included in the available menu space. Height remains
clamped to the available space above or below the trigger, with scrolling contained in the menu.
Students, Sessions, and Add Student all use this same shared component; no page-specific workaround
was added. The fallback path can still be affected by transformed or clipping ancestors in browsers
without Popover support and needs browser-level compatibility verification.

### Main navigation root cause

The authenticated feature pages render separate, duplicated header navigation rows. They use
different wrapping and item styles, and the row is not a bounded horizontal scroller. At narrow
widths this creates crowded multi-row navigation and inconsistent active states. Several pages
also lacked a current-page link; the finance overview marked Invoices active instead of its own
route. The current route inventory contains no Teachers-management route, so none will be added.

Applied one scoped shared navigation style to the feature-header navs on Students, Guardians,
Groups, Sessions, Attendance, Subjects, Finance, Invoices, Payments, and Reports. At narrow widths
the links remain a single bounded, horizontally scrollable row; desktop retains the inline header
layout. Item height, spacing, typography, focus treatment, and active styling are consistent, with
RTL inherited from each page. The workspace selector follows the page title and precedes the nav on
narrow screens. All existing routes remain; current-page links are now explicit on Finance, Invoices,
Payments, and Reports. Finance no longer marks Invoices as active. No Teachers-management route was
found and none was invented. The dashboard sidebar was not changed in this follow-up.

### Files changed

- `client/src/app/shared/components/custom-select/custom-select.component.ts`: use the visible
  document width for horizontal panel clamping.
- `client/src/app/app.spec.ts`: cover menu positioning when the visible width is narrower than
  `window.innerWidth`.
- `client/src/styles.css`: add shared, scoped navigation styling.
- `client/src/app/features/students/students.component.html`
- `client/src/app/features/guardians/guardians.component.html`
- `client/src/app/features/groups/groups.component.html`
- `client/src/app/features/sessions/sessions.component.html`
- `client/src/app/features/attendance/attendance.component.html`
- `client/src/app/features/subjects/subjects.component.html`
- `client/src/app/features/finance/finance-overview.component.html`
- `client/src/app/features/finance/invoices.component.html`
- `client/src/app/features/finance/payments.component.html`
- `client/src/app/features/reports/reports.component.html`

### Verification status

The select geometry has a focused component test for the visible viewport-width clamp. Automated
tests passed: 166 tests across 15 files. The production build passed; its initial bundle is
513.81 kB, exceeding the configured 500 kB budget by 13.81 kB (a warning, not a build failure).
`git diff --check` passed. No authorized test session is available for visual checks: no dropdown
was opened in the authenticated app, and no screenshots or live
`document.documentElement.scrollWidth` measurements were produced. The requested widths (320, 375,
390, 430, 440, 768, 1024, and 1280px+) remain pending visual verification.

## Global layout and Students overflow follow-up

### Confirmed Students root cause

At 440px, the authenticated Students page had `window.innerWidth` and
`document.documentElement.clientWidth` of 440px, but the document root reported a 631px
`scrollWidth`; `body.scrollWidth` remained 440px and `scrollX` was 0. The RTL table has a 720px
minimum width inside its own horizontal scroller. That oversized table's RTL overflow contributed
to the document-root width metric even though the table was internally scrollable. Applying
`contain: layout` to the existing `.rtl-table-scroll` wrapper contained that overflow: after the
change, both root and body `scrollWidth` measured 440px while the table remained 720px wide and
internally scrollable.

The Status Select was not the cause of the Students shift. Before and after selecting “Active,”
the root and body widths stayed at 440px with `scrollX` at 0. With the Select open, its menu
aligned with its trigger and opening it did not alter the page dimensions. It remains a fixed
Popover top-layer overlay; the component's selection behavior was unchanged.

### Shared layout changes

- The document root, teacher sidebar, and Student Portal sidebar now visually hide scrollbar
  indicators without changing their scrolling overflow behavior. The feature navigation keeps its
  bounded horizontal scrolling with hidden indicators.
- The existing RTL table scrollers use layout containment rather than hiding or clipping overflow.
- Feature-page headers use a shared responsive grid class: title and workspace selector occupy the
  RTL right and left areas, with navigation centered in the available desktop column. Narrow
  layouts place navigation on its own bounded, horizontally scrollable row.
- No routes, permissions, APIs, business logic, or navigation destinations were changed.

### Files changed

- `client/src/styles.css`
- `client/src/app/features/dashboard/dashboard.component.html`
- `client/src/app/features/student-portal/layout/student-portal-layout.component.html`
- `client/src/app/features/students/students.component.html`
- `client/src/app/features/guardians/guardians.component.html`
- `client/src/app/features/groups/groups.component.html`
- `client/src/app/features/sessions/sessions.component.html`
- `client/src/app/features/attendance/attendance.component.html`
- `client/src/app/features/subjects/subjects.component.html`
- `client/src/app/features/finance/finance-overview.component.html`
- `client/src/app/features/finance/invoices.component.html`
- `client/src/app/features/finance/payments.component.html`
- `client/src/app/features/reports/reports.component.html`

### Verification

**Static inspection:** Main page scrolling belongs to the document root; both sidebars retain
their existing independent vertical overflow. The shared Select renders as a fixed Popover
top-layer overlay, and the RTL table remains inside its own horizontal scroller.

**Browser verification:** An authorized teacher session was available for targeted checks at
440px. Students was checked closed, open, and after selecting “Active”; its root/body widths
stayed 440px. The Add Student form was checked with the Select closed: main width was 440px,
form width was about 366px, and all fields stayed within x=37–403. Its Status Select was opened
and measured aligned to the trigger (x=37–403); opening it did not add horizontal page overflow.
Long-list scrolling is supported by the component's internal
`overflow-y-auto` and max-height styles; a long list was not exercised in this check. Before/after
Students screenshots (closed and open Select states) and an Add Student closed-form screenshot
were captured in the browser session; they are not stored
as repository files.

**Automated checks:** `npm test -- --watch=false` passed (166 tests across 15 files),
`npm run build` passed with a 514.99 kB initial bundle (14.99 kB above the existing 500 kB
warning budget), and `git diff --check` passed.

### Remaining verification

Only the 440px Students and Add Student states received browser checks in this follow-up.
The requested widths 320, 375, 390, 430, 768, 1024, 1280, and 1440px remain unverified in an
authenticated session. Dashboard and Student Portal scrolling/keyboard behavior, desktop navbar
centering, Sessions dropdowns, and browser-level touch/wheel/keyboard scrolling also remain
unverified. After the targeted 440px checks, the browser returned to the public landing page;
further authenticated checks would require an authorized teacher session. No account was created,
authentication was bypassed, or credentials were entered.

## Onboarding / Getting Started page UI

### Illustration asset investigation

The default onboarding step used `/assets/journey-1.webp` (`journey-1.webp`, 512×512). Browser
canvas inspection found no transparent pixels and 113,960 pure-white pixels, confirming that the
white rectangle is baked into the image rather than caused by the figure styles. The repository
already contains `/assets/teacher-3d.png`, a transparent 1024×1536 Darsly teacher illustration.
Visual comparison confirmed it matches the welcome pose and tablet from the original artwork.
The first journey step now uses that existing approved asset; no filter or blend mode was added.
The image uses `object-fit: contain`, and its caption now sits below it so the head, hands, and
feet remain unobscured.

The other five journey images (`journey-2.webp` through `journey-6.webp`) also have opaque
backgrounds. The available transparent teacher cutouts were not substituted for those
context-specific scenes without a confirmed match. Recommend supplying matching transparent
replacements for those five images rather than removing their backgrounds with CSS filters.

### Layout and interaction changes

- On mobile, the six steps are a compact, RTL horizontal scroller above the content card. Its
  scrollbar indicator is hidden with the existing `.scrollbar-hidden` utility; horizontal
  scrolling and all six buttons remain available.
- At tablet and desktop widths, the step list stays on the right and the content card on the left.
  At tablet widths the columns are proportional; the card's text and illustration split into
  columns at the wider breakpoint.
- Step buttons use consistent icon sizing, spacing, active styling, and `aria-current="step"`.
  The existing selected-step state, ordering, next/previous controls, and progress indicators are
  unchanged. The component has no completion state, so steps are not marked completed.
- The illustration panel now uses a light-green surface. The image is contained without scaling
  or cropping, and its caption no longer overlays the artwork.

### Files changed

- `client/src/app/features/landing/data/journey.data.ts`
- `client/src/app/features/landing/components/teacher-journey/teacher-journey.component.html`
- `client/src/app/app.spec.ts` (updated the existing journey-image assertion)

### Verification

**Browser screenshots:** Before-and-after screenshots were captured at 320px mobile and 1440px
desktop. The desktop after screenshot shows the full transparent illustration, right-side steps,
left-side card, and non-overlapping caption. Mobile after screenshots show the horizontal step
scroller and the contained illustration. Screenshots are available in the browser session, not
stored as repository files.

**Live browser viewports:** Tested 320, 375, 390, 440, 768, 1024, 1280, and 1440px. At every
width, `document.documentElement.scrollWidth` and `document.body.scrollWidth` matched the viewport.
RTL was active throughout. At widths through 440px, navigation was above the card and internally
scrollable; at 768px and wider, the navigation was to the right of the card. At 320px, selecting
step six scrolled it into view without widening the document. Next, Previous, and the step-six
disabled-next state were exercised in the browser.

**Automated checks:** `npm test -- --watch=false` passed all 166 tests across 15 files. The
production build passed; its initial bundle is 515.55 kB, 15.55 kB above the existing 500 kB
warning budget. `git diff --check` passed; the audit text also has no trailing whitespace.

**Console:** No runtime errors were observed. Angular emitted existing `NG0913` image-size
warnings for the large Darsly logo and 1024×1536 teacher image; the latter is also used by the
landing hero.

### Remaining issues

The step-two through step-six source images still contain white backgrounds. Their current
context-specific scenes remain unchanged pending matching transparent artwork. Browser
verification covered the requested widths and the default welcome illustration; individual
artwork replacement suitability for those remaining five steps was not asserted.
