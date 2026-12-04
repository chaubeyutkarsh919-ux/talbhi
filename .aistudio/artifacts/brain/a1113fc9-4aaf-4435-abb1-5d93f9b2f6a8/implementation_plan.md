# Dedicated Admin Login Option on the Unified Sign-In Page

Add an explicit **Administrator Sign-In** option directly on the existing unified sign-in card so the administrator has a clear, dedicated entry point alongside standard Google sign-in and guest browsing, while keeping Firebase Custom Claims verification (`admin === true`) as the sole source of truth and routing verified admins straight to the Operations Dashboard (`/admin`).

## User Review & Critical Decisions

> [!IMPORTANT]
> The landing route has been confirmed. Because the authentication method and non-admin denial behavior questions were skipped, the plan uses the two recommended security defaults below unless you specify changes during review.

- **Confirmed Decision — Admin Landing Route**: Verified administrators who sign in through the Admin Login option will land directly on the **Operations Dashboard (`/admin`)**, with single-click access from there to **Storefront & Texting Studio (`/admin/studio`)**.
- **Recommended Default — Authentication Method**: Clicking **Administrator Login** uses **Firebase Google Sign-In** followed by a forced Firebase ID token claim refresh (`admin === true`) and server session sync. If server MFA or step-up passcode verification is enabled for the admin account, the flow seamlessly hands off to the existing verification gate before unlocking `/admin`.
- **Recommended Default — Unauthorized Sign-In Handling**: If an account without the verified `admin === true` custom claim signs in through the dedicated **Administrator Login** option, the app immediately signs the account out and displays a clear inline access-denied alert on the sign-in card rather than granting partial access or silently redirecting.

---

## 1. Overview & Core Concept

- **What It Does**: Adds an interactive **Account Access** mode switch and dedicated **Administrator Login** action inside the existing TALBHI sign-in card, preserving the unified single-page login architecture without creating a separate login URL or bypassing role verification.
- **Target Audience / Persona**: The single authorized TALBHI store administrator signing in to manage dispatch operations, customer orders, catalog stock, and one-sided messaging, plus standard customers and delivery partners using the primary sign-in flow.
- **Key Value**: Makes administrator access immediately discoverable on the sign-in screen while enforcing strict claim-based authorization (`admin === true`), preventing accidental customer entry into the admin portal, and preserving zero-friction customer/partner login.

---

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Standard Customer / Delivery Partner Flow**: Lands on the sign-in card with **Standard Sign-In** active (default). Clicking **Continue with Google** authenticates via Google and routes automatically by trusted token claims (`/customer` or `/delivery`), or clicking **Browse Catalog as Guest** opens the storefront.
  2. **Administrator Login Flow**: Clicks the **Admin Login** tab/option on the same sign-in card (or the quiet **Administrator Sign-In** trigger below the primary actions). The card shifts to the Administrator Access mode with clear guidance that only accounts holding a verified Firebase `admin` claim can proceed.
  3. **Verification & Routing**: Clicking **Sign In as Administrator** launches Google authentication (`signInWithPopup` with account selection prompt so the admin can easily switch Google accounts), refreshes ID token claims from Firebase, and syncs the backend session.
     - *If verified (`admin === true`)*: Redirects to **Operations Dashboard (`/admin`)** (or presents the existing 2-step passcode/MFA gate if configured on the server before unlocking `/admin`).
     - *If not an admin*: Clears local/server session state, signs the Firebase user back out, remains on the sign-in page, and shows a crisp red inline alert explaining that the selected Google account does not have administrator privileges.
- **Visual Identity & Theme**:
  - *Aesthetic Direction*: Warm editorial retail precision matching TALBHI's existing split-canvas login stage (`#181412` dynamic hero slider on the left, clean neutral login card on the right).
  - *Color Palette & Mood*: 60% neutral canvas (`#F8F7F4` light / `#111110` dark), 30% structural surface (`#FFFFFF` / `#1A1918` with `stone-200`/`stone-800` hairline borders), and 10% warm amber & high-contrast ink accents (`stone-900` primary CTA, `amber-800` / `amber-400` admin kicker).
  - *Typography & Hierarchy*: Retains TALBHI's configured display and geometric sans pairing with `text-balance` headline containment, unboxed inline metadata (`·` separators, zero pill badges), and single-line (`whitespace-nowrap`) segmented mode tabs.
  - *Component Styling & Layout*: Uses a clean 2-option segmented control (`Account Sign-In` | `Admin Login`) inside the existing sign-in card with `>= 44px` touch targets, avoiding nested card clutter, thick left accent borders, or telemetry badges.
- **Interactive Feedback & Motion**:
  - Instant (`<= 200ms`) mode switch transition respecting `prefers-reduced-motion`.
  - Clear loading label (`Verifying Admin Access...`) while refreshing Firebase custom claims and backend session state, plus dismissible inline error feedback when access is denied or popups are closed.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Google Sign-In + Forced Custom Claim Check Instead of Hardcoded Email/Password Form**:
  - *Chosen Approach*: Keep Firebase Google Sign-In (with `prompt: 'select_account'` on Admin Login so switching to the admin Google account takes one click) and pair it with forced server-verified Firebase Custom Claims (`admin === true`) plus the existing optional server MFA/passcode gate.
  - *Why*: Matches the provisioned Firebase Google Auth provider, avoids exposing or prompting for static hardcoded passwords, never trusts client-side role state, and reuses the existing backend session & audit infrastructure.
  - *Alternatives Considered*: Adding a standalone client-side email/password form — passed over because Password auth is not provisioned by default in this Firebase project and custom claims are already the authoritative admin identity mechanism.
- **Decision 2 — Strict Sign-Out on Non-Admin Attempt via Admin Login**:
  - *Chosen Approach*: When a user explicitly chooses **Admin Login** and signs in with a non-admin Google account, immediately sign them out and display an explicit access-denied alert on the login card.
  - *Why*: Prevents confusion where a user expects an admin console and silently lands in a customer catalog, and makes unauthorized attempts obvious without granting any admin view or data access.
  - *Alternatives Considered*: Silently redirecting non-admins to `/customer` — passed over because silent redirection masks why admin access failed.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

- **Architecture & Component Diagram**:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        Unified Sign-In Screen                           │
│                                                                         │
│  ┌─────────────────────────────────┐  ┌──────────────────────────────┐  │
│  │   Mode Selector (Segmented)     │  │   Mode: Account Sign-In      │  │
│  │  [ Account Sign-In ] [ Admin ]  │──▶│   • Continue with Google     │  │
│  └─────────────────────────────────┘  │   • Browse Catalog as Guest  │  │
│                   │                   └──────────────────────────────┘  │
│                   ▼                                                     │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │                        Mode: Admin Login                          │  │
│  │  • Sign In as Administrator (Google Auth + select_account prompt) │  │
│  │  • Inline Error Banner (access denied / unverified / cancelled)   │  │
│  └───────────────────────────────────┬───────────────────────────────┘  │
└──────────────────────────────────────┼──────────────────────────────────┘
                                       ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                 Auth Controller & Claim Verification                    │
│                                                                         │
│  1. signInWithPopup(auth, googleProvider)  [intent = 'admin' | 'std']   │
│  2. Force-refresh ID token -> resolveUserRoleFromClaims(user, true)     │
│  3. Sync backend HttpOnly session via POST /api/auth/session            │
└──────────────────┬───────────────────────────────────┬──────────────────┘
                   │ intent === 'admin' && !claims.admin│ claims.admin === true
                   ▼                                   ▼
┌──────────────────────────────────┐   ┌──────────────────────────────────┐
│  Immediate Sign-Out + Rejection  │   │   Route to Operations (/admin)   │
│  • Clear backend session & auth  │   │   • If MFA/step-up required:     │
│  • Keep user on Sign-In screen   │   │     Render Step-Up Auth Gate     │
│  • Show access-denied feedback   │   │   • Otherwise unlock /admin      │
└──────────────────────────────────┘   └──────────────────────────────────┘
```

- **Data Model & State**:
  - **Login Mode State**: Local UI state (`'standard' | 'admin'`) controlling which sign-in view and guidance copy appear inside the login card.
  - **Auth Intent Flag**: Short-lived in-memory intent passed to the sign-in handler (`'standard' | 'admin'`) so the auth state observer waits until claim verification and any immediate non-admin sign-out finish cleanly before routing.
  - **Trusted Role State**: Continues to derive strictly from verified Firebase ID token custom claims (`admin`, `deliveryPartner`) and server session verification.
- **Interactive Component & State Mapping**:
  - **Segmented Mode Switch**: Toggles between `Account Sign-In` and `Admin Login`, clearing any stale alert messages cleanly on switch.
  - **Sign In as Administrator Button**: Disables during authentication (`signingIn` state), opens Google sign-in with account selection prompt, refreshes claims, verifies `admin === true`, routes verified admins to `/admin`, and cleanly signs out + displays an access-denied message if `admin !== true`.
  - **Step-Up Auth Gate Integration**: When an admin signs in and backend MFA or passcode verification is active, the `/admin` route renders the existing step-up gate before exposing admin data listeners or dashboards.
- **Verified Safeguards**:
  - Administrator status is read solely from server-signed Firebase ID token custom claims (`admin === true`) and verified server-side on every protected API request—never from frontend UI tabs or request parameters.
  - No hardcoded admin emails, passwords, or fallback secrets are placed in client code, and failed non-admin attempts through the Admin Login tab immediately terminate the session.
  - Redirects use client-side SPA history updates and existing cookie/Bearer session endpoints with origin validation, avoiding client-storage tokens.
