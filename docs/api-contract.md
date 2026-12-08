# API Contract

Hợp đồng API giữa client, gateway và các service. Mọi service phải tuân thủ chính xác tên trường, kiểu dữ liệu, mã trạng thái và mã lỗi dưới đây. Cần đổi thì sửa file này trước, rồi mới sửa code.

## 0. Quy ước chung

### Định dạng
- JSON UTF-8. Header: `Content-Type: application/json; charset=utf-8`.
- Tên trường **camelCase**. ID là số nguyên. Tiền là **số nguyên VND** (không có phần thập phân).
- Ngày: `"YYYY-MM-DD"`. Thời điểm: ISO 8601 UTC, ví dụ `"2026-10-13T04:30:00Z"`.
- Trường có thể rỗng trả `null`, không bỏ trường.
- Danh sách trả dạng `{"items": [...]}` (kèm `"total"` khi có phân trang).
- `POST`/`PUT`/`PATCH` yêu cầu body JSON. Body không phải JSON hợp lệ hoặc thiếu trường bắt buộc: `400 VALIDATION_ERROR`.

### Lỗi
Mọi lỗi (kể cả 404 đường dẫn không tồn tại, 500) trả đúng dạng:
```json
{"error": "Thông điệp tiếng Việt cho người dùng", "code": "MA_LOI", "details": {}}
```
`details` là tuỳ chọn (ví dụ danh sách trường sai, `remainingAttempts`).

Ý nghĩa mã trạng thái:
- `400`: JSON sai cú pháp, thiếu trường, sai kiểu dữ liệu, OTP sai.
- `401`: thiếu hoặc sai token.
- `403`: đúng đăng nhập nhưng không đủ quyền (sai role hoặc không phải chủ sở hữu).
- `404`: không tồn tại (cũng dùng khi GUEST truy cập booking của người khác, để không lộ sự tồn tại).
- `409`: xung đột với trạng thái hiện tại (hết phòng, sai trạng thái, trùng dữ liệu).
- `410`: hết hạn (giữ chỗ, OTP).
- `422`: dữ liệu đúng cú pháp nhưng vi phạm quy tắc nghiệp vụ.
- `429`: gọi quá nhanh hoặc OTP bị khoá.
- `500`: lỗi không lường trước. `502`: service phía dưới lỗi. `503`: service phía dưới không phản hồi.

Bảng mã lỗi (`code`):

| code | HTTP | Ý nghĩa |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Dữ liệu thiếu, sai kiểu, sai định dạng |
| `UNAUTHORIZED` | 401 | Thiếu hoặc sai token, token hết hạn |
| `INVALID_CREDENTIALS` | 401 | Sai username hoặc password |
| `FORBIDDEN` | 403 | Không đủ quyền hoặc không phải chủ sở hữu |
| `NOT_FOUND` | 404 | Không tìm thấy tài nguyên |
| `USERNAME_EXISTS` / `EMAIL_EXISTS` | 409 | Trùng username / email |
| `ROOM_UNAVAILABLE` | 409 | Không đủ phòng cho mọi đêm |
| `INVALID_STATE` | 409 | Thao tác không hợp lệ ở trạng thái booking hiện tại |
| `INVALID_STATUS_TRANSITION` | 409 | Chuyển trạng thái khách sạn không hợp lệ |
| `IDEMPOTENCY_CONFLICT` | 409 | Cùng idempotencyKey nhưng nội dung khác |
| `HOLD_EXPIRED` | 410 | Giữ chỗ đã hết hạn |
| `OTP_EXPIRED` | 410 | OTP hết hạn hoặc chưa được gửi |
| `OTP_INVALID` | 400 | OTP sai (`details.remainingAttempts`) |
| `OTP_LOCKED` | 429 | Sai OTP quá 5 lần |
| `OTP_RESEND_TOO_SOON` | 429 | Xin OTP lại trong vòng 30 giây |
| `RATE_LIMITED` | 429 | Gateway giới hạn tốc độ |
| `INSUFFICIENT_BALANCE` | 422 | Số dư không đủ |
| `INVALID_DATES` | 422 | Ngày nhận/trả không hợp lệ |
| `GUESTS_EXCEED_CAPACITY` | 422 | Số khách vượt sức chứa loại phòng |
| `HOTEL_NOT_AVAILABLE` | 422 | Khách sạn không ở trạng thái APPROVED |
| `CANCEL_NOT_ALLOWED` | 422 | Đã quá thời điểm được huỷ |
| `EMAIL_SEND_FAILED` | 502 | Gửi email thất bại |
| `DOWNSTREAM_ERROR` | 502 | Service phía dưới trả lỗi không mong đợi |
| `SERVICE_UNAVAILABLE` | 503 | Service phía dưới không phản hồi (timeout, mất kết nối) |
| `INTERNAL_ERROR` | 500 | Lỗi nội bộ |
| `METHOD_NOT_ALLOWED` | 405 | Sai phương thức HTTP cho đường dẫn này |
| `PAYLOAD_TOO_LARGE` | 413 | Nội dung gửi lên vượt quá 1 MB |

### Header
| Header | Hướng | Ý nghĩa |
|---|---|---|
| `Authorization: Bearer <jwt>` | client → gateway | Token đăng nhập |
| `X-User-Id`, `X-User-Role` | gateway → service | Danh tính đã xác thực (`GUEST`, `PARTNER`, `ADMIN`) |
| `X-Request-ID` | gateway → service, service → service | Mã truy vết. Gateway tạo nếu client không gửi. Mọi service **ghi vào log** và **chuyển tiếp** khi gọi service khác. Trả lại trong response |
| `X-Internal-Key` | service → service | Bắt buộc với mọi `/internal/*`. Sai hoặc thiếu: `403 FORBIDDEN` |

Mọi service có `GET /health` (không cần xác thực) trả `200 {"status":"ok","service":"<tên-service>"}`.

### Định tuyến của gateway
Gateway bỏ tiền tố `/api` rồi chuyển tiếp:

| Đường dẫn ngoài (`/api/...`) | Service |
|---|---|
| `/auth/*`, `/users/*`, `/admin/partners` | auth-service |
| `/hotels*`, `/admin/hotels*` | hotel-service |
| `/partner/hotels/{id}/bookings` | booking-service |
| `/partner/*` (còn lại) | hotel-service |
| `/bookings*`, `/admin/bookings` | booking-service |
| `/wallet*` | payment-service |
| `/internal/*` | **chặn, trả 404** |

Đường dẫn khớp quy tắc cụ thể hơn được ưu tiên (`/partner/hotels/{id}/bookings` đi booking-service dù bắt đầu bằng `/partner`).
Không cần token: `POST /auth/login`, `GET /hotels`, `GET /hotels/{id}`, `GET /hotels/{id}/room-types`, `GET /health`.

### Đối tượng dùng chung

**Hotel** (công khai, không có thông tin chủ sở hữu):
```json
{"id": 1, "name": "Sunrise Hotel", "city": "Đà Nẵng", "address": "12 Võ Nguyên Giáp", "description": "..."}
```
**HotelFull** (cho partner/admin):
```json
{"id": 1, "name": "...", "city": "...", "address": "...", "description": "...",
 "ownerId": 5, "status": "PENDING", "rejectReason": null, "createdAt": "...", "updatedAt": "..."}
```
`status` ∈ `PENDING | APPROVED | REJECTED | SUSPENDED`.

**RoomType**:
```json
{"id": 10, "hotelId": 1, "name": "Deluxe Sea View", "capacity": 2, "pricePerNight": 850000,
 "totalRooms": 5, "description": "...", "available": 3}
```
`available` chỉ có khi truy vấn kèm `checkIn` và `checkOut`, ngược lại là `null`.

**Booking**:
```json
{"id": 100, "userId": 7, "hotelId": 1, "hotelName": "Sunrise Hotel",
 "roomTypeId": 10, "roomTypeName": "Deluxe Sea View",
 "checkIn": "2026-11-01", "checkOut": "2026-11-04", "nights": 3, "guests": 2,
 "pricePerNight": 850000, "totalAmount": 2550000,
 "guestName": "Nguyễn Văn A", "guestPhone": "0901234567",
 "status": "HOLD", "holdExpiresAt": "2026-10-13T04:40:00Z",
 "createdAt": "...", "updatedAt": "..."}
```
`status` ∈ `HOLD | OTP_SENT | CONFIRMED | CANCELLED | EXPIRED | FAILED`.

---

## 1. auth-service (PHP, cổng 8001)

### POST /auth/login — công khai
Request: `{"username": "guest1", "password": "123456"}`
- `username`, `password`: chuỗi không rỗng.

200:
```json
{"token": "<jwt>", "expiresIn": 7200,
 "user": {"id": 7, "username": "guest1", "fullName": "Nguyễn Văn A", "role": "GUEST"}}
```
Lỗi: `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS` (cùng một thông điệp dù sai username hay password).

### GET /users/me — mọi role
200: `{"id": 7, "username": "guest1", "fullName": "...", "phone": "...", "email": "...", "role": "GUEST"}`
Lỗi: `401 UNAUTHORIZED`.

### POST /admin/partners — ADMIN
Request:
```json
{"username": "partner3", "password": "secret123", "fullName": "Công ty ABC", "phone": "0909999999", "email": "abc@example.com"}
```
- `username` 3-50 ký tự (chữ, số, `_`), `password` ≥ 6 ký tự, `fullName` 1-100, `phone` 9-11 chữ số, `email` đúng định dạng.

201: `{"id": 12, "username": "partner3", "fullName": "...", "phone": "...", "email": "...", "role": "PARTNER"}`
Lỗi: `400`, `403 FORBIDDEN`, `409 USERNAME_EXISTS | EMAIL_EXISTS`, `422 VALIDATION_ERROR` (giá trị không hợp lệ).

### GET /internal/users/{id} — nội bộ
200: `{"id": 7, "fullName": "...", "phone": "...", "email": "...", "role": "GUEST"}`. Lỗi: `404`.

---

## 2. hotel-service (Python, cổng 8002)

### GET /hotels — công khai
Query (tuỳ chọn): `city` (khớp không phân biệt hoa thường, không dấu thì không bắt buộc), `checkIn`, `checkOut`, `guests` (số nguyên ≥ 1).
- `checkIn` và `checkOut` phải đi cùng nhau; sai ngày: `422 INVALID_DATES`.
- Chỉ trả khách sạn `APPROVED`.
- Khi có ngày: chỉ trả khách sạn có ít nhất một loại phòng thoả `capacity >= guests` và `available >= 1`.

200:
```json
{"items": [{"id": 1, "name": "...", "city": "...", "address": "...", "description": "...", "fromPrice": 850000}]}
```
`fromPrice` là giá thấp nhất trong các loại phòng thoả điều kiện (hoặc của mọi loại phòng nếu không có ngày), `null` nếu không có loại phòng nào.
Lỗi: `400 VALIDATION_ERROR`, `422 INVALID_DATES`.

### GET /hotels/{id} — công khai
200: Hotel. `404 NOT_FOUND` nếu không tồn tại hoặc không `APPROVED` (riêng `PARTNER` là chủ sở hữu được xem dù khách sạn chưa `APPROVED`).

### GET /hotels/{id}/room-types — công khai
Query tuỳ chọn: `checkIn`, `checkOut` (để có `available`). 200: `{"items": [RoomType]}`. Lỗi: `404` nếu không tồn tại hoặc không `APPROVED` (riêng `PARTNER` là chủ sở hữu được xem dù khách sạn chưa `APPROVED`), `422 INVALID_DATES`.

### POST /partner/hotels — PARTNER
Request: `{"name": "...", "city": "...", "address": "...", "description": "..."}`
- `name`, `city`, `address` bắt buộc (1-200 ký tự); `description` tuỳ chọn (≤ 2000).

201: HotelFull với `status: "PENDING"`, `ownerId = X-User-Id`. Lỗi: `400`, `403`, `422`.

### GET /partner/hotels — PARTNER
200: `{"items": [HotelFull]}` chỉ gồm khách sạn của chính partner.

### PUT /partner/hotels/{id} — PARTNER chủ sở hữu
Request như tạo mới. 200: HotelFull. Nếu khách sạn đang `REJECTED` thì sau khi sửa chuyển về `PENDING` và xoá `rejectReason`.
Lỗi: `403` (không phải chủ), `404`, `422`.

### POST /partner/hotels/{id}/room-types — PARTNER chủ sở hữu
Request:
```json
{"name": "Deluxe Sea View", "capacity": 2, "pricePerNight": 850000, "totalRooms": 5, "description": "..."}
```
- `capacity` 1-10, `pricePerNight` > 0, `totalRooms` 0-1000.

201: RoomType. Lỗi: `403`, `404`, `422`.

### PUT /partner/room-types/{id} — PARTNER chủ sở hữu
Request như tạo loại phòng. 200: RoomType. Lỗi: `403`, `404`, `422`.
Giới hạn đã biết: đổi `totalRooms` chỉ ảnh hưởng các ngày chưa có hàng tồn kho trong booking-service.

### GET /admin/hotels — ADMIN
Query tuỳ chọn: `status`. 200: `{"items": [HotelFull]}`. Giá trị `status` sai: `422`.

### PATCH /admin/hotels/{id}/status — ADMIN
Request: `{"status": "REJECTED", "rejectReason": "Thiếu giấy phép kinh doanh"}`
- Chuyển hợp lệ: `PENDING → APPROVED | REJECTED`, `APPROVED → SUSPENDED`, `SUSPENDED → APPROVED`. Chuyển khác: `409 INVALID_STATUS_TRANSITION`.
- `rejectReason` bắt buộc khi `REJECTED`; tuỳ chọn khi `SUSPENDED`.

200: HotelFull. Lỗi: `403`, `404`, `409`, `422`.

### GET /internal/room-types/{id} — nội bộ
200:
```json
{"id": 10, "name": "Deluxe Sea View", "capacity": 2, "pricePerNight": 850000, "totalRooms": 5,
 "hotel": {"id": 1, "name": "Sunrise Hotel", "ownerId": 5, "status": "APPROVED"}}
```
Lỗi: `404`.

### GET /internal/hotels/{id} — nội bộ
200: `{"id": 1, "name": "...", "ownerId": 5, "status": "APPROVED"}`. Lỗi: `404`.

---

## 3. booking-service (Java, cổng 8003)

### POST /bookings — GUEST
Request:
```json
{"roomTypeId": 10, "checkIn": "2026-11-01", "checkOut": "2026-11-04", "guests": 2,
 "guestName": "Nguyễn Văn A", "guestPhone": "0901234567"}
```
- `checkIn` ≥ hôm nay (giờ Việt Nam), `checkOut` > `checkIn`, tối đa 30 đêm: sai thì `422 INVALID_DATES`.
- `guests` ≥ 1; vượt `capacity`: `422 GUESTS_EXCEED_CAPACITY`.
- `guestName` 1-100 ký tự, `guestPhone` 9-11 chữ số.

201: Booking với `status: "HOLD"`, `holdExpiresAt = now + 10 phút`.
Lỗi: `400`, `403` (role không phải GUEST), `404` (loại phòng không tồn tại), `409 ROOM_UNAVAILABLE`, `422 INVALID_DATES | GUESTS_EXCEED_CAPACITY | HOTEL_NOT_AVAILABLE`, `503`.

### GET /bookings — GUEST
Query tuỳ chọn: `status`. 200: `{"items": [Booking]}` của chính người dùng, mới nhất trước.

### GET /bookings/{id} — GUEST (booking của mình)
200: Booking. Lỗi: `404` (không tồn tại hoặc của người khác).

### POST /bookings/{id}/confirm — GUEST
Không có body. Chấp nhận khi booking `HOLD` hoặc `OTP_SENT` (xin gửi lại OTP).
Hành vi: kiểm tra chưa hết hạn giữ chỗ → kiểm tra số dư ≥ `totalAmount` → gọi otp-service gửi OTP → `OTP_SENT`.

200:
```json
{"booking": { ...Booking, "status": "OTP_SENT" },
 "otp": {"expiresInSeconds": 300, "sentTo": "g***1@gmail.com"}}
```
Lỗi: `404`, `409 INVALID_STATE`, `410 HOLD_EXPIRED`, `422 INSUFFICIENT_BALANCE`, `429 OTP_RESEND_TOO_SOON`, `502 EMAIL_SEND_FAILED`, `503`.

### POST /bookings/{id}/verify-otp — GUEST
Request: `{"otp": "123456"}` (đúng 6 chữ số, nếu không `400 VALIDATION_ERROR`).
Hành vi: xác thực OTP → trừ tiền (idempotencyKey `pay-{bookingId}`) → `CONFIRMED` → gửi email xác nhận (lỗi gửi email **không** làm hỏng giao dịch, chỉ ghi log).
Nếu trừ tiền thất bại: bù trừ (nhả phòng), booking thành `FAILED`.

200:
```json
{"booking": { ...Booking, "status": "CONFIRMED" },
 "payment": {"transactionId": 501, "amount": 2550000, "balanceAfter": 4450000}}
```
Lỗi: `400 OTP_INVALID` (kèm `details.remainingAttempts`), `404`, `409 INVALID_STATE`, `410 HOLD_EXPIRED | OTP_EXPIRED`, `422 INSUFFICIENT_BALANCE`, `429 OTP_LOCKED`, `503`.

### POST /bookings/{id}/cancel — GUEST
Không có body. Chỉ khi `CONFIRMED`; khác thì `409 INVALID_STATE`.
Mốc huỷ: 14:00 (giờ Việt Nam) ngày `checkIn`. Từ mốc đó trở đi: `422 CANCEL_NOT_ALLOWED`. Còn ≥ 48 giờ đến mốc: hoàn 100%; còn ít hơn 48 giờ: hoàn 50% (làm tròn xuống).
Hành vi: hoàn tiền (idempotencyKey `refund-{bookingId}`) → nhả phòng → `CANCELLED` → gửi email.

200:
```json
{"booking": { ...Booking, "status": "CANCELLED" },
 "refund": {"amount": 2550000, "percent": 100, "balanceAfter": 7000000}}
```
Lỗi: `404`, `409`, `422 CANCEL_NOT_ALLOWED`, `503`.

### GET /partner/hotels/{id}/bookings — PARTNER chủ sở hữu
Query tuỳ chọn: `status`. Gọi hotel-service `GET /internal/hotels/{id}` để kiểm tra `ownerId == X-User-Id`.
200: `{"items": [Booking]}`. Lỗi: `403`, `404`.

### GET /admin/bookings — ADMIN
Query tuỳ chọn: `status`, `hotelId`. 200: `{"items": [Booking]}`. Lỗi: `403`.

### POST /internal/availability — nội bộ (hotel-service gọi)
Request:
```json
{"checkIn": "2026-11-01", "checkOut": "2026-11-04",
 "roomTypes": [{"roomTypeId": 10, "totalRooms": 5}, {"roomTypeId": 11, "totalRooms": 3}]}
```
200: `{"items": [{"roomTypeId": 10, "available": 3}, {"roomTypeId": 11, "available": 3}]}`
`available` = nhỏ nhất theo từng đêm của `total - booked`. Đêm chưa có hàng tồn kho coi như `booked = 0` và `total = totalRooms` được gửi lên.

---

## 4. payment-service (Go, cổng 8004)

### GET /wallet — mọi role
Ví được tạo khi truy cập lần đầu nếu chưa có (số dư 0).
200: `{"userId": 7, "balance": 5000000}`

### GET /wallet/transactions — mọi role
Query: `limit` (mặc định 20, tối đa 100), `offset` (mặc định 0). Mới nhất trước.
200:
```json
{"items": [{"id": 501, "type": "PAYMENT", "amount": 2550000, "balanceAfter": 4450000,
            "bookingId": 100, "createdAt": "..."}], "total": 1}
```
`type` ∈ `PAYMENT | REFUND | TOPUP`.

### POST /wallet/topup — GUEST
Request: `{"amount": 1000000}`. `amount` là số nguyên: sai kiểu `400`; ngoài khoảng 10.000 - 100.000.000 thì `422 VALIDATION_ERROR`.
200: `{"balance": 6000000, "transaction": {"id": 502, "type": "TOPUP", "amount": 1000000, "balanceAfter": 6000000, "bookingId": null, "createdAt": "..."}}`

### GET /internal/wallets/{userId} — nội bộ
200: `{"userId": 7, "balance": 5000000}` (tạo ví nếu chưa có).

### POST /internal/payments — nội bộ
Request: `{"userId": 7, "amount": 2550000, "bookingId": 100, "idempotencyKey": "pay-100"}`
200:
```json
{"transactionId": 501, "userId": 7, "type": "PAYMENT", "amount": 2550000,
 "balanceAfter": 4450000, "bookingId": 100, "idempotencyKey": "pay-100", "replayed": false}
```
- Gọi lại cùng `idempotencyKey` và cùng nội dung: `200` trả kết quả cũ với `"replayed": true`, không trừ tiền lần hai.
- Cùng key nhưng khác `userId`/`amount`/`bookingId`: `409 IDEMPOTENCY_CONFLICT`.
- Số dư không đủ: `422 INSUFFICIENT_BALANCE` (không ghi giao dịch).

### POST /internal/refunds — nội bộ
Request và response giống `/internal/payments` với `type: "REFUND"` (cộng tiền vào ví). Cùng quy tắc idempotency. `amount` > 0.

### GET /internal/payments/by-key/{key} — nội bộ
200: giao dịch như response ở trên. Lỗi: `404` nếu chưa có giao dịch với key đó.

---

## 5. otp-service (Python, cổng 8005)

### POST /internal/otp/send — nội bộ
Request: `{"bookingId": 100, "email": "guest1@gmail.com", "recipientName": "Nguyễn Văn A"}`
Hành vi: sinh OTP mới (vô hiệu OTP cũ của booking này), lưu dạng băm, TTL 300 giây, gửi email.
200: `{"expiresInSeconds": 300, "sentTo": "g***1@gmail.com"}`
Lỗi: `400`, `429 OTP_RESEND_TOO_SOON` (chưa đủ 30 giây kể từ lần gửi trước cho cùng booking), `502 EMAIL_SEND_FAILED` (khi gửi lỗi, OTP vừa tạo bị xoá).

### POST /internal/otp/verify — nội bộ
Request: `{"bookingId": 100, "otp": "123456"}`
- Đúng: `200 {"valid": true}`; OTP bị xoá (dùng một lần).
- Sai: `400 OTP_INVALID` kèm `details.remainingAttempts` (tối đa 5 lần sai).
- Hết hạn hoặc chưa từng gửi: `410 OTP_EXPIRED`.
- Sai đủ 5 lần: `429 OTP_LOCKED`.

### POST /internal/notifications/booking-confirmed — nội bộ
Request:
```json
{"type": "BOOKING_CONFIRMED", "email": "guest1@gmail.com", "recipientName": "Nguyễn Văn A",
 "booking": { ...Booking }, "refundAmount": null}
```
`type` ∈ `BOOKING_CONFIRMED | BOOKING_CANCELLED`. `refundAmount` có giá trị khi huỷ.
200: `{"sent": true}`. Lỗi: `400`, `502 EMAIL_SEND_FAILED`.

---

## 6. Hành vi của booking-service khi gọi service khác

- Mỗi lời gọi nội bộ có **timeout 5 giây**; quá hạn hoặc mất kết nối thì coi là `503 SERVICE_UNAVAILABLE` cho client.
- Gọi payment-service: nếu lỗi mạng/timeout thì **không** kết luận thất bại; booking giữ nguyên trạng thái trung gian và đối soát bằng `GET /internal/payments/by-key/{key}` (xem PROJECT_CONTEXT mục 7).
- Lấy email người nhận OTP và email xác nhận từ `GET /internal/users/{id}` của auth-service (người trả tiền là chủ booking).
- Luôn chuyển tiếp `X-Request-ID` và gửi `X-Internal-Key`.
