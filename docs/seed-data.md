# Quy ước Dữ liệu Seed Dùng Chung

Tài liệu này quy định quy ước về ID và vai trò của các tài khoản người dùng dùng chung giữa các service (`auth-service`, `hotel-service`, `booking-service`, `payment-service`). Mọi service phải tuân thủ đúng quy ước ID này để đảm bảo tính nhất quán dữ liệu xuyên suốt toàn bộ hệ thống.

## 1. Quy ước ID và Vai trò Người dùng (Users)

| User ID | Username | Role | Mục đích / Ghi chú | Số dư ban đầu (VND) |
|---|---|---|---|---|
| `1` | `admin` | `ADMIN` | Quản trị viên hệ thống (duyệt/từ chối khách sạn, tạo partner) | 0 |
| `2` | `partner1` | `PARTNER` | Đối tác sở hữu khách sạn 1 & 2 | 0 |
| `3` | `partner2` | `PARTNER` | Đối tác sở hữu khách sạn 3 & 4 | 0 |
| `4` | `guest1` | `GUEST` | Khách hàng 1 (có số dư lớn) | 5.000.000 |
| `5` | `guest2` | `GUEST` | Khách hàng 2 (có số dư vừa) | 2.000.000 |
| `6` | `guest3` | `GUEST` | Khách hàng 3 (số dư ban đầu bằng 0) | 0 |

## 2. Chi tiết Số dư Ví (payment-service)

Bảng `accounts` trong `payment_db` được seed sẵn:
- `user_id = 4`: số dư `5,000,000` VND. Dùng cho kịch bản đặt phòng và test concurrency trừ tiền.
- `user_id = 5`: số dư `2,000,000` VND. Dùng cho kịch bản đặt phòng giá thấp hoặc hoàn tiền.
- `user_id = 6`: số dư `0` VND. Dùng cho kiểm thử kịch bản không đủ tiền (`INSUFFICIENT_BALANCE`) và nạp tiền (`/wallet/topup`).
