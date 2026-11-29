# Firestore data layout

Security rules live in [`firestore.rules`](../firestore.rules). Paste them into
Firebase console → Firestore → Rules, or run `firebase deploy --only firestore:rules`.

## `users/{uid}` — profile (Task 1)

Written by the frontend on sign-up and on each log-in.

| Field | Type | Notes |
|---|---|---|
| `displayName` | string | Name from the sign-up form or Google account |
| `email` | string | |
| `createdAt` | timestamp | Set once at sign-up |
| `lastLoginAt` | timestamp | Updated on every log-in |

Only the user can read or write it.

## `users/{uid}/follows/{followId}` — followed bills and members (Task 2)

Document id: `bill-{congress}-{type}-{number}` (e.g. `bill-119-hr-1234`) or
`member-{bioguideId}` (e.g. `member-K000389`). Using a fixed id means following
twice just overwrites, and unfollowing is a single delete.

| Field | Type | Notes |
|---|---|---|
| `kind` | `"bill"` \| `"member"` | |
| `billId` | string | Bills only: `119-hr-1234` |
| `bioguideId` | string | Members only |
| `label` | string | What to show on /tracking, e.g. `H.R. 1234` or `Rep. Ro Khanna` |
| `title` | string | Bill title or member name |
| `lastSeenUpdateDate` | string | Congress.gov bill `updateDate`; empty for members |
| `lastSeenAction` | string | Latest saved bill action or member legislative activity |
| `lastSeenActionDate` | string | Date of the saved action or introduction |
| `lastSeenActivityId` | string | For members, the bill ID of the activity (e.g. `119-hr-1234`) |
| `createdAt` | timestamp | |

The client saves the current activity when creating a follow. The worker
compares the saved activity with Congress.gov and uses an atomic batch to update
the follow and create a notification together. Only the owner can read or
write their follows from the client.

## `users/{uid}/quillConversations/{id}` — saved Quill conversations

Written by the browser after each Quill reply; only the owner can read, write or delete.

| Field | Type | Notes |
|---|---|---|
| `title` | string | First message, ≤ 120 characters |
| `display` | string | JSON: what the panel shows (messages, cards) |
| `history` | string | JSON: what the model needs to continue (no thinking blocks) |
| `createdAt` | timestamp | |
| `updatedAt` | timestamp | Must be `serverTimestamp()` |

The browser trims the oldest messages to keep a document under Firestore's 1 MiB limit.
Signed-out conversations are not saved.

## `users/{uid}/notifications/{id}` — update alerts (Task 2)

Created by the backend with the Firebase Admin SDK (clients cannot create them).

| Field | Type | Notes |
|---|---|---|
| `followId` | string | The follow that changed |
| `label` | string | e.g. `H.R. 1234` |
| `subject` | string | Title of the bill the update is about (for a member, the bill they acted on). Missing on notifications written before this field existed |
| `message` | string | e.g. the new latest action |
| `link` | string | e.g. `/bills/119/hr/1234` |
| `read` | boolean | Unread count = number with `read == false` |
| `createdAt` | timestamp | |

The user can read and delete them, and can change only `read`.

## `comments/{commentId}` — bill discussion (Task 4)

Auto-generated id. The bill page ([`frontend/src/comments.js`](../frontend/src/comments.js))
listens to `where("billId", "==", "119-hr-1234")` and sorts newest-first in the
browser, so no composite index is needed. If a bill ever gets thousands of
comments, switch to `orderBy("createdAt", "desc")` with `limit()` and create the
composite index Firestore links to in its error message.

| Field | Type | Notes |
|---|---|---|
| `billId` | string | `119-hr-1234` |
| `uid` | string | Must equal the author's auth uid |
| `displayName` | string | Copied at posting time so readers don't need the author's profile (≤ 100 chars) |
| `text` | string | 1–2000 characters |
| `createdAt` | timestamp | Must be `serverTimestamp()` |
| `likeCount` | number | Starts at 0; changes only by ±1 together with a like document |
| `replyToId` | string | Optional: id of the comment being answered |
| `replyToName` | string | Optional, with `replyToId`: that comment's author name |

Anyone can read. Signed-in users can create with their own `uid` and delete
their own comments. The text can't be edited; the only allowed update is
`likeCount` moving by exactly one.

### `comments/{commentId}/likes/{uid}` — one like per user

| Field | Type | Notes |
|---|---|---|
| `createdAt` | timestamp | Must be `serverTimestamp()` |

The client writes the like document and `likeCount: increment(±1)` in one
batch; the rules check each against the other, so a user can't like twice or
change the count on its own. Anyone can read likes. Deleting a comment leaves
its likes behind (harmless; nothing lists them).

## `reports/{uid}_{commentId}` — flagged comments

| Field | Type | Notes |
|---|---|---|
| `commentId` | string | The reported comment |
| `billId` | string | Where it was posted, for finding it |
| `uid` | string | Who reported it |
| `createdAt` | timestamp | Must be `serverTimestamp()` |

Signed-in users can create one report per comment. Nobody can read reports
from the browser; review them in the Firebase console.
