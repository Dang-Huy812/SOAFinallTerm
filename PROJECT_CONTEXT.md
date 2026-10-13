# PROJECT_CONTEXT.md

Đọc toàn bộ file này trước khi viết code. Đây là đặc tả duy nhất của dự án. Nếu yêu cầu trong phiên chat mâu thuẫn với file này, hỏi lại người dùng trước khi làm.

## 1. Dự án là gì

Hệ thống đặt phòng khách sạn theo kiến trúc **microservices**, gồm 6 service giao tiếp qua REST/JSON, một giao diện web, chạy toàn bộ bằng Docker Compose.

Luồng chính của hệ thống: khách tìm phòng → đặt phòng (giữ chỗ) → nhận OTP qua email → nhập OTP → thanh toán toàn bộ bằng số dư ví → nhận email xác nhận. Đối tác (partner) đăng ký khách sạn, quản trị viên (admin) duyệt khách sạn trước khi khách đặt được.

## 2. Quy tắc bắt buộc

1. **Không dùng framework cho 6 service backend.** Cấm: Flask, FastAPI, Django, Spring/Spring Boot, Express, Gin, Echo, Fiber, Laravel, Symfony, Slim và các framework tương tự. HTTP server chỉ dùng thư viện chuẩn: `net/http` (Go), `http.server` (Python), `com.sun.net.httpserver` (Java), PHP built-in server (`php -S`). Quy tắc này **không áp dụng cho `web`** (giao diện), xem mục 11.
2. **Thư viện được phép:** driver database (JDBC PostgreSQL, `psycopg`, PDO, `pgx` hoặc `lib/pq`), client Redis (`redis-py`), thư viện chuẩn (`smtplib`, `secrets`, `hashlib`, `hmac`...). **JWT phải tự cài** bằng HMAC-SHA256. Cần thư viện nào khác thì hỏi người dùng trước.
3. **Đúng ngôn ngữ của từng service** (mục 3). Không đổi.
4. **Mỗi service sở hữu một database riêng.** Service không được truy cập database của service khác, chỉ gọi REST API.
5. **Tuân thủ `docs/api-contract.md`.** Cần đổi API thì sửa hợp đồng trước, rồi mới sửa code.
6. **Mọi câu SQL dùng tham số** (prepared statement), không nối chuỗi.
7. **Mật khẩu, OTP, bí mật** không bao giờ ghi vào log hoặc commit. Cấu hình qua biến môi trường.
8. **Làm từng service, từng nhiệm vụ nhỏ.** Không viết nhiều service trong một lần.
9. **Chạy thử trước khi báo xong:** build, khởi động, gọi API bằng `curl`, báo kết quả thật. Không báo hoàn thành khi chưa chạy.
10. Comment tiếng Việt ngắn gọn ở các đoạn quan trọng: saga, transaction, concurrency, JWT, OTP.

## 3. Các service

| Service | Ngôn ngữ | Cổng | Lưu trữ | Nhiệm vụ |
|---|---|---|---|---|
| `api-gateway` | Go | 8080 | không | Định tuyến `/api/*` tới service, kiểm tra JWT, chuyển tiếp header danh tính, gắn `X-Request-ID`, ghi log, chặn mọi đường dẫn `/internal/*` từ bên ngoài, rate limit cơ bản |
| `auth-service` | PHP | 8001 | PostgreSQL `auth_db` | Đăng nhập, cấp JWT, hồ sơ người dùng, admin tạo tài khoản partner |
| `hotel-service` | Python | 8002 | PostgreSQL `hotel_db` | Khách sạn, loại phòng, giá, tìm kiếm, đăng ký và duyệt khách sạn, kiểm tra quyền sở hữu |
| `booking-service` | Java | 8003 | PostgreSQL `booking_db` | Giữ chỗ, tồn kho theo ngày, state machine booking, điều phối saga, job hết hạn, huỷ |
| `payment-service` | Go | 8004 | PostgreSQL `payment_db` | Ví, trừ tiền, hoàn tiền, nạp tiền giả lập, sổ giao dịch, idempotency |
| `otp-service` | Python | 8005 | Redis | Sinh và kiểm tra OTP, gửi email (OTP, xác nhận, huỷ) |
| `web` | React + Vite + Tailwind (JavaScript) | 3000 | không | Giao diện người dùng, build thành file tĩnh và phục vụ bằng nginx |

Quan hệ gọi nhau:

- Trình duyệt chỉ gọi `web` (nginx); nginx chuyển tiếp `/api/*` tới `api-gateway`. Công cụ test và `curl` được phép gọi thẳng `api-gateway` (cổng 8080).
- `booking-service` là **orchestrator**: gọi `hotel-service`, `otp-service`, `payment-service`. Ba service này không gọi nhau.
- `hotel-service` gọi `booking-service` (`/internal/availability`) để lấy số phòng trống khi tìm kiếm.
- Chỉ `web` (cổng 3000) và `api-gateway` (cổng 8080) được mở cổng ra ngoài Docker. Các service còn lại chỉ nằm trong mạng nội bộ.
- Endpoint `/internal/*` yêu cầu header `X-Internal-Key` (đọc từ biến môi trường `INTERNAL_KEY`). Thiếu hoặc sai trả `403`.

## 4. Vai trò và phân quyền

Có 3 role, lưu trong `users.role` và trong JWT:

| Role | Được làm |
|---|---|
| `GUEST` | Tìm phòng, đặt phòng, OTP, thanh toán, xem và huỷ booking của mình, xem ví, nạp tiền |
| `PARTNER` | Đăng ký khách sạn (trạng thái chờ duyệt), sửa khách sạn và loại phòng **của chính mình**, xem booking của khách sạn mình |
| `ADMIN` | Duyệt, từ chối, khoá khách sạn; tạo tài khoản partner; xem mọi booking |

Quy tắc phân quyền:

- Không có module "admin" riêng. Chức năng admin và partner nằm ở service sở hữu dữ liệu đó (khách sạn ở `hotel-service`, booking ở `booking-service`, tài khoản ở `auth-service`).
- **Kiểm tra 2 lớp** với PARTNER: đúng role **và** `hotels.owner_id == X-User-Id`. Sai quyền trả `403`. Partner A không được sửa hay xem dữ liệu khách sạn của partner B.
- GUEST chỉ truy cập booking, ví của chính mình (`user_id` khớp), sai trả `403` hoặc `404`.
- Không có đăng ký tài khoản tự do. Tài khoản tạo bằng script seed; tài khoản PARTNER do ADMIN tạo qua API.

## 5. Xác thực (JWT tự cài)

- HS256, bí mật `JWT_SECRET` từ biến môi trường. Payload: `{"sub": <user_id>, "role": "...", "iat": ..., "exp": ...}`, hạn 2 giờ.
- `auth-service` cấp token khi đăng nhập thành công. Mật khẩu lưu bằng `password_hash` (bcrypt).
- `api-gateway` kiểm tra chữ ký (so sánh hằng thời gian) và hạn, rồi chuyển tiếp xuống service kèm `X-User-Id`, `X-User-Role`, `X-Request-ID`. Service phía sau tin các header này.
- Không cần JWT: `POST /api/auth/login`, `GET /api/hotels`, `GET /api/hotels/{id}`, `GET /api/hotels/{id}/room-types`.
- Token thiếu hoặc sai trả `401`.

## 6. Quy tắc nghiệp vụ

### Đặt phòng

- Khoảng ở là `[checkIn, checkOut)`. Số đêm = `checkOut - checkIn`, tối đa 30. `checkIn` không trước hôm nay, `checkOut` sau `checkIn`, `guests` không vượt sức chứa loại phòng.
- Chỉ đặt khi khách sạn `APPROVED` và **mọi đêm** đều còn phòng.
- Tổng tiền = giá mỗi đêm × số đêm. Lưu **snapshot** giá, tên khách sạn, tên loại phòng vào booking lúc tạo.
- Đặt cho người khác: nhập `guestName`, `guestPhone`. Người trả tiền luôn là tài khoản đăng nhập.
- Chỉ thanh toán **toàn bộ**, không trả một phần. Số dư ví phải ≥ tổng tiền (kiểm tra ở bước confirm và kiểm tra lại khi trừ tiền).
- Giữ chỗ (`HOLD`) hết hạn sau **10 phút**.

### OTP

- 6 chữ số, sinh bằng `secrets` (CSPRNG).
- **Gắn với một `booking_id`**.
- **Không trùng** OTP đang hiệu lực của booking khác (trùng thì sinh lại).
- Hiệu lực tối đa **5 phút** (Redis TTL 300 giây).
- **Dùng thành công một lần**: xoá ngay khi đúng.
- Lưu dạng băm HMAC-SHA256 với khoá bí mật `OTP_HMAC_KEY` (biến môi trường), không lưu OTP gốc.
- Sai 5 lần thì OTP đó bị khoá. Xin OTP mới làm OTP cũ vô hiệu.
- Gửi qua **email thật** bằng SMTP, cấu hình bằng biến môi trường `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`.

### Huỷ và hoàn tiền

- Chỉ huỷ booking `CONFIRMED` trước ngày nhận phòng.
- Huỷ trước ≥ 48 giờ so với `checkIn` hoàn 100%; ít hơn 48 giờ hoàn 50%.
- Huỷ = hoàn tiền (Payment) + nhả phòng + gửi email.

### Khách sạn của partner

```
Partner gửi hồ sơ → PENDING ──admin duyệt──► APPROVED
                          └──admin từ chối─► REJECTED (kèm reject_reason)
APPROVED ──admin khoá──► SUSPENDED
```

- Tìm kiếm của khách chỉ trả khách sạn `APPROVED`. Khách sạn `SUSPENDED` không nhận booking mới.
- **Không làm:** chia doanh thu, rút tiền, đánh giá, hợp đồng.

## 7. State machine và saga (do `booking-service` điều phối)

```
HOLD ──confirm──► OTP_SENT ──verify OK và trừ tiền OK──► CONFIRMED ──cancel──► CANCELLED
  │                   │                  └── trừ tiền lỗi ──► FAILED
  └── quá 10 phút ────┴──────────────────────────────────► EXPIRED
```

Luồng:

1. `POST /bookings`: gọi Hotel lấy giá, sức chứa, trạng thái, `owner_id` → trong **một transaction** giữ chỗ từng đêm → tạo booking `HOLD`, `hold_expires_at = now + 10 phút`.
2. `POST /bookings/{id}/confirm`: kiểm tra booking `HOLD` chưa hết hạn, kiểm tra số dư → gọi OTP gửi mã → `OTP_SENT`.
3. `POST /bookings/{id}/verify-otp`: gọi OTP kiểm tra → gọi Payment trừ tiền (`idempotency_key = "pay-{bookingId}"`) → thành công thì `CONFIRMED` và gửi email xác nhận. Trừ tiền thất bại thì **bù trừ**: nhả phòng, `FAILED`, trả lỗi.
4. Job nền chạy mỗi 60 giây: booking `HOLD` hoặc `OTP_SENT` quá hạn → nhả phòng → `EXPIRED`. Job phải an toàn khi chạy song song với verify/cancel (cập nhật trạng thái có điều kiện: `UPDATE ... WHERE status = ?`).
5. `POST /bookings/{id}/cancel`: gọi Payment hoàn tiền (`idempotency_key = "refund-{bookingId}"`) → nhả phòng → `CANCELLED`.
6. Mọi lời gọi tới Payment là **idempotent**, nên có thể gọi lại an toàn khi lỗi mạng. Booking kẹt ở trạng thái trung gian quá lâu thì dùng `GET /internal/payments/by-key/{key}` để đối soát và đưa về trạng thái đúng.

## 8. Concurrency (phải đúng, phải có test)

**Tồn kho phòng.** Bảng `room_inventory(room_type_id, stay_date, total, booked)`. Với mỗi đêm trong cùng một transaction:

```sql
UPDATE room_inventory SET booked = booked + 1
WHERE room_type_id = ? AND stay_date = ? AND booked < total;
-- affected rows = 0 → ROLLBACK cả transaction, trả 409
```

- Hàng của ngày chưa tồn tại: `INSERT ... ON CONFLICT DO NOTHING` với `total` lấy từ `room_types.total_rooms` của Hotel, rồi mới UPDATE.
- Cập nhật các đêm theo **thứ tự ngày tăng dần** để tránh deadlock.
- Giữ chỗ nhiều đêm là all-or-nothing.
- Nhả phòng: `booked = booked - 1` cho đúng các đêm trong `booking_nights`, chỉ thực hiện một lần cho mỗi booking.

**Ví.**

```sql
UPDATE accounts SET balance = balance - ? WHERE user_id = ? AND balance >= ?;
-- affected rows = 0 → trả 422 "không đủ số dư"
```

- Trừ tiền và ghi `transactions` trong **cùng một transaction**.
- `idempotency_key` UNIQUE: gọi lặp cùng key trả lại kết quả cũ, không trừ lần hai.

**Test bắt buộc** (`tests/concurrency/`):

- 20 request song song đặt cùng 1 phòng cuối cùng → đúng 1 thành công, 19 trả `409`.
- Nhiều thanh toán song song trên một ví không đủ cho tất cả → tổng trừ không vượt số dư, số dư không âm.
- Hai tài khoản cùng đặt phòng cuối cùng cùng lúc → chỉ một thành công.

## 9. Dữ liệu

Tiền là `BIGINT` (VND). Thời gian là `TIMESTAMPTZ`. Không có khoá ngoại xuyên database, chỉ lưu ID tham chiếu.

**auth_db**

```
users(id PK, username UNIQUE NOT NULL, password_hash NOT NULL, full_name, phone, email UNIQUE,
      role CHECK IN ('GUEST','PARTNER','ADMIN'), created_at)
```

**hotel_db**

```
hotels(id PK, name, city, address, description, owner_id NOT NULL,
       status CHECK IN ('PENDING','APPROVED','REJECTED','SUSPENDED') DEFAULT 'PENDING',
       reject_reason, created_at, updated_at)
room_types(id PK, hotel_id FK→hotels, name, capacity CHECK >0, price_per_night CHECK >0,
           total_rooms CHECK >=0, description)
```

**booking_db**

```
bookings(id PK, user_id, hotel_id, owner_id, room_type_id, hotel_name, room_type_name,
         check_in DATE, check_out DATE, nights, guests, price_per_night, total_amount,
         guest_name, guest_phone,
         status CHECK IN ('HOLD','OTP_SENT','CONFIRMED','CANCELLED','EXPIRED','FAILED'),
         hold_expires_at, created_at, updated_at)
room_inventory(room_type_id, stay_date, total, booked,
               PRIMARY KEY(room_type_id, stay_date), CHECK(booked >= 0 AND booked <= total))
booking_nights(booking_id FK→bookings, room_type_id, stay_date)
```

**payment_db**

```
accounts(id PK, user_id UNIQUE, balance BIGINT NOT NULL CHECK(balance >= 0))
transactions(id PK, account_id FK, type CHECK IN ('PAYMENT','REFUND','TOPUP'), amount CHECK >0,
             balance_after, booking_id NULL, idempotency_key UNIQUE, created_at)
```

**Redis (otp-service)**

```
otp:{booking_id}      → hash(code_hash, attempts)   TTL 300s
otp_code:{code_hash}  → booking_id                        TTL 300s  (đảm bảo không trùng OTP đang hiệu lực)
```

**Dữ liệu seed** (mỗi service có `db/init.sql` hoặc script riêng): ≥ 3 GUEST có số dư, 2 PARTNER, 1 ADMIN, ≥ 4 khách sạn (có cả `PENDING` và `APPROVED`) với nhiều loại phòng. Mật khẩu seed dùng giá trị dễ nhớ, ghi trong README.

## 10. REST API

Quy ước:

- Tiền tố ngoài Gateway: `/api`. JSON UTF-8, `Content-Type: application/json; charset=utf-8`.
- **Lỗi thống nhất:** `{"error": "thông điệp tiếng Việt", "code": "MA_LOI"}`.
- Mã trạng thái: `200`, `201`, `400` dữ liệu sai, `401` chưa xác thực, `403` sai quyền, `404`, `409` xung đột (hết phòng, sai trạng thái), `410` OTP hoặc giữ chỗ hết hạn, `422` vi phạm nghiệp vụ (thiếu số dư...), `500`.
- Validate đầu vào ở mọi endpoint, trả `400` hoặc `422` kèm thông điệp rõ.

| Method | URI | Ai dùng | Service | Status chính |
|---|---|---|---|---|
| POST | `/auth/login` | công khai | auth | 200, 400, 401 |
| GET | `/users/me` | đã đăng nhập | auth | 200, 401 |
| POST | `/admin/partners` | ADMIN | auth | 201, 403, 409, 422 |
| GET | `/hotels?city=&checkIn=&checkOut=&guests=` | công khai | hotel | 200, 400 |
| GET | `/hotels/{id}` | công khai | hotel | 200, 404 |
| GET | `/hotels/{id}/room-types` | công khai | hotel | 200, 404 |
| POST | `/partner/hotels` | PARTNER | hotel | 201, 422 |
| GET | `/partner/hotels` | PARTNER (của mình) | hotel | 200 |
| PUT | `/partner/hotels/{id}` | PARTNER chủ sở hữu | hotel | 200, 403, 404 |
| POST | `/partner/hotels/{id}/room-types` | PARTNER chủ sở hữu | hotel | 201, 403, 422 |
| PUT | `/partner/room-types/{id}` | PARTNER chủ sở hữu | hotel | 200, 403, 404 |
| GET | `/partner/hotels/{id}/bookings` | PARTNER chủ sở hữu | booking | 200, 403 |
| GET | `/admin/hotels?status=PENDING` | ADMIN | hotel | 200 |
| PATCH | `/admin/hotels/{id}/status` | ADMIN | hotel | 200, 409, 422 |
| GET | `/admin/bookings` | ADMIN | booking | 200 |
| POST | `/bookings` | GUEST | booking | 201, 409, 422 |
| GET | `/bookings`, `/bookings/{id}` | GUEST (của mình) | booking | 200, 404 |
| POST | `/bookings/{id}/confirm` | GUEST | booking | 200, 409, 410, 422 |
| POST | `/bookings/{id}/verify-otp` | GUEST | booking | 200, 400, 410, 422 |
| POST | `/bookings/{id}/cancel` | GUEST | booking | 200, 409 |
| GET | `/wallet`, `/wallet/transactions` | đã đăng nhập | payment | 200 |
| POST | `/wallet/topup` | GUEST | payment | 200, 400 |

Endpoint nội bộ (yêu cầu `X-Internal-Key`):

| Method | URI | Service | Mục đích |
|---|---|---|---|
| GET | `/internal/room-types/{id}` | hotel | Giá, sức chứa, hotel_id, owner_id, trạng thái khách sạn |
| GET | `/internal/hotels/{id}` | hotel | owner_id, status |
| GET | `/internal/users/{id}` | auth | Họ tên, email, SĐT của người dùng (Booking lấy email để gửi OTP) |
| POST | `/internal/availability` | booking | Số phòng trống theo loại phòng và khoảng ngày |
| GET | `/internal/wallets/{userId}` | payment | Số dư |
| POST | `/internal/payments` | payment | Trừ tiền (idempotent) |
| POST | `/internal/refunds` | payment | Hoàn tiền (idempotent) |
| GET | `/internal/payments/by-key/{key}` | payment | Đối soát |
| POST | `/internal/otp/send` | otp | Sinh và gửi OTP |
| POST | `/internal/otp/verify` | otp | Kiểm tra OTP |
| POST | `/internal/notifications/booking-confirmed` | otp | Email xác nhận hoặc huỷ |

Request/response chi tiết, mã lỗi, định tuyến của Gateway và quy ước header nằm trong `docs/api-contract.md`. **File đó là chuẩn cuối cùng cho mọi chi tiết API**; mọi service phải khớp từng trường, từng mã lỗi. Mỗi service cũng có `GET /health`.

## 11. Giao diện web

Công nghệ: **React + Vite + Tailwind CSS + React Router**, viết bằng JavaScript. Đây là ứng dụng **web tĩnh**: build ra file HTML/CSS/JS rồi phục vụ bằng nginx. Giao diện không chứa logic nghiệp vụ, mọi nghiệp vụ nằm ở 6 service.

- **Cấm** framework có phần server: Next.js, Nuxt, Remix, SvelteKit hay bất kỳ thứ gì có API routes, server-side rendering hoặc server riêng. Thư viện thêm cần thiết ngoài danh sách trên (ví dụ chọn ngày, thông báo) thì hỏi người dùng.
- Gọi API bằng `fetch` tới đường dẫn tương đối `/api/...` (cùng origin, không cần CORS). Đặt toàn bộ lời gọi trong một module duy nhất (ví dụ `src/api.js`): module này tự gắn `Authorization: Bearer <token>`, đọc trường `error` và `code` của lỗi, và khi gặp `401` thì xoá token rồi chuyển về trang đăng nhập.
- Lưu JWT trong `sessionStorage`. Ẩn hoặc hiện menu và route theo `role` (chỉ để tiện dùng; việc phân quyền thật do backend đảm nhiệm).
- Khi phát triển: `npm run dev` với `vite.config.js` cấu hình proxy `/api` tới `http://localhost:8080`.
- `nginx.conf` của container `web` phục vụ thư mục build, có `try_files $uri /index.html;` cho route phía client, và `location /api/ { proxy_pass http://api-gateway:8080; }` (không có dấu `/` cuối sau cổng để giữ nguyên đường dẫn `/api/...`).
- Giao diện gọn, sạch, responsive cơ bản. Ưu tiên luồng đặt phòng chạy đúng và rõ ràng hơn là hiệu ứng.

Màn hình:

- Chung: đăng nhập.
- GUEST: tìm khách sạn (thành phố, ngày, số khách) → danh sách loại phòng → đặt phòng (có ô đặt cho người khác) → nhập OTP → kết quả → lịch sử booking (có nút huỷ) → ví (số dư, nạp tiền, lịch sử giao dịch).
- PARTNER: khách sạn của tôi (kèm trạng thái duyệt), đăng ký khách sạn, quản lý loại phòng, booking của khách sạn.
- ADMIN: danh sách khách sạn chờ duyệt (duyệt, từ chối kèm lý do, khoá), tạo tài khoản partner.

Nút "Xác nhận đặt phòng" chỉ bật khi dữ liệu đầy đủ và hợp lệ. Hiển thị đồng hồ đếm ngược thời hạn giữ chỗ và hiệu lực OTP.

## 12. Docker

- Toàn bộ hệ thống chạy bằng một lệnh: `docker compose up -d --build`.
- Mỗi service có `Dockerfile` riêng (Go và Java dùng build nhiều tầng; Python dùng `python:3.12-slim`; PHP dùng `php:8.3-cli`).
- `web` có `Dockerfile` nhiều tầng: tầng build dùng `node:22` chạy `npm ci && npm run build`, tầng chạy dùng `nginx:alpine` phục vụ thư mục `dist` cùng `nginx.conf` (mục 11).
- Hạ tầng: một container `postgres:16` chứa 4 database (`auth_db`, `hotel_db`, `booking_db`, `payment_db`), mỗi database một user riêng chỉ truy cập được database của mình (script trong `infra/postgres-init/`), và một container `redis:7`. Dữ liệu Postgres dùng named volume.
- Trong container dùng **tên service** làm host (`postgres`, `redis`, `auth-service`...), không dùng `localhost`.
- Chỉ `web` (3000:80) và `api-gateway` (8080) có `ports`. Các service khác không mở cổng ra máy.
- Dùng `healthcheck` cho `postgres` và `redis`; service dùng `depends_on` với `condition: service_healthy`. Code kết nối DB phải **thử lại** vài lần khi khởi động.
- Cấu hình qua `.env` (không commit), commit `.env.example` gồm: `JWT_SECRET`, `OTP_HMAC_KEY`, `INTERNAL_KEY`, `POSTGRES_ADMIN_PASSWORD`, mật khẩu từng DB user, `SMTP_*`.
- `.gitattributes` đặt `* text=auto eol=lf` để script không hỏng khi chạy trong container Linux.

## 13. Cấu trúc repo

```
hotel-booking/
├── PROJECT_CONTEXT.md
├── AGENTS.md
├── README.md                 # cài đặt, cấu hình .env, khởi chạy, tài khoản seed, cách demo
├── docker-compose.yml
├── .env.example
├── .gitattributes
├── docs/
│   ├── api-contract.md
│   └── diagrams/             # use case, ERD từng service, sơ đồ kiến trúc
├── infra/postgres-init/
├── services/
│   ├── api-gateway/          # Go
│   ├── auth-service/         # PHP
│   ├── hotel-service/        # Python
│   ├── booking-service/      # Java
│   ├── payment-service/      # Go
│   └── otp-service/          # Python
├── web/                      # React + Vite + Tailwind, có Dockerfile và nginx.conf
└── tests/
    ├── integration/          # luồng đặt phòng end-to-end
    └── concurrency/          # kịch bản mục 8
```

Log của mọi service ghi `X-Request-ID` để lần theo một yêu cầu xuyên qua các service.

## 14. Thứ tự thực hiện

Hoàn thành và chạy thử từng bước rồi mới sang bước sau. Ngay khi một service chạy được, viết Dockerfile và thêm vào Compose.

1. `docs/api-contract.md`, `.env.example`, `docker-compose.yml` khung (postgres, redis, script tạo DB).
2. `payment-service` (+ test concurrency ví).
3. `otp-service`.
4. `auth-service` + JWT tự cài + seed người dùng.
5. `api-gateway`.
6. `hotel-service`.
7. `booking-service` (+ test concurrency phòng).
8. `web`.
9. Test integration end-to-end, README, sơ đồ trong `docs/diagrams/`.

## 15. Cách làm việc trong mỗi phiên

1. Đọc file này và `docs/api-contract.md`.
2. Nhận một nhiệm vụ nhỏ từ người dùng, chỉ làm đúng phạm vi đó.
3. Viết code đúng ngôn ngữ, không framework (với backend).
4. Build và chạy thử bằng `curl` hoặc test; sửa đến khi đạt.
5. Báo ngắn gọn: đã làm gì, đã kiểm tra thế nào, còn thiếu gì, có điểm nào cần người dùng quyết định.

Khi gặp điều chưa rõ (thư viện ngoài danh sách cho phép, thay đổi hợp đồng API, chính sách nghiệp vụ chưa nêu), **hỏi người dùng**, không tự đoán.
