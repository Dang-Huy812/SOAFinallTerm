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

## 3. Khách sạn và Loại phòng (hotel-service)

Bảng `hotels` trong `hotel_db` được seed sẵn ít nhất 6 khách sạn:

| Hotel ID | Tên khách sạn | Thành phố | Địa chỉ | Owner ID | Trạng thái | Ghi chú / rejectReason |
|---|---|---|---|---|---|---|
| `1` | Khách sạn Biển Đông Đà Nẵng | Đà Nẵng | 12 Võ Nguyên Giáp, Sơn Trà | `2` (partner1) | `APPROVED` | Khách sạn biển 4 sao |
| `2` | Hà Nội Heritage Hotel | Hà Nội | 36 Phố Cổ, Hoàn Kiếm | `2` (partner1) | `APPROVED` | Khách sạn phố cổ |
| `3` | Sài Gòn Riverside Hotel | TP. Hồ Chí Minh | 10 Tôn Đức Thắng, Quận 1 | `3` (partner2) | `APPROVED` | Khách sạn view sông |
| `4` | Đà Nẵng Riverside Luxury | Đà Nẵng | 88 Bạch Đằng, Hải Châu | `3` (partner2) | `APPROVED` | Khách sạn sông Hàn |
| `5` | Sài Gòn Boutique Hotel | TP. Hồ Chí Minh | 45 Bùi Viện, Quận 1 | `2` (partner1) | `PENDING` | Khách sạn chờ duyệt |
| `6` | Hà Nội Sunset Villa | Hà Nội | 15 Quảng An, Tây Hồ | `3` (partner2) | `REJECTED` | Thiếu giấy chứng nhận thẩm duyệt thiết kế phòng cháy chữa cháy |

Bảng `room_types` trong `hotel_db` được seed sẵn:

| Room Type ID | Hotel ID | Tên loại phòng | Sức chứa (người) | Giá / đêm (VND) | Tổng số phòng (totalRooms) |
|---|---|---|---|---|---|
| `1` | `1` | Standard Double | 2 | 800.000 | 2 |
| `2` | `1` | Deluxe Ocean View | 2 | 1.200.000 | 1 |
| `3` | `1` | Family Suite Ocean | 4 | 2.000.000 | 2 |
| `4` | `2` | Superior City View | 2 | 950.000 | 2 |
| `5` | `2` | Executive Suite Old Quarter | 3 | 1.800.000 | 1 |
| `6` | `3` | River Deluxe | 2 | 1.500.000 | 2 |
| `7` | `3` | Grand Suite Riverside | 4 | 3.200.000 | 1 |
| `8` | `4` | Classic King Han River | 2 | 1.100.000 | 2 |
| `9` | `4` | Family Riverview | 4 | 2.500.000 | 1 |
| `10` | `5` | Cozy Studio | 2 | 600.000 | 5 |
| `11` | `6` | Villa Garden View | 6 | 4.500.000 | 1 |

