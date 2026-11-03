# TÀI LIỆU TOÀN DIỆN VỀ HỆ THỐNG ĐẶT PHÒNG KHÁCH SẠN MICROSERVICES (SYSTEM OVERVIEW)

## MỤC LỤC
1. [Giới thiệu](#1-giới-thiệu)
2. [Công nghệ sử dụng](#2-công-nghệ-sử-dụng)
3. [Kiến trúc tổng thể](#3-kiến-trúc-tổng-thể)
4. [Cấu trúc thư mục dự án](#4-cấu-trúc-thư-mục-dự-án)
5. [Chức năng chi tiết theo từng vai trò và từng service](#5-chức-năng-chi-tiết-theo-từng-vai-trò-và-từng-service)
6. [Use Case Diagram và Danh sách Use Case](#6-use-case-diagram-và-danh-sách-use-case)
7. [Thiết kế dữ liệu](#7-thiết-kế-dữ-liệu)
8. [Thiết kế REST API](#8-thiết-kế-rest-api)
9. [Luồng nghiệp vụ chính](#9-luồng-nghiệp-vụ-chính)
10. [Giao dịch và xử lý đồng thời](#10-giao-dịch-và-xử-lý-đồng-thời)
11. [Bảo mật](#11-bảo-mật)
12. [Triển khai và vận hành](#12-triển-khai-và-vận-hành)
13. [Giao diện web](#13-giao-diện-web)
14. [Kiểm thử](#14-kiểm-thử)
15. [Đối chiếu yêu cầu đề bài](#15-đối-chiếu-yêu-cầu-đề-bài)
16. [Giới hạn đã biết và khác biệt giữa thiết kế và hiện thực](#16-giới-hạn-đã-biết-và-khác-biệt-giữa-thiết-kế-và-hiện-thực)
17. [Hướng dẫn demo](#17-hướng-dẫn-demo)
18. [Phụ lục](#18-phụ-lục)

---

## 1. Giới thiệu

### 1.1 Mục tiêu hệ thống và bài toán giải quyết
Hệ thống đặt phòng khách sạn trực tuyến là một nền tảng thương mại điện tử dịch vụ lưu trú được thiết kế theo kiến trúc **Microservices đa ngôn ngữ (Polyglot Microservices)**. Hệ thống giải quyết các bài toán kỹ thuật phức tạp trong môi trường phân tán:
- **Phân tán dữ liệu (Database-per-Service)**: Đảm bảo tính độc lập và toàn vẹn dữ liệu cho từng nghiệp vụ (Xác thực người dùng, Danh mục khách sạn, Đặt phòng & Tồn kho, Ví điện tử thanh toán, Mã xác thực OTP).
- **Tính khả dụng phòng & Chống bán quá phòng (Overbooking Prevention)**: Đảm bảo hàng trăm giao dịch đặt phòng cùng lúc trên một loại phòng không bao giờ gây ra hiện tượng bán âm phòng (`booked > total`), xử lý nhất quán theo từng đêm lưu trú (`stay_date`).
- **Giao dịch phân tán (Distributed Transaction / Saga)**: Điều phối chu trình đặt phòng qua nhiều dịch vụ độc lập không có XA/2PC: Giữ chỗ phòng $\rightarrow$ Gửi mã OTP $\rightarrow$ Xác thực OTP & Trừ tiền ví an toàn $\rightarrow$ Xác nhận thành công $\rightarrow$ Hoàn tiền và nhả phòng khi huỷ đơn.
- **Tính lũy kế / Bất biến (Idempotency)**: Đảm bảo các thao tác thanh toán, hoàn tiền và nhả phòng nếu bị retry nhiều lần do lỗi mạng vẫn chỉ trừ tiền/hoàn tiền và nhả tồn kho đúng một lần duy nhất.
- **Bảo mật và Phân quyền nghiêm ngặt**: Xác thực bằng JWT tự hiện thực (HMAC-SHA256, không dùng thư viện ngoài), phân quyền hai lớp tại API Gateway và tại từng dịch vụ nội bộ.

### 1.2 Các vai trò trong hệ thống (Roles)
Hệ thống định nghĩa 3 vai trò người dùng trong cơ sở dữ liệu `auth_db.users` và token JWT: `GUEST`, `PARTNER`, `ADMIN`.

| Vai trò | Mô tả | Quyền hạn và Chức năng thực tế trong mã nguồn | Đối chiếu file & hàm kiểm tra quyền |
| :--- | :--- | :--- | :--- |
| **GUEST** | Khách hàng đặt phòng | - Xem hồ sơ cá nhân (`GET /api/users/me`).<br>- Tìm kiếm khách sạn theo thành phố, ngày nhận/trả, số khách (`GET /api/hotels`).<br>- Xem chi tiết khách sạn và số phòng trống (`GET /api/hotels/{id}`, `/room-types`).<br>- Đặt phòng giữ chỗ 10 phút (`POST /api/bookings`).<br>- Yêu cầu gửi OTP thanh toán (`POST /api/bookings/{id}/confirm`).<br>- Xác thực OTP để thanh toán tiền phòng (`POST /api/bookings/{id}/verify-otp`).<br>- Xem lịch sử đặt phòng của bản thân (`GET /api/bookings`, `/bookings/{id}`).<br>- Huỷ đặt phòng và nhận tiền hoàn tự động (`POST /api/bookings/{id}/cancel`).<br>- Quản lý ví điện tử cá nhân: xem số dư (`GET /api/wallet`), nạp tiền (`POST /api/wallet/topup`), xem lịch sử giao dịch (`GET /api/wallet/transactions`). | `services/booking-service/src/main/java/com/example/bookingservice/Identity.java` (hàm `requireGuest()`), `services/api-gateway/main.go` |
| **PARTNER** | Đối tác khách sạn | - Xem danh sách khách sạn do mình sở hữu (`GET /api/partner/hotels`).<br>- Đăng ký khách sạn mới ở trạng thái `PENDING` (`POST /api/partner/hotels`).<br>- Cập nhật thông tin khách sạn của mình (`PUT /api/partner/hotels/{id}`); nếu đang `REJECTED`, cập nhật sẽ tự động đưa về `PENDING`.<br>- Tạo loại phòng mới cho khách sạn của mình (`POST /api/partner/hotels/{id}/room-types`).<br>- Cập nhật loại phòng của mình (`PUT /api/partner/hotels/{hotelId}/room-types/{id}`).<br>- Xem danh sách booking của khách sạn thuộc sở hữu của mình (`GET /api/partner/hotels/{id}/bookings`).<br>*Lưu ý:* Bị chặn truy cập khách sạn của đối tác khác (trả về `403 FORBIDDEN`). | `services/hotel-service/main.py` (hàm `require_role('PARTNER')`, kiểm tra `owner_id == user_id`), `services/booking-service/src/main/java/com/example/bookingservice/BookingHandler.java` (hàm `handlePartnerBookings`) |
| **ADMIN** | Quản trị viên hệ thống | - Xem toàn bộ khách sạn hệ thống, lọc theo trạng thái (`GET /api/admin/hotels`).<br>- Phê duyệt khách sạn `PENDING -> APPROVED` (`PATCH /api/admin/hotels/{id}/status`).<br>- Từ chối khách sạn `PENDING -> REJECTED` kèm lý do bắt buộc `rejectReason`.<br>- Khoá (`SUSPENDED`) hoặc Mở khoá (`APPROVED`) khách sạn.<br>- Tạo tài khoản đối tác mới (`POST /api/admin/partners`).<br>- Xem tất cả booking toàn hệ thống, lọc theo `hotelId` và `status` (`GET /api/admin/bookings`). | `services/hotel-service/main.py` (hàm `require_role('ADMIN')`), `services/auth-service/router.php` (hàm kiểm tra `ADMIN` tại endpoint `POST /admin/partners`), `services/booking-service/.../BookingHandler.java` (hàm `handleAdminBookings`) |

---

## 2. Công nghệ sử dụng

Bảng chi tiết các công nghệ và thư viện được xác minh trực tiếp từ các file `Dockerfile`, `go.mod`, `pom.xml`, `requirements.txt`, `package.json`:

| Thành phần | Ngôn ngữ & Runtime (Dockerfile) | Thư viện bên ngoài (Driver / Client) | HTTP Server & Xử lý Core | Lý do lựa chọn & Xác nhận không dùng Framework |
| :--- | :--- | :--- | :--- | :--- |
| **api-gateway** | Go 1.23 (`golang:1.23-alpine`, runtime `alpine:3.20`) | **0 thư viện ngoài** (`go.mod` không có require bên ngoài) | Thư viện chuẩn `net/http`, `crypto/hmac`, `crypto/sha256` | Gateway cần hiệu năng cao, độ trễ cực thấp và tiêu tốn ít bộ nhớ. Tự cài đặt JWT verification, Rate Limiting token-bucket và Reverse Proxy chuẩn Go. **Xác nhận không dùng framework (Gin/Echo/Fiber).** |
| **auth-service** | PHP 8.3 (`php:8.3-cli`) | Extension `pdo_pgsql` (kết nối PostgreSQL) | Built-in CLI Server (`php -S 0.0.0.0:8001 router.php`), `hash_hmac` | PHP xử lý logic xác thực gọn nhẹ, `router.php` đóng vai trò Front Controller. JWT HMAC-SHA256 tự sinh không qua thư viện ngoài. **Xác nhận không dùng framework (Laravel/Symfony/Slim).** |
| **hotel-service** | Python 3.12 (`python:3.12-slim`) | `psycopg[binary]==3.3.6`, `typing_extensions==4.16.0` (`requirements.txt`) | Thư viện chuẩn `http.server.HTTPServer`, `http.server.BaseHTTPRequestHandler` | Quản lý danh mục khách sạn, tìm kiếm và truy vấn thông tin phòng. Sử dụng driver DB Psycopg 3 mới nhất với Prepared Statements. **Xác nhận không dùng framework (Flask/FastAPI/Django).** |
| **booking-service** | Java 21 (`eclipse-temurin:21-jre`, build bằng `maven:3.9`) | `org.postgresql:postgresql:42.7.3` (`pom.xml`) | Thư viện chuẩn `com.sun.net.httpserver.HttpServer`, JDBC thuần | Giữ vai trò Saga Orchestrator, xử lý giao dịch giữ chỗ và bù trừ phức tạp. Java 21 cung cấp xử lý đa luồng mạnh mẽ, an toàn kiểu dữ liệu. **Xác nhận không dùng framework (Spring Boot/Quarkus/Micronaut).** |
| **payment-service**| Go 1.23 (`golang:1.23-alpine`, runtime `alpine:3.20`) | `github.com/lib/pq v1.10.9` (`go.mod`) | Thư viện chuẩn `net/http`, `database/sql` chuẩn | Nghiệp vụ ví điện tử và giao dịch tài chính đòi hỏi tính toàn vẹn tuyệt đối, xử lý khóa dòng (Row-level lock) và PostgreSQL Advisory Lock nhanh chóng, tin cậy. **Xác nhận không dùng framework.** |
| **otp-service** | Python 3.12 (`python:3.12-slim`) | `redis==5.2.1` (`requirements.txt`) | Thư viện chuẩn `http.server`, `smtplib`, `email.mime`, `secrets` | Sinh mã OTP ngẫu nhiên mật mã (`secrets.randbelow`), băm HMAC-SHA256, thực thi script Lua nguyên tử trên Redis và gửi email SMTP qua chuẩn `smtplib`. **Xác nhận không dùng framework.** |
| **web** (Frontend) | Node.js 22 (Build) $\rightarrow$ Nginx Alpine (Runtime) | `react: ^18.3.1`, `react-dom: ^18.3.1`, `react-router-dom: ^6.28.0`, `tailwindcss: ^3.4.17`, `vite: ^5.4.11` | Nginx đóng vai trò Web Server phục vụ Single Page App (SPA) và Reverse Proxy chuyển tiếp `/api/` về Gateway | Giao diện Single Page Application hiện đại, linh hoạt, responsive trên cả mobile và desktop. **Chỉ dùng thư viện phía client, cấm tuyệt đối framework SSR có backend (Next.js/Nuxt/Remix).** |

---

## 3. Kiến trúc tổng thể

### 3.1 Sơ đồ kiến trúc Microservices (Mermaid Flowchart)

```mermaid
flowchart TD
    Client["Trình duyệt / Người dùng\n(Desktop & Mobile)"] -->|HTTP :3000| WebProxy["Web Nginx Proxy\n(web:80 -> Host:3000)"]
    WebProxy -->|Tĩnh: HTML/CSS/JS| ReactSPA["React 18 SPA (Vite)"]
    WebProxy -->|Proxy: /api/*| Gateway["API Gateway (Go)\n(api-gateway:8080 -> Host:8080)"]

    Gateway -->|X-User-Id, X-User-Role| AuthSvc["auth-service (PHP :8001)"]
    Gateway -->|Forward Public/Partner/Admin| HotelSvc["hotel-service (Python :8002)"]
    Gateway -->|X-User-Id, X-User-Role| BookingSvc["booking-service (Java :8003)"]
    Gateway -->|X-User-Id, X-User-Role| PaymentSvc["payment-service (Go :8004)"]

    %% Giao tiếp nội bộ giữa các service
    BookingSvc -->|GET /internal/room-types/{id}\nX-Internal-Key| HotelSvc
    BookingSvc -->|GET /internal/users/{id}\nX-Internal-Key| AuthSvc
    BookingSvc -->|POST /internal/otp/send & verify\nX-Internal-Key| OtpSvc["otp-service (Python :8005)"]
    BookingSvc -->|GET/POST /internal/payments\nX-Internal-Key| PaymentSvc
    HotelSvc -->|POST /internal/bookings/availability\nX-Internal-Key| BookingSvc

    %% Dữ liệu và hạ tầng lưu trữ
    AuthSvc -->|PDO pgsql| DB_Auth[("PostgreSQL: auth_db")]
    HotelSvc -->|psycopg 3| DB_Hotel[("PostgreSQL: hotel_db")]
    BookingSvc -->|JDBC| DB_Booking[("PostgreSQL: booking_db")]
    PaymentSvc -->|lib/pq| DB_Payment[("PostgreSQL: payment_db")]
    OtpSvc -->|redis-py / Lua| Cache_Redis[("Redis:7 (OTP Cache)")]
    OtpSvc -->|SMTP :1025| MailServer["Mailpit / SMTP Server\n(Web UI: :8025)"]
```

### 3.2 Trách nhiệm từng dịch vụ, cổng, database và biến môi trường
1. **API Gateway (`api-gateway`)**:
   - **Trách nhiệm**: Điểm đón nhận duy nhất mọi yêu cầu từ Web/Client vào hệ thống backend; xác thực token JWT và bóc tách `X-User-Id`, `X-User-Role`; loại bỏ các header giả mạo từ client; bảo vệ chặn triệt để các đường dẫn nội bộ `/api/internal/*`; Rate limiting theo IP (toàn cục và endpoint đăng nhập); chuyển tiếp (reverse proxy) đến service đích; sinh/truyền `X-Request-ID`.
   - **Cổng**: `8080` (container & host). Không sở hữu database.
   - **Biến môi trường chính**: `PORT`, `JWT_SECRET`, `AUTH_URL`, `HOTEL_URL`, `BOOKING_URL`, `PAYMENT_URL`, `RATE_LIMIT_GLOBAL`, `RATE_LIMIT_LOGIN`.
2. **Auth Service (`auth-service`)**:
   - **Trách nhiệm**: Đăng nhập, sinh mã JWT HMAC-SHA256, xem hồ sơ (`/users/me`), API cho Admin tạo tài khoản Partner, API nội bộ `GET /internal/users/{id}` để các service khác truy vấn họ tên, email.
   - **Cổng**: `8001`. **Database**: `auth_db` (bảng `users`).
   - **Biến môi trường chính**: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_SECRET`, `INTERNAL_KEY`, `PHP_CLI_SERVER_WORKERS`.
3. **Hotel Service (`hotel-service`)**:
   - **Trách nhiệm**: Quản lý khách sạn (tìm kiếm, tạo, sửa, đổi trạng thái duyệt), quản lý loại phòng; gọi sang `booking-service` để lấy tồn kho khả dụng (`available`) theo ngày lưu trú. Cung cấp API nội bộ `GET /internal/hotels/{id}` và `GET /internal/room-types/{id}`.
   - **Cổng**: `8002`. **Database**: `hotel_db` (bảng `hotels`, `room_types`).
   - **Biến môi trường chính**: `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `INTERNAL_KEY`, `BOOKING_URL`.
4. **Booking Service (`booking-service`)**:
   - **Trách nhiệm**: Giữ chỗ phòng theo từng đêm lưu trú (`room_inventory`), Saga Orchestrator cho chu trình đặt và huỷ phòng, điều phối gọi Auth/Hotel/Payment/Otp; background thread `HoldSweeper` định kỳ quét giải phóng phòng hết hạn và đối soát bù trừ. Cung cấp API nội bộ `POST /internal/bookings/availability`.
   - **Cổng**: `8003`. **Database**: `booking_db` (bảng `bookings`, `booking_nights`, `room_inventory`).
   - **Biến môi trường chính**: `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `INTERNAL_KEY`, `HOTEL_URL`, `AUTH_URL`, `OTP_URL`, `PAYMENT_URL`, `HOLD_SECONDS`, `HOLD_SWEEP_SECONDS`.
5. **Payment Service (`payment-service`)**:
   - **Trách nhiệm**: Quản lý tài khoản ví (`accounts`), nạp tiền ví, trừ tiền thanh toán phòng với Idempotency Key (`pay-{bookingId}`), hoàn tiền phòng với Idempotency Key (`refund-{bookingId}`), ghi nhận nhật ký giao dịch (`transactions`). Cung cấp API nội bộ `/internal/payments/*` và `/internal/wallets/*`.
   - **Cổng**: `8004`. **Database**: `payment_db` (bảng `accounts`, `transactions`).
   - **Biến môi trường chính**: `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `INTERNAL_KEY`.
6. **OTP Service (`otp-service`)**:
   - **Trách nhiệm**: Sinh mã OTP 6 chữ số an toàn, băm HMAC-SHA256, lưu trữ trên Redis với TTL 300s, đếm số lần thử (khoá sau 5 lần), chặn gửi lại trong 30 giây (`OTP_RESEND_TOO_SOON`), xác thực nguyên tử qua Lua script, gửi email thông báo qua giao thức SMTP.
   - **Cổng**: `8005`. **Lưu trữ**: Redis 7.
   - **Biến môi trường chính**: `PORT`, `INTERNAL_KEY`, `OTP_HMAC_KEY`, `REDIS_HOST`, `REDIS_PORT`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`.

### 3.3 Cách thức các dịch vụ giao tiếp
- **Giao thức**: 100% qua chuẩn REST API (HTTP/1.1 JSON). Không dùng Message Queue hay RPC phức tạp, duy trì tính độc lập tối đa.
- **Xác thực nội bộ (`X-Internal-Key`)**: Mọi endpoint bắt đầu bằng `/internal/*` bắt buộc phải chứa header `X-Internal-Key` khớp với giá trị biến môi trường `INTERNAL_KEY`. Nếu thiếu hoặc sai, dịch vụ từ chối ngay lập tức với mã `403 FORBIDDEN`.
- **Định danh yêu cầu (`X-Request-ID`)**: Được sinh ngẫu nhiên từ API Gateway nếu client không truyền, và được chuyển tiếp xuyên suốt qua tất cả các cuộc gọi HTTP liên-dịch vụ để phục vụ phân tích log truy vết (distributed tracing).
- **Cơ chế Timeout**: Các HTTP Client nội bộ trong từng service đều đặt timeout rõ ràng (thường từ 5s đến 10s) để tránh tình trạng treo kết nối dây chuyền (Cascading Failure). Nếu downstream timeout hoặc mất kết nối, dịch vụ trả về lỗi `503 SERVICE_UNAVAILABLE` hoặc `502 DOWNSTREAM_ERROR` có cấu trúc chuẩn.

---

## 4. Cấu trúc thư mục dự án

Cây thư mục thực tế của dự án (đã lược bỏ các thư mục build tạm như `node_modules`, `target`, `__pycache__`, `.git`, `dist`):

```text
.
├── docs/                                  # Thư mục chứa tài liệu đặc tả và hướng dẫn kỹ thuật
│   ├── api-contract.md                    # Hợp đồng chuẩn cho toàn bộ REST API của hệ thống
│   └── SYSTEM_OVERVIEW.md                 # Tài liệu tổng quan toàn diện về hệ thống (file này)
├── infra/                                 # Cấu hình hạ tầng ban đầu
│   └── postgres-init/
│       └── 01-init-databases.sh           # Script Bash chạy khi PostgreSQL khởi tạo container lần đầu (tạo DB, User, cấp quyền)
├── services/                              # Thư mục chứa mã nguồn của 6 Backend Microservices
│   ├── api-gateway/                       # API Gateway (Go 1.23 - net/http thuần)
│   │   ├── Dockerfile                     # Dockerfile multi-stage build binary Go tĩnh trên Alpine 3.20
│   │   ├── go.mod                         # Go module định nghĩa (0 external dependencies)
│   │   └── main.go                        # Xử lý Reverse Proxy, JWT verification, Rate Limiting, X-Request-ID
│   ├── auth-service/                      # Auth Service (PHP 8.3 CLI Server)
│   │   ├── db/
│   │   │   ├── schema.sql                 # DDL bảng users trong auth_db
│   │   │   └── seed.sql                   # Dữ liệu seed 6 tài khoản mẫu và mật khẩu bcrypt
│   │   ├── db.php                         # Khởi tạo PDO kết nối PostgreSQL auth_db
│   │   ├── Dockerfile                     # Dockerfile cài đặt PHP 8.3, extension pdo_pgsql và khởi chạy CLI server
│   │   ├── jwt.php                        # Tự cài đặt sinh JWT ký HMAC-SHA256 chuẩn
│   │   └── router.php                     # Front controller tiếp nhận và định tuyến các API auth/users/partners
│   ├── hotel-service/                     # Hotel Service (Python 3.12 - http.server)
│   │   ├── db/
│   │   │   ├── schema.sql                 # DDL bảng hotels, room_types trong hotel_db
│   │   │   └── seed.sql                   # Dữ liệu seed khách sạn và các loại phòng ban đầu
│   │   ├── Dockerfile                     # Dockerfile cấu hình Python 3.12 slim và cài đặt psycopg 3
│   │   ├── main.py                        # HTTP Handler quản lý khách sạn, loại phòng, gọi tính available
│   │   └── requirements.txt               # Định nghĩa thư viện ngoài: psycopg[binary]==3.3.6
│   ├── booking-service/                   # Booking Service (Java 21 - com.sun.net.httpserver)
│   │   ├── pom.xml                        # Maven POM khai báo Java 21, JDBC driver postgresql 42.7.3, maven-shade-plugin
│   │   ├── Dockerfile                     # Multi-stage Dockerfile: build bằng Maven 3.9 Temurin 21, chạy trên JRE 21
│   │   └── src/main/
│   │       ├── resources/
│   │       │   └── schema.sql             # DDL bảng bookings, booking_nights, room_inventory
│   │       └── java/com/example/bookingservice/
│   │           ├── AuthClient.java        # HTTP Client gọi nội bộ auth-service lấy thông tin người dùng
│   │           ├── BookingHandler.java    # Router & Handler cho POST/GET bookings, confirm, verify-otp, cancel, releaseBooking
│   │           ├── HoldSweeper.java       # Luồng daemon quét booking hết hạn (EXPIRED) và đối soát bù trừ
│   │           ├── HotelClient.java       # HTTP Client gọi nội bộ hotel-service kiểm tra phòng & trạng thái
│   │           ├── HttpException.java     # Lớp ngoại lệ ánh xạ trực tiếp thành mã lỗi HTTP và JSON theo api-contract
│   │           ├── Identity.java          # Đọc và xác thực header X-User-Id, X-User-Role được Gateway chuyển tiếp
│   │           ├── InternalAvailabilityHandler.java # Handler POST /internal/bookings/availability tính phòng trống
│   │           ├── InternalClient.java    # HTTP Client cơ sở có timeout và tự động gắn X-Internal-Key, X-Request-ID
│   │           ├── Json.java              # Trình phân tích cú pháp JSON nhẹ, thread-safe, không dùng thư viện ngoài
│   │           ├── OtpClient.java         # HTTP Client gọi nội bộ otp-service gửi/xác thực OTP và gửi thông báo
│   │           ├── PaymentClient.java     # HTTP Client gọi nội bộ payment-service trừ tiền/hoàn tiền idempotent
│   │           └── Server.java            # Khởi tạo HttpServer cổng 8003, nạp schema và khởi động HoldSweeper
│   ├── payment-service/                   # Payment Service (Go 1.23 - net/http thuần)
│   │   ├── db/
│   │   │   └── schema.sql                 # DDL bảng accounts, transactions và seed số dư ví ban đầu
│   │   ├── Dockerfile                     # Multi-stage Dockerfile build binary tĩnh trên Alpine 3.20
│   │   ├── go.mod                         # Khai báo Go module và thư viện ngoài github.com/lib/pq v1.10.9
│   │   └── main.go                        # HTTP server xử lý ví, topup, trừ tiền/hoàn tiền idempotent bằng Advisory Lock
│   └── otp-service/                       # OTP Service (Python 3.12 - http.server)
│       ├── Dockerfile                     # Dockerfile cấu hình Python 3.12 slim và cài đặt redis
│       ├── main.py                        # HTTP Handler sinh OTP, HMAC-SHA256, Lua script trên Redis, gửi email SMTP
│       └── requirements.txt               # Khai báo thư viện ngoài: redis==5.2.1
├── tests/                                 # Các bộ kiểm thử tự động toàn diện
│   └── integration/                       # 10 bộ kiểm thử tích hợp (chạy qua Gateway :8080, Nginx :3000 hoặc gọi trực tiếp)
│       ├── test_api_gateway.py            # Kiểm thử định tuyến, JWT, rate limit, chặn internal
│       ├── test_auth_service.py           # Kiểm thử đăng nhập, profile, tạo partner, xác minh JWT độc lập
│       ├── test_booking_availability.py   # Kiểm thử ma trận phòng trống và gọi nội bộ availability
│       ├── test_booking_roles.py          # Kiểm thử phân quyền truy cập booking cho Partner và Admin
│       ├── test_booking_saga.py           # Kiểm thử toàn diện Saga S1-S3, concurrency ví, nhả phòng, HoldSweeper
│       ├── test_booking_service.py        # Kiểm thử luồng tạo booking HOLD, xem chi tiết và danh sách
│       ├── test_e2e_flow.py               # Kịch bản E2E kiểm chứng toàn bộ chu trình qua Nginx cổng 3000
│       ├── test_hotel_service.py          # Kiểm thử tìm kiếm, duyệt/từ chối khách sạn, concurrency PATCH
│       ├── test_otp_service.py            # Kiểm thử sinh OTP, băm HMAC, đếm sai 5 lần, verify song song
│       └── test_web_flow.py               # Kiểm chứng toàn bộ luồng tương tác Web qua Nginx cổng 3000
├── web/                                   # Ứng dụng Frontend Single Page Application
│   ├── nginx.conf                         # File cấu hình Nginx: serve static SPA và reverse proxy /api/ về gateway:8080
│   ├── Dockerfile                         # Multi-stage Dockerfile: Node 22 build Vite, Nginx Alpine runtime
│   ├── package.json                       # Khai báo React 18, React Router v6, TailwindCSS, Vite
│   ├── README.md                          # Hướng dẫn chạy và danh mục dependencies của Web
│   └── src/                               # Mã nguồn React components & pages
│       ├── api.js                         # Module gọi API bọc fetch, bắt lỗi mạng/503, xử lý 401 hết hạn token
│       ├── App.jsx                        # Khởi tạo React Router, bọc ErrorBoundary toàn cục
│       ├── auth.jsx                       # React Context lưu trữ token, thông tin người dùng và hàm login/logout
│       ├── components/
│       │   ├── ErrorBoundary.jsx          # Error Boundary bắt lỗi crash React để không bị màn hình trắng
│       │   ├── Layout.jsx                 # Khung giao diện chuẩn có Header, Navigation theo role, Footer
│       │   └── ui.jsx                     # Các thành phần giao diện dùng chung (Button, Card, Modal, ErrorState...)
│       └── pages/
│           ├── LoginPage.jsx              # Màn hình đăng nhập, tự động phát hiện token hết hạn
│           ├── admin/                     # Màn hình Quản trị viên (AdminHotelsPage, AdminPartnersPage, AdminBookingsPage)
│           ├── guest/                     # Màn hình Khách hàng (SearchPage, HotelDetailPage, BookingPage, PaymentPage, MyBookingsPage, WalletPage)
│           └── partner/                   # Màn hình Đối tác (PartnerHotelsPage, PartnerRoomTypesPage, PartnerBookingsPage)
├── .env.example                           # Mẫu cấu hình các biến môi trường (không chứa mật khẩu thật)
├── .gitignore                             # Cấu hình bỏ qua file nhạy cảm (.env, node_modules, build artifacts)
├── docker-compose.yml                     # Cấu hình Docker Compose chính thức hoàn chỉnh (chạy độc lập MỘT lệnh)
├── docker-compose.override.yml            # Cấu hình override chỉ phục vụ debug mở cổng nội bộ 8001-8005
├── run_all_tests.py                       # Script Python chạy tự động toàn bộ 10 bộ test và xuất bảng tổng kết
└── README.md                              # Hướng dẫn triển khai, cài đặt và vận hành hệ thống
```

---

## 5. Chức năng chi tiết theo từng vai trò và từng service

### 5.1 Danh sách chức năng đã hiện thực thực tế (Đối chiếu Route trong Code)

#### A. Nhóm chức năng Khách hàng (GUEST)
- **Đăng nhập (`POST /api/auth/login`)**: Kiểm tra `username`/`password` trong `auth_db.users`, trả về token JWT có payload `{userId, username, role: "GUEST"}` (`services/auth-service/router.php`).
- **Xem hồ sơ (`GET /api/users/me`)**: Gateway giải mã token, chuyển tiếp `X-User-Id` sang `auth-service` để lấy `id`, `username`, `email`, `fullName`, `phone`, `role`.
- **Tìm kiếm khách sạn (`GET /api/hotels`)**: Tìm theo thành phố, ngày nhận/trả phòng, số khách. Nếu có ngày, `hotel-service` gọi nội bộ sang `booking-service` để tính số phòng trống (`available`); loại bỏ các khách sạn không có loại phòng nào phù hợp hoặc đã hết phòng (`services/hotel-service/main.py`).
- **Xem chi tiết khách sạn & phòng (`GET /api/hotels/{id}`, `GET /api/hotels/{id}/room-types`)**: Chỉ cho phép xem nếu khách sạn đang `APPROVED` (nếu `PENDING` hoặc `REJECTED` trả về `404 NOT_FOUND`). Nếu có query ngày, hiển thị chính xác `available` từng loại phòng.
- **Tạo đơn đặt phòng giữ chỗ (`POST /api/bookings`)**: Kiểm tra ngày nhận phòng không thuộc quá khứ, ngày trả sau ngày nhận, tối đa 30 đêm; kiểm tra khách sạn phải `APPROVED`; kiểm tra số khách không vượt sức chứa; tạo transaction atomic tăng `booked = booked + 1` cho từng đêm trong `room_inventory` và lưu đơn trạng thái `HOLD` với thời hạn giữ chỗ 10 phút (`services/booking-service/src/main/java/com/example/bookingservice/BookingHandler.java`).
- **Yêu cầu gửi OTP (`POST /api/bookings/{id}/confirm`)**: Kiểm tra booking đang `HOLD`, chưa hết hạn; gọi `payment-service` kiểm tra số dư ví phải $\ge$ `totalAmount` (nếu thiếu trả `422 INSUFFICIENT_BALANCE` và giữ nguyên đơn `HOLD`); gọi `auth-service` lấy email; gọi `otp-service` sinh và gửi OTP qua email Mailpit; chuyển trạng thái booking sang `OTP_SENT` có thời hạn OTP 5 phút (`BookingHandler.java`).
- **Xác thực OTP & Thanh toán (`POST /api/bookings/{id}/verify-otp`)**: Kiểm tra đơn đang `OTP_SENT`; gọi `otp-service` verify mã OTP qua Redis Lua script; gia hạn thêm 2 phút chống race condition với sweeper; gọi `payment-service` trừ tiền với Idempotency Key `pay-{bookingId}`; cập nhật trạng thái `CONFIRMED`; kích hoạt gửi email xác nhận bất đồng bộ.
- **Xem lịch sử đặt phòng (`GET /api/bookings`, `GET /api/bookings/{id}`)**: Lấy danh sách booking của chính mình, sắp xếp theo `created_at DESC`. Chỉ xem được booking của bản thân; truy cập booking người khác trả `404 NOT_FOUND`.
- **Huỷ đặt phòng (`POST /api/bookings/{id}/cancel`)**: Chỉ huỷ được khi trạng thái là `CONFIRMED`. Tính toán mức hoàn tiền theo mốc 14:00 ngày nhận phòng: $\ge 48$ giờ hoàn 100%, $< 48$ giờ hoàn 50% (làm tròn xuống). Hoàn tiền idempotent `refund-{bookingId}` vào ví, nhả tồn kho phòng (`releaseBooking` về `CANCELLED`), gửi email thông báo huỷ bất đồng bộ.
- **Quản lý ví điện tử (`GET /api/wallet`, `POST /api/wallet/topup`, `GET /api/wallet/transactions`)**: Xem số dư ví, nạp tiền vào ví (giới hạn từ 10.000 đến 100.000.000 VND), xem lịch sử giao dịch nạp/trừ/hoàn tiền có phân trang (`limit`, `offset`).

#### B. Nhóm chức năng Đối tác (PARTNER)
- **Xem danh sách khách sạn sở hữu (`GET /api/partner/hotels`)**: Lấy danh sách khách sạn có `owner_id == X-User-Id`, hiển thị huy hiệu trạng thái (`PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`) và lý do từ chối `rejectReason` nếu có.
- **Đăng ký khách sạn mới (`POST /api/partner/hotels`)**: Tạo khách sạn mới ở trạng thái mặc định `PENDING`.
- **Chỉnh sửa khách sạn (`PUT /api/partner/hotels/{id}`)**: Cập nhật tên, địa chỉ, mô tả. Nếu khách sạn đang bị `REJECTED`, việc sửa đổi sẽ tự động chuyển trạng thái về `PENDING` và xoá trắng `rejectReason` để chờ Admin duyệt lại (`services/hotel-service/main.py`).
- **Quản lý loại phòng (`POST /api/partner/hotels/{id}/room-types`, `PUT /api/partner/hotels/{hotelId}/room-types/{id}`)**: Thêm mới hoặc cập nhật tên phòng, sức chứa, giá mỗi đêm, tổng số phòng (`totalRooms`).
- **Xem booking của khách sạn (`GET /api/partner/hotels/{id}/bookings`)**: Cho phép chủ khách sạn xem mọi booking đặt tại khách sạn của mình, có hỗ trợ lọc theo `status`. Nếu truy cập khách sạn không thuộc sở hữu của mình, trả về `403 FORBIDDEN` (`BookingHandler.java`).

#### C. Nhóm chức năng Quản trị viên (ADMIN)
- **Quản lý danh sách khách sạn (`GET /api/admin/hotels`)**: Xem toàn bộ khách sạn hệ thống, hỗ trợ lọc theo `status` (mặc định hiển thị `PENDING`).
- **Thay đổi trạng thái khách sạn (`PATCH /api/admin/hotels/{id}/status`)**:
  - `PENDING -> APPROVED`: Duyệt mở bán khách sạn.
  - `PENDING -> REJECTED`: Bắt buộc truyền `rejectReason` trong body (nếu thiếu trả `422 VALIDATION_ERROR`).
  - `APPROVED -> SUSPENDED`: Khoá tạm thời khách sạn vi phạm.
  - `SUSPENDED -> APPROVED`: Mở khoá kinh doanh lại.
  - *Chuyển trạng thái sai quy tắc* (ví dụ `PENDING -> SUSPENDED` hoặc `APPROVED -> REJECTED`) $\rightarrow$ Trả về `409 INVALID_STATUS_TRANSITION`.
- **Tạo tài khoản đối tác (`POST /api/admin/partners`)**: Admin tạo tài khoản người dùng có vai trò `PARTNER`. Tự động kiểm tra trùng lặp `username` (trả `409 USERNAME_EXISTS`) và trùng lặp `email` (trả `409 EMAIL_EXISTS`) (`services/auth-service/router.php`).
- **Xem tất cả booking toàn hệ thống (`GET /api/admin/bookings`)**: Tra cứu toàn bộ booking trong hệ thống, hỗ trợ bộ lọc linh hoạt theo `hotelId` và `status`.

### 5.2 Sơ đồ trạng thái Booking (Mermaid stateDiagram)

Trích xuất trực tiếp từ logic kiểm tra trạng thái trong file `services/booking-service/.../BookingHandler.java`:

```mermaid
stateDiagram-v2
    [*] --> HOLD: POST /bookings\n(Giữ chỗ 10 phút, booked + 1)
    
    HOLD --> OTP_SENT: POST /bookings/{id}/confirm\n(Đủ số dư ví, gửi OTP qua email)
    HOLD --> EXPIRED: Hết hạn hold_expires_at (10 phút)\n(HoldSweeper quét / confirm trễ: nhả booked - 1)
    
    OTP_SENT --> CONFIRMED: POST /bookings/{id}/verify-otp\n(OTP đúng, trừ tiền ví thành công)
    OTP_SENT --> FAILED: Trừ tiền thất bại\n(Số dư bị rút trước khi verify: nhả booked - 1)
    OTP_SENT --> EXPIRED: Hết hạn giữ chỗ trong khi chờ OTP\n(HoldSweeper quét: nhả booked - 1)
    
    CONFIRMED --> CANCELLED: POST /bookings/{id}/cancel\n(Hoàn tiền 100% hoặc 50%, nhả booked - 1)
    
    EXPIRED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

### 5.3 Sơ đồ trạng thái Khách sạn (Mermaid stateDiagram)

Trích xuất trực tiếp từ hàm `validate_status_transition` trong file `services/hotel-service/main.py`:

```mermaid
stateDiagram-v2
    [*] --> PENDING: Partner POST /partner/hotels\n(Đăng ký khách sạn mới)
    
    PENDING --> APPROVED: Admin PATCH /status\n(Duyệt khách sạn)
    PENDING --> REJECTED: Admin PATCH /status\n(Bắt buộc có rejectReason)
    
    REJECTED --> PENDING: Partner PUT /partner/hotels/{id}\n(Sửa thông tin: tự động về PENDING và xoá lý do)
    
    APPROVED --> SUSPENDED: Admin PATCH /status\n(Khoá khách sạn)
    SUSPENDED --> APPROVED: Admin PATCH /status\n(Mở khoá khách sạn)
```

---

## 6. Use Case Diagram và Danh sách Use Case

### 6.1 Sơ đồ Use Case tổng thể (Mermaid Flowchart)

```mermaid
flowchart LR
    subgraph Actors [Tác nhân hệ thống]
        Guest["Khách hàng (Guest)"]
        Partner["Đối tác (Partner)"]
        Admin["Quản trị viên (Admin)"]
        MailServer["Email Server / Mailpit"]
    end

    subgraph GuestUseCases [Nghiệp vụ Khách hàng]
        UC_Login["Đăng nhập hệ thống"]
        UC_Search["Tìm kiếm khách sạn & phòng trống"]
        UC_Book["Đặt phòng (Giữ chỗ 10 phút)"]
        UC_Pay["Xác thực OTP & Thanh toán đơn"]
        UC_Cancel["Huỷ đặt phòng & Nhận hoàn tiền"]
        UC_Wallet["Quản lý ví điện tử (Xem số dư, Nạp tiền, Lịch sử)"]
    end

    subgraph PartnerUseCases [Nghiệp vụ Đối tác]
        UC_RegisterHotel["Đăng ký khách sạn mới"]
        UC_ManageRoom["Quản lý loại phòng (Thêm, Sửa)"]
        UC_ViewPartnerBookings["Xem danh sách booking khách sạn mình"]
        UC_UpdateHotel["Cập nhật khách sạn (Khắc phục từ chối)"]
    end

    subgraph AdminUseCases [Nghiệp vụ Quản trị]
        UC_ApproveHotel["Duyệt / Từ chối khách sạn (kèm lý do)"]
        UC_SuspendHotel["Khoá / Mở khoá khách sạn"]
        UC_CreatePartner["Tạo tài khoản Partner"]
        UC_ViewAllBookings["Tra cứu toàn bộ booking hệ thống"]
    end

    subgraph SystemUseCases [Nghiệp vụ Nền & Email]
        UC_SendOTP["Gửi email OTP xác nhận"]
        UC_SendEmailNotify["Gửi email xác nhận / thông báo huỷ"]
        UC_SweepExpired["Quét giải phóng phòng hết hạn tự động"]
    end

    Guest --> UC_Login
    Guest --> UC_Search
    Guest --> UC_Book
    Guest --> UC_Pay
    Guest --> UC_Cancel
    Guest --> UC_Wallet

    Partner --> UC_Login
    Partner --> UC_RegisterHotel
    Partner --> UC_ManageRoom
    Partner --> UC_ViewPartnerBookings
    Partner --> UC_UpdateHotel

    Admin --> UC_Login
    Admin --> UC_ApproveHotel
    Admin --> UC_SuspendHotel
    Admin --> UC_CreatePartner
    Admin --> UC_ViewAllBookings

    UC_Pay -.-> UC_SendOTP
    UC_Pay -.-> UC_SendEmailNotify
    UC_Cancel -.-> UC_SendEmailNotify
    UC_SendOTP --> MailServer
    UC_SendEmailNotify --> MailServer
```

### 6.2 Danh sách Use Case chi tiết

| Mã UC | Tên Use Case | Tác nhân chính | Tiền điều kiện | Luồng sự kiện chính | Hậu điều kiện |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **UC01** | Đăng nhập hệ thống | Guest, Partner, Admin | Đã có tài khoản trong `auth_db` | Gửi username và password $\rightarrow$ Nhận JWT token chứa userId, username, role | Nhận token để gọi các API bảo vệ |
| **UC02** | Tìm kiếm phòng khả dụng | Guest | Không yêu cầu đăng nhập | Nhập thành phố, ngày nhận, ngày trả, số khách $\rightarrow$ Nhận danh sách khách sạn còn phòng thoả mãn | Hiển thị kết quả tìm kiếm theo giá từ |
| **UC03** | Đặt phòng (Tạo đơn HOLD) | Guest | Đã đăng nhập vai trò GUEST | Chọn loại phòng, ngày ở $\rightarrow$ Hệ thống tăng `booked` theo từng đêm trong transaction và tạo đơn `HOLD` (10 phút) | Đơn ở trạng thái `HOLD`, phòng được giữ |
| **UC04** | Yêu cầu OTP thanh toán | Guest | Đơn đang ở trạng thái `HOLD` | Bấm gửi OTP $\rightarrow$ Hệ thống kiểm tra số dư ví $\ge$ tổng tiền $\rightarrow$ Gửi email OTP qua Mailpit $\rightarrow$ Đơn chuyển `OTP_SENT` | Nhận email OTP, đồng hồ 5 phút kích hoạt |
| **UC05** | Xác thực OTP & Trừ tiền ví | Guest | Đơn đang `OTP_SENT`, có mã OTP | Nhập 6 số OTP $\rightarrow$ Xác thực Lua script trên Redis $\rightarrow$ Trừ tiền ví Idempotent $\rightarrow$ Đơn chuyển `CONFIRMED` | Đơn thành công, ví bị trừ tiền, nhận email |
| **UC06** | Huỷ đặt phòng & Hoàn tiền | Guest | Đơn đang ở trạng thái `CONFIRMED` | Chọn huỷ đơn $\rightarrow$ Hệ thống tính tiền hoàn theo mốc 14:00 (100% hoặc 50%) $\rightarrow$ Hoàn tiền ví $\rightarrow$ Nhả tồn kho phòng `booked - 1` | Đơn thành `CANCELLED`, tiền vào ví, phòng trống |
| **UC07** | Nạp tiền vào ví điện tử | Guest | Đã đăng nhập vai trò GUEST | Nhập số tiền từ 10.000 đến 100.000.000 VND $\rightarrow$ Hệ thống cộng tiền và ghi nhật ký giao dịch | Số dư ví tăng lên tức thì |
| **UC08** | Đăng ký khách sạn mới | Partner | Đã đăng nhập vai trò PARTNER | Nhập tên, thành phố, địa chỉ, mô tả $\rightarrow$ Hệ thống lưu khách sạn với trạng thái `PENDING` | Khách sạn chờ Admin phê duyệt |
| **UC09** | Duyệt / Từ chối khách sạn | Admin | Đã đăng nhập vai trò ADMIN | Xem danh sách `PENDING`, chọn Duyệt hoặc Từ chối (nhập `rejectReason`) $\rightarrow$ Khách sạn đổi trạng thái | Khách sạn thành `APPROVED` hoặc `REJECTED` |
| **UC10** | Quét giải phóng phòng hết hạn| Hệ thống (HoldSweeper)| Có đơn `HOLD`/`OTP_SENT` quá hạn | Background luồng Java chạy định kỳ $\rightarrow$ Chuyển đơn quá hạn sang `EXPIRED` $\rightarrow$ Giảm `booked - 1` | Tồn kho phòng được trả lại cho khách khác |

---

## 7. Thiết kế dữ liệu

### 7.1 Entity-Relationship Diagrams (ERD) bằng Mermaid

Mỗi service sở hữu cơ sở dữ liệu và schema độc lập, tuyệt đối không có ràng buộc Foreign Key liên-database.

#### A. Database `auth_db` (`services/auth-service/db/schema.sql`)
```mermaid
erDiagram
    users {
        BIGSERIAL id PK
        VARCHAR(50) username UK "NOT NULL, Index"
        VARCHAR(255) password_hash "NOT NULL"
        VARCHAR(100) full_name "NOT NULL"
        VARCHAR(20) phone "NOT NULL"
        VARCHAR(255) email UK "NOT NULL, Index"
        VARCHAR(20) role "NOT NULL, CHECK (role IN ('GUEST', 'PARTNER', 'ADMIN'))"
        TIMESTAMPTZ created_at "NOT NULL, DEFAULT NOW()"
    }
```

#### B. Database `hotel_db` (`services/hotel-service/db/schema.sql`)
```mermaid
erDiagram
    hotels ||--o{ room_types : "has"
    hotels {
        SERIAL id PK
        VARCHAR(200) name "NOT NULL"
        VARCHAR(200) city "NOT NULL, Index"
        VARCHAR(200) address "NOT NULL"
        TEXT description
        INT owner_id "NOT NULL, Index (Maps to auth_db.users.id)"
        VARCHAR(20) status "NOT NULL, DEFAULT 'PENDING', CHECK IN ('PENDING','APPROVED','REJECTED','SUSPENDED')"
        TEXT reject_reason
        TIMESTAMPTZ created_at "NOT NULL, DEFAULT CURRENT_TIMESTAMP"
        TIMESTAMPTZ updated_at "NOT NULL, DEFAULT CURRENT_TIMESTAMP"
    }
    room_types {
        SERIAL id PK
        INT hotel_id FK "NOT NULL REFERENCES hotels(id) ON DELETE CASCADE"
        VARCHAR(200) name "NOT NULL"
        INT capacity "NOT NULL, CHECK (capacity > 0)"
        BIGINT price_per_night "NOT NULL, CHECK (price_per_night > 0)"
        INT total_rooms "NOT NULL, CHECK (total_rooms >= 0)"
        TEXT description
        TIMESTAMPTZ created_at "NOT NULL, DEFAULT CURRENT_TIMESTAMP"
        TIMESTAMPTZ updated_at "NOT NULL, DEFAULT CURRENT_TIMESTAMP"
    }
```

#### C. Database `booking_db` (`services/booking-service/src/main/resources/schema.sql`)
```mermaid
erDiagram
    bookings ||--o{ booking_nights : "contains"
    bookings {
        SERIAL id PK
        BIGINT user_id "NOT NULL, Index"
        BIGINT hotel_id "NOT NULL, Index"
        BIGINT owner_id "NOT NULL"
        BIGINT room_type_id "NOT NULL"
        TEXT hotel_name "NOT NULL (Snapshot)"
        TEXT room_type_name "NOT NULL (Snapshot)"
        DATE check_in "NOT NULL"
        DATE check_out "NOT NULL"
        INT nights "NOT NULL"
        INT guests "NOT NULL"
        BIGINT price_per_night "NOT NULL (Snapshot)"
        BIGINT total_amount "NOT NULL (Snapshot)"
        TEXT guest_name
        TEXT guest_phone
        VARCHAR(20) status "NOT NULL, CHECK IN ('HOLD','OTP_SENT','CONFIRMED','CANCELLED','EXPIRED','FAILED')"
        TIMESTAMPTZ hold_expires_at "Index"
        TIMESTAMPTZ created_at "DEFAULT CURRENT_TIMESTAMP"
        TIMESTAMPTZ updated_at "DEFAULT CURRENT_TIMESTAMP"
    }
    booking_nights {
        BIGINT booking_id PK
        BIGINT room_type_id "NOT NULL"
        DATE stay_date PK
    }
    room_inventory {
        BIGINT room_type_id PK
        DATE stay_date PK
        INT total "NOT NULL"
        INT booked "NOT NULL DEFAULT 0, CHECK (booked >= 0 AND booked <= total)"
    }
```

#### D. Database `payment_db` (`services/payment-service/db/schema.sql`)
```mermaid
erDiagram
    accounts ||--o{ transactions : "records"
    accounts {
        BIGSERIAL id PK
        BIGINT user_id UK "NOT NULL, Index"
        BIGINT balance "NOT NULL, CHECK (balance >= 0)"
    }
    transactions {
        BIGSERIAL id PK
        BIGINT account_id FK "NOT NULL REFERENCES accounts(id)"
        VARCHAR(20) type "NOT NULL, CHECK IN ('PAYMENT', 'REFUND', 'TOPUP')"
        BIGINT amount "NOT NULL, CHECK (amount > 0)"
        BIGINT balance_after "NOT NULL"
        BIGINT booking_id "NULL"
        VARCHAR(255) idempotency_key UK "NULL, Index"
        TIMESTAMPTZ created_at "NOT NULL, DEFAULT NOW()"
    }
```

### 7.2 Cấu trúc khoá và lưu trữ trên Redis (`otp-service`)

`otp-service` sử dụng Redis 7 với 3 loại khoá chuyên biệt:

| Tên khoá Redis | Kiểu dữ liệu | Giá trị lưu trữ | TTL (Thời gian sống) | Mục đích sử dụng |
| :--- | :--- | :--- | :--- | :--- |
| `otp:{bookingId}` | Hash | `code_hash`: HMAC-SHA256 hex string của OTP 6 số.<br>`attempts`: Số lần thử sai (khởi tạo 0). | 300 giây (5 phút) | Lưu trữ trạng thái xác thực của một đơn đặt phòng. Xác thực qua Lua script. |
| `otp_code:{codeHash}` | String | `{bookingId}` | 300 giây (5 phút) | **Đảm bảo không trùng lặp OTP**: Sử dụng `SET NX` khi sinh OTP, ngăn chặn việc 2 booking đang hoạt động có cùng mã OTP. |
| `otp_cooldown:{bookingId}` | String | `"1"` | 30 giây | **Giới hạn tốc độ gửi lại**: Chặn spam gửi OTP liên tục, nếu còn tồn tại sẽ trả `429 OTP_RESEND_TOO_SOON`. |

### 7.3 Dữ liệu Seed (Seed Data)

Khởi tạo tự động qua script SQL khi chạy container lần đầu:
- **Tài khoản người dùng & Số dư ví (`auth_db` & `payment_db`)**:
  - `admin` (id: 1, role: ADMIN, pass: 123456, ví: 0 VND)
  - `partner1` (id: 2, role: PARTNER, pass: 123456, ví: 0 VND, sở hữu Khách sạn 1, 2)
  - `partner2` (id: 3, role: PARTNER, pass: 123456, ví: 0 VND, sở hữu Khách sạn 3, 4)
  - `guest1` (id: 4, role: GUEST, pass: 123456, ví: **5.000.000 VND**)
  - `guest2` (id: 5, role: GUEST, pass: 123456, ví: **2.000.000 VND**)
  - `guest3` (id: 6, role: GUEST, pass: 123456, ví: **0 VND** - phục vụ test thiếu số dư)
- **Khách sạn ban đầu (`hotel_db`)**:
  - KS 1: "Khách sạn Biển Đông Đà Nẵng" (city: Đà Nẵng, ownerId: 2, status: `APPROVED`)
  - KS 2: "Khách sạn Sông Hàn Đà Nẵng" (city: Đà Nẵng, ownerId: 2, status: `APPROVED`)
  - KS 3: "Khách sạn Phố Cổ Hà Nội" (city: Hà Nội, ownerId: 3, status: `APPROVED`)
  - KS 4: "Khách sạn Bến Thành Sài Gòn" (city: Hồ Chí Minh, ownerId: 3, status: `APPROVED`)
  - KS 5: "Khách sạn Chờ Duyệt" (ownerId: 2, status: `PENDING`)
  - KS 6: "Khách sạn Bị Từ Chối" (ownerId: 2, status: `REJECTED`, rejectReason: "Thiếu giấy phép PCCC")

---

## 8. Thiết kế REST API

### 8.1 Bảng tổng hợp các Endpoint đã hiện thực thực tế

Mọi endpoint bên ngoài đều được gọi qua API Gateway tiền tố `/api/...`:

| STT | Phương thức | URI Endpoint | Quyền (Role) | Service xử lý | Request Body chính | Response chính | Mã trạng thái & Mã lỗi phổ biến |
| :---: | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **I** | **CÔNG KHAI (PUBLIC)** | | | | | | |
| 1 | `POST` | `/api/auth/login` | Public | auth-service | `{"username","password"}` | `{"token","user":{...}}` | 200, 400 `VALIDATION_ERROR`, 401 `INVALID_CREDENTIALS`, 429 `RATE_LIMITED` |
| 2 | `GET` | `/api/hotels` | Public | hotel-service | *(Query params: city, checkIn, checkOut, guests)* | `{"items":[{id,name,city,fromPrice...}]}` | 200, 400 `VALIDATION_ERROR`, 422 `INVALID_DATES`, 503 `SERVICE_UNAVAILABLE` |
| 3 | `GET` | `/api/hotels/{id}` | Public | hotel-service | Không | `{id,name,city,address,description}` | 200, 404 `NOT_FOUND` (nếu KS chưa APPROVED) |
| 4 | `GET` | `/api/hotels/{id}/room-types` | Public | hotel-service | *(Query params: checkIn, checkOut)* | `{"items":[{id,name,capacity,pricePerNight,totalRooms,available}]}` | 200, 404 `NOT_FOUND`, 422 `INVALID_DATES` |
| **II**| **KHÁCH HÀNG (GUEST)** | | | | | | |
| 5 | `GET` | `/api/users/me` | GUEST/PARTNER/ADMIN| auth-service | Không (qua JWT) | `{id,username,email,fullName,phone,role}` | 200, 401 `UNAUTHORIZED` |
| 6 | `POST` | `/api/bookings` | GUEST | booking-service | `{"roomTypeId","checkIn","checkOut","guests","guestName","guestPhone"}` | `{id,userId,hotelId,roomTypeId,totalAmount,status:"HOLD",holdExpiresAt...}` | 201, 400 `VALIDATION_ERROR`, 404 `NOT_FOUND`, 409 `ROOM_UNAVAILABLE`, 422 `INVALID_DATES` / `GUESTS_EXCEED_CAPACITY` |
| 7 | `POST` | `/api/bookings/{id}/confirm` | GUEST | booking-service | Không | `{"booking":{...},"otp":{"expiresInSeconds":300,"sentTo":"g***@..."}}` | 200, 404 `NOT_FOUND`, 409 `INVALID_STATE`, 410 `HOLD_EXPIRED`, 422 `INSUFFICIENT_BALANCE`, 429 `OTP_RESEND_TOO_SOON` |
| 8 | `POST` | `/api/bookings/{id}/verify-otp`| GUEST | booking-service | `{"otp":"123456"}` | `{"booking":{status:"CONFIRMED"},"payment":{"transactionId",...}}` | 200, 400 `OTP_INVALID`, 404 `NOT_FOUND`, 409 `INVALID_STATE`, 410 `OTP_EXPIRED`/`HOLD_EXPIRED`, 422 `INSUFFICIENT_BALANCE`, 429 `OTP_LOCKED` |
| 9 | `POST` | `/api/bookings/{id}/cancel` | GUEST | booking-service | Không | `{"booking":{status:"CANCELLED"},"refund":{"amount","percent","balanceAfter"}}`| 200, 404 `NOT_FOUND`, 409 `INVALID_STATE` (nếu không phải CONFIRMED), 422 `CANCEL_NOT_ALLOWED` |
| 10 | `GET` | `/api/bookings` | GUEST | booking-service | *(Query params: status)* | `{"items":[{Booking}]}` | 200, 400 `VALIDATION_ERROR` (nếu status sai) |
| 11 | `GET` | `/api/bookings/{id}` | GUEST | booking-service | Không | `{Booking}` | 200, 404 `NOT_FOUND` (nếu của người khác) |
| 12 | `GET` | `/api/wallet` | GUEST | payment-service | Không | `{"userId":4,"balance":5000000}` | 200, 401 `UNAUTHORIZED` |
| 13 | `POST` | `/api/wallet/topup` | GUEST | payment-service | `{"amount":500000}` | `{"userId":4,"balance":5500000}` | 200, 400 `VALIDATION_ERROR`, 422 `INVALID_AMOUNT` (nếu < 10.000 hoặc > 100.000.000) |
| 14 | `GET` | `/api/wallet/transactions` | GUEST | payment-service | *(Query params: limit, offset)* | `{"items":[{id,type,amount,balanceAfter,bookingId}], "total":12}` | 200, 400 `VALIDATION_ERROR` |
| **III**| **ĐỐI TÁC (PARTNER)** | | | | | | |
| 15 | `GET` | `/api/partner/hotels` | PARTNER | hotel-service | Không | `{"items":[{id,name,status,rejectReason...}]}` | 200, 403 `FORBIDDEN` |
| 16 | `POST` | `/api/partner/hotels` | PARTNER | hotel-service | `{"name","city","address","description"}` | `{id,name,status:"PENDING"...}` | 201, 400 `VALIDATION_ERROR`, 403 `FORBIDDEN` |
| 17 | `PUT` | `/api/partner/hotels/{id}` | PARTNER | hotel-service | `{"name","city","address","description"}` | `{Hotel}` (Nếu REJECTED sẽ tự về PENDING) | 200, 403 `FORBIDDEN` (không phải chủ), 404 `NOT_FOUND` |
| 18 | `POST` | `/api/partner/hotels/{id}/room-types` | PARTNER | hotel-service | `{"name","capacity","pricePerNight","totalRooms"}` | `{RoomType}` | 201, 400 `VALIDATION_ERROR`, 403 `FORBIDDEN`, 404 `NOT_FOUND` |
| 19 | `PUT` | `/api/partner/hotels/{hId}/room-types/{id}` | PARTNER | hotel-service | `{"name","capacity","pricePerNight","totalRooms"}` | `{RoomType}` | 200, 403 `FORBIDDEN`, 404 `NOT_FOUND` |
| 20 | `GET` | `/api/partner/hotels/{id}/bookings` | PARTNER | booking-service | *(Query params: status)* | `{"items":[{Booking}]}` | 200, 403 `FORBIDDEN` (không phải chủ), 404 `NOT_FOUND` |
| **IV**| **QUẢN TRỊ VIÊN (ADMIN)** | | | | | | |
| 21 | `GET` | `/api/admin/hotels` | ADMIN | hotel-service | *(Query params: status)* | `{"items":[{Hotel}]}` | 200, 403 `FORBIDDEN` |
| 22 | `PATCH`| `/api/admin/hotels/{id}/status` | ADMIN | hotel-service | `{"status":"APPROVED"}` hoặc `{"status":"REJECTED","rejectReason":"..."}` | `{Hotel}` | 200, 404 `NOT_FOUND`, 409 `INVALID_STATUS_TRANSITION`, 422 `VALIDATION_ERROR` |
| 23 | `POST` | `/api/admin/partners` | ADMIN | auth-service | `{"username","password","fullName","phone","email"}` | `{id,username,email,fullName,phone,role:"PARTNER"}` | 201, 400 `VALIDATION_ERROR`, 409 `USERNAME_EXISTS`/`EMAIL_EXISTS`, 422 `VALIDATION_ERROR` |
| 24 | `GET` | `/api/admin/bookings` | ADMIN | booking-service | *(Query params: status, hotelId)* | `{"items":[{Booking}]}` | 200, 400 `VALIDATION_ERROR`, 403 `FORBIDDEN` |
| **V** | **NỘI BỘ (INTERNAL - Chặn tại Gateway, yêu cầu X-Internal-Key)** | | | | | | |
| 25 | `GET` | `/internal/users/{id}` | Service-to-Service | auth-service | Không | `{id,username,email,fullName,phone,role}` | 200, 403 `FORBIDDEN`, 404 `NOT_FOUND` |
| 26 | `GET` | `/internal/hotels/{id}` | Service-to-Service | hotel-service | Không | `{id,name,ownerId,status}` | 200, 403 `FORBIDDEN`, 404 `NOT_FOUND` |
| 27 | `GET` | `/internal/room-types/{id}`| Service-to-Service | hotel-service | Không | `{id,name,capacity,pricePerNight,totalRooms,hotel:{id,name,ownerId,status}}` | 200, 403 `FORBIDDEN`, 404 `NOT_FOUND` |
| 28 | `POST` | `/internal/bookings/availability` | Service-to-Service | booking-service | `{"checkIn","checkOut","roomTypes":[{"id":1,"totalRooms":5}]}` | `{"items":[{"roomTypeId":1,"available":3}]}` | 200, 400 `VALIDATION_ERROR`, 403 `FORBIDDEN` |
| 29 | `POST` | `/internal/otp/send` | Service-to-Service | otp-service | `{"bookingId":10,"email":"...","fullName":"..."}` | `{"expiresInSeconds":300,"sentTo":"g***@..."}` | 200, 403 `FORBIDDEN`, 429 `OTP_RESEND_TOO_SOON`, 502 `EMAIL_SEND_FAILED` |
| 30 | `POST` | `/internal/otp/verify` | Service-to-Service | otp-service | `{"bookingId":10,"otp":"123456"}` | `{"valid":true}` | 200, 400 `OTP_INVALID` (details.remainingAttempts), 403 `FORBIDDEN`, 410 `OTP_EXPIRED`, 429 `OTP_LOCKED` |
| 31 | `POST` | `/internal/payments` | Service-to-Service | payment-service | `{"userId":4,"amount":1600000,"bookingId":10,"idempotencyKey":"pay-10"}` | `{"transactionId":1,"userId":4,"type":"PAYMENT","amount":1600000,"balanceAfter":3400000,"bookingId":10,"replayed":false}` | 200, 403 `FORBIDDEN`, 422 `INSUFFICIENT_BALANCE` |
| 32 | `POST` | `/internal/payments/refund` | Service-to-Service | payment-service | `{"userId":4,"amount":1600000,"bookingId":10,"idempotencyKey":"refund-10"}` | `{"transactionId":2,"userId":4,"type":"REFUND","amount":1600000,"balanceAfter":5000000,"bookingId":10,"replayed":false}` | 200, 403 `FORBIDDEN` |
| 33 | `GET` | `/internal/payments/by-key`| Service-to-Service | payment-service | *(Query param: key)* | `{transaction}` | 200, 403 `FORBIDDEN`, 404 `NOT_FOUND` |
| 34 | `GET` | `/internal/wallets/{userId}`| Service-to-Service | payment-service | Không | `{"userId":4,"balance":5000000}` | 200, 403 `FORBIDDEN` |

### 8.2 Quy chuẩn định dạng lỗi (Error Response Format)
Toàn bộ hệ thống thống nhất cấu trúc lỗi theo `docs/api-contract.md`:
```json
{
  "error": "Thông báo lỗi tiếng Việt thân thiện",
  "code": "MÃ_LỖI_CHUẨN_IN_HOA",
  "details": {}
}
```
*Bảng các mã lỗi chuẩn của hệ thống:*
- `VALIDATION_ERROR` (400 / 422): Sai kiểu dữ liệu, thiếu trường bắt buộc, định dạng không đúng.
- `INVALID_CREDENTIALS` (401): Tên đăng nhập hoặc mật khẩu sai.
- `UNAUTHORIZED` (401): Thiếu token hoặc token hết hạn/không hợp lệ.
- `FORBIDDEN` (403): Không có quyền truy cập vai trò hoặc truy cập tài nguyên của đối tác khác.
- `NOT_FOUND` (404): Không tìm thấy tài nguyên.
- `METHOD_NOT_ALLOWED` (405): Phương thức HTTP không được hỗ trợ.
- `ROOM_UNAVAILABLE` (409): Không đủ phòng cho mọi đêm lưu trú.
- `INVALID_STATE` (409): Trạng thái booking không phù hợp để thực hiện hành động.
- `INVALID_STATUS_TRANSITION` (409): Chuyển trạng thái khách sạn sai quy tắc.
- `USERNAME_EXISTS` / `EMAIL_EXISTS` (409): Tên đăng nhập hoặc email đã tồn tại.
- `HOLD_EXPIRED` (410): Thời gian giữ chỗ đã hết hạn.
- `OTP_EXPIRED` (410): Mã OTP đã hết hạn hoặc đã được sử dụng.
- `INVALID_DATES` (422): Ngày nhận trong quá khứ, ngày trả trước ngày nhận, hoặc quá 30 đêm.
- `GUESTS_EXCEED_CAPACITY` (422): Số khách vượt sức chứa loại phòng.
- `INSUFFICIENT_BALANCE` (422): Số dư ví không đủ để thanh toán.
- `INVALID_AMOUNT` (422): Số tiền nạp ví không nằm trong khoảng 10.000 đến 100.000.000 VND.
- `OTP_INVALID` (400): Nhập sai OTP, đi kèm `details.remainingAttempts`.
- `OTP_LOCKED` (429): Bị khoá do nhập sai OTP quá 5 lần.
- `OTP_RESEND_TOO_SOON` (429): Yêu cầu gửi lại OTP quá sớm (trong vòng 30 giây).
- `RATE_LIMITED` (429): Quá số lượng request cho phép.
- `DOWNSTREAM_ERROR` (502): Lỗi không mong đợi từ service nội bộ phía dưới.
- `SERVICE_UNAVAILABLE` (503): Service phía sau bị dừng hoặc timeout.

---

## 9. Luồng nghiệp vụ chính

### 9.1 (a) Đặt phòng và Giữ chỗ (POST /api/bookings)
Hàm xử lý chính: `handleCreateBooking` trong `services/booking-service/src/main/java/com/example/bookingservice/BookingHandler.java`.

```mermaid
sequenceDiagram
    autonumber
    actor Guest as Khách hàng
    participant Web as Web SPA
    participant GW as API Gateway
    participant BS as booking-service
    participant HS as hotel-service
    participant DB as PostgreSQL (booking_db)

    Guest->>Web: Điền form đặt phòng (checkIn, checkOut, guests...)
    Web->>GW: POST /api/bookings (Bearer Token)
    GW->>GW: Xác thực JWT, gắn X-User-Id, loại bỏ header giả
    GW->>BS: Forward POST /bookings
    BS->>BS: Validate dữ liệu (checkIn >= today, nights <= 30)
    BS->>HS: GET /internal/room-types/{id} (X-Internal-Key)
    HS-->>BS: Trả roomType info (capacity, price, hotel status)
    BS->>BS: Kiểm tra guests <= capacity, hotel == APPROVED
    
    rect rgb(240, 248, 255)
        note over BS,DB: Transaction PostgreSQL (Atomic All-or-Nothing)
        BS->>DB: BEGIN TRANSACTION
        BS->>DB: INSERT INTO bookings (status='HOLD', hold_expires_at=now()+10m)
        loop Duyệt từng đêm theo thứ tự ngày tăng dần (ASC)
            BS->>DB: INSERT INTO room_inventory ON CONFLICT DO NOTHING
            BS->>DB: INSERT INTO booking_nights
            BS->>DB: UPDATE room_inventory SET booked = booked + 1 WHERE booked < total
            alt affected == 0 (Hết phòng trong đêm này)
                BS->>DB: ROLLBACK TRANSACTION
                BS-->>GW: HTTP 409 ROOM_UNAVAILABLE
                GW-->>Web: Trả 409 Phòng vừa hết
            end
        end
        BS->>DB: COMMIT TRANSACTION
    end
    BS-->>GW: HTTP 201 Created (Booking HOLD, holdExpiresAt)
    GW-->>Web: HTTP 201
    Web-->>Guest: Hiển thị đồng hồ đếm ngược 10 phút & nút Gửi OTP
```

### 9.2 (b) Xác nhận và Gửi mã OTP (POST /api/bookings/{id}/confirm)
Hàm xử lý chính: `handleConfirmBooking` trong `BookingHandler.java`.

```mermaid
sequenceDiagram
    autonumber
    actor Guest as Khách hàng
    participant GW as API Gateway
    participant BS as booking-service
    participant PS as payment-service
    participant AS as auth-service
    participant OS as otp-service
    participant MP as Mailpit / SMTP

    Guest->>GW: POST /api/bookings/{id}/confirm
    GW->>BS: Forward confirm kèm X-User-Id
    BS->>BS: Đọc booking, kiểm tra chủ sở hữu, status == HOLD/OTP_SENT, chưa hết hạn
    BS->>PS: GET /internal/wallets/{userId}
    PS-->>BS: Trả balance
    alt balance < totalAmount
        BS-->>GW: HTTP 422 INSUFFICIENT_BALANCE (Đơn vẫn giữ HOLD)
        GW-->>Guest: Báo thiếu số dư, điều hướng sang trang Nạp tiền
    end
    BS->>AS: GET /internal/users/{userId}
    AS-->>BS: Trả email, fullName
    BS->>OS: POST /internal/otp/send (bookingId, email, fullName)
    OS->>OS: Kiểm tra cooldown 30s (otp_cooldown)
    OS->>OS: Sinh 6 số ngẫu nhiên, HMAC-SHA256, lưu Redis TTL 300s
    OS->>MP: Gửi email SMTP chứa mã OTP
    OS-->>BS: Trả expiresInSeconds: 300, sentTo: "g***1@..."
    BS->>BS: UPDATE bookings SET status='OTP_SENT' WHERE id=? AND status IN ('HOLD','OTP_SENT') AND hold_expires_at > now()
    BS-->>GW: HTTP 200 (Booking OTP_SENT, otp info)
    GW-->>Guest: Hiển thị ô nhập 6 số OTP & đếm ngược 5 phút
```

### 9.3 (c) Xác thực OTP và Thanh toán Saga (POST /api/bookings/{id}/verify-otp)
Hàm xử lý chính: `handleVerifyOtpBooking` trong `BookingHandler.java`.

```mermaid
sequenceDiagram
    autonumber
    actor Guest as Khách hàng
    participant GW as API Gateway
    participant BS as booking-service
    participant OS as otp-service
    participant PS as payment-service
    participant DB as PostgreSQL (booking_db)

    Guest->>GW: POST /api/bookings/{id}/verify-otp (otp: "123456")
    GW->>BS: Forward verify-otp
    BS->>BS: Đọc booking, kiểm tra status == OTP_SENT, chưa hết hạn
    BS->>OS: POST /internal/otp/verify (bookingId, otp)
    OS->>OS: Chạy Redis Lua script (kiểm tra hash, đếm attempts <= 5, xoá key)
    alt OTP sai hoặc hết hạn hoặc bị khoá
        OS-->>BS: Lỗi 400 OTP_INVALID (remainingAttempts) / 410 / 429
        BS-->>GW: Chuyển tiếp nguyên văn lỗi cho Client
    end
    OS-->>BS: HTTP 200 {"valid": true}
    
    note over BS,DB: Bảo vệ chống Sweeper: gia hạn thêm 2 phút
    BS->>DB: UPDATE bookings SET hold_expires_at = GREATEST(..., now()+2m) WHERE status='OTP_SENT'
    
    BS->>PS: POST /internal/payments (userId, totalAmount, bookingId, idempotencyKey: "pay-{id}")
    alt Trừ tiền thành công (HTTP 200)
        BS->>DB: UPDATE bookings SET status='CONFIRMED' WHERE id=? AND status='OTP_SENT'
        BS->>BS: Kích hoạt Async Executor gửi email xác nhận thành công
        BS-->>GW: HTTP 200 (Booking CONFIRMED, payment info)
        GW-->>Guest: Màn hình kết quả thành công, mã đơn, số dư mới
    else Số dư không đủ khi verify (HTTP 422 - Do bị rút tiền song song)
        note over BS,DB: Bù trừ (Compensation): Chuyển FAILED & nhả phòng
        BS->>BS: releaseBooking(bookingId, "FAILED", ["OTP_SENT"])
        BS-->>GW: HTTP 422 INSUFFICIENT_BALANCE
        GW-->>Guest: Báo lỗi thanh toán thất bại
    end
```

### 9.4 (d) Huỷ đặt phòng và Hoàn tiền (POST /api/bookings/{id}/cancel)
Hàm xử lý chính: `handleCancelBooking` trong `BookingHandler.java`.

```mermaid
sequenceDiagram
    autonumber
    actor Guest as Khách hàng
    participant GW as API Gateway
    participant BS as booking-service
    participant PS as payment-service
    participant DB as PostgreSQL (booking_db)

    Guest->>GW: POST /api/bookings/{id}/cancel
    GW->>BS: Forward cancel request
    BS->>BS: Kiểm tra status == CONFIRMED (nếu khác -> 409 INVALID_STATE)
    BS->>BS: So sánh thời điểm hiện tại với mốc 14:00 (Asia/Ho_Chi_Minh) ngày checkIn
    alt Đã qua mốc 14:00 ngày check-in
        BS-->>GW: HTTP 422 CANCEL_NOT_ALLOWED
    end
    BS->>BS: Tính mức hoàn: >= 48h hoàn 100%, < 48h hoàn 50% (làm tròn xuống)
    BS->>PS: POST /internal/payments/refund (idempotencyKey: "refund-{bookingId}")
    PS-->>BS: HTTP 200 (Đã hoàn tiền vào tài khoản ví)
    BS->>BS: releaseBooking(bookingId, "CANCELLED", ["CONFIRMED"])
    note over BS,DB: Update status='CANCELLED' & UPDATE room_inventory booked = booked - 1
    BS->>BS: Kích hoạt Async Executor gửi email thông báo huỷ và số tiền hoàn
    BS-->>GW: HTTP 200 (Booking CANCELLED, refund info)
    GW-->>Guest: Hiển thị tiền đã hoàn và cập nhật huy hiệu Huỷ
```

### 9.5 (e) Hết hạn giữ chỗ do Job nền (HoldSweeper Daemon)
Hàm xử lý chính: `sweep` và `reconcileStuckOtpSent` trong `services/booking-service/.../HoldSweeper.java`.

```mermaid
sequenceDiagram
    autonumber
    participant Sweeper as HoldSweeper (Daemon Thread)
    participant DB as PostgreSQL (booking_db)
    participant PS as payment-service

    loop Chạy định kỳ mỗi HOLD_SWEEP_SECONDS (mặc định 5s - 10s)
        Sweeper->>DB: SELECT id FROM bookings WHERE status IN ('HOLD', 'OTP_SENT') AND hold_expires_at < now()
        loop Duyệt từng booking quá hạn
            alt Đang là OTP_SENT quá hạn (Đối soát an toàn)
                Sweeper->>PS: GET /internal/payments/by-key?key=pay-{bookingId}
                alt payment-service báo ĐÃ TRỪ TIỀN THÀNH CÔNG (HTTP 200)
                    Sweeper->>DB: UPDATE bookings SET status='CONFIRMED' (Cứu booking, KHÔNG nhả phòng)
                    Sweeper->>Sweeper: Gửi email xác nhận thành công
                else Chưa trừ tiền hoặc giao dịch không tồn tại
                    Sweeper->>DB: releaseBooking(id, 'EXPIRED', ['HOLD', 'OTP_SENT'])
                    note over Sweeper,DB: Atomic: UPDATE bookings status='EXPIRED' & booked = booked - 1
                end
            else Đang là HOLD quá hạn
                Sweeper->>DB: releaseBooking(id, 'EXPIRED', ['HOLD', 'OTP_SENT'])
                note over Sweeper,DB: Atomic: UPDATE bookings status='EXPIRED' & booked = booked - 1
            end
        end
    end
```

### 9.6 (f) Partner đăng ký và Admin duyệt khách sạn
Hàm xử lý chính: `do_POST` và `do_PATCH` trong `services/hotel-service/main.py`.

```mermaid
sequenceDiagram
    autonumber
    actor Partner as Đối tác
    actor Admin as Quản trị viên
    actor Guest as Khách hàng
    participant GW as API Gateway
    participant HS as hotel-service

    Partner->>GW: POST /api/partner/hotels (name, city, address...)
    GW->>HS: Forward kèm X-User-Role: PARTNER, X-User-Id
    HS->>HS: INSERT INTO hotels (owner_id, status='PENDING')
    HS-->>GW: HTTP 201 Created (id, status: PENDING)
    GW-->>Partner: Khách sạn tạo thành công (chờ duyệt)

    Guest->>GW: GET /api/hotels (Tìm kiếm)
    GW->>HS: Forward GET /hotels
    HS-->>Guest: Danh sách khách sạn (KHÔNG xuất hiện khách sạn PENDING)

    Admin->>GW: PATCH /api/admin/hotels/{id}/status (status: "APPROVED")
    GW->>HS: Forward kèm X-User-Role: ADMIN
    HS->>HS: Kiểm tra chuyển trạng thái: PENDING -> APPROVED (hợp lệ)
    HS->>HS: UPDATE hotels SET status='APPROVED', updated_at=now()
    HS-->>GW: HTTP 200 OK (status: APPROVED)
    GW-->>Admin: Duyệt thành công

    Guest->>GW: GET /api/hotels (Tìm kiếm lại)
    GW->>HS: Forward GET /hotels
    HS-->>Guest: Khách sạn vừa duyệt xuất hiện công khai trên kết quả
```

---

## 10. Giao dịch và xử lý đồng thời

Phần này phân tích chi tiết 9 cơ chế then chốt giải quyết bài toán Concurrency & Transaction trong hệ thống:

### 10.1 (i) Chống bán quá phòng (Overbooking Prevention)
- **Vấn đề**: Nhiều khách cùng đặt phòng cho cùng loại phòng vào các đêm trùng nhau. Nếu đọc `booked` rồi kiểm tra bằng mã Java rồi mới ghi DB, sẽ bị race condition dẫn tới số phòng bán vượt quá thực tế (`booked > total`).
- **Giải pháp**:
  1. Sử dụng mệnh đề `UPDATE room_inventory SET booked = booked + 1 WHERE ... AND booked < total`. Nếu đêm nào đó đã đầy phòng, câu lệnh trả về `affected rows = 0`.
  2. Khóa dòng theo **thứ tự ngày tăng dần (`stay_date ASC`)**: Mọi transaction đều khóa các dòng theo cùng một thứ tự nên loại trừ hoàn toàn nguy cơ Deadlock.
- **File & Hàm**: `services/booking-service/.../BookingHandler.java`, hàm `handleCreateBooking`.
- **Đoạn mã then chốt**:
```java
// Cập nhật có điều kiện booked < total chống bán quá phòng:
try (PreparedStatement updateInv = conn.prepareStatement(
        "UPDATE room_inventory SET booked = booked + 1 " +
        "WHERE room_type_id = ? AND stay_date = ? AND booked < total")) {
    LocalDate day = checkIn;
    while (day.isBefore(checkOut)) { // Duyệt theo thứ tự ngày tăng dần
        updateInv.setLong(1, roomTypeId);
        updateInv.setDate(2, Date.valueOf(day));
        int affected = updateInv.executeUpdate();
        if (affected == 0) {
            throw new HttpException(409, "ROOM_UNAVAILABLE", "Không đủ phòng cho mọi đêm", Map.of());
        }
        day = day.plusDays(1);
    }
}
```
- **Test chứng minh**: `tests/integration/test_booking_service.py` (Test 2: đặt trùng phòng hết -> 409), `tests/integration/test_booking_availability.py`.

### 10.2 (ii) Đặt phòng nhiều đêm nguyên tử (All-or-Nothing Transaction)
- **Vấn đề**: Khách đặt 5 đêm, trong đó 4 đêm còn phòng nhưng đêm thứ 5 hết phòng. Nếu không xử lý giao dịch, 4 đêm trước sẽ bị chiếm giữ oan uổng trong khi đơn đặt phòng thất bại.
- **Giải pháp**: Bọc toàn bộ quá trình `INSERT INTO bookings`, tạo các bản ghi `booking_nights` và `UPDATE room_inventory` trong cùng **một transaction PostgreSQL** với `conn.setAutoCommit(false)`. Khi gặp bất kỳ đêm nào bị `affected == 0` hoặc lỗi, gọi `conn.rollback()`.
- **File & Hàm**: `BookingHandler.java`, hàm `handleCreateBooking`.
- **Đoạn mã then chốt**:
```java
conn.setAutoCommit(false);
try {
    // 1. Insert bookings -> lấy generated ID
    // 2. Loop từng đêm: insert booking_nights và update room_inventory
    // Nếu bất kỳ đêm nào hết phòng -> ném HttpException(409)
    conn.commit();
} catch (Exception tx) {
    try { conn.rollback(); } catch (SQLException ignore) {}
    throw tx;
}
```
- **Test chứng minh**: `tests/integration/test_booking_service.py`.

### 10.3 (iii) Nhả phòng đúng một lần (`releaseBooking`)
- **Vấn đề**: Job quét hết hạn (HoldSweeper), yêu cầu Huỷ từ khách (Cancel), và luồng Bù trừ (Compensation) có thể kích hoạt song song trên cùng một booking. Nếu trừ `booked = booked - 1` hai lần, kho hàng tồn kho sẽ bị sai lệch (tăng ảo số phòng trống).
- **Giải pháp**: Biến thao tác cập nhật trạng thái `UPDATE bookings SET status = ?, updated_at = now() WHERE id = ? AND status IN (...)` thành "giải thưởng duy nhất": Chỉ đúng **MỘT** transaction thấy `affected == 1` mới được quyền đi tiếp để trừ `booked = booked - 1` trong `room_inventory`. Kẻ thua thấy `affected == 0` sẽ rollback ngay và không đụng vào tồn kho.
- **File & Hàm**: `BookingHandler.java`, hàm `releaseBooking`.
- **Đoạn mã then chốt**:
```java
public static boolean releaseBooking(long bookingId, String newStatus, Collection<String> allowedFrom) {
    String placeholders = String.join(",", Collections.nCopies(allowedFrom.size(), "?"));
    try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS)) {
        conn.setAutoCommit(false);
        try (PreparedStatement ps = conn.prepareStatement(
                "UPDATE bookings SET status = ?, updated_at = now() " +
                "WHERE id = ? AND status IN (" + placeholders + ")")) {
            ps.setString(1, newStatus);
            ps.setLong(2, bookingId);
            int i = 3;
            for (String from : allowedFrom) ps.setString(i++, from);
            if (ps.executeUpdate() != 1) {
                conn.rollback();
                return false; // Thua race condition, không nhả tồn kho
            }
            // Chỉ duy nhất bên thắng mới thực thi nhả phòng theo stay_date ASC:
            try (PreparedStatement up = conn.prepareStatement(
                    "UPDATE room_inventory SET booked = booked - 1 WHERE room_type_id = ? AND stay_date = ? AND booked > 0")) {
                // execute updates...
            }
            conn.commit();
            return true;
        }
    }
}
```
- **Test chứng minh**: `tests/integration/test_booking_saga.py` (Test S17b huỷ 2 lần, Test S18 với 10 request huỷ đồng thời chỉ hoàn tiền và nhả phòng 1 lần).

### 10.4 (iv) Giao dịch Ví: Cập nhật có điều kiện và Ghi sổ nguyên tử
- **Vấn đề**: Race condition rút tiền song song khiến số dư ví bị âm (`balance < 0`), hoặc tiền bị trừ nhưng không có nhật ký giao dịch.
- **Giải pháp**: Trong `payment-service`, câu lệnh trừ tiền có điều kiện `UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1`. Cả thao tác cập nhật số dư và ghi bản ghi vào bảng `transactions` được thực thi trong cùng 1 Database Transaction (`tx.Commit()`).
- **File & Hàm**: `services/payment-service/main.go`, hàm `handleInternalPay`.
- **Đoạn mã then chốt**:
```go
// Trừ tiền có điều kiện số dư balance >= amount:
res, err := tx.Exec("UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1", req.Amount, accountID)
if err != nil || rowsAffected == 0 {
    tx.Rollback()
    sendError(w, http.StatusUnprocessableEntity, "INSUFFICIENT_BALANCE", "Số dư không đủ", nil)
    return
}
// Ghi nhận lịch sử giao dịch:
_, err = tx.Exec("INSERT INTO transactions (account_id, type, amount, balance_after, booking_id, idempotency_key) VALUES ($1, 'PAYMENT', $2, $3, $4, $5)",
    accountID, req.Amount, newBalance, req.BookingID, req.IdempotencyKey)
tx.Commit()
```
- **Test chứng minh**: `tests/integration/test_booking_saga.py` (Test S11: 5 vòng 2 luồng song tranh ví chỉ đủ cho 1 đơn).

### 10.5 (v) Cơ chế Idempotency Key (Advisory Lock & Bảng Giao Dịch)
- **Vấn đề**: Do mạng chập chờn, client retry gửi lại request thanh toán hoặc hoàn tiền. Nếu xử lý lại từ đầu sẽ khiến khách bị trừ tiền 2 lần hoặc hoàn tiền 2 lần.
- **Giải pháp**:
  1. `payment-service` sử dụng **PostgreSQL Transaction-level Advisory Lock** (`pg_advisory_xact_lock(hashtext(key))`) theo `idempotency_key` (ví dụ `pay-{bookingId}`, `refund-{bookingId}`). Khóa này tự giải phóng khi commit/rollback.
  2. Trước khi thực hiện trừ tiền, truy vấn bảng `transactions` xem khóa này đã tồn tại chưa (`SELECT ... WHERE idempotency_key = $1`). Nếu đã tồn tại, trả lại ngay kết quả cũ kèm cờ `"replayed": true`, không trừ tiền thêm lần nào nữa.
- **File & Hàm**: `services/payment-service/main.go`, hàm `handleInternalPay` và `handleInternalRefund`.
- **Đoạn mã then chốt**:
```go
// Khóa chống race condition giữa các request retry đồng thời:
_, err = tx.Exec("SELECT pg_advisory_xact_lock(hashtext($1))", req.IdempotencyKey)

// Kiểm tra xem transaction đã được xử lý trước đó chưa:
var existingTx Transaction
err = tx.QueryRow("SELECT id, amount, balance_after FROM transactions WHERE idempotency_key = $1", req.IdempotencyKey).Scan(...)
if err == nil {
    tx.Commit()
    sendJSON(w, http.StatusOK, PayResponse{TransactionID: existingTx.ID, BalanceAfter: existingTx.BalanceAfter, Replayed: true})
    return
}
```
- **Test chứng minh**: `test_booking_saga.py` (Test S9d verify 2 lần, Test S17c huỷ 2 lần, Test S18).

### 10.6 (vi) Bù trừ khi trừ tiền thất bại (Saga Compensation)
- **Vấn đề**: Tại thời điểm bấm xác nhận (`confirm`), khách có đủ số dư ví. Nhưng trước khi nhập OTP, khách mở tab khác rút hết tiền hoặc thanh toán đơn khác khiến số dư không còn đủ khi gọi `payment-service`.
- **Giải pháp**: Khi `PaymentClient.pay` trả về mã lỗi `422 INSUFFICIENT_BALANCE`, `booking-service` kích hoạt ngay bước bù trừ Saga: gọi `releaseBooking(bookingId, "FAILED", List.of("OTP_SENT"))` để đánh dấu đơn bị thất bại `FAILED` và lập tức nhả tồn kho phòng (`booked - 1`), đảm bảo không giữ phòng vô thời hạn.
- **File & Hàm**: `BookingHandler.java`, dòng 779-784.
- **Đoạn mã then chốt**:
```java
} else if (pay.status() == 422) {
    // Không đủ số dư: BÙ TRỪ — booking về FAILED và NHẢ PHÒNG ngay
    releaseBooking(bookingId, "FAILED", List.of("OTP_SENT"));
    throw new HttpException(422, "INSUFFICIENT_BALANCE", "Số dư không đủ để thanh toán", Map.of());
}
```
- **Test chứng minh**: `test_booking_saga.py` (Test S10: verify B hết tiền -> 422, B thành FAILED và tồn kho được nhả về 0).

### 10.7 (vii) Bảo vệ chống Job hết hạn khi đang trừ tiền và Đối soát trong HoldSweeper
- **Vấn đề (Race condition)**: Đúng lúc `booking-service` chuẩn bị gọi trừ tiền qua `payment-service` thì hết hạn 10 phút, luồng `HoldSweeper` chạy ngầm thấy quá hạn và đổi trạng thái sang `EXPIRED` rồi nhả phòng. Khách bị trừ tiền nhưng phòng bị người khác đặt mất.
- **Giải pháp**:
  1. Ngay khi mã OTP được xác thực đúng, `booking-service` gia hạn thêm ít nhất 2 phút: `UPDATE bookings SET hold_expires_at = GREATEST(hold_expires_at, now() + interval '2 minutes') WHERE status = 'OTP_SENT'`.
  2. Nếu cập nhật `status = 'CONFIRMED'` thất bại (bị sweeper đổi trước), service lập tức hoàn tiền ngay qua `PaymentClient.refund`.
  3. Trong `HoldSweeper`, trước khi quét huỷ một booking `OTP_SENT` quá hạn, sweeper luôn gọi sang `payment-service` (`GET /internal/payments/by-key?key=pay-{id}`). Nếu phát hiện tiền đã bị trừ thành công, sweeper sẽ **cứu** booking sang `CONFIRMED` thay vì huỷ nhầm.
- **File & Hàm**: `BookingHandler.java` (dòng 720, 757) và `HoldSweeper.java` (hàm `reconcileStuckOtpSent`).
- **Test chứng minh**: `test_booking_saga.py` (Test S13: tiền đã trừ kẹt OTP_SENT -> sweeper đối soát đưa về CONFIRMED).

### 10.8 (viii) Cơ chế OTP: Sinh ngẫu nhiên, HMAC-SHA256, Khóa sau 5 lần, Lua Script
- **Vấn đề**: Tấn công Brute-force vét cạn 1.000.000 khả năng của 6 chữ số OTP, hoặc tấn công Race Condition gửi nhiều request verify đồng thời để lách kiểm tra số lần thử.
- **Giải pháp**:
  1. Sinh mã bằng bộ sinh số ngẫu nhiên mật mã `secrets.randbelow(1000000)`.
  2. Lưu trong Redis không phải OTP thô mà là chuỗi băm `HMAC-SHA256(OTP, OTP_HMAC_KEY)`.
  3. Kiểm tra và tăng số lần thử hoàn toàn bằng **Lua Script nguyên tử trên Redis**: Lua script thực thi đơn luồng, đảm bảo 20 request verify song song thì chỉ đúng 1 request thành công, các request sau bị từ chối và sau 5 lần sai mã OTP bị vô hiệu hoá ngay (`429 OTP_LOCKED`).
- **File & Hàm**: `services/otp-service/main.py`, đoạn `VERIFY_LUA_SCRIPT`.
- **Đoạn mã then chốt**:
```lua
-- Lua script trên Redis trong otp-service:
local otp_key = KEYS[1]
if redis.call('EXISTS', otp_key) == 0 then return {0, "NOT_FOUND"} end
local current_hash = redis.call('HGET', otp_key, 'code_hash')
local attempts = tonumber(redis.call('HGET', otp_key, 'attempts') or "0")
if attempts >= 5 then return {-2, "LOCKED"} end
if current_hash == ARGV[1] then
    redis.call('DEL', otp_key) -- Dùng một lần duy nhất
    return {1, "OK"}
else
    local new_attempts = redis.call('HINCRBY', otp_key, 'attempts', 1)
    if new_attempts >= 5 then return {-2, "LOCKED"} end
    return {-1, tostring(5 - new_attempts)}
end
```
- **Test chứng minh**: `tests/integration/test_otp_service.py` (Test 2, 3, 5, 6 với 20 request verify song song đúng 1 thành công).

### 10.9 (ix) Trình phân tích cú pháp Json Thread-safe không dùng thư viện ngoài
- **Vấn đề**: Không được dùng thư viện ngoài (Jackson, Gson trong Java), nhưng parser tự viết nếu dùng biến toàn cục hoặc trạng thái chia sẻ (shared mutable state) sẽ gây sai lệch dữ liệu khi nhiều luồng HTTP xử lý đồng thời.
- **Giải pháp**: Lớp `Json.java` trong `booking-service` được thiết kế dưới dạng **Recursive Descent Parser hoàn toàn phi trạng thái (Stateless)**. Mỗi lời gọi parse khởi tạo đối tượng ngữ cảnh riêng với con trỏ vị trí cục bộ trên luồng hiện tại, đảm bảo an toàn luồng (thread-safe) tuyệt đối.
- **File & Hàm**: `services/booking-service/src/main/java/com/example/bookingservice/Json.java`.

---

## 11. Bảo mật

### 11.1 Tự cài đặt JWT (HMAC-SHA256)
- **Thuật toán**: Chuẩn `HS256` (HMAC sử dụng hàm băm SHA-256).
- **Nơi tạo token**: `services/auth-service/jwt.php` (hàm `jwt_sign`). Header `{"alg":"HS256","typ":"JWT"}` và payload được encode Base64Url, chữ ký sinh bằng `hash_hmac('sha256', "$header.$payload", $secret, true)`.
- **Nơi kiểm tra token**:
  - `services/api-gateway/main.go` (hàm `verifyJWT`): Kiểm tra format 3 phần, kiểm tra `alg == "HS256"`, tính toán lại HMAC bằng `crypto/hmac` và so sánh an toàn bằng `hmac.Equal` (chống Timing Attack), kiểm tra hạn sử dụng `exp > now()`.
  - Khóa bí mật tối thiểu 32 ký tự, nạp qua biến `JWT_SECRET`.
- **Test chứng minh**: `tests/integration/test_auth_service.py` (Test 6, 7), `tests/integration/test_api_gateway.py` (Test 6 exp quá khứ -> 401, Test 7 sửa 1 ký tự -> 401, Test 8 alg "none" -> 401).

### 11.2 Phân quyền hai lớp (Defense-in-Depth)
1. **Lớp 1 tại Gateway**: API Gateway giải mã token JWT, trích xuất `userId` và `role`, sau đó gán vào header chuyển tiếp `X-User-Id` và `X-User-Role`.
2. **Lớp 2 tại từng Service nội bộ**: Mỗi service không tin tưởng tuyệt đối Gateway mà đều kiểm tra lại header:
   - `Identity.java` trong `booking-service` kiểm tra `requireGuest()`, `requireRole()`.
   - `hotel-service` kiểm tra `require_role('PARTNER')` và kiểm tra quyền sở hữu khách sạn `hotel.owner_id == X-User-Id`. Nếu đối tác cố tình thao tác trên khách sạn người khác, trả về `403 FORBIDDEN`.

### 11.3 Xoá header giả mạo tại Gateway
Trước khi xử lý bất kỳ request nào từ client, API Gateway luôn chủ động xoá bỏ toàn bộ các header định danh nội bộ do client tự gửi lên:
```go
// Trong services/api-gateway/main.go:
req.Header.Del("X-User-Id")
req.Header.Del("X-User-Role")
req.Header.Del("X-Internal-Key")
```
Nếu client gửi token của `GUEST` nhưng cố tình đính kèm header `X-User-Role: ADMIN`, Gateway lập tức ghi đè bằng role thật trong token, ngăn chặn triệt để hành vi leo thang đặc quyền.
- **Test chứng minh**: `test_api_gateway.py` (Test 9: client giả mạo header bị 403).

### 11.4 Bảo vệ API nội bộ (`/internal/*`)
- Toàn bộ các route `/internal/*` chỉ phục vụ giao tiếp giữa các service phía sau mạng nội bộ Docker.
- Gateway có quy tắc chặn cứng: Mọi request từ ngoài vào có đường dẫn chứa `/internal/` hoặc bắt đầu bằng `/api/internal/` đều bị Gateway từ chối ngay lập tức với mã lỗi `404 NOT_FOUND` (để không làm lộ sự tồn tại của endpoint nội bộ).
- Các service nội bộ kiểm tra nghiêm ngặt `X-Internal-Key == os.getenv("INTERNAL_KEY")`.
- **Test chứng minh**: `test_api_gateway.py` (Test 10), `test_auth_service.py` (Test 16, 17).

### 11.5 Rate Limiting & Xác định IP Client
- Triển khai thuật toán **Token Bucket** trong bộ nhớ của API Gateway (`services/api-gateway/main.go`).
- **Giới hạn toàn cục**: Mặc định 600 request/phút theo IP client.
- **Giới hạn đăng nhập**: 20 request/phút theo IP client trên endpoint `/api/auth/login` để ngăn chặn brute-force mật khẩu. Vượt ngưỡng trả về `429 RATE_LIMITED`.
- **Xác định IP an toàn**: Đọc `X-Forwarded-For` (lấy IP đầu tiên), nếu không có thì đọc `RemoteAddr` (loại bỏ port).
- **Test chứng minh**: `test_api_gateway.py` (Test 14).

### 11.6 Các biện pháp an toàn khác
- **Băm mật khẩu**: Sử dụng `password_hash($password, PASSWORD_BCRYPT)` trong PHP `auth-service`.
- **Chống dò quét Username**: Khi đăng nhập sai username hay sai password, hệ thống đều trả về chung một thông báo lỗi: `"Tên đăng nhập hoặc mật khẩu không chính xác"` (`401 INVALID_CREDENTIALS`).
- **Giới hạn kích thước Body**: Gateway sử dụng `http.MaxBytesReader(w, req.Body, 1<<20)` giới hạn payload tối đa 1 MB. Nếu client gửi request body lớn hơn 1 MB, Gateway trả về `413 Request Entity Too Large` (`test_api_gateway.py` Test 13).
- **Không để lộ Stack Trace**: Toàn bộ lỗi không mong muốn (500) được bọc trong cấu trúc chuẩn `{"error": "Lỗi nội bộ", "code": "INTERNAL_ERROR", "details": {}}`.

---

## 12. Triển khai và vận hành

### 12.1 Cấu hình Docker Compose chính (`docker-compose.yml`)
Hệ thống gồm 10 container dịch vụ hoạt động trong mạng nội bộ `midtermproject_default`:
1. `postgres` (Image `postgres:16`, volume `postgres_data`, script init tại `./infra/postgres-init`).
2. `redis` (Image `redis:7`, in-memory cache).
3. `mailpit` (Image `axllent/mailpit:latest`, cổng host: `8025` UI, `1025` SMTP).
4. `auth-service` (Build `./services/auth-service`, cổng `8001`, phụ thuộc `postgres`).
5. `hotel-service` (Build `./services/hotel-service`, cổng `8002`, phụ thuộc `postgres`).
6. `booking-service` (Build `./services/booking-service`, cổng `8003`, phụ thuộc `postgres`).
7. `payment-service` (Build `./services/payment-service`, cổng `8004`, phụ thuộc `postgres`).
8. `otp-service` (Build `./services/otp-service`, cổng `8005`, phụ thuộc `redis`).
9. `api-gateway` (Build `./services/api-gateway`, cổng host: `8080`, phụ thuộc các backend service).
10. `web` (Build `./web`, cổng host: `3000`, phụ thuộc `api-gateway`).

*Healthcheck*: Tất cả các service đều được cấu hình healthcheck định kỳ (`pg_isready`, `redis-cli ping`, `wget /health`, `python urllib`). Container `web` và `api-gateway` chỉ khởi động khi các service phụ thuộc đạt trạng thái `healthy`.

### 12.2 Khởi chạy, Dừng và Xoá dữ liệu
- **Khởi chạy hệ thống sạch bằng MỘT lệnh**:
  ```bash
  docker compose up -d --build
  ```
- **Kiểm tra trạng thái các container**:
  ```bash
  docker compose ps
  ```
- **Xem log hệ thống**:
  ```bash
  docker compose logs -f [tên_service]
  ```
- **Dừng và xoá sạch toàn bộ dữ liệu database để chạy lại từ đầu**:
  ```bash
  docker compose down -v
  ```

---

## 13. Giao diện Web (Frontend)

### 13.1 Công nghệ và Cấu trúc thư mục `web/src/`
- **Công nghệ**: React 18, React Router v6, TailwindCSS v3, Vite v5. Build ra tĩnh và được phục vụ bởi Nginx Alpine.
- **Cấu trúc mã nguồn**:
  - `web/src/api.js`: Module giao tiếp API tập trung, tự động gắn token `Authorization: Bearer`, bắt lỗi mạng/503 để hiển thị giao diện thân thiện, tự động phát hiện mã `401` để chuyển hướng về `/login?expired=1`.
  - `web/src/auth.jsx`: Context lưu trữ JWT token trong `localStorage`, quản lý trạng thái đăng nhập và giải mã role người dùng.
  - `web/src/components/ErrorBoundary.jsx`: Bọc toàn bộ ứng dụng, bắt mọi runtime error của React, hiển thị nút "Tải lại trang" để chống màn hình trắng.
  - `web/src/components/ui.jsx`: Bộ thư viện component dùng chung thuần CSS: `Button`, `Input`, `Card`, `Badge`, `Modal`, `Alert`, `CountdownTimer`, `ErrorState` (thông báo lỗi thân thiện kèm nút Thử lại).
  - `web/src/pages/`: Danh sách các màn hình phân theo vai trò.

### 13.2 Danh sách màn hình theo vai trò
- **Dùng chung**: `LoginPage` (Đăng nhập, thông báo phiên hết hạn).
- **Khách hàng (Guest)**:
  - `SearchPage`: Tìm kiếm khách sạn theo thành phố, ngày nhận/trả, số khách; hiển thị danh sách thẻ khách sạn và giá từ thấp nhất.
  - `HotelDetailPage`: Danh sách loại phòng, hiển thị số phòng khả dụng (`available`), làm mờ và khoá nút đặt đối với phòng đã hết (`available = 0`).
  - `BookingPage`: Form đặt phòng, tích chọn "Đặt cho chính tôi" tự điền từ hồ sơ, kiểm tra số khách không vượt sức chứa, tóm tắt tổng tiền. Nút "Xác nhận đặt phòng" chỉ bật khi form hợp lệ.
  - `PaymentPage`: Đồng hồ đếm ngược 10 phút giữ chỗ, nút gửi OTP, hiển thị email đã che, đồng hồ đếm ngược 5 phút OTP, ô nhập 6 số, màn hình kết quả đặt phòng thành công.
  - `MyBookingsPage`: Danh sách lịch sử đặt phòng, huy hiệu màu theo trạng thái (`CONFIRMED`, `HOLD`, `CANCELLED`...), nút Huỷ phòng kèm hộp thoại nêu rõ mức hoàn tiền (100% hoặc 50%).
  - `WalletPage`: Xem số dư ví, nạp tiền (10.000 đến 100.000.000 VND), xem lịch sử giao dịch phân trang.
- **Đối tác (Partner)**:
  - `PartnerHotelsPage`: Danh sách khách sạn sở hữu, hiển thị lý do từ chối nếu bị `REJECTED`, form đăng ký khách sạn mới và form chỉnh sửa.
  - `PartnerRoomTypesPage`: Quản lý thêm/sửa loại phòng cho khách sạn.
  - `PartnerBookingsPage`: Xem danh sách khách đặt phòng tại khách sạn của mình.
- **Quản trị viên (Admin)**:
  - `AdminHotelsPage`: Duyệt khách sạn `PENDING -> APPROVED`, Từ chối kèm hộp thoại nhập bắt buộc `rejectReason`, Khoá/Mở khoá khách sạn.
  - `AdminPartnersPage`: Form tạo tài khoản partner mới, bắt lỗi trùng username/email theo từng ô nhập.
  - `AdminBookingsPage`: Tra cứu mọi booking trong hệ thống, lọc theo trạng thái và mã khách sạn.

---

## 14. Kiểm thử

### 14.1 Bảng tổng hợp các bộ kiểm thử và lệnh chạy

| STT | File kiểm thử (`tests/integration/`) | Đối tượng kiểm thử | Số ca test | Cách chạy |
| :---: | :--- | :--- | :---: | :--- |
| 1 | `test_auth_service.py` | Xác thực đăng nhập, JWT HMAC-SHA256, tạo Partner | 19 | `python tests/integration/test_auth_service.py` |
| 2 | `test_hotel_service.py` | Khách sạn, loại phòng, duyệt/từ chối, concurrency PATCH | 64 | `python tests/integration/test_hotel_service.py` |
| 3 | `test_otp_service.py` | Sinh/xác thực OTP Redis, Mailpit, concurrency verify Lua | 8 | `python tests/integration/test_otp_service.py` |
| 4 | `test_booking_service.py` | Tạo booking HOLD, xem chi tiết, danh sách booking | 17 | `python tests/integration/test_booking_service.py` |
| 5 | `test_booking_availability.py` | Tồn kho phòng theo đêm, kiểm tra nội bộ availability | 11 | `python tests/integration/test_booking_availability.py` |
| 6 | `test_booking_roles.py` | Phân quyền truy cập booking Partner và Admin | 12 | `python tests/integration/test_booking_roles.py` |
| 7 | `test_booking_saga.py` | Toàn bộ chu trình Saga S1-S3, bù trừ, HoldSweeper | 49 | `python tests/integration/test_booking_saga.py` |
| 8 | `test_api_gateway.py` | Routing, Rate Limit, Header sanitization, chặn /internal/ | 29 | `python tests/integration/test_api_gateway.py` |
| 9 | `test_web_flow.py` | Toàn bộ luồng thao tác Web qua Nginx cổng 3000 | 43 | `python tests/integration/test_web_flow.py` |
| 10 | `test_e2e_flow.py` | Kịch bản E2E toàn diện xuyên suốt Partner -> Admin -> Guest | 19 | `python tests/integration/test_e2e_flow.py` |

### 14.2 Bản đồ đối chiếu "Yêu cầu đề bài $\rightarrow$ Test chứng minh"

| Yêu cầu kỹ thuật cốt lõi | Bộ kiểm thử & Ca test cụ thể chứng minh |
| :--- | :--- |
| **Bảo mật JWT tự làm & Gateway** | `test_api_gateway.py` (Test 5-8), `test_auth_service.py` (Test 6, 7) |
| **Chống bán quá phòng & Concurrency tồn kho**| `test_booking_availability.py` (Test 7, 8, 11), `test_booking_service.py` (Test 2) |
| **Saga Concurrency ví & Bù trừ thất bại** | `test_booking_saga.py` (Test S10d nhả phòng khi FAILED, Test S11 song tranh ví 5 vòng) |
| **Xác thực OTP & Concurrency Redis Lua** | `test_otp_service.py` (Test 6 với 20 request verify song song), `test_booking_saga.py` (Test S8, S12) |
| **Idempotency thanh toán & Hoàn tiền** | `test_booking_saga.py` (Test S9d trừ tiền 1 lần, Test S17, S18 với 10 request huỷ song song) |
| **Tự động quét hết hạn (HoldSweeper)** | `test_booking_saga.py` (Test S5c nhả phòng khi EXPIRED, Test S13 đối soát booking kẹt) |
| **Phân quyền dữ liệu giữa các đối tác** | `test_booking_roles.py` (Test T4, T6), `test_hotel_service.py` (Test 12, 15, 24.6) |
| **Hành trình người dùng E2E qua Web** | `test_web_flow.py` (43 ca test), `test_e2e_flow.py` (19 ca test qua cổng 3000) |

### 14.3 Kết quả thực tế khi chạy `run_all_tests.py` trên môi trường Docker sạch

*(Số liệu thực nghiệm vừa chạy thực tế trên hệ thống)*:
```text
================================================================================
                    BẢNG TỔNG HỢP KẾT QUẢ KIỂM THỬ
================================================================================
STT  | Tên bộ kiểm thử                  | Đường dẫn file                             | Kết quả  | Thời gian
---------------------------------------------------------------------------------------------------------
1    | Auth Service                     | tests/integration/test_auth_service.py     | PASS     | 1.26s   
2    | Hotel Service                    | tests/integration/test_hotel_service.py    | PASS     | 14.07s  
3    | OTP Service                      | tests/integration/test_otp_service.py      | PASS     | 1.91s   
4    | Booking Service                  | tests/integration/test_booking_service.py  | PASS     | 2.31s   
5    | Booking Availability             | tests/integration/test_booking_availability.py | PASS     | 0.89s   
6    | Booking Roles                    | tests/integration/test_booking_roles.py    | PASS     | 1.22s   
7    | Booking Saga                     | tests/integration/test_booking_saga.py     | PASS     | 41.23s  
8    | API Gateway                      | tests/integration/test_api_gateway.py      | PASS     | 17.75s  
9    | Web Flow (Guest/Partner/Admin)   | tests/integration/test_web_flow.py         | PASS     | 2.49s   
10   | E2E Full Journey                 | tests/integration/test_e2e_flow.py         | PASS     | 1.24s   
---------------------------------------------------------------------------------------------------------
TỔNG KẾT: 10/10 bộ kiểm thử đạt (PASS 100%) - 271/271 ca kiểm thử thành công.
Tổng thời gian thực thi: 110.61s
================================================================================
```

---

## 15. Đối chiếu yêu cầu đề bài

Bảng đối chiếu chi tiết 8 tiêu chí chấm điểm lớn theo yêu cầu của đồ án:

| Tiêu chí lớn | Hạng mục chi tiết | Bằng chứng trong mã nguồn dự án | Bằng chứng kiểm thử tự động | Đánh giá |
| :--- | :--- | :--- | :--- | :---: |
| **1. Phân tích & Thiết kế** | Sơ đồ Use Case, ERD từng service, Sơ đồ tuần tự Saga, Trạng thái | `docs/SYSTEM_OVERVIEW.md` (Mục 5, 6, 7, 9) | Kiểm chứng qua các kịch bản test luồng | **ĐẠT 100%** |
| **2. Kiến trúc Microservices** | 6 Service độc lập, đa ngôn ngữ (Go, PHP, Python, Java), không framework backend | `services/` (Go net/http, PHP CLI, Python http.server, Java HttpServer) | Toàn bộ Dockerfiles và các bài test service độc lập | **ĐẠT 100%** |
| **3. Chuẩn REST API** | Khớp từng trường, từng mã lỗi HTTP theo `docs/api-contract.md` | Code route từng service, `HttpException.java` | `test_api_gateway.py`, `test_web_flow.py` | **ĐẠT 100%** |
| **4. Cơ sở dữ liệu** | Database per Service, SQL tham số hoá (Prepared Statements), Schema DDL chuẩn | `services/*/db/schema.sql`, `01-init-databases.sh` | Kiểm tra độc lập dữ liệu qua psql | **ĐẠT 100%** |
| **5. Chức năng & Workflow**| Luồng đặt phòng đầy đủ (Hold 10m, OTP 5m, Mailpit, Ví, Huỷ theo mốc 14:00/48h) | `BookingHandler.java`, `main.py`, `router.php` | `test_web_flow.py`, `test_e2e_flow.py` | **ĐẠT 100%** |
| **6. Transaction & Concurrency** | Chống bán quá phòng, Atomic nhiều đêm, Idempotency, Concurrency ví, Redis Lua OTP | `BookingHandler.java` (releaseBooking), `payment-service` (advisory lock), `otp-service` (Lua) | `test_booking_saga.py`, `test_otp_service.py` | **ĐẠT 100%** |
| **7. Giao diện Web** | React + Vite + Tailwind, Responsive, Error Boundary, đồng hồ đếm ngược, xử lý 401 | `web/src/` (Components, Pages, App.jsx, api.js) | Chạy kiểm thử thành công qua Nginx cổng 3000 | **ĐẠT 100%** |
| **8. Triển khai & Demo** | Docker compose 1 lệnh chạy sạch, README chi tiết, không hardcode secret | `docker-compose.yml`, `README.md`, `run_all_tests.py` | `docker compose -f docker-compose.yml up -d --build` | **ĐẠT 100%** |

---

## 16. Giới hạn đã biết và khác biệt giữa thiết kế và hiện thực

Dưới đây là danh sách chi tiết các điểm khác biệt giữa tài liệu thiết kế ban đầu (`PROJECT_CONTEXT.md`, `api-contract.md`) và mã nguồn thực tế:

1. **Khởi tạo hàng tồn kho phòng (`room_inventory`)**:
   - *Thiết kế ban đầu*: Đề xuất sinh sẵn hàng tồn kho 30 ngày cho các phòng.
   - *Thực tế mã nguồn*: Tồn kho được sinh theo cơ chế **On-demand (Lazy initialization)** khi có đơn đặt phòng đầu tiên (`INSERT INTO room_inventory ... ON CONFLICT DO NOTHING`). Do đó, nếu Partner cập nhật `totalRooms` của loại phòng, thay đổi này chỉ áp dụng cho các ngày tương lai chưa phát sinh giao dịch đặt phòng; những ngày đã có bản ghi trong `room_inventory` vẫn giữ nguyên giá trị `total` ban đầu.
2. **Cơ chế Idempotency trong `payment-service`**:
   - *Thiết kế ban đầu*: Đề xuất chung về việc lưu key xử lý giao dịch.
   - *Thực tế mã nguồn*: `payment-service` kết hợp cả **PostgreSQL Advisory Lock** (`pg_advisory_xact_lock(hashtext(key))`) và ràng buộc duy nhất trên cột `idempotency_key` của bảng `transactions`. Nhờ vậy, ngay cả khi 2 request gửi đồng thời cùng 1 mili-giây, request thứ hai cũng bị chặn chờ và trả về kết quả cũ với `"replayed": true`.
3. **Mã băm mật khẩu tài khoản Seed**:
   - *Thực tế mã nguồn*: Dữ liệu seed trong `auth-service` sử dụng mật khẩu đơn giản `123456` với hash bcrypt tĩnh để thuận tiện cho việc chạy test tự động và chấm bài demo; môi trường thực tế cần áp dụng chính sách mật khẩu phức tạp.
4. **Cơ chế Refresh Token**:
   - *Thực tế mã nguồn*: Hệ thống hiện tại chỉ sử dụng một Access Token JWT có hạn sử dụng 24 giờ (`86400s`), chưa cài đặt cặp đôi Access Token / Refresh Token và cơ chế Blacklist token khi logout.
5. **Cấu hình Mailpit trong Docker Compose chính**:
   - *Thực tế mã nguồn*: Đã chuyển toàn bộ container `mailpit` từ `docker-compose.override.yml` vào trực tiếp `docker-compose.yml` để đảm bảo hệ thống có thể khởi chạy và test hoàn chỉnh bằng một lệnh duy nhất.

---

## 17. Hướng dẫn demo

### 17.1 Kịch bản Khách hàng (Guest Walkthrough)
1. Truy cập [http://localhost:3000](http://localhost:3000), đăng nhập tài khoản `guest1` / `123456`.
2. Chọn ngày nhận phòng (sau hôm nay 5 ngày), ngày trả phòng (sau ngày nhận 2 ngày), chọn thành phố "Đà Nẵng", 2 khách. Bấm "Tìm kiếm".
3. Chọn khách sạn "Khách sạn Biển Đông Đà Nẵng", chọn loại phòng "Standard Double", bấm "Đặt phòng ngay".
4. Tích chọn "Đặt cho chính tôi" (form tự động điền họ tên, số điện thoại). Bấm "Xác nhận đặt phòng".
5. Giao diện xuất hiện đồng hồ đếm ngược 10 phút. Bấm "Gửi mã OTP".
6. Mở tab mới [http://localhost:8025](http://localhost:8025) (Mailpit), mở email mới nhất gửi tới `guest1@example.com` lấy mã OTP 6 số.
7. Nhập mã OTP vào web và bấm "Xác nhận thanh toán".
8. Màn hình báo thành công kèm mã đơn và số dư còn lại.
9. Vào mục "Lịch sử đặt phòng", bấm "Huỷ" đơn vừa đặt, xác nhận hoàn tiền 100%. Kiểm tra số dư ví trong mục "Ví & Giao dịch".

### 17.2 Kịch bản Đối tác & Quản trị viên (Partner & Admin Walkthrough)
1. Đăng nhập `partner1` / `123456`. Vào "Khách sạn của tôi", bấm "Đăng ký khách sạn mới". Điền thông tin và bấm Lưu. Khách sạn tạo mới có huy hiệu vàng `PENDING`.
2. Đăng xuất, đăng nhập `admin` / `123456`. Vào "Quản lý khách sạn", lọc `PENDING`. Bấm "Duyệt" (huy hiệu chuyển sang xanh `APPROVED`).
3. Đăng nhập `guest1`, tìm kiếm khách sạn sẽ thấy khách sạn vừa được duyệt xuất hiện.
4. Thử nghiệm Từ chối: Admin bấm "Từ chối" một khách sạn khác, bắt buộc nhập lý do "Chưa nộp giấy phép kinh doanh". Partner đăng nhập sẽ thấy huy hiệu đỏ `REJECTED` kèm đúng lý do này; khi bấm Sửa và Lưu, khách sạn tự động quay về `PENDING`.

### 17.3 Kịch bản chứng minh Concurrency & Tính toàn vẹn
1. Chạy bài test Concurrency phòng và Saga:
   ```bash
   python tests/integration/test_booking_saga.py
   ```
   - **Kỳ vọng**: Quan sát thấy test S11 (2 luồng verify song tranh ví) và test S18 (10 request huỷ song song cùng lúc): đúng 1 request thành công, các request kia trả mã lỗi phù hợp, số dư ví và tồn kho phòng được bảo toàn chính xác.
2. Chạy bài test Concurrency OTP:
   ```bash
   python tests/integration/test_otp_service.py
   ```
   - **Kỳ vọng**: Test 6 với 20 request verify song song cùng lúc: chỉ đúng duy nhất 1 request thành công, 19 request bị từ chối với `410 OTP_EXPIRED`.

---

## 18. Phụ lục

### 18.1 Từ điển thuật ngữ (Glossary)
- **Saga Orchestrator**: Kiến trúc quản lý giao dịch phân tán, trong đó một service trung tâm (`booking-service`) chịu trách nhiệm gửi lệnh đến các service khác và kích hoạt các bước bù trừ nếu có bước bị thất bại.
- **Idempotency (Tính bất biến)**: Tính chất của một thao tác mà dù có thực hiện một lần hay nhiều lần với cùng một tham số thì kết quả cuối cùng vẫn không thay đổi (tiền chỉ trừ/hoàn đúng 1 lần).
- **Advisory Lock**: Cơ chế khóa mức ứng dụng được cung cấp bởi PostgreSQL (`pg_advisory_xact_lock`), sử dụng không gian khóa số nguyên để đồng bộ luồng giữa các transaction phân tán.
- **HMAC-SHA256**: Thuật toán tạo mã xác thực thông điệp dựa trên hàm băm SHA-256 kết hợp với một khóa bí mật chung.
- **Lua Scripting in Redis**: Kỹ thuật đóng gói nhiều lệnh Redis vào một script Lua để máy chủ Redis thực thi tuần tự và hoàn toàn nguyên tử (atomic), không bị ngắt quãng bởi các client khác.

### 18.2 Danh sách câu hỏi bảo vệ đồ án thường gặp

**Q1: Vì sao hệ thống không dùng Spring Boot hay FastAPI mà lại tự viết HTTP Server?**
- *Trả lời*: Dự án tuân thủ nghiêm ngặt yêu cầu cốt lõi về kiến trúc hướng dịch vụ nguyên bản: hiểu sâu cơ chế tầng mạng HTTP, luồng xử lý socket, tự hiện thực Router và Transaction mà không phụ thuộc vào "phép thuật" của framework. Tham khảo `services/api-gateway/main.go` và `services/booking-service/.../Server.java`.

**Q2: Làm sao hệ thống đảm bảo 2 khách đặt phòng cùng lúc cho phòng cuối cùng không bị Overbooking?**
- *Trả lời*: Sử dụng câu lệnh SQL cập nhật có điều kiện nguyên tử `UPDATE room_inventory SET booked = booked + 1 WHERE ... AND booked < total`. Nếu đã hết phòng, số dòng bị ảnh hưởng là 0, transaction bị rollback ngay lập tức và trả về mã lỗi `409 ROOM_UNAVAILABLE`. Đồng thời các đêm được khóa theo thứ tự ngày tăng dần (`stay_date ASC`) để tránh Deadlock. Tham khảo `BookingHandler.java` (hàm `handleCreateBooking`).

**Q3: Nếu khách nhận được OTP rồi nhưng không nhập mà bỏ đi thì sao?**
- *Trả lời*: Đơn giữ chỗ có thời hạn 10 phút (`hold_expires_at`). Luồng nền `HoldSweeper` trong `booking-service` định kỳ quét mỗi 5-10 giây để chuyển các đơn quá hạn sang `EXPIRED` và tự động nhả tồn kho phòng (`booked - 1`) thông qua hàm `releaseBooking`. Tham khảo `HoldSweeper.java`.

**Q4: Khi nào khách được hoàn tiền 100% và khi nào bị trừ 50% khi huỷ phòng?**
- *Trả lời*: Hệ thống căn cứ theo mốc 14:00 (giờ Việt Nam, `Asia/Ho_Chi_Minh`) của ngày nhận phòng (`checkIn`). Nếu thời điểm huỷ còn cách mốc này $\ge 48$ giờ thì hoàn 100%; nếu $< 48$ giờ thì hoàn 50% (làm tròn xuống). Nếu đã qua mốc 14:00 của ngày nhận phòng thì từ chối huỷ (`422 CANCEL_NOT_ALLOWED`). Tham khảo `BookingHandler.java` (hàm `handleCancelBooking`).

**Q5: Tại sao API Gateway phải xoá các header `X-User-Id` và `X-Internal-Key`?**
- *Trả lời*: Để chống giả mạo danh tính (Header Spoofing). Khách hàng bên ngoài có thể tự đính kèm các header này trong request. Gateway luôn xoá trắng trước khi xác thực JWT và chỉ gán lại giá trị trích xuất từ chữ ký số tin cậy của token. Tham khảo `services/api-gateway/main.go`.

