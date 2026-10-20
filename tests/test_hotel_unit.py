"""
Unit test cho hàm lọc availability và các hàm validate của hotel-service.
Chỉ dùng thư viện chuẩn Python (unittest).
"""

import sys
import unittest
from datetime import date
from pathlib import Path

# Thêm đường dẫn tới services/hotel-service để import
sys.path.insert(0, str(Path(__file__).parent.parent / "services" / "hotel-service"))

import validation
import logic


class TestHotelValidation(unittest.TestCase):
    """Kiểm thử tính hợp lệ của các hàm validation"""

    def test_validate_dates_success(self):
        fixed_today = date(2026, 10, 20)
        valid, err, code, nights = validation.validate_dates("2026-10-21", "2026-10-25", now_date=fixed_today)
        self.assertTrue(valid)
        self.assertIsNone(err)
        self.assertIsNone(code)
        self.assertEqual(nights, 4)

    def test_validate_dates_check_in_today(self):
        fixed_today = date(2026, 10, 20)
        valid, err, code, nights = validation.validate_dates("2026-10-20", "2026-10-21", now_date=fixed_today)
        self.assertTrue(valid)
        self.assertEqual(nights, 1)

    def test_validate_dates_in_past(self):
        fixed_today = date(2026, 10, 20)
        valid, err, code, nights = validation.validate_dates("2026-10-19", "2026-10-22", now_date=fixed_today)
        self.assertFalse(valid)
        self.assertEqual(code, "INVALID_DATES")

    def test_validate_dates_check_out_before_or_same_as_check_in(self):
        fixed_today = date(2026, 10, 20)
        valid, err, code, _ = validation.validate_dates("2026-10-22", "2026-10-22", now_date=fixed_today)
        self.assertFalse(valid)
        self.assertEqual(code, "INVALID_DATES")

        valid, err, code, _ = validation.validate_dates("2026-10-23", "2026-10-22", now_date=fixed_today)
        self.assertFalse(valid)
        self.assertEqual(code, "INVALID_DATES")

    def test_validate_dates_over_30_nights(self):
        fixed_today = date(2026, 10, 20)
        valid, err, code, _ = validation.validate_dates("2026-10-20", "2026-11-25", now_date=fixed_today)
        self.assertFalse(valid)
        self.assertEqual(code, "INVALID_DATES")

    def test_validate_dates_invalid_format(self):
        fixed_today = date(2026, 10, 20)
        valid, err, code, _ = validation.validate_dates("invalid-date", "2026-10-25", now_date=fixed_today)
        self.assertFalse(valid)
        self.assertEqual(code, "INVALID_DATES")

    def test_validate_hotel_input_success(self):
        data = {
            "name": "Khách sạn Biển Xanh",
            "city": "Đà Nẵng",
            "address": "123 Hoàng Sa",
            "description": "View biển đẹp"
        }
        valid, cleaned, err, code, status = validation.validate_hotel_input(data)
        self.assertTrue(valid)
        self.assertEqual(cleaned["name"], "Khách sạn Biển Xanh")
        self.assertEqual(status, 200)

    def test_validate_hotel_input_missing_field(self):
        data = {
            "name": "Khách sạn Biển Xanh",
            "city": "Đà Nẵng"
            # thiếu address
        }
        valid, cleaned, err, code, status = validation.validate_hotel_input(data)
        self.assertFalse(valid)
        self.assertEqual(status, 400)
        self.assertEqual(code, "VALIDATION_ERROR")

    def test_validate_hotel_input_empty_name(self):
        data = {
            "name": "   ",
            "city": "Đà Nẵng",
            "address": "123 Hoàng Sa"
        }
        valid, cleaned, err, code, status = validation.validate_hotel_input(data)
        self.assertFalse(valid)
        self.assertEqual(status, 422)
        self.assertEqual(code, "VALIDATION_ERROR")

    def test_validate_room_type_input_success(self):
        data = {
            "name": "Deluxe Sea View",
            "capacity": 2,
            "pricePerNight": 1200000,
            "totalRooms": 5,
            "description": "Ban công nhìn biển"
        }
        valid, cleaned, err, code, status = validation.validate_room_type_input(data)
        self.assertTrue(valid)
        self.assertEqual(cleaned["capacity"], 2)
        self.assertEqual(status, 200)

    def test_validate_room_type_invalid_capacity(self):
        data = {
            "name": "Deluxe Sea View",
            "capacity": 0,  # phải từ 1-10
            "pricePerNight": 1200000,
            "totalRooms": 5
        }
        valid, cleaned, err, code, status = validation.validate_room_type_input(data)
        self.assertFalse(valid)
        self.assertEqual(status, 422)

    def test_validate_room_type_negative_price(self):
        data = {
            "name": "Deluxe Sea View",
            "capacity": 2,
            "pricePerNight": -100,
            "totalRooms": 5
        }
        valid, cleaned, err, code, status = validation.validate_room_type_input(data)
        self.assertFalse(valid)
        self.assertEqual(status, 422)

    def test_validate_status_transition_approved(self):
        data = {"status": "APPROVED"}
        valid, cleaned, err, code, status = validation.validate_status_transition_input(data)
        self.assertTrue(valid)
        self.assertEqual(cleaned["status"], "APPROVED")
        self.assertIsNone(cleaned["rejectReason"])

    def test_validate_status_transition_rejected_missing_reason(self):
        data = {"status": "REJECTED"}
        valid, cleaned, err, code, status = validation.validate_status_transition_input(data)
        self.assertFalse(valid)
        self.assertEqual(status, 422)
        self.assertEqual(code, "VALIDATION_ERROR")

    def test_validate_status_transition_rejected_with_reason(self):
        data = {"status": "REJECTED", "rejectReason": "Thiếu giấy phép kinh doanh"}
        valid, cleaned, err, code, status = validation.validate_status_transition_input(data)
        self.assertTrue(valid)
        self.assertEqual(cleaned["status"], "REJECTED")
        self.assertEqual(cleaned["rejectReason"], "Thiếu giấy phép kinh doanh")


class TestHotelLogic(unittest.TestCase):
    """Kiểm thử hàm thuần lọc availability và escape SQL ILIKE"""

    def test_escape_like(self):
        self.assertEqual(logic.escape_like("100%"), "100\\%")
        self.assertEqual(logic.escape_like("hotel_name"), "hotel\\_name")
        self.assertEqual(logic.escape_like("slash\\test"), "slash\\\\test")
        self.assertEqual(logic.escape_like("Đà Nẵng"), "Đà Nẵng")

    def test_filter_hotels_availability_single_hotel_available(self):
        hotels_data = [
            {
                "id": 1,
                "name": "Hotel A",
                "city": "Đà Nẵng",
                "address": "123 Đường A",
                "description": "Mô tả",
                "room_types": [
                    {"id": 101, "capacity": 2, "price_per_night": 500000, "total_rooms": 2},
                    {"id": 102, "capacity": 4, "price_per_night": 1000000, "total_rooms": 1}
                ]
            },
            {
                "id": 2,
                "name": "Hotel B",
                "city": "Hà Nội",
                "address": "456 Đường B",
                "description": "Mô tả",
                "room_types": [
                    {"id": 201, "capacity": 2, "price_per_night": 600000, "total_rooms": 1}
                ]
            }
        ]
        # Giả lập: Hotel A phòng 101 còn 1, 102 hết (0). Hotel B phòng 201 hết (0).
        availability_map = {101: 1, 102: 0, 201: 0}

        results = logic.filter_hotels_availability(hotels_data, availability_map, guests=2)
        # Chỉ Hotel A xuất hiện, Hotel B bị lọc bỏ vì không còn phòng trống
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["id"], 1)
        self.assertEqual(results[0]["fromPrice"], 500000)

    def test_filter_hotels_availability_guest_capacity_filter(self):
        hotels_data = [
            {
                "id": 1,
                "name": "Hotel A",
                "city": "Đà Nẵng",
                "address": "123",
                "room_types": [
                    {"id": 101, "capacity": 2, "price_per_night": 500000, "total_rooms": 2},
                    {"id": 102, "capacity": 4, "price_per_night": 1200000, "total_rooms": 2}
                ]
            }
        ]
        # Cả hai phòng đều còn trống
        availability_map = {101: 2, 102: 1}

        # Tìm cho 3 khách: phòng 101 (capacity 2) không đủ sức chứa, chỉ có phòng 102 (capacity 4)
        results = logic.filter_hotels_availability(hotels_data, availability_map, guests=3)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["fromPrice"], 1200000)

        # Tìm cho 5 khách: không phòng nào đáp ứng -> kết quả rỗng
        results_5 = logic.filter_hotels_availability(hotels_data, availability_map, guests=5)
        self.assertEqual(len(results_5), 0)


if __name__ == "__main__":
    unittest.main()
