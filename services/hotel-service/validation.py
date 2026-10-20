"""
Module kiểm tra tính hợp lệ của dữ liệu đầu vào (validation.py)
Tuân thủ api-contract.md và các quy định mã lỗi.
"""

from datetime import datetime, timezone, timedelta
from typing import Tuple, Optional, Any, Dict

VIETNAM_TZ = timezone(timedelta(hours=7))


def validate_dates(check_in_str: Optional[str], check_out_str: Optional[str], now_date=None) -> Tuple[bool, Optional[str], Optional[str], Optional[int]]:
    """
    Kiểm tra tính hợp lệ của cặp ngày checkIn và checkOut:
    - Định dạng YYYY-MM-DD
    - checkIn không trước ngày hôm nay (giờ Việt Nam UTC+7)
    - checkOut phải sau checkIn
    - Số đêm tối đa 30
    Trả về: (hợp_lệ, thông_điệp_lỗi, mã_lỗi, số_đêm)
    """
    if not check_in_str or not check_out_str:
        return False, "Cần cung cấp cả checkIn và checkOut", "INVALID_DATES", None

    try:
        check_in = datetime.strptime(check_in_str, "%Y-%m-%d").date()
        check_out = datetime.strptime(check_out_str, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return False, "Định dạng ngày không hợp lệ, yêu cầu YYYY-MM-DD", "INVALID_DATES", None

    if now_date is None:
        today = datetime.now(VIETNAM_TZ).date()
    else:
        today = now_date

    if check_in < today:
        return False, "Ngày nhận phòng không thể trước ngày hôm nay", "INVALID_DATES", None

    if check_out <= check_in:
        return False, "Ngày trả phòng phải sau ngày nhận phòng", "INVALID_DATES", None

    nights = (check_out - check_in).days
    if nights > 30:
        return False, "Thời gian đặt phòng không được vượt quá 30 đêm", "INVALID_DATES", None

    return True, None, None, nights


def validate_hotel_input(data: Any) -> Tuple[bool, Optional[Dict[str, Any]], Optional[str], Optional[str], int]:
    """
    Validate dữ liệu tạo hoặc sửa khách sạn:
    - name, city, address: chuỗi bắt buộc 1-200 ký tự
    - description: chuỗi tuỳ chọn tối đa 2000 ký tự
    Trả về: (hợp_lệ, dữ_liệu_sạch, thông_điệp_lỗi, mã_lỗi, http_status)
    """
    if not isinstance(data, dict):
        return False, None, "Dữ liệu yêu cầu phải là JSON object", "VALIDATION_ERROR", 400

    required_fields = ["name", "city", "address"]
    for field in required_fields:
        if field not in data or data[field] is None:
            return False, None, f"Thiếu trường bắt buộc: {field}", "VALIDATION_ERROR", 400
        if not isinstance(data[field], str):
            return False, None, f"Trường {field} phải là chuỗi ký tự", "VALIDATION_ERROR", 400

    name = data["name"].strip()
    city = data["city"].strip()
    address = data["address"].strip()

    if len(name) < 1 or len(name) > 200:
        return False, None, "Tên khách sạn phải từ 1 đến 200 ký tự", "VALIDATION_ERROR", 422
    if len(city) < 1 or len(city) > 200:
        return False, None, "Thành phố phải từ 1 đến 200 ký tự", "VALIDATION_ERROR", 422
    if len(address) < 1 or len(address) > 200:
        return False, None, "Địa chỉ phải từ 1 đến 200 ký tự", "VALIDATION_ERROR", 422

    description = data.get("description")
    if description is not None:
        if not isinstance(description, str):
            return False, None, "Mô tả phải là chuỗi ký tự", "VALIDATION_ERROR", 400
        description = description.strip()
        if len(description) > 2000:
            return False, None, "Mô tả không được vượt quá 2000 ký tự", "VALIDATION_ERROR", 422
    else:
        description = None

    cleaned = {
        "name": name,
        "city": city,
        "address": address,
        "description": description
    }
    return True, cleaned, None, None, 200


def validate_room_type_input(data: Any) -> Tuple[bool, Optional[Dict[str, Any]], Optional[str], Optional[str], int]:
    """
    Validate dữ liệu tạo hoặc sửa loại phòng:
    - name: 1-200 ký tự
    - capacity: số nguyên 1-10
    - pricePerNight: số nguyên > 0
    - totalRooms: số nguyên 0-1000
    - description: tuỳ chọn <= 2000 ký tự
    Trả về: (hợp_lệ, dữ_liệu_sạch, thông_điệp_lỗi, mã_lỗi, http_status)
    """
    if not isinstance(data, dict):
        return False, None, "Dữ liệu yêu cầu phải là JSON object", "VALIDATION_ERROR", 400

    required_fields = ["name", "capacity", "pricePerNight", "totalRooms"]
    for field in required_fields:
        if field not in data or data[field] is None:
            return False, None, f"Thiếu trường bắt buộc: {field}", "VALIDATION_ERROR", 400

    # Kiểm tra kiểu
    if not isinstance(data["name"], str):
        return False, None, "Tên loại phòng phải là chuỗi ký tự", "VALIDATION_ERROR", 400

    # Trong Python, bool là subclass của int (isinstance(True, int) == True)
    for num_field in ["capacity", "pricePerNight", "totalRooms"]:
        val = data[num_field]
        if isinstance(val, bool) or not isinstance(val, int):
            return False, None, f"Trường {num_field} phải là số nguyên", "VALIDATION_ERROR", 400

    name = data["name"].strip()
    capacity = data["capacity"]
    price_per_night = data["pricePerNight"]
    total_rooms = data["totalRooms"]

    if len(name) < 1 or len(name) > 200:
        return False, None, "Tên loại phòng phải từ 1 đến 200 ký tự", "VALIDATION_ERROR", 422
    if capacity < 1 or capacity > 10:
        return False, None, "Sức chứa phòng phải từ 1 đến 10 người", "VALIDATION_ERROR", 422
    if price_per_night <= 0:
        return False, None, "Giá mỗi đêm phải là số nguyên dương lớn hơn 0", "VALIDATION_ERROR", 422
    if total_rooms < 0 or total_rooms > 1000:
        return False, None, "Tổng số phòng phải từ 0 đến 1000", "VALIDATION_ERROR", 422

    description = data.get("description")
    if description is not None:
        if not isinstance(description, str):
            return False, None, "Mô tả phải là chuỗi ký tự", "VALIDATION_ERROR", 400
        description = description.strip()
        if len(description) > 2000:
            return False, None, "Mô tả không được vượt quá 2000 ký tự", "VALIDATION_ERROR", 422
    else:
        description = None

    cleaned = {
        "name": name,
        "capacity": capacity,
        "pricePerNight": price_per_night,
        "totalRooms": total_rooms,
        "description": description
    }
    return True, cleaned, None, None, 200


def validate_status_transition_input(data: Any) -> Tuple[bool, Optional[Dict[str, Any]], Optional[str], Optional[str], int]:
    """
    Validate dữ liệu chuyển trạng thái khách sạn bởi ADMIN (PATCH /admin/hotels/{id}/status):
    - status: chuỗi bắt buộc thuộc ('APPROVED', 'REJECTED', 'SUSPENDED')
    - rejectReason: bắt buộc khi REJECTED (chuỗi 1-1000 ký tự)
    - rejectReason: tuỳ chọn khi SUSPENDED
    - rejectReason: xoá bỏ khi APPROVED
    Trả về: (hợp_lệ, dữ_liệu_sạch, thông_điệp_lỗi, mã_lỗi, http_status)
    """
    if not isinstance(data, dict):
        return False, None, "Dữ liệu yêu cầu phải là JSON object", "VALIDATION_ERROR", 400

    if "status" not in data or data["status"] is None:
        return False, None, "Thiếu trường bắt buộc: status", "VALIDATION_ERROR", 400

    if not isinstance(data["status"], str):
        return False, None, "Trường status phải là chuỗi ký tự", "VALIDATION_ERROR", 400

    status = data["status"].strip().upper()
    valid_statuses = ("APPROVED", "REJECTED", "SUSPENDED")
    if status not in valid_statuses:
        return False, None, f"Trạng thái không hợp lệ. Phải là một trong: {', '.join(valid_statuses)}", "VALIDATION_ERROR", 422

    reject_reason = data.get("rejectReason")
    if status == "REJECTED":
        if reject_reason is None or not isinstance(reject_reason, str) or len(reject_reason.strip()) == 0:
            return False, None, "Lý do từ chối (rejectReason) là bắt buộc khi từ chối khách sạn", "VALIDATION_ERROR", 422
        reject_reason = reject_reason.strip()
        if len(reject_reason) > 1000:
            return False, None, "Lý do từ chối không được vượt quá 1000 ký tự", "VALIDATION_ERROR", 422
    elif status == "SUSPENDED":
        if reject_reason is not None:
            if not isinstance(reject_reason, str):
                return False, None, "Lý do tạm dừng (rejectReason) phải là chuỗi ký tự", "VALIDATION_ERROR", 400
            reject_reason = reject_reason.strip()
            if len(reject_reason) > 1000:
                return False, None, "Lý do tạm dừng không được vượt quá 1000 ký tự", "VALIDATION_ERROR", 422
    else:  # APPROVED
        reject_reason = None

    cleaned = {
        "status": status,
        "rejectReason": reject_reason
    }
    return True, cleaned, None, None, 200
