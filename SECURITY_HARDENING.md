# Security Hardening, Rollout, and Rollback Runbook

Status: local implementation and verification complete; scoped commit `604583b` created. Production deployment and platform rollout status are tracked separately.

## Implemented Controls

### Backend

- `backend/src/config.js` strictly parses runtime flags and fails startup on malformed values:
  - `CORS_ORIGINS` defaults to `https://rameswaramdryfish.com,https://www.rameswaramdryfish.com`; blank blocks browser origins; only HTTPS origins are accepted except localhost HTTP.
  - `CHECKOUT_MAINTENANCE`, `LEGACY_CHECKOUT_MODE`, `MIN_ANDROID_VERSION_CODE`, `PLAY_STORE_URL`, `UNPAID_GRACE_SECONDS`, `ADMIN_EMAILS`, and Firebase configuration are validated.
- `backend/server.js` now wires the hardened routers, allowlisted CORS, `x-powered-by` disabled, and a `256kb` JSON body limit while retaining raw-body capture for signatures.
- Legacy `/api/v1/auth/google` verifies Firebase ID tokens and never returns a fixed user.
- Legacy orders require a verified Firebase Bearer token, ignore body `userId`, and scope reads and writes to the verified UID.
- Legacy Razorpay creation requires auth, maintenance/version checks, rate limiting, a valid amount, and an owned linked order whose total must match the requested amount. Verification requires complete fields, a timing-safe HMAC signature, owned payment order, captured payment, and exact amount/currency.
- Legacy webhook requires a configured secret and a timing-safe HMAC over the raw body, validates amount/currency, and marks only the matching linked order as paid.
- New checkout creation routes enforce Android minimum version, maintenance, and a shared per-user creation limit of 10 requests per minute for Razorpay `create-payment`; verification, status, webhook, and admin status routes remain available for recovery. COD creation and collection routes were removed.
- Image upload now requires verified auth, a configured admin with verified email, and an allowed Android version. It enforces one image, 10 MB maximum, JPEG/PNG/WebP declared type plus matching magic bytes, rate limiting, random temp storage, safe Cloudinary options, generic errors, and guaranteed temp-file cleanup.
- Legacy modes:
  - `active`: normal behavior.
  - `maintenance` or `CHECKOUT_MAINTENANCE=true`: creation endpoints return non-retryable `503`; verification, status, webhook, and reads remain available.
  - `retired`: legacy order routes return `410 LEGACY_CHECKOUT_RETIRED`; verification, webhook, and token verification remain available.

### Android

- API requests to the configured API host send `X-App-Platform`, `X-App-Version-Code`, and `X-App-Version-Name`.
- Authorization headers remain restricted to the API host and now use refreshed Firebase tokens; OkHttp header logging is redacted.
- Admin image upload uses the authenticated Retrofit client instead of an unauthenticated raw OkHttp request. Client validation checks 10 MB and JPEG/PNG/WebP before upload.
- Backend Google login was removed from Android sign-in; the user comes from the verified Firebase user.
- Checkout policy errors distinguish maintenance, retirement, and update-required states. Maintenance/update/retirement are not retried as pending work; update-required shows an Update App action only for an HTTPS `play.google.com` URL, otherwise a Close action.

### Website

- Checkout API errors parse `retryable`, `playStoreUrl`, and `minVersionCode`.
- `426` and maintenance/retirement codes are non-retryable even if another retry signal is present, preventing verification polling loops during maintenance.
- Existing checkout UI displays backend maintenance/update messages.

## Environment Configuration

Copy `backend/.env.example` and set values through the hosting provider. Do not commit `.env`.

| Variable | Safe default | Production requirement |
| --- | --- | --- |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | unset | Single-line service-account JSON for `rameshwaram-dry-fish`; required for protected routes. |
| `FIREBASE_PROJECT_ID` | `rameshwaram-dry-fish` | Must match the service account if explicitly set. |
| `ADMIN_EMAILS` | empty | Comma-separated verified admin emails confirmed by the owner; empty denies all admin actions. |
| `CORS_ORIGINS` | store domains | Exact HTTPS website origins; no paths or credentials. |
| `CHECKOUT_MAINTENANCE` | `false` | Set `true` only to pause new Razorpay payment creation. |
| `LEGACY_CHECKOUT_MODE` | `active` | `active`, `maintenance`, or `retired`; change only after compatibility review. |
| `MIN_ANDROID_VERSION_CODE` | `0` | Set to the owner-approved minimum version code after the updated app is available. |
| `PLAY_STORE_URL` | empty | HTTPS `play.google.com` listing URL for update-required responses. |
| `UNPAID_GRACE_SECONDS` | `180` | Positive whole seconds. |
| Razorpay and Cloudinary values | unset in example | Existing production values; rotate exposed Razorpay credentials before release. |

## Phased Rollout

1. Rotate the historically exposed Razorpay credentials and update the Render environment and any local/deployment secret stores. Do not reuse the old values.
2. Confirm the production admin email allowlist and verify the old email typo or replacement is intentional. Do not deploy `firestore.rules` until this is approved.
3. Back up current Render/Vercel environment values without printing secrets to logs or transcripts.
4. Deploy backend code with conservative flags: `CHECKOUT_MAINTENANCE=false`, `LEGACY_CHECKOUT_MODE=active`, `MIN_ANDROID_VERSION_CODE=0`.
5. Smoke-test `/health`, checkout creation/verification/status with a Firebase test user, authenticated admin upload, CORS from the production site origin, and rejection from an unlisted origin. Avoid live payment mutations until the owner approves a controlled test.
6. Build and publish the hardened Android release through the existing signing/package identity after the owner confirms the next unused `versionCode`. The current source reports `versionCode 20` and `versionName 1.0.3`; if version code 20 is already on Play, increment before upload.
7. Verify Razorpay webhook delivery for both `/api/v1/checkout/webhook` and the legacy `/api/v1/razorpay/webhook` while legacy clients remain active. Only remove the legacy webhook after the owner confirms all production traffic uses the new endpoint.
8. Deploy the website and verify store-origin checkout errors are readable and maintenance responses do not poll.
9. Observe logs and client behavior. Raise `MIN_ANDROID_VERSION_CODE` only when telemetry confirms old versions no longer require access.
10. Consider `LEGACY_CHECKOUT_MODE=retired` only after the minimum version is enforced and legacy traffic is near zero. Keep rollback flags ready.

## Rollback

- Fast rollback is configuration-only: set `CHECKOUT_MAINTENANCE=false`, `LEGACY_CHECKOUT_MODE=active`, and lower `MIN_ANDROID_VERSION_CODE` if an update gate was set too high; restart the backend.
- `LEGACY_CHECKOUT_MODE=maintenance` is a narrower rollback than full code rollback because it restores no creation flow but keeps verification and recovery operable.
- Code rollback would reintroduce vulnerable routes; prefer flags and edge restrictions. If code rollback is unavoidable, rotate Razorpay and webhook secrets, restrict CORS at the proxy, and do not restore the old hardcoded auth or upload handlers.
- No Firestore schema migration is performed by these application changes. Firestore rules remain a separate owner-approved deployment.

## Verification Performed

- Backend: `npm test` passed `182/182`, including new config/CORS, policy middleware, rate limiting, upload, legacy routes, webhook signing, and checkout policy tests.
- Android: `./gradlew :app:testDebugUnitTest` passed `12/12`; `:app:lintDebug` completed with `0 errors` and `122 warnings`; signed release AAB built and verified. The release reports package `com.rameswaram.dryfish`, `versionCode 20`, `versionName 1.0.3`.
- Website: `npx tsc --noEmit` passed; `npm run lint` passed with `0 errors` and `8 warnings`; `npm run build` (`next build --webpack`) passed.
- Firestore rules: `npm run test:rules` in `website/` passed `79/79`.

## Release Gates and Residual Risks

- Production Render Firebase Admin and `ADMIN_EMAILS` configuration has been applied through the authenticated deployment workflow; Vercel environment state, Razorpay webhook configuration, and Play version code availability still require platform verification.
- Legacy orders and payment-order tracking are in-memory and per process; they reset on restart and are not shared across multiple instances. Unlinked legacy create-order requests still rely on client-supplied amounts for compatibility, so legacy routes must be treated as a transition path and retired once old app versions are gone. Do not rely on legacy routes as durable order storage.
- Rate limiters are in-memory per backend instance; checkout creation limits are not globally coordinated across multiple Render instances. The current repository has no shared Redis/store or proxy rate-limit configuration. Keep the process-local limiter for single-instance protection; if scaling to multiple instances, add Render/proxy-level rate limiting or a shared limiter as a separate infrastructure change for strict global enforcement.
- Website lint passes with 0 errors and 8 warnings; warnings should be reviewed separately.
- No production operation should proceed without owner approval of the secret rotation, admin allowlist, release version bump, and flag schedule.
