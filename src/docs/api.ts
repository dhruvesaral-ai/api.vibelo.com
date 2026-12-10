type Endpoint = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  title: string;
  parameters?: string;
  body?: object;
  success: string;
  response: object | string;
  errors?: string;
  additionalResponses?: { status: number; body: object }[];
};

type ApiGroup = {
  id: string;
  title: string;
  bearer?: boolean;
  endpoints: Endpoint[];
};

const buyer = "00000000-0000-4000-8000-000000000001";
const creator = "00000000-0000-4000-8000-000000000002";
const conversationId = "00000000-0000-4000-8000-000000000003";
const timestamp = "2026-12-06T10:00:00.000Z";
const peer = { id: creator, displayName: "Asha", avatarUrl: null };
const conversation = {
  id: conversationId,
  kind: "CREATOR",
  firstUserId: buyer,
  secondUserId: creator,
  createdAt: timestamp,
  updatedAt: timestamp,
  lastSequence: 1,
};
const sendBody = {
  clientMessageId: "00000000-0000-4000-8000-000000000004",
  text: "Hi Asha!",
};
const message = {
  id: "00000000-0000-4000-8000-000000000005",
  conversationId,
  senderId: buyer,
  ...sendBody,
  sequence: 1,
  createdAt: timestamp,
};
const call = {
  id: "00000000-0000-4000-8000-000000000006",
  callerId: buyer,
  calleeId: creator,
  status: "RINGING",
  expiresAt: "2026-12-06T10:01:00.000Z",
  createdAt: timestamp,
  acceptedAt: null,
  endedAt: null,
};

export const apiGroups: ApiGroup[] = [
  {
    id: "accounts", title: "Accounts", endpoints: [
      {
        method: "GET", path: "/api/auth/config", title: "Google client configuration",
        success: "200", response: { webClientId: "<google-web-client-id>", iosClientId: null },
        parameters: "Each field is null when its client ID is unconfigured.",
      },
      {
        method: "POST", path: "/api/auth/google", title: "Sign in or create an account",
        body: { idToken: "<google-id-token>" }, success: "200",
        response: {
          user: {
            id: buyer, displayName: null, dateOfBirth: null, gender: null, avatarUrl: null,
            vibe: null, onboardingCompletedAt: null, createdAt: timestamp, creatorProfile: null,
          },
          accessToken: "<access-token>", refreshToken: "<refresh-token>",
          accessExpiresAt: "2026-12-06T10:15:00.000Z", refreshExpiresAt: "2027-01-05T10:00:00.000Z",
        },
        errors: "400 missing or malformed input. 401 invalid Google ID token. 503 Google sign-in or database unavailable.",
      },
      {
        method: "POST", path: "/api/auth/refresh", title: "Rotate session tokens",
        body: { refreshToken: "<refresh-token>" }, success: "200",
        response: {
          accessToken: "<new-access-token>", refreshToken: "<new-refresh-token>",
          accessExpiresAt: "2026-12-06T10:30:00.000Z", refreshExpiresAt: "2027-01-05T10:00:00.000Z",
        },
        errors: "401 missing, expired, revoked, or already used refresh token.",
      },
      {
        method: "POST", path: "/api/auth/logout", title: "Revoke a session",
        body: { refreshToken: "<refresh-token>" }, success: "204", response: "No content",
      },
      {
        method: "GET", path: "/api/me", title: "Get your account",
        parameters: "Bearer token required.",
        success: "200", response: { user: {
          id: creator, displayName: "Asha", dateOfBirth: "2000-01-01T00:00:00.000Z", gender: "WOMAN",
          avatarUrl: null, vibe: null, onboardingCompletedAt: timestamp, createdAt: timestamp,
          creatorProfile: {
            isActive: true,
            upiId: "asha@okaxis",
            bankDetails: null,
          },
        } },
      },
      {
        method: "PATCH", path: "/api/me", title: "Update your account",
        parameters: "Bearer token required. Each onboarding request saves its fields and the next onboardingStep. Send completeOnboarding after the required steps are saved.",
        body: { displayName: "Sam", dateOfBirth: "2000-06-15", gender: "PREFER_NOT_TO_SAY", completeOnboarding: true },
        success: "200", response: { user: {
          id: buyer, displayName: "Sam", dateOfBirth: "2000-06-15T00:00:00.000Z", gender: "PREFER_NOT_TO_SAY",
          avatarUrl: null, vibe: null, onboardingCompletedAt: timestamp, createdAt: timestamp, creatorProfile: null,
        } },
        errors: "400 invalid profile fields.",
      },
      {
        method: "PUT", path: "/api/me/creator", title: "Update creator payout details",
        parameters: "Bearer token required. Send the current isActive value. Staff control creator activation.",
        body: {
          isActive: true,
          upiId: "asha@okaxis",
          bankDetails: {
            accountHolderName: "Asha Rao",
            accountNumber: "123456789012",
            ifsc: "HDFC0001234",
            bankName: "HDFC Bank",
          },
        },
        success: "200",
        response: {
          creatorProfile: {
            isActive: true,
            upiId: "asha@okaxis",
            bankDetails: {
              accountHolderName: "Asha Rao",
              accountNumberMasked: "••••••••9012",
              ifsc: "HDFC0001234",
              bankName: "HDFC Bank",
            },
          },
        },
        errors: "400 invalid input. 403 creator access can only be changed by staff.",
      },
      {
        method: "PUT", path: "/api/me/push-tokens", title: "Register a device push token",
        parameters: "Bearer token required.",
        body: { token: "<fcm-device-token>", platform: "ANDROID" },
        success: "204", response: "No content",
        errors: "400 invalid token or platform.",
      },
      {
        method: "DELETE", path: "/api/me/push-tokens", title: "Unregister a device push token",
        parameters: "Bearer token required.",
        body: { token: "<fcm-device-token>" },
        success: "204", response: "No content",
        errors: "400 invalid token.",
      },
      {
        method: "GET", path: "/api/people", title: "Discover people",
        parameters: "Bearer token required. Returns onboarded users without exposing creator status. The authenticated user is excluded.",
        success: "200", response: { people: [{ ...peer, vibe: null }] },
      },
    ],
  },
  {
    id: "status", title: "Status", endpoints: [
      { method: "GET", path: "/health", title: "Server health", success: "200", response: { status: "ok" } },
      {
        method: "GET", path: "/ready", title: "Database readiness",
        success: "200", response: { status: "ready" },
        additionalResponses: [{ status: 503, body: { status: "unavailable" } }],
      },
    ],
  },
  {
    id: "pricing", title: "Pricing", endpoints: [
      {
        method: "GET", path: "/api/pricing", title: "List pricing offers",
        parameters: "Optional creatorId (UUID) applies an active creator’s overrides. Prices use integer paise. Products are CHAT, VOICE, VIDEO, and PHOTO_PACK.",
        success: "200", response: { offers: [{
          id: "00000000-0000-4000-8000-000000000007",
          product: "CHAT", quantity: 10, amountPaise: 500, creatorId: null,
          label: "Chat pack", unit: "10 messages", scope: "User-side messages per conversation", currency: "INR",
        }] },
        errors: "400 invalid creatorId. 404 active creator not found. 503 pricing unavailable.",
      },
    ],
  },
  {
    id: "chats", title: "Chats", bearer: true, endpoints: [
      {
        method: "GET", path: "/api/chats", title: "List conversations",
        parameters: "Optional before is a conversation UUID from nextCursor. Pages hold up to 50 conversations, newest activity first.",
        success: "200", response: { conversations: [{ ...conversation, peer, lastMessage: message }], nextCursor: null },
        errors: "400 invalid cursor.",
      },
      {
        method: "POST", path: "/api/chats", title: "Open or reuse a conversation",
        parameters: "peerId is the other user’s UUID. Omit kind to auto-open a DIRECT or CREATOR thread based on the recipient.",
        body: { peerId: creator },
        success: "200", response: { conversation: { ...conversation, lastSequence: 0 } },
        errors: "400 invalid peer or kind. 404 recipient unavailable. 409 open a creator thread instead.",
        additionalResponses: [{ status: 409, body: {
          error: "Open a creator chat for this recipient.", code: "CREATOR_CHAT_REQUIRED",
        } }],
      },
      {
        method: "GET", path: "/api/chats/:id", title: "Get conversation and send access",
        parameters: "id is the conversation UUID. remainingMessages and messageLimit track buyer message packs on CREATOR threads.",
        success: "200", response: { conversation, canSend: true, remainingMessages: 10, messageLimit: 10, passExpiresAt: null },
        errors: "400 invalid ID. 404 thread unavailable to this user.",
      },
      {
        method: "GET", path: "/api/chats/:id/messages", title: "Read messages",
        parameters: "Use either before for older history or after for reconnect catch-up. Both are message UUIDs from this thread. Default order is newest first. after returns oldest first.",
        success: "200", response: { messages: [message], nextCursor: null },
        errors: "400 invalid ID or cursor. 404 thread unavailable to this user.",
      },
      {
        method: "POST", path: "/api/chats/:id/messages", title: "Send a text message",
        parameters: "id is the conversation UUID. Use a fresh clientMessageId UUID for each message. Text is trimmed and limited to 4,000 characters.",
        body: sendBody,
        success: "201 created or 200 for a matching retry", response: { message },
        errors: "400 invalid input. 402 creator pass required. 404 thread unavailable. 409 message ID already used for different text.",
        additionalResponses: [{ status: 402, body: {
          error: "An active chat pass is required.", code: "CHAT_PASS_REQUIRED",
        } }],
      },
    ],
  },
  {
    id: "voice", title: "Voice calls", bearer: true, endpoints: [
      {
        method: "POST", path: "/api/voice-calls", title: "Invite a creator",
        parameters: "calleeId is the active creator’s user UUID. An invite expires after 60 seconds.",
        body: { calleeId: creator },
        success: "201", response: { call },
        errors: "400 invalid callee. 404 active creator not found.",
      },
      {
        method: "GET", path: "/api/voice-calls/incoming", title: "List incoming invites",
        parameters: "Returns up to 20 unexpired ringing calls addressed to the signed-in user.",
        success: "200", response: { calls: [{ ...call, caller: { displayName: "Sam", avatarUrl: null } }] },
      },
      {
        method: "GET", path: "/api/voice-calls/:id", title: "Get a call",
        parameters: "id is the call UUID. Both participants can read call status.",
        success: "200", response: { call },
        errors: "400 invalid ID. 404 call unavailable to this user.",
      },
      {
        method: "POST", path: "/api/voice-calls/:id/accept", title: "Accept an invite",
        parameters: "Only the invited creator can accept before the invite expires.",
        success: "200", response: { call: {
          ...call, status: "ACCEPTED", acceptedAt: timestamp, expiresAt: "2026-12-06T11:00:00.000Z",
        } },
        errors: "400 invalid ID. 404 call unavailable. 409 action no longer allowed or caller cannot accept.",
        additionalResponses: [{ status: 409, body: { error: "The call cannot perform this action.", call } }],
      },
      {
        method: "POST", path: "/api/voice-calls/:id/decline", title: "Decline an invite",
        parameters: "Only the invited creator can decline a ringing invite.",
        success: "200", response: { call: { ...call, status: "DECLINED", endedAt: timestamp } },
        errors: "400 invalid ID. 404 call unavailable. 409 action not allowed, with the current call in the response.",
      },
      {
        method: "POST", path: "/api/voice-calls/:id/end", title: "End or cancel a call",
        parameters: "The caller can cancel while ringing. Either participant can end an accepted call.",
        success: "200", response: { call: { ...call, status: "ENDED", endedAt: timestamp } },
        errors: "400 invalid ID. 404 call unavailable. 409 action not allowed, with the current call in the response.",
      },
      {
        method: "POST", path: "/api/voice-calls/:id/token", title: "Get or renew an Agora token",
        parameters: "Only participants can request a token for an accepted call. The numeric UID is 1 for the caller and 2 for the creator.",
        success: "200", response: {
          appId: "<agora-app-id>", channel: `voice-${call.id}`, uid: 1,
          token: "<agora-rtc-token>", expiresInSeconds: 120,
        },
        errors: "400 invalid ID. 404 call unavailable. 409 inactive call.",
      },
    ],
  },
  {
    id: "creator-enquiries", title: "Creator enquiries", endpoints: [
      {
        method: "POST", path: "/api/creator-enquiries", title: "Submit a creator enquiry",
        parameters: "Availability slots use IST.",
        body: {
          name: "Asha Rao", phone: "+919876543210", gender: "WOMAN",
          languages: ["Hindi", "English"], slots: ["SIX_PM_TO_MIDNIGHT"],
        },
        success: "201", response: { id: "00000000-0000-4000-8000-000000000007" },
        errors: "400 invalid enquiry fields.",
      },
    ],
  },
  {
    id: "service", title: "Service information", endpoints: [
      { method: "GET", path: "/", title: "API entry point", success: "200", response: { service: "Vibelo API", docs: "/docs" } },
      { method: "GET", path: "/docs", title: "API reference", success: "200", response: "JSON API groups and a chat socket example." },
      {
        method: "GET", path: "/pricing", title: "Pricing catalog",
        parameters: "Optional creatorId uses the same rules as /api/pricing.",
        success: "200", response: "Same JSON response as /api/pricing.", errors: "400, 404, or 503 with a JSON error message.",
      },
    ],
  },
];

export const chatSocketExample = {
  auth: { token: "<access-token>" },
  event: "chat:message",
  payload: message,
};
