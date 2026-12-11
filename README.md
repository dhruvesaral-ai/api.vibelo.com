# Vibelo Backend

Express API using TypeScript, Prisma 7, and PostgreSQL. Use Node.js 22.12 or newer on a supported LTS release.

1. Run `npm install`.
2. Copy `.env.example` to `.env` and configure `DATABASE_LOCAL_URL` for local development or `DATABASE_URL_POOLED` / `DATABASE_POSTGRES_URL` / `DATABASE_PRISMA_DATABASE_URL` for production (`NODE_ENV=production`).
3. Run `npm run dev` to start the server in watch mode.

`GET /health` checks whether the API is running. `GET /ready` checks the PostgreSQL connection and returns HTTP 503 if it is unavailable.

When `NODE_ENV` is not `production`, the backend uses `DATABASE_LOCAL_URL` (for example, the `vibelo` database at `localhost:5432`). When `NODE_ENV=production`, the app uses `DATABASE_URL_POOLED` (falling back to `DATABASE_POSTGRES_URL` / `DATABASE_PRISMA_DATABASE_URL`) and Prisma CLI commands use `DATABASE_POSTGRES_URL` / `DATABASE_PRISMA_DATABASE_URL`.

`GET /` returns service information. `GET /docs` returns the JSON API reference with request and response examples.

## Google sign-in

Set `GOOGLE_WEB_CLIENT_ID` to the Google Web OAuth client ID. The backend verifies Google ID tokens against this audience. Set `GOOGLE_IOS_CLIENT_ID` to the iOS OAuth client ID if you are using the iOS app. These are public client IDs and no Google client secret is needed for this flow.

The first Google sign-in creates the account. Access tokens expire after 15 minutes. Refresh tokens rotate on use and belong to a session that expires after 30 days. `PATCH /api/me` completes onboarding and `PUT /api/me/creator` updates payout details on an existing creator profile. Staff manage creator activation.

## Push notifications (FCM)

Set either `FIREBASE_SERVICE_ACCOUNT_JSON` (full Firebase service account JSON), `FIREBASE_SERVICE_ACCOUNT_PATH` (path to the JSON file), or `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in the environment to enable push notifications for chat messages. Clients register device tokens via `PUT /api/me/push-tokens` and unregister them on sign-out via `DELETE /api/me/push-tokens`. If Firebase credentials are not configured, push delivery is skipped without affecting API requests.

`src/index.ts` is the entry point. `src/config.ts` loads runtime settings. Feature controllers live with their routes. The Prisma client lives in `src/shared/prisma.ts`.

Add your data models in `prisma/schema.prisma`. After adding a model, run `npm run db:migrate -- --name init` against your development database to create and apply a migration. Apply committed migrations in deployed environments with `npm run db:deploy`.

Run `npm run build` to generate the Prisma client and compile TypeScript, then `npm start` to run the compiled server.

## Pricing catalog

Run `npm run db:deploy` to create the pricing catalog and load the starter INR rates. `GET /api/pricing` returns the JSON catalog and accepts an optional `creatorId` query parameter. `GET /pricing` is an alias. Active creator rates override platform chat, voice, and video rates by product. Photos use shared packs.

Chat is priced at ₹5 for 10 user-side messages per conversation. Voice and video rates are per connected minute. A photo pack's quantity counts successful sends. All API prices are integer paise. The catalog displays offers and rates. Checkout, entitlements, and call metering are separate features.

## Razorpay checkout

Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` to test credentials in development
and live credentials in production. Use the matching Razorpay dashboard to enable
automatic capture. Checkout credits captured payments to the spendable wallet.

Stop the previous backend before applying the coin purchase backfill, then start
the updated backend. The backfill adds previously credited purchases to the
wallet. Deploy the updated app against the updated wallet API.

The app submits the SDK signature to the backend. **Check** can reconcile an
unconfirmed order if the app closes or the payment is captured later.

Endpoints for signed-in users

- `GET /api/wallet` reads the spendable balance, purchase history, and unconfirmed orders.
- `POST /api/wallet/orders` creates an order from a bundle ID.
- `POST /api/wallet/orders/:id/verify` checks the checkout signature and captured payment.
- `POST /api/wallet/orders/:id/reconcile` checks an order directly with Razorpay.

## One-to-one voice calls

Configure `AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` in the backend environment and apply the migrations. Voice endpoints require a bearer access token. The auth issuer should generate tokens with `randomBytes(32).toString("base64url")`, then save their SHA-256 hex hashes and expiration in `AuthSession.accessTokenHash` and `AuthSession.accessExpiresAt`. Revoked or expired sessions cannot use the endpoints.

| Method and path | Behavior |
| --- | --- |
| `POST /api/voice-calls` | Invite an active creator with `{ "calleeId": "<user-id>" }`. |
| `GET /api/voice-calls/incoming` | List unexpired incoming invites. |
| `GET /api/voice-calls/:id` | Read a call as either participant. Clients can poll while ringing or while a call is open. |
| `POST /api/voice-calls/:id/accept` or `/decline` | Respond as the invited creator within 60 seconds. |
| `POST /api/voice-calls/:id/token` | Issue an Agora token for a participant in an accepted call. Renew through the same endpoint before the SDK token expires. |
| `POST /api/voice-calls/:id/end` | Cancel as the caller or end an accepted call as either participant. Clients leave the Agora channel when the call closes. |

The mobile SDK joins with the returned App ID, channel, numeric UID, and token, with camera and video disabled. Calls are capped at one hour after acceptance. Ending the call blocks new tokens immediately. Previously issued tokens can remain valid for up to two minutes, so clients should leave promptly when the call state changes. The certificate stays on the server. The backend emits `voice:invite` to the callee’s authenticated sockets. The app uses this event to check incoming calls in the foreground. Background incoming-call notifications and server-side billing are pending.

## One-to-one text chat

Apply the migrations and use the same bearer access token as the voice API.

| Method and path | Behavior |
| --- | --- |
| `POST /api/chats` | Open or reuse a thread with `{ "peerId": "<user-id>", "kind": "DIRECT" }`. Use `CREATOR` when initiating a paid thread with an active creator. |
| `GET /api/chats` | Read the caller's inbox with last messages, newest activity first. Use `?before=<conversation-id>` for older pages. |
| `GET /api/chats/:id` | Read a thread's send access and pass expiry. |
| `GET /api/chats/:id/messages` | Read up to 50 messages, newest first. Use `before` for older history or `after` for reconnect catch-up in oldest-first order. |
| `POST /api/chats/:id/messages` | Persist `{ "clientMessageId": "<uuid>", "text": "Hello" }`. Retries with the same ID and text return the existing message. |

Connect the Socket.IO client with `auth: { token: accessToken }` and listen for `chat:message`. Merge delivered messages with HTTP results by message ID and sort within a thread by `sequence`. Reload history after reconnecting. Reconnect with a fresh token after access-token refresh.

New direct threads addressed to active creators open through the creator flow. Existing direct threads keep their access. For a creator thread, `firstUserId` is the buyer and `secondUserId` is the creator. Confirmed checkout should create a 10-message `ChatPass` for that conversation using a unique payment reference. Each buyer message consumes one message from the pass while the creator can reply without consuming buyer messages. Photo sending, checkout and creator earnings are pending.

## Creator enquiries and staff tools

Run `npm run db:deploy` against the target database. Enquiry and admin endpoints
are open and should be served only in a trusted environment while admin
authentication is disabled. Public enquiry submissions and the open admin routes allow cross-origin browser requests.

Admin routes and controllers live in `src/admin`. Mobile routes, controllers,
and session middleware live in `src/user`. Controllers own their Prisma queries.
`src/shared` contains reusable helpers, and `src/routes/index.ts` mounts both sides.

- `POST /api/creator-enquiries` accepts `name`, `phone`, `gender`, `languages`, and
  `slots`. Success returns the enquiry ID. Availability is interpreted in IST.
- `GET /api/admin/enquiries` lists enquiries with optional `status` and `after`.
  `GET`, `PATCH`, and `DELETE /api/admin/enquiries/:id` read, update, and remove an
  enquiry. Review status is `NEW`, `VERIFIED`, or `REJECTED`.
- `GET /api/admin/users` lists users with optional `q` and `after`.
  `POST /api/admin/users` creates a user. `GET` and `PATCH /api/admin/users/:id`
  read and edit a user. Set `role` to `user` (the default) or `admin`. Set
  `creatorEnabled` to control creator access independently and pass an
  optional verified `enquiryId` to link the enquiry in the same transaction.

For a creator who has already signed in with Google on mobile, use their
existing Vibelo user ID. For a new user created by staff, enter their verified
Google subject ID to link their mobile sign-in. A user record without an
identity cannot sign in. Keep existing creators enabled through rollout. The
migration adds the enquiry table without updating existing user records.

## Profile details and image uploads

Set `IMAGE_KIT_PRIVATE_KEY` on the backend. `IMAGE_UPLOAD_PROVIDER` defaults to
`imagekit`. The shared `uploadImage` helper in `src/shared/image-upload`
accepts image bytes, a destination folder, and public or private visibility.
It returns a provider name, file ID, and asset URL. Private URLs require the
provider's authorized delivery mechanism. Add another provider by implementing
`ImageUploadProvider` and registering it in the helper.

`POST /api/me/avatar` requires a mobile access token and accepts one multipart
`file` field with a JPEG, PNG, or WebP up to 5 MiB. It uploads a public profile
photo and returns `avatarUrl`. The client then saves that URL through
`PATCH /api/me`. Apply the profile migration to store languages, city,
short bio, optional location, and the verified Google email.

The mobile onboarding screens save each step through `PATCH /api/me` and send
the next `onboardingStep` with the fields. `GET /api/me` returns the saved
step and profile. The final request sends `{ "completeOnboarding": true }`.
