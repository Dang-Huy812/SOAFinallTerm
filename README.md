# Hệ Thống Đặt Phòng Khách Sạn Microservices (Hotel Booking Microservices)

Dự án xây dựng hệ thống đặt phòng khách sạn theo kiến trúc **Microservices (đa ngôn ngữ)**, vận hành hoàn toàn độc lập thông qua Docker Compose, tuân thủ nguyên tắc không sử dụng bất kỳ Web Framework backend nào (chỉ sử dụng thư viện chuẩn của từng ngôn ngữ kết hợp driver DB / client Redis).

---

## 1. Sơ đồ kiến trúc hệ thống

```text
                                [ Client / Trình duyệt ]
                                           │
                        ┌──────────────────┴──────────────────┐
                        ▼                                     ▼
                [ Web UI (React/Vite) ]               [ Mailpit (Email OTP) ]
                   Port 3000 (Nginx)                     Port 8025 / 1025
                        │
                        │ /api/* (Reverse Proxy)
                        ▼
             [ API Gateway (Go - net/http) ]  Port 8080
                        │
      ┌─────────────────┼──────────────────┬─────────────────┐
      ▼                 ▼                  ▼                 ▼
[ auth-service ] [ hotel-service ] [ booking-service ] [ payment-service ]
   PHP (Built-in)   Python (http.server)  Java (HttpServer)      Go (net/http)
      │                 │                  │                 │
      ▼                 ▼                  │                 ▼
 [ auth_db ]       [ hotel_db ]            │           [ payment_db ]
                                           │
                                  ┌────────┴────────┐
                                  ▼                 ▼
                           [ booking_db ]    [ otp-service ]
                                              Python (http.server)
                                                    │
                                             ┌──────┴──────┐
                                             ▼             ▼
                                          [ Redis ]    [ Mailpit / SMTP ]
```

### Nguyên tắc kiến trúc cốt lõi:
- **No Backend Framework**: Mọi service backend sử dụng thư viện chuẩn (`net/http` trong Go, `http.server` trong Python, `com.sun.net.httpserver` trong Java, `php -S` CLI Server trong PHP).
- **Database per Service**: Mỗi service có cơ sở dữ liệu và người dùng riêng trong PostgreSQL, tuyệt đối không truy cập chéo database của nhau.
- **Saga Orchestrator**: `booking-service` đóng vai trò Saga Orchestrator điều phối luồng đặt phòng: Giữ chỗ (`HOLD`) $\rightarrow$ Xác nhận & gửi OTP (`OTP_SENT`) $\rightarrow$ Khách xác thực OTP, trừ tiền idempotent & lưu trạng thái (`CONFIRMED`) $\rightarrow$ Xử lý huỷ phòng có hoàn tiền theo chính sách 48h/14:00 (`CANCELLED`).
- **Giao diện Web**: Xây dựng bằng React 18, Vite, TailwindCSS (Client-side Rendering thuần, không dùng framework SSR).

---

## 2. Yêu cầu cài đặt
- **Docker Desktop** (hỗ trợ Docker Compose v2 trở lên).
- **Python 3.10+** (để chạy các script kiểm thử tích hợp tự động).

---

## 3. Cấu hình biến môi trường (`.env`)

Sao chép file mẫu `.env.example` thành `.env`:
```bash
cp .env.example .env
```

### Chi tiết các biến môi trường và ý nghĩa:

| Nhóm | Biến môi trường | Ý nghĩa & Giá trị mẫu |
| :--- | :--- | :--- |
| **Bảo mật & Token** | `JWT_SECRET` | Khóa bí mật ký JWT bằng thuật toán HMAC-SHA256 (tối thiểu 32 ký tự). |
| | `INTERNAL_KEY` | Khóa xác thực các cuộc gọi REST API nội bộ giữa các microservice (`X-Internal-Key`). |
| | `OTP_HMAC_KEY` | Khóa bí mật băm HMAC-SHA256 mã OTP trước khi lưu trữ trong Redis. |
| **PostgreSQL Database** | `POSTGRES_ADMIN_USER` | Tên tài khoản quản trị PostgreSQL (mặc định: `postgres`). |
| | `POSTGRES_ADMIN_PASSWORD`| Mật khẩu quản trị PostgreSQL. |
| | `AUTH_DB_NAME` / `AUTH_DB_USER` / `AUTH_DB_PASSWORD` | Database, user và mật khẩu cho `auth-service`. |
| | `HOTEL_DB_NAME` / `HOTEL_DB_USER` / `HOTEL_DB_PASSWORD` | Database, user và mật khẩu cho `hotel-service`. |
| | `BOOKING_DB_NAME` / `BOOKING_DB_USER` / `BOOKING_DB_PASSWORD` | Database, user và mật khẩu cho `booking-service`. |
| | `PAYMENT_DB_NAME` / `PAYMENT_DB_USER` / `PAYMENT_DB_PASSWORD` | Database, user và mật khẩu cho `payment-service`. |
| **Cấu hình Email (SMTP)**| `SMTP_HOST` | Host SMTP (`mailpit` khi chạy Docker, hoặc `smtp.gmail.com`). |
| | `SMTP_PORT` | Cổng SMTP (`1025` cho Mailpit, `587` cho Gmail STARTTLS). |
| | `SMTP_SECURITY` | Chế độ bảo mật: `none` (Mailpit), `starttls` (Gmail/Port 587), `ssl` (Port 465). |
| | `SMTP_USER` | Tên đăng nhập SMTP / Tài khoản email. |
| | `SMTP_PASSWORD` | Mật khẩu SMTP (hoặc Mật khẩu ứng dụng - Gmail App Password). |
| | `SMTP_FROM` | Địa chỉ email người gửi (ví dụ: `noreply@hotelbooking.local`). |
| **Saga & Timeout** | `HOLD_SWEEP_SECONDS` | Chu kỳ quét giải phóng phòng hết hạn của HoldSweeper (mặc định: 5s hoặc 10s). |

### Hướng dẫn kiểm thử Email:
1. **Dùng Mailpit (Mặc định - Khuyên dùng cho Demo & Test)**:
   - Hệ sinh thái Docker Compose đã tích hợp sẵn container `mailpit`.
   - Cấu hình trong `.env`:
     ```env
     SMTP_HOST=mailpit
     SMTP_PORT=1025
     SMTP_SECURITY=none
     SMTP_USER=
     SMTP_PASSWORD=
     SMTP_FROM=noreply@hotelbooking.local
     ```
   - Xem toàn bộ email OTP và xác nhận tại giao diện trực quan: **http://localhost:8025**.
2. **Dùng Gmail SMTP thật**:
   - Truy cập tài khoản Google $\rightarrow$ Bảo mật $\rightarrow$ Bật Xác minh 2 bước $\rightarrow$ Tạo **Mật khẩu ứng dụng (App Password)** cho ứng dụng Thư.
   - Cấu hình trong `.env`:
     ```env
     SMTP_HOST=smtp.gmail.com
     SMTP_PORT=587
     SMTP_SECURITY=starttls
     SMTP_USER=your_email@gmail.com
     SMTP_PASSWORD=your_16_digit_app_password
     SMTP_FROM=your_email@gmail.com
     ```

---

## 4. Khởi chạy hệ thống

### Khởi chạy bằng MỘT lệnh duy nhất:
```bash
docker compose up -d --build
```
> *Lưu ý*: Mọi dịch vụ cần thiết cho toàn bộ người dùng, quản trị viên, gateway, database, cache và mailpit đều được cấu hình hoàn chỉnh ngay trong file chính `docker-compose.yml`. File `docker-compose.override.yml` chỉ dùng để mở thêm các cổng nội bộ phục vụ debug đơn lẻ.

### Địa chỉ truy cập các dịch vụ:
- **Giao diện Web Khách sạn**: [http://localhost:3000](http://localhost:3000)
- **API Gateway**: [http://localhost:8080](http://localhost:8080) (và `/health`)
- **Mailpit Web UI (Hộp thư thử nghiệm)**: [http://localhost:8025](http://localhost:8025)

---

## 5. Danh sách tài khoản mẫu (Seed Data)

*Tất cả tài khoản đều có mật khẩu mặc định là:* `123456`

| Username | Role (Vai trò) | Họ tên | Email | Số dư ví ban đầu | Mục đích sử dụng |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `admin` | **ADMIN** | Quản Trị Viên | `admin@example.com` | - | Duyệt/từ chối khách sạn, tạo partner, xem toàn bộ booking. |
| `partner1` | **PARTNER** | Đối Tác Khách Sạn 1 | `partner1@example.com` | - | Đăng ký KS, quản lý loại phòng, xem booking của KS mình. |
| `partner2` | **PARTNER** | Đối Tác Khách Sạn 2 | `partner2@example.com` | - | Kiểm thử phân quyền độc lập giữa các đối tác. |
| `guest1` | **GUEST** | Nguyễn Văn Khách | `guest1@example.com` | 2.000.000 đ | Đặt phòng, nhận OTP, thanh toán và huỷ phòng. |
| `guest2` | **GUEST** | Trần Thị Khách | `guest2@example.com` | 2.000.000 đ | Kiểm thử phân quyền dữ liệu cá nhân giữa các khách hàng. |
| `guest3` | **GUEST** | Lê Văn Khách | `guest3@example.com` | 0 đ | Kiểm thử luồng thiếu số dư ví (`INSUFFICIENT_BALANCE`). |

---

## 6. Hướng dẫn chạy kiểm thử tự động

Dự án cung cấp script tổng hợp chạy kiểm chứng tự động toàn bộ 10 bộ test:

```bash
python run_all_tests.py
```

### Chạy từng bộ kiểm thử riêng biệt:
```bash
# 1. Kiểm thử xác thực & token JWT (auth-service)
python tests/integration/test_auth_service.py

# 2. Kiểm thử khách sạn & duyệt phòng (hotel-service)
python tests/integration/test_hotel_service.py

# 3. Kiểm thử OTP, Redis và Mailpit (otp-service)
python tests/integration/test_otp_service.py

# 4. Kiểm thử tạo và danh sách booking (booking-service)
python tests/integration/test_booking_service.py

# 5. Kiểm thử tính khả dụng tồn kho theo đêm (booking availability)
python tests/integration/test_booking_availability.py

# 6. Kiểm thử phân quyền đối tác và admin đối với booking
python tests/integration/test_booking_roles.py

# 7. Kiểm thử Saga Concurrency, bù trừ, timeout, hoàn tiền (booking-service)
python tests/integration/test_booking_saga.py

# 8. Kiểm thử định tuyến, bảo mật JWT và Rate Limit (api-gateway)
python tests/integration/test_api_gateway.py

# 9. Kiểm thử mô phỏng luồng thao tác của Web UI qua Nginx cổng 3000
python tests/integration/test_web_flow.py

# 10. Kiểm thử toàn bộ chu trình End-to-End từ Partner -> Admin -> Guest -> Huỷ
python tests/integration/test_e2e_flow.py
```

---

## 7. Cấu trúc thư mục dự án

```text
├── docs/                      # Tài liệu đặc tả API contract
│   └── api-contract.md
├── infra/                     # Cấu hình khởi tạo cơ sở dữ liệu
│   └── postgres-init/         # Script SQL tạo DB, bảng và dữ liệu seed
├── services/                  # Mã nguồn 6 Backend Microservices
│   ├── api-gateway/           # Go (net/http): Xác thực JWT, Rate Limit, Reverse Proxy
│   ├── auth-service/          # PHP (CLI server): Đăng nhập, Profile, Admin tạo Partner
│   ├── hotel-service/         # Python (http.server): Quản lý khách sạn, loại phòng
│   ├── booking-service/       # Java (HttpServer): Saga Orchestrator, giữ chỗ, hoàn tiền
│   ├── payment-service/       # Go (net/http): Quản lý ví, nạp tiền, trừ tiền idempotent
│   └── otp-service/           # Python (http.server): Sinh và xác thực OTP (Redis Lua script)
├── tests/                     # Các bộ kiểm thử tự động
│   └── integration/
│       ├── test_api_gateway.py
│       ├── test_auth_service.py
│       ├── test_booking_availability.py
│       ├── test_booking_roles.py
│       ├── test_booking_saga.py
│       ├── test_booking_service.py
│       ├── test_e2e_flow.py
│       ├── test_hotel_service.py
│       ├── test_otp_service.py
│       └── test_web_flow.py
├── web/                       # Giao diện người dùng Web (Frontend)
│   ├── src/                   # React 18 + TailwindCSS
│   ├── nginx.conf             # Nginx phục vụ tĩnh & proxy /api/ về Gateway
│   └── Dockerfile
├── docker-compose.yml         # File Docker Compose chính thức hoàn chỉnh
├── docker-compose.override.yml# File override chỉ mở cổng nội bộ khi debug
├── run_all_tests.py           # Script tổng hợp chạy 10 bộ test tự động
└── README.md                  # Hướng dẫn triển khai và vận hành hệ thống
```

---

## 8. Kịch bản Demo từng bước (Live Walkthrough)

### Kịch bản 1: Luồng Khách Hàng (Guest Flow)
1. **Đăng nhập**: Mở [http://localhost:3000](http://localhost:3000), đăng nhập tài khoản `guest1` / `123456`.
2. **Tìm khách sạn**: Chọn ngày nhận phòng (sau hôm nay) và ngày trả phòng (sau ngày nhận, cách dưới 30 đêm), chọn thành phố "Đà Nẵng", số khách = 2. Bấm "Tìm kiếm".
3. **Chi tiết & Loại phòng**: Bấm vào khách sạn "Khách sạn Biển Đông Đà Nẵng". Bảng loại phòng hiển thị số phòng trống (`available`).
4. **Đặt phòng**: Bấm "Đặt phòng ngay", tích chọn "Đặt cho chính tôi" (form tự động điền họ tên và SĐT từ hồ sơ). Kiểm tra tóm tắt tổng tiền. Bấm "Xác nhận đặt phòng".
5. **Thanh toán & OTP**:
   - Giao diện hiển thị đồng hồ đếm ngược thời gian giữ chỗ 10 phút.
   - Bấm nút "Gửi mã OTP". Hệ thống hiển thị email đã che (ví dụ: `g***1@example.com`) và đồng hồ 5 phút hiệu lực của OTP.
   - Mở tab mới [http://localhost:8025](http://localhost:8025) (Mailpit), mở email mới nhất để lấy mã OTP gồm 6 chữ số.
   - Nhập OTP vào giao diện web. Bấm "Xác nhận thanh toán".
   - Thành công: Hiển thị màn hình xác nhận với mã đặt phòng, tổng tiền đã thanh toán và số dư ví còn lại.
6. **Huỷ phòng & Hoàn tiền**:
   - Truy cập mục "Lịch sử đặt phòng".
   - Bấm nút "Huỷ" tại booking vừa đặt. Hộp thoại xác nhận nêu rõ mức hoàn tiền (100% nếu trước ngày nhận phòng $\ge$ 48 giờ).
   - Xác nhận huỷ: Booking chuyển sang huy hiệu màu xám `CANCELLED`, tiền lập tức được hoàn vào Ví.
7. **Ví tài khoản**: Truy cập "Ví & Giao dịch" để xem số dư đã được hoàn lại và lịch sử giao dịch tương ứng.

### Kịch bản 2: Luồng Đối tác & Quản trị viên (Partner & Admin Flow)
1. **Partner tạo khách sạn**: Đăng nhập `partner1` / `123456`. Vào mục "Khách sạn của tôi", bấm "Đăng ký khách sạn mới". Sau khi tạo, trạng thái ban đầu là `PENDING`. Khách tìm kiếm sẽ chưa thấy khách sạn này.
2. **Admin duyệt khách sạn**: Đăng xuất, đăng nhập `admin` / `123456`. Vào "Quản lý khách sạn", chuyển bộ lọc sang `PENDING`. Bấm "Duyệt" (trạng thái chuyển sang `APPROVED`).
3. **Khách tìm thấy**: Đăng nhập lại `guest1`, tìm kiếm khách sạn sẽ thấy khách sạn vừa được duyệt xuất hiện.
4. **Admin từ chối khách sạn kèm lý do**: Khi có khách sạn không hợp lệ, Admin bấm "Từ chối", nhập lý do (ví dụ: "Thiếu giấy chứng nhận PCCC"). Partner đăng nhập sẽ thấy huy hiệu đỏ `REJECTED` cùng lý do giải trình. Khi Partner sửa thông tin và gửi lại, khách sạn tự động quay về `PENDING`.

### Kịch bản 3: Kiểm thử đồng thời & Concurrency (Saga Tests)
Chạy script kiểm thử saga để mô phỏng tải đồng thời:
```bash
python tests/integration/test_booking_saga.py
```
- Hai request verify đồng thời trên số dư chỉ đủ cho một đơn $\rightarrow$ Hệ thống đảm bảo qua distributed transaction: đúng 1 đơn thành công, 1 đơn thất bại `FAILED` và tồn kho được giải phóng ngay lập tức.
- 10 request huỷ đồng thời trên cùng 1 booking $\rightarrow$ Đúng 1 request thành công, 9 request trả `409 INVALID_STATE`, số tiền hoàn lại duy nhất một lần.

---

## 9. Xác nhận danh mục thư viện (Cam kết Không dùng Framework)

Hệ thống tuân thủ nghiêm ngặt quy định không sử dụng Web Framework backend (như Spring Boot, Flask, FastAPI, Express, Gin...):

| Service | Ngôn ngữ | Thư viện HTTP Server | Thư viện bên ngoài (Driver / Client duy nhất) | Xác nhận Framework |
| :--- | :--- | :--- | :--- | :---: |
| `api-gateway` | Go 1.23 | Chuẩn `net/http` | *Không có (0 external package)* | **Không dùng framework** |
| `auth-service` | PHP 8.2 | Chuẩn `php -S` CLI Server | PDO PostgreSQL (`pdo_pgsql`) | **Không dùng framework** |
| `hotel-service` | Python 3.12 | Chuẩn `http.server` | `psycopg[binary]` (PostgreSQL driver) | **Không dùng framework** |
| `booking-service` | Java 21 | Chuẩn `com.sun.net.httpserver` | `org.postgresql:postgresql:42.7.3` (JDBC Driver) | **Không dùng framework** |
| `payment-service` | Go 1.23 | Chuẩn `net/http` | `github.com/lib/pq` (PostgreSQL driver) | **Không dùng framework** |
| `otp-service` | Python 3.12 | Chuẩn `http.server` | `redis==5.2.1` (Redis client) | **Không dùng framework** |
| `web` (Frontend) | JavaScript | Nginx (Alpine) tĩnh | React 18, React-Router-DOM, TailwindCSS | **CSR thuần, không SSR/Next.js** |

---

## 10. Giới hạn đã biết (Known Limitations)

1. **Email SMTP khi chạy cục bộ**:
   - Mặc định hệ thống trỏ đến Mailpit (`mailpit:1025`) để việc chạy thử và kiểm thử tự động diễn ra tức thì, không bị chặn bởi bộ lọc thư rác hoặc xác thực bảo mật khắt khe của các nhà cung cấp bên ngoài. Khi triển khai production với Gmail, cần tài khoản có bật 2FA và App Password riêng.
2. **Cơ chế lưu trữ OTP**:
   - OTP tồn tại tối đa trong 300 giây (5 phút) trên Redis với giới hạn 5 lần thử sai. Sau 5 lần nhập sai, OTP bị khoá vĩnh viễn (`OTP_LOCKED`) và phải yêu cầu gửi mã mới sau khoảng nghỉ (cooldown) 30 giây.
3. **Cơ chế giữ chỗ (HOLD timeout)**:
   - Thời gian giữ chỗ mặc định là 600 giây (10 phút). Background daemon (`HoldSweeper`) trong `booking-service` định kỳ quét các booking quá hạn để tự động nhả tồn kho phòng (`room_inventory`) về trạng thái trống.
