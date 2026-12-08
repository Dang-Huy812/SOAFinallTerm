"""
hotel-service - Dịch vụ quản lý Khách sạn và Loại phòng
Chạy bằng Python http.server (ThreadingHTTPServer) và psycopg 3.
Không sử dụng bất kỳ framework nào.
"""

import hmac
import json
import logging
import re
import sys
import time
import urllib.parse
import uuid
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from typing import Optional, Tuple, Any, Dict

import config
import db
import logic
import validation

# Thiết lập logging chuẩn UTF-8
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
    stream=sys.stdout
)
logger = logging.getLogger("hotel-service")

MAX_BODY_SIZE = 1024 * 1024  # 1 MB


class HotelRequestHandler(BaseHTTPRequestHandler):
    """Bộ xử lý HTTP request cho hotel-service"""

    # Vô hiệu hoá ghi log mặc định của BaseHTTPRequestHandler để tự ghi log kèm X-Request-ID
    def log_message(self, format, *args):
        pass

    def send_json(self, status_code: int, data: Any, request_id: str):
        """Trả về phản hồi JSON với đầy đủ header chuẩn"""
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("X-Request-ID", request_id)
        self.end_headers()
        self.wfile.write(payload)

    def send_error_response(self, status_code: int, error_msg: str, code: str, details: Optional[Dict[str, Any]] = None, request_id: str = ""):
        """Trả về lỗi chuẩn theo api-contract.md: {"error": "...", "code": "...", "details": {}}"""
        self.send_json(status_code, {
            "error": error_msg,
            "code": code,
            "details": details if details is not None else {}
        }, request_id=request_id)

    def get_request_id(self) -> str:
        """Lấy hoặc sinh mới X-Request-ID để truy vết yêu cầu"""
        rid = self.headers.get("X-Request-ID")
        if not rid:
            rid = str(uuid.uuid4())
        return rid

    def read_json_body(self, request_id: str) -> Tuple[bool, Any]:
        """
        Đọc và parse body JSON từ request:
        - Giới hạn kích thước tối đa 1 MB
        - Kiểm tra định dạng JSON hợp lệ
        """
        content_length_str = self.headers.get("Content-Length")
        if content_length_str is None:
            self.send_error_response(400, "Thiếu header Content-Length", "VALIDATION_ERROR", request_id=request_id)
            return False, None

        try:
            content_length = int(content_length_str)
        except ValueError:
            self.send_error_response(400, "Content-Length không hợp lệ", "VALIDATION_ERROR", request_id=request_id)
            return False, None

        if content_length > MAX_BODY_SIZE:
            self.send_error_response(400, "Kích thước nội dung vượt quá giới hạn 1 MB", "VALIDATION_ERROR", request_id=request_id)
            return False, None

        if content_length <= 0:
            self.send_error_response(400, "Nội dung yêu cầu (body) không được rỗng", "VALIDATION_ERROR", request_id=request_id)
            return False, None

        body_bytes = self.rfile.read(content_length)
        if len(body_bytes) != content_length:
            self.send_error_response(400, "Dữ liệu body gửi lên không trọn vẹn", "VALIDATION_ERROR", request_id=request_id)
            return False, None

        try:
            data = json.loads(body_bytes.decode("utf-8"))
            return True, data
        except Exception:
            self.send_error_response(400, "Định dạng JSON không hợp lệ", "VALIDATION_ERROR", request_id=request_id)
            return False, None

    def get_auth_user(self, required_role: Optional[str], request_id: str) -> Tuple[bool, Optional[int], Optional[str]]:
        """
        Xác thực người dùng từ header do API Gateway chuyển tiếp:
        - X-User-Id: ID người dùng (số nguyên)
        - X-User-Role: vai trò ('GUEST', 'PARTNER', 'ADMIN')
        Nếu thiếu -> 401 UNAUTHORIZED
        Nếu sai role -> 403 FORBIDDEN
        """
        user_id_str = self.headers.get("X-User-Id")
        user_role = self.headers.get("X-User-Role")

        if not user_id_str or not user_role:
            self.send_error_response(401, "Chưa xác thực người dùng", "UNAUTHORIZED", request_id=request_id)
            return False, None, None

        try:
            user_id = int(user_id_str)
        except ValueError:
            self.send_error_response(401, "X-User-Id không hợp lệ", "UNAUTHORIZED", request_id=request_id)
            return False, None, None

        if required_role and user_role != required_role:
            self.send_error_response(403, "Không đủ quyền truy cập", "FORBIDDEN", request_id=request_id)
            return False, None, None

        return True, user_id, user_role

    def verify_internal_key(self, request_id: str) -> bool:
        """Xác thực gọi nội bộ qua X-Internal-Key dùng hmac.compare_digest chống timing attack"""
        key = self.headers.get("X-Internal-Key", "")
        if not key or not config.INTERNAL_KEY or not hmac.compare_digest(key, config.INTERNAL_KEY):
            self.send_error_response(403, "Không có quyền truy cập nội bộ", "FORBIDDEN", request_id=request_id)
            return False
        return True

    def dispatch(self, method: str):
        """Định tuyến các phương thức HTTP tới các hàm xử lý tương ứng"""
        start_time = time.time()
        request_id = self.get_request_id()

        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path.rstrip("/")
        if not path:
            path = "/"
        query = urllib.parse.parse_qs(parsed.query)

        try:
            # 1. GET /health
            if path == "/health" and method == "GET":
                self.send_json(200, {"status": "ok", "service": "hotel-service"}, request_id)
                self._log_access(method, path, 200, start_time, request_id)
                return

            # 2. GET /hotels (Tìm kiếm khách sạn công khai)
            if path == "/hotels" and method == "GET":
                self.handle_get_hotels(query, request_id, start_time)
                return

            # 3. GET /hotels/{id}
            match_hotel = re.match(r"^/hotels/(?P<id>\d+)$", path)
            if match_hotel:
                if method == "GET":
                    hotel_id = int(match_hotel.group("id"))
                    self.handle_get_hotel_by_id(hotel_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 4. GET /hotels/{id}/room-types
            match_hotel_room_types = re.match(r"^/hotels/(?P<id>\d+)/room-types$", path)
            if match_hotel_room_types:
                if method == "GET":
                    hotel_id = int(match_hotel_room_types.group("id"))
                    self.handle_get_hotel_room_types(hotel_id, query, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 5. /partner/hotels (POST tạo mới, GET danh sách của partner)
            if path == "/partner/hotels":
                if method == "POST":
                    self.handle_post_partner_hotels(request_id, start_time)
                    return
                elif method == "GET":
                    self.handle_get_partner_hotels(request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 6. PUT /partner/hotels/{id}
            match_partner_hotel_id = re.match(r"^/partner/hotels/(?P<id>\d+)$", path)
            if match_partner_hotel_id:
                if method == "PUT":
                    hotel_id = int(match_partner_hotel_id.group("id"))
                    self.handle_put_partner_hotel(hotel_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 7. POST /partner/hotels/{id}/room-types
            match_partner_hotel_room_types = re.match(r"^/partner/hotels/(?P<id>\d+)/room-types$", path)
            if match_partner_hotel_room_types:
                if method == "POST":
                    hotel_id = int(match_partner_hotel_room_types.group("id"))
                    self.handle_post_partner_room_type(hotel_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 8. PUT /partner/room-types/{id}
            match_partner_room_type_id = re.match(r"^/partner/room-types/(?P<id>\d+)$", path)
            if match_partner_room_type_id:
                if method == "PUT":
                    room_type_id = int(match_partner_room_type_id.group("id"))
                    self.handle_put_partner_room_type(room_type_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 9. GET /admin/hotels
            if path == "/admin/hotels":
                if method == "GET":
                    self.handle_get_admin_hotels(query, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 10. PATCH /admin/hotels/{id}/status
            match_admin_hotel_status = re.match(r"^/admin/hotels/(?P<id>\d+)/status$", path)
            if match_admin_hotel_status:
                if method == "PATCH":
                    hotel_id = int(match_admin_hotel_status.group("id"))
                    self.handle_patch_admin_hotel_status(hotel_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 11. GET /internal/room-types/{id}
            match_internal_room_type = re.match(r"^/internal/room-types/(?P<id>\d+)$", path)
            if match_internal_room_type:
                if method == "GET":
                    room_type_id = int(match_internal_room_type.group("id"))
                    self.handle_get_internal_room_type(room_type_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # 12. GET /internal/hotels/{id}
            match_internal_hotel = re.match(r"^/internal/hotels/(?P<id>\d+)$", path)
            if match_internal_hotel:
                if method == "GET":
                    hotel_id = int(match_internal_hotel.group("id"))
                    self.handle_get_internal_hotel(hotel_id, request_id, start_time)
                    return
                else:
                    self.send_error_response(405, "Phương thức không được hỗ trợ", "METHOD_NOT_ALLOWED", request_id=request_id)
                    self._log_access(method, path, 405, start_time, request_id)
                    return

            # Không khớp với bất kỳ endpoint nào
            self.send_error_response(404, "Đường dẫn không tồn tại", "NOT_FOUND", request_id=request_id)
            self._log_access(method, path, 404, start_time, request_id)

        except logic.ServiceUnavailableError as sue:
            self.send_error_response(503, str(sue), "SERVICE_UNAVAILABLE", request_id=request_id)
            self._log_access(method, path, 503, start_time, request_id)
        except Exception as e:
            # Ghi log lỗi nội bộ, không để lộ SQL hay stack trace ra ngoài client
            logger.error(f"[{request_id}] Lỗi hệ thống chưa bắt được: {e}", exc_info=True)
            self.send_error_response(500, "Lỗi nội bộ hệ thống", "INTERNAL_ERROR", request_id=request_id)
            self._log_access(method, path, 500, start_time, request_id)

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def _log_access(self, method: str, path: str, status_code: int, start_time: float, request_id: str):
        duration_ms = (time.time() - start_time) * 1000
        logger.info(f"[{request_id}] {method} {path} -> {status_code} ({duration_ms:.2f}ms)")

    # =========================================================================
    # CÁC HÀM XỬ LÝ ENDPOINT CỤ THỂ
    # =========================================================================

    def handle_get_hotels(self, query: Dict[str, list], request_id: str, start_time: float):
        """
        GET /hotels (Công khai)
        Tham số: city, checkIn, checkOut, guests
        Truy vấn gộp (JOIN) để tránh N+1.
        """
        city_param = query.get("city", [None])[0]
        check_in = query.get("checkIn", [None])[0]
        check_out = query.get("checkOut", [None])[0]
        guests_str = query.get("guests", [None])[0]

        guests = None
        if guests_str is not None:
            try:
                guests = int(guests_str)
                if guests < 1:
                    self.send_error_response(400, "Số khách (guests) phải lớn hơn hoặc bằng 1", "VALIDATION_ERROR", request_id=request_id)
                    self._log_access("GET", "/hotels", 400, start_time, request_id)
                    return
            except ValueError:
                self.send_error_response(400, "Số khách (guests) phải là số nguyên", "VALIDATION_ERROR", request_id=request_id)
                self._log_access("GET", "/hotels", 400, start_time, request_id)
                return

        has_dates = bool(check_in or check_out)
        if has_dates:
            valid, err_msg, code, _ = validation.validate_dates(check_in, check_out)
            if not valid:
                self.send_error_response(422, err_msg, code, request_id=request_id)
                self._log_access("GET", "/hotels", 422, start_time, request_id)
                return

        # Truy vấn gộp lấy toàn bộ khách sạn APPROVED và loại phòng kèm theo
        # Tránh N+1 truy vấn lặp
        city_pattern = None
        if city_param is not None and city_param.strip() != "":
            city_pattern = f"%{logic.escape_like(city_param.strip())}%"

        sql = """
            SELECT h.id, h.name, h.city, h.address, h.description,
                   r.id AS room_type_id, r.capacity, r.price_per_night, r.total_rooms
            FROM hotels h
            LEFT JOIN room_types r ON h.id = r.hotel_id
            WHERE h.status = 'APPROVED'
              AND (%s::text IS NULL OR h.city ILIKE %s ESCAPE '\\')
            ORDER BY h.id ASC, r.price_per_night ASC
        """

        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (city_pattern, city_pattern))
                rows = cur.fetchall()
            conn.commit()
        finally:
            conn.close()

        # Nhóm dữ liệu theo hotel_id
        hotels_dict = {}
        for row in rows:
            hid = row["id"]
            if hid not in hotels_dict:
                hotels_dict[hid] = {
                    "id": row["id"],
                    "name": row["name"],
                    "city": row["city"],
                    "address": row["address"],
                    "description": row["description"],
                    "room_types": []
                }
            if row["room_type_id"] is not None:
                hotels_dict[hid]["room_types"].append({
                    "id": row["room_type_id"],
                    "capacity": row["capacity"],
                    "price_per_night": row["price_per_night"],
                    "total_rooms": row["total_rooms"]
                })

        # Nếu có ngày: gọi booking-service lấy tồn kho rồi lọc bằng hàm thuần
        if has_dates:
            all_rts_for_query = []
            for h in hotels_dict.values():
                for rt in h["room_types"]:
                    all_rts_for_query.append({
                        "roomTypeId": rt["id"],
                        "totalRooms": rt["total_rooms"]
                    })

            if not all_rts_for_query:
                self.send_json(200, {"items": []}, request_id)
                self._log_access("GET", "/hotels", 200, start_time, request_id)
                return

            availability_map = logic.call_booking_availability(
                config.BOOKING_URL, config.INTERNAL_KEY,
                check_in, check_out, all_rts_for_query, request_id
            )

            filtered_items = logic.filter_hotels_availability(
                list(hotels_dict.values()), availability_map, guests=guests
            )
            self.send_json(200, {"items": filtered_items}, request_id)
            self._log_access("GET", "/hotels", 200, start_time, request_id)
            return

        # Nếu không có ngày: tính fromPrice từ các phòng có capacity >= guests (nếu có guests)
        items = []
        for h in hotels_dict.values():
            rts = h["room_types"]
            if guests is not None:
                matching_rts = [rt for rt in rts if rt["capacity"] >= guests]
            else:
                matching_rts = rts

            from_price = min((rt["price_per_night"] for rt in matching_rts), default=None)
            items.append({
                "id": h["id"],
                "name": h["name"],
                "city": h["city"],
                "address": h["address"],
                "description": h["description"],
                "fromPrice": from_price
            })

        self.send_json(200, {"items": items}, request_id)
        self._log_access("GET", "/hotels", 200, start_time, request_id)

    def _can_view_hotel(self, hotel_row: dict) -> bool:
        """
        Khách sạn APPROVED được xem công khai.
        Nếu chưa APPROVED, chỉ PARTNER là chủ sở hữu (X-User-Id khớp owner_id) mới được xem.
        """
        if hotel_row["status"] == "APPROVED":
            return True
        if self.headers.get("X-User-Role") != "PARTNER":
            return False
        user_id_str = self.headers.get("X-User-Id")
        if not user_id_str:
            return False
        try:
            return int(user_id_str) == hotel_row["owner_id"]
        except ValueError:
            return False

    def handle_get_hotel_by_id(self, hotel_id: int, request_id: str, start_time: float):
        """GET /hotels/{id} (Công khai nếu APPROVED, hoặc PARTNER chủ sở hữu)"""
        sql = "SELECT id, name, city, address, description, status, owner_id FROM hotels WHERE id = %s"
        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (hotel_id,))
                row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        if not row or not self._can_view_hotel(row):
            self.send_error_response(404, "Không tìm thấy khách sạn", "NOT_FOUND", request_id=request_id)
            self._log_access("GET", f"/hotels/{hotel_id}", 404, start_time, request_id)
            return

        self.send_json(200, logic.format_hotel(row), request_id)
        self._log_access("GET", f"/hotels/{hotel_id}", 200, start_time, request_id)

    def handle_get_hotel_room_types(self, hotel_id: int, query: Dict[str, list], request_id: str, start_time: float):
        """GET /hotels/{id}/room-types (Công khai nếu APPROVED, hoặc PARTNER chủ sở hữu)"""
        check_in = query.get("checkIn", [None])[0]
        check_out = query.get("checkOut", [None])[0]

        has_dates = bool(check_in or check_out)
        if has_dates:
            valid, err_msg, code, _ = validation.validate_dates(check_in, check_out)
            if not valid:
                self.send_error_response(422, err_msg, code, request_id=request_id)
                self._log_access("GET", f"/hotels/{hotel_id}/room-types", 422, start_time, request_id)
                return

        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                # Kiểm tra khách sạn tồn tại và (APPROVED hoặc người gọi là PARTNER chủ sở hữu)
                cur.execute("SELECT id, status, owner_id FROM hotels WHERE id = %s", (hotel_id,))
                hotel_row = cur.fetchone()
                if not hotel_row or not self._can_view_hotel(hotel_row):
                    self.send_error_response(404, "Không tìm thấy khách sạn", "NOT_FOUND", request_id=request_id)
                    self._log_access("GET", f"/hotels/{hotel_id}/room-types", 404, start_time, request_id)
                    return

                cur.execute(
                    "SELECT id, hotel_id, name, capacity, price_per_night, total_rooms, description FROM room_types WHERE hotel_id = %s ORDER BY id ASC",
                    (hotel_id,)
                )
                room_types = cur.fetchall()
            conn.commit()
        finally:
            conn.close()

        if has_dates:
            rts_payload = [{"roomTypeId": rt["id"], "totalRooms": rt["total_rooms"]} for rt in room_types]
            availability_map = {}
            if rts_payload:
                availability_map = logic.call_booking_availability(
                    config.BOOKING_URL, config.INTERNAL_KEY,
                    check_in, check_out, rts_payload, request_id
                )
            items = [logic.format_room_type(rt, available=availability_map.get(rt["id"], 0)) for rt in room_types]
        else:
            items = [logic.format_room_type(rt, available=None) for rt in room_types]

        self.send_json(200, {"items": items}, request_id)
        self._log_access("GET", f"/hotels/{hotel_id}/room-types", 200, start_time, request_id)

    def handle_post_partner_hotels(self, request_id: str, start_time: float):
        """POST /partner/hotels (PARTNER tạo khách sạn mới, mặc định PENDING)"""
        ok, user_id, _ = self.get_auth_user("PARTNER", request_id)
        if not ok:
            self._log_access("POST", "/partner/hotels", 401 if user_id is None else 403, start_time, request_id)
            return

        read_ok, body = self.read_json_body(request_id)
        if not read_ok:
            self._log_access("POST", "/partner/hotels", 400, start_time, request_id)
            return

        val_ok, cleaned, err_msg, code, status_code = validation.validate_hotel_input(body)
        if not val_ok:
            self.send_error_response(status_code, err_msg, code, request_id=request_id)
            self._log_access("POST", "/partner/hotels", status_code, start_time, request_id)
            return

        sql = """
            INSERT INTO hotels (name, city, address, description, owner_id, status, reject_reason, created_at, updated_at)
            VALUES (%s, %s, %s, %s, %s, 'PENDING', NULL, NOW(), NOW())
            RETURNING id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
        """
        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (cleaned["name"], cleaned["city"], cleaned["address"], cleaned["description"], user_id))
                row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        self.send_json(201, logic.format_hotel_full(row), request_id)
        self._log_access("POST", "/partner/hotels", 201, start_time, request_id)

    def handle_get_partner_hotels(self, request_id: str, start_time: float):
        """GET /partner/hotels (PARTNER lấy danh sách khách sạn của chính mình)"""
        ok, user_id, _ = self.get_auth_user("PARTNER", request_id)
        if not ok:
            self._log_access("GET", "/partner/hotels", 401 if user_id is None else 403, start_time, request_id)
            return

        sql = """
            SELECT id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
            FROM hotels
            WHERE owner_id = %s
            ORDER BY id ASC
        """
        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (user_id,))
                rows = cur.fetchall()
            conn.commit()
        finally:
            conn.close()

        items = [logic.format_hotel_full(r) for r in rows]
        self.send_json(200, {"items": items}, request_id)
        self._log_access("GET", "/partner/hotels", 200, start_time, request_id)

    def handle_put_partner_hotel(self, hotel_id: int, request_id: str, start_time: float):
        """
        PUT /partner/hotels/{id} (PARTNER sửa khách sạn của mình)
        Logic: Nếu khách sạn đang REJECTED, tự động chuyển về PENDING và xoá reject_reason trong cùng câu UPDATE.
        """
        ok, user_id, _ = self.get_auth_user("PARTNER", request_id)
        if not ok:
            self._log_access("PUT", f"/partner/hotels/{hotel_id}", 401 if user_id is None else 403, start_time, request_id)
            return

        read_ok, body = self.read_json_body(request_id)
        if not read_ok:
            self._log_access("PUT", f"/partner/hotels/{hotel_id}", 400, start_time, request_id)
            return

        val_ok, cleaned, err_msg, code, status_code = validation.validate_hotel_input(body)
        if not val_ok:
            self.send_error_response(status_code, err_msg, code, request_id=request_id)
            self._log_access("PUT", f"/partner/hotels/{hotel_id}", status_code, start_time, request_id)
            return

        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                # Kiểm tra tồn tại và quyền sở hữu
                cur.execute("SELECT id, owner_id, status FROM hotels WHERE id = %s", (hotel_id,))
                hotel_row = cur.fetchone()
                if not hotel_row:
                    self.send_error_response(404, "Không tìm thấy khách sạn", "NOT_FOUND", request_id=request_id)
                    self._log_access("PUT", f"/partner/hotels/{hotel_id}", 404, start_time, request_id)
                    return
                if hotel_row["owner_id"] != user_id:
                    self.send_error_response(403, "Bạn không có quyền quản lý khách sạn này", "FORBIDDEN", request_id=request_id)
                    self._log_access("PUT", f"/partner/hotels/{hotel_id}", 403, start_time, request_id)
                    return

                # Cập nhật thông tin khách sạn. Nếu đang REJECTED thì chuyển về PENDING và xoá reject_reason
                sql_update = """
                    UPDATE hotels
                    SET name = %s,
                        city = %s,
                        address = %s,
                        description = %s,
                        status = CASE WHEN status = 'REJECTED' THEN 'PENDING' ELSE status END,
                        reject_reason = CASE WHEN status = 'REJECTED' THEN NULL ELSE reject_reason END,
                        updated_at = NOW()
                    WHERE id = %s
                    RETURNING id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
                """
                cur.execute(sql_update, (cleaned["name"], cleaned["city"], cleaned["address"], cleaned["description"], hotel_id))
                updated_row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        self.send_json(200, logic.format_hotel_full(updated_row), request_id)
        self._log_access("PUT", f"/partner/hotels/{hotel_id}", 200, start_time, request_id)

    def handle_post_partner_room_type(self, hotel_id: int, request_id: str, start_time: float):
        """POST /partner/hotels/{id}/room-types (PARTNER tạo loại phòng mới)"""
        ok, user_id, _ = self.get_auth_user("PARTNER", request_id)
        if not ok:
            self._log_access("POST", f"/partner/hotels/{hotel_id}/room-types", 401 if user_id is None else 403, start_time, request_id)
            return

        read_ok, body = self.read_json_body(request_id)
        if not read_ok:
            self._log_access("POST", f"/partner/hotels/{hotel_id}/room-types", 400, start_time, request_id)
            return

        val_ok, cleaned, err_msg, code, status_code = validation.validate_room_type_input(body)
        if not val_ok:
            self.send_error_response(status_code, err_msg, code, request_id=request_id)
            self._log_access("POST", f"/partner/hotels/{hotel_id}/room-types", status_code, start_time, request_id)
            return

        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                # Kiểm tra tồn tại và chủ sở hữu
                cur.execute("SELECT id, owner_id FROM hotels WHERE id = %s", (hotel_id,))
                hotel_row = cur.fetchone()
                if not hotel_row:
                    self.send_error_response(404, "Không tìm thấy khách sạn", "NOT_FOUND", request_id=request_id)
                    self._log_access("POST", f"/partner/hotels/{hotel_id}/room-types", 404, start_time, request_id)
                    return
                if hotel_row["owner_id"] != user_id:
                    self.send_error_response(403, "Bạn không có quyền quản lý khách sạn này", "FORBIDDEN", request_id=request_id)
                    self._log_access("POST", f"/partner/hotels/{hotel_id}/room-types", 403, start_time, request_id)
                    return

                sql_insert = """
                    INSERT INTO room_types (hotel_id, name, capacity, price_per_night, total_rooms, description, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, NOW(), NOW())
                    RETURNING id, hotel_id, name, capacity, price_per_night, total_rooms, description
                """
                cur.execute(sql_insert, (
                    hotel_id, cleaned["name"], cleaned["capacity"], cleaned["pricePerNight"],
                    cleaned["totalRooms"], cleaned["description"]
                ))
                inserted_row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        self.send_json(201, logic.format_room_type(inserted_row, available=None), request_id)
        self._log_access("POST", f"/partner/hotels/{hotel_id}/room-types", 201, start_time, request_id)

    def handle_put_partner_room_type(self, room_type_id: int, request_id: str, start_time: float):
        """PUT /partner/room-types/{id} (PARTNER sửa loại phòng, lấy owner qua JOIN với hotels)"""
        ok, user_id, _ = self.get_auth_user("PARTNER", request_id)
        if not ok:
            self._log_access("PUT", f"/partner/room-types/{room_type_id}", 401 if user_id is None else 403, start_time, request_id)
            return

        read_ok, body = self.read_json_body(request_id)
        if not read_ok:
            self._log_access("PUT", f"/partner/room-types/{room_type_id}", 400, start_time, request_id)
            return

        val_ok, cleaned, err_msg, code, status_code = validation.validate_room_type_input(body)
        if not val_ok:
            self.send_error_response(status_code, err_msg, code, request_id=request_id)
            self._log_access("PUT", f"/partner/room-types/{room_type_id}", status_code, start_time, request_id)
            return

        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                # JOIN room_types với hotels để kiểm tra quyền sở hữu
                sql_check = """
                    SELECT r.id, r.hotel_id, h.owner_id
                    FROM room_types r
                    JOIN hotels h ON r.hotel_id = h.id
                    WHERE r.id = %s
                """
                cur.execute(sql_check, (room_type_id,))
                rt_row = cur.fetchone()
                if not rt_row:
                    self.send_error_response(404, "Không tìm thấy loại phòng", "NOT_FOUND", request_id=request_id)
                    self._log_access("PUT", f"/partner/room-types/{room_type_id}", 404, start_time, request_id)
                    return
                if rt_row["owner_id"] != user_id:
                    self.send_error_response(403, "Bạn không có quyền quản lý loại phòng này", "FORBIDDEN", request_id=request_id)
                    self._log_access("PUT", f"/partner/room-types/{room_type_id}", 403, start_time, request_id)
                    return

                sql_update = """
                    UPDATE room_types
                    SET name = %s,
                        capacity = %s,
                        price_per_night = %s,
                        total_rooms = %s,
                        description = %s,
                        updated_at = NOW()
                    WHERE id = %s
                    RETURNING id, hotel_id, name, capacity, price_per_night, total_rooms, description
                """
                cur.execute(sql_update, (
                    cleaned["name"], cleaned["capacity"], cleaned["pricePerNight"],
                    cleaned["totalRooms"], cleaned["description"], room_type_id
                ))
                updated_row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        self.send_json(200, logic.format_room_type(updated_row, available=None), request_id)
        self._log_access("PUT", f"/partner/room-types/{room_type_id}", 200, start_time, request_id)

    def handle_get_admin_hotels(self, query: Dict[str, list], request_id: str, start_time: float):
        """GET /admin/hotels (ADMIN xem danh sách khách sạn kèm bộ lọc status tuỳ chọn)"""
        ok, user_id, _ = self.get_auth_user("ADMIN", request_id)
        if not ok:
            self._log_access("GET", "/admin/hotels", 401 if user_id is None else 403, start_time, request_id)
            return

        status_param = query.get("status", [None])[0]
        if status_param is not None:
            status_param = status_param.strip().upper()
            if status_param not in ("PENDING", "APPROVED", "REJECTED", "SUSPENDED"):
                self.send_error_response(422, "Trạng thái khách sạn không hợp lệ", "VALIDATION_ERROR", request_id=request_id)
                self._log_access("GET", "/admin/hotels", 422, start_time, request_id)
                return

        sql = """
            SELECT id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
            FROM hotels
            WHERE (%s::text IS NULL OR status = %s)
            ORDER BY id ASC
        """
        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (status_param, status_param))
                rows = cur.fetchall()
            conn.commit()
        finally:
            conn.close()

        items = [logic.format_hotel_full(r) for r in rows]
        self.send_json(200, {"items": items}, request_id)
        self._log_access("GET", "/admin/hotels", 200, start_time, request_id)

    def handle_patch_admin_hotel_status(self, hotel_id: int, request_id: str, start_time: float):
        """
        PATCH /admin/hotels/{id}/status (ADMIN duyệt, từ chối hoặc tạm dừng khách sạn)
        YÊU CẦU NGUYÊN TỬ: Dùng UPDATE ... WHERE id = ? AND status = <trạng thái hợp lệ trước đó>
        và kiểm tra số dòng bị ảnh hưởng, không đọc rồi ghi (chống race condition).
        """
        ok, user_id, _ = self.get_auth_user("ADMIN", request_id)
        if not ok:
            self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", 401 if user_id is None else 403, start_time, request_id)
            return

        read_ok, body = self.read_json_body(request_id)
        if not read_ok:
            self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", 400, start_time, request_id)
            return

        val_ok, cleaned, err_msg, code, status_code = validation.validate_status_transition_input(body)
        if not val_ok:
            self.send_error_response(status_code, err_msg, code, request_id=request_id)
            self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", status_code, start_time, request_id)
            return

        target_status = cleaned["status"]
        reject_reason = cleaned["rejectReason"]

        # Xây dựng câu lệnh UPDATE nguyên tử theo trạng thái mục tiêu
        if target_status == "APPROVED":
            # Cho phép chuyển từ PENDING hoặc SUSPENDED sang APPROVED
            sql = """
                UPDATE hotels
                SET status = 'APPROVED',
                    reject_reason = NULL,
                    updated_at = NOW()
                WHERE id = %s AND status IN ('PENDING', 'SUSPENDED')
                RETURNING id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
            """
            params = (hotel_id,)
        elif target_status == "REJECTED":
            # Chỉ cho phép chuyển từ PENDING sang REJECTED
            sql = """
                UPDATE hotels
                SET status = 'REJECTED',
                    reject_reason = %s,
                    updated_at = NOW()
                WHERE id = %s AND status = 'PENDING'
                RETURNING id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
            """
            params = (reject_reason, hotel_id)
        elif target_status == "SUSPENDED":
            # Chỉ cho phép chuyển từ APPROVED sang SUSPENDED
            sql = """
                UPDATE hotels
                SET status = 'SUSPENDED',
                    reject_reason = %s,
                    updated_at = NOW()
                WHERE id = %s AND status = 'APPROVED'
                RETURNING id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at
            """
            params = (reject_reason, hotel_id)
        else:
            self.send_error_response(422, "Trạng thái không hợp lệ", "VALIDATION_ERROR", request_id=request_id)
            self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", 422, start_time, request_id)
            return

        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                updated_row = cur.fetchone()

                if not updated_row:
                    # Kiểm tra xem khách sạn không tồn tại hay trạng thái trước đó không hợp lệ
                    cur.execute("SELECT id, status FROM hotels WHERE id = %s", (hotel_id,))
                    check_row = cur.fetchone()
                    if not check_row:
                        self.send_error_response(404, "Không tìm thấy khách sạn", "NOT_FOUND", request_id=request_id)
                        self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", 404, start_time, request_id)
                        return
                    else:
                        # Khách sạn có tồn tại nhưng trạng thái hiện tại không cho phép chuyển đổi
                        self.send_error_response(
                            409,
                            f"Không thể chuyển khách sạn từ trạng thái '{check_row['status']}' sang '{target_status}'",
                            "INVALID_STATUS_TRANSITION",
                            request_id=request_id
                        )
                        self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", 409, start_time, request_id)
                        return
            conn.commit()
        finally:
            conn.close()

        self.send_json(200, logic.format_hotel_full(updated_row), request_id)
        self._log_access("PATCH", f"/admin/hotels/{hotel_id}/status", 200, start_time, request_id)

    def handle_get_internal_room_type(self, room_type_id: int, request_id: str, start_time: float):
        """GET /internal/room-types/{id} (Nội bộ, kiểm tra X-Internal-Key)"""
        if not self.verify_internal_key(request_id):
            self._log_access("GET", f"/internal/room-types/{room_type_id}", 403, start_time, request_id)
            return

        sql = """
            SELECT r.id, r.name, r.capacity, r.price_per_night, r.total_rooms,
                   h.id AS hotel_id, h.name AS hotel_name, h.owner_id, h.status AS hotel_status
            FROM room_types r
            JOIN hotels h ON r.hotel_id = h.id
            WHERE r.id = %s
        """
        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (room_type_id,))
                row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        if not row:
            self.send_error_response(404, "Không tìm thấy loại phòng", "NOT_FOUND", request_id=request_id)
            self._log_access("GET", f"/internal/room-types/{room_type_id}", 404, start_time, request_id)
            return

        resp_data = {
            "id": row["id"],
            "name": row["name"],
            "capacity": row["capacity"],
            "pricePerNight": row["price_per_night"],
            "totalRooms": row["total_rooms"],
            "hotel": {
                "id": row["hotel_id"],
                "name": row["hotel_name"],
                "ownerId": row["owner_id"],
                "status": row["hotel_status"]
            }
        }
        self.send_json(200, resp_data, request_id)
        self._log_access("GET", f"/internal/room-types/{room_type_id}", 200, start_time, request_id)

    def handle_get_internal_hotel(self, hotel_id: int, request_id: str, start_time: float):
        """GET /internal/hotels/{id} (Nội bộ, kiểm tra X-Internal-Key)"""
        if not self.verify_internal_key(request_id):
            self._log_access("GET", f"/internal/hotels/{hotel_id}", 403, start_time, request_id)
            return

        sql = "SELECT id, name, owner_id, status FROM hotels WHERE id = %s"
        conn = db.get_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (hotel_id,))
                row = cur.fetchone()
            conn.commit()
        finally:
            conn.close()

        if not row:
            self.send_error_response(404, "Không tìm thấy khách sạn", "NOT_FOUND", request_id=request_id)
            self._log_access("GET", f"/internal/hotels/{hotel_id}", 404, start_time, request_id)
            return

        resp_data = {
            "id": row["id"],
            "name": row["name"],
            "ownerId": row["owner_id"],
            "status": row["status"]
        }
        self.send_json(200, resp_data, request_id)
        self._log_access("GET", f"/internal/hotels/{hotel_id}", 200, start_time, request_id)


def run_server():
    """Khởi động ThreadingHTTPServer trên cổng cấu hình"""
    logger.info("Đang khởi tạo cơ sở dữ liệu hotel_db...")
    db.init_db()

    server_address = ("", config.PORT)
    httpd = ThreadingHTTPServer(server_address, HotelRequestHandler)
    logger.info(f"hotel-service đang chạy tại http://0.0.0.0:{config.PORT}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        logger.info("Đang dừng hotel-service...")
    finally:
        httpd.server_close()
        logger.info("hotel-service đã dừng.")


if __name__ == "__main__":
    run_server()
