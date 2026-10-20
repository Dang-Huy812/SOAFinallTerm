"""
Module chứa logic nghiệp vụ và các hàm thuần (logic.py)
"""

import json
import urllib.request
import urllib.error
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional


class ServiceUnavailableError(Exception):
    """Ngoại lệ khi service phía dưới không phản hồi hoặc lỗi mạng"""
    pass


def format_iso(dt: Any) -> Optional[str]:
    """Chuyển đổi datetime sang định dạng ISO 8601 UTC kết thúc bằng Z"""
    if dt is None:
        return None
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        else:
            dt = dt.astimezone(timezone.utc)
        return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    return str(dt)


def escape_like(s: str) -> str:
    """Escape các ký tự đặc biệt % và _ trong truy vấn ILIKE SQL"""
    return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def filter_hotels_availability(hotels_data: List[Dict[str, Any]], availability_map: Dict[int, int], guests: Optional[int] = None) -> List[Dict[str, Any]]:
    """
    Hàm thuần lọc danh sách khách sạn theo số phòng trống:
    - hotels_data: danh sách khách sạn kèm danh sách room_types của khách sạn đó
    - availability_map: dict ánh xạ {room_type_id: available_count}
    - guests: số khách tối thiểu mỗi phòng cần đáp ứng (capacity >= guests)
    
    Quy tắc:
    - Chỉ giữ lại khách sạn có ít nhất một loại phòng thoả mãn:
      capacity >= (guests nếu có) VÀ available >= 1
    - fromPrice là giá thấp nhất trong số các loại phòng thoả mãn đó
    """
    results = []
    for hotel in hotels_data:
        room_types = hotel.get("room_types", [])
        eligible_rts = []
        for rt in room_types:
            cap = rt.get("capacity", 0)
            rt_id = rt.get("id")
            avail = availability_map.get(rt_id, 0)
            
            # Kiểm tra sức chứa và số phòng trống
            if (guests is None or cap >= guests) and avail >= 1:
                eligible_rts.append(rt)
        
        if eligible_rts:
            from_price = min(rt["price_per_night"] for rt in eligible_rts)
            results.append({
                "id": hotel["id"],
                "name": hotel["name"],
                "city": hotel["city"],
                "address": hotel["address"],
                "description": hotel.get("description"),
                "fromPrice": from_price
            })
            
    return results


def format_hotel(h: Dict[str, Any]) -> Dict[str, Any]:
    """Định dạng Hotel công khai"""
    return {
        "id": h["id"],
        "name": h["name"],
        "city": h["city"],
        "address": h["address"],
        "description": h.get("description")
    }


def format_hotel_full(h: Dict[str, Any]) -> Dict[str, Any]:
    """Định dạng HotelFull cho partner và admin"""
    return {
        "id": h["id"],
        "name": h["name"],
        "city": h["city"],
        "address": h["address"],
        "description": h.get("description"),
        "ownerId": h["owner_id"],
        "status": h["status"],
        "rejectReason": h.get("reject_reason"),
        "createdAt": format_iso(h.get("created_at")),
        "updatedAt": format_iso(h.get("updated_at"))
    }


def format_room_type(r: Dict[str, Any], available: Optional[int] = None) -> Dict[str, Any]:
    """Định dạng RoomType theo api-contract.md"""
    return {
        "id": r["id"],
        "hotelId": r["hotel_id"],
        "name": r["name"],
        "capacity": r["capacity"],
        "pricePerNight": r["price_per_night"],
        "totalRooms": r["total_rooms"],
        "description": r.get("description"),
        "available": available
    }


def call_booking_availability(booking_url: str, internal_key: str, check_in: str, check_out: str, room_types_list: List[Dict[str, int]], request_id: str) -> Dict[int, int]:
    """
    Gọi booking-service POST /internal/availability
    - Timeout: 5 giây
    - Dùng urllib từ thư viện chuẩn Python
    - Gửi header X-Internal-Key và X-Request-ID
    """
    url = f"{booking_url.rstrip('/')}/internal/availability"
    payload = json.dumps({
        "checkIn": check_in,
        "checkOut": check_out,
        "roomTypes": room_types_list
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "X-Internal-Key": internal_key,
            "X-Request-ID": request_id
        },
        method="POST"
    )

    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            if resp.status != 200:
                raise ServiceUnavailableError(f"booking-service trả về mã trạng thái {resp.status}")
            body = resp.read().decode("utf-8")
            data = json.loads(body)
            # data dạng {"items": [{"roomTypeId": 10, "available": 3}, ...]}
            avail_map = {}
            for item in data.get("items", []):
                avail_map[item["roomTypeId"]] = item.get("available", 0)
            return avail_map
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ServiceUnavailableError(f"Không thể kết nối tới booking-service: {e}")
    except Exception as e:
        raise ServiceUnavailableError(f"Lỗi khi truy vấn số phòng trống: {e}")
