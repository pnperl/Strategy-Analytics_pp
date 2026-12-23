# TradeDesk Paper Trading Sync — Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership**: Every document under `/users/{userId}` and its subcollections (`paper`, `positions`, `trades`) must have `ownerId == request.auth.uid == userId`.
2. **Parent Existence (Master Gate)**: Subcollection writes require the parent `/users/{userId}` document to exist with `ownerId == request.auth.uid`.
3. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
4. **No PII Stored**: No email addresses, phone numbers, or addresses are written to Firestore.
5. **Immutable Records & Fields**: `ownerId`, `id`, and `createdAt` cannot change on update. Closed trades (`/users/{userId}/trades/{tradeId}`) are append-only (no updates).
6. **Temporal Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
7. **Strict Schema & Bounds**: Every string has a `.size()` limit; every ID matches `^[a-zA-Z0-9_\-]+$` and `<= 128` chars; `algo.symbols` list is capped at `<= 20`; no shadow/ghost keys allowed (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).

## 2. The "Dirty Dozen" Attack Payloads (All Must Be Denied)
1. **Unauthenticated read/write** to `/users/uid1/positions/p1`.
2. **Cross-user get/list** by `uid2` on `/users/uid1/positions`.
3. **Unverified email write** (`email_verified: false`) creating a position.
4. **Owner spoofing** on create (`ownerId: "uid2"` under `/users/uid1/positions/p1`).
5. **Shadow/ghost field injection** on create (`isAdmin: true` or `extra: 1`).
6. **Shadow/ghost field injection** on update (`affectedKeys` containing `entryPrice` or `isAdmin`).
7. **Oversized ID poisoning** (`positionId` length > 128 or containing `$`/spaces).
8. **Client-forged timestamp** (`createdAt` != `request.time` or `updatedAt` != `request.time`).
9. **Immutable field tampering** (changing `ownerId` or `createdAt` on update).
10. **Closed trade mutation** (`update` on `/users/uid1/trades/t1`).
11. **Unbounded array / invalid element** (`algo.symbols` with > 20 items or non-string first element).
12. **Orphaned subcollection write** (creating `/users/uid1/positions/p1` without parent `/users/uid1` doc).
