# TALBHI Firestore Security Specification

## 1. Data Invariants
1. User roles are stored in `/users/{userId}` with `role in ['customer', 'delivery_partner', 'admin']` and enforced on tokens via Firebase Custom Claims (`auth.token.admin == true`, `auth.token.deliveryPartner == true`). Regular users can only create their own profile with `role == 'customer'` and cannot self-escalate `role`; only verified `admin` accounts (provisioned via Firebase Admin SDK / CLI script) can change roles.
2. Saved addresses at `/addresses/{addressId}` can only be read, created, updated, or deleted by the authenticated owner whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
3. Orders at `/orders/{orderId}` can only be created by the authenticated customer (`userId == request.auth.uid`, `customer_id == request.auth.uid`) with `status == 'confirmed'`, `delivery_partner_id == ''`, `proof_image_url == ''`, bounded `items` (1..10), and server timestamps.
4. Order reads (`get`, `list`) are strictly scoped: Customers only read their own orders (`userId == uid`), Delivery Partners only read orders assigned to them (`delivery_partner_id == uid`), and Administrators can read all orders.
5. Order updates are role-scoped and locked once `status` reaches `delivered` or `cancelled`:
   - Customers can only cancel `confirmed`/`packing` orders before dispatch.
   - Assigned Delivery Partners can transition status (`confirmed`/`processing` -> `out_for_delivery` -> `delivered`), update GPS/progress/ETA/`reached_location`, and attach proof metadata. Transitioning to `delivered` REQUIRES a valid `proof_image_url` and an existing `/deliveryProofs/{orderId}` document.
   - Administrators can assign/reassign `delivery_partner_id`, `courierName`, and `courierVehicle`.
6. Line items at `/orders/{orderId}/orderItems/{itemId}` are immutable once created by the order owner and readable only by the order owner, assigned delivery partner, or administrator.
7. Delivery proofs at `/deliveryProofs/{orderId}` can ONLY be created/updated by the assigned `delivery_partner` while the order is active, must reference the matching `order_id` and `customer_id`, and must contain a validated `https://`, `storage://deliveryProofs/{orderId}/{fileName}`, or `data:image/(jpeg|png|webp);base64,` image URI (`<= 450 KB`). Customers and Administrators cannot create or overwrite delivery proofs.
8. Delivery chat at `/orders/{orderId}/messages/{messageId}` is strictly ONE-WAY:
   - Customers and Administrators have read-only access (customers CANNOT send messages; administrators CANNOT send `delivery_partner` messages or modify/delete any message).
   - Assigned Delivery Partners can send `'delivery_partner'` and `'system'` status messages on non-terminal orders.
   - Administrators can only emit `'system'` assignment log messages when assigning a delivery partner.
9. Public `/inventory/{productId}` holds non-PII stock counts (`0..1000`); updates can only decrement `stockCount` by `1..10` per transaction.
10. Private `/adminNotes/{orderId}` documents are strictly isolated to verified `admin` callers (`isAdmin()`), never readable by customers or delivery partners.
11. Append-only `/adminLogs/{logId}` audit entries are strictly readable and creatable only by verified `admin` callers (`update` and `delete` permanently denied).

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read or write on `/users`, `/addresses`, `/orders`, `/orderItems`, `/deliveryProofs`, or `/messages`.
2. Privilege escalation: standard customer attempts `create` or `update` on `/users/{uid}` with `role: 'admin'` or `'delivery_partner'`.
3. Cross-customer order/proof/chat read: Customer B attempts to read Customer A's `/orders/{orderId}`, `/deliveryProofs/{orderId}`, or `/orders/{orderId}/messages`.
4. Unassigned partner access: Delivery Partner B attempts to read or update an order assigned to Delivery Partner A.
5. Customer chat write: Customer attempts `create` on `/orders/{orderId}/messages/{msgId}` (must fail — one-way chat).
6. Customer proof tampering: Customer attempts `create` or `update` on `/deliveryProofs/{orderId}` or `/orders/{orderId}.proof_image_url`.
7. Completing delivery without proof: Delivery Partner attempts to set `orders/{orderId}.status = 'delivered'` with empty `proof_image_url` or missing `/deliveryProofs/{orderId}`.
8. Admin message impersonation: Admin attempts to send a message with `senderRole: 'delivery_partner'` or edit/delete an existing chat message.
9. Unsafe proof URI injection: Delivery Partner attempts to store `javascript:`, `data:text/html`, or `data:image/svg+xml` in `image_url`.
10. Terminal state tampering: Any user attempts to modify an order, proof, or message after `status == 'delivered'` or `'cancelled'`.
11. Fake server timestamp: Client sends backdated `Timestamp` instead of `serverTimestamp()`.
12. Unscoped list queries by non-admins: Customer or Partner queries `/orders`, `/deliveryProofs`, or `/users` without matching ownership/assignment filter.
