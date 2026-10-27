package com.example.bookingservice;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.sql.Date;
import java.util.*;

/**
 * Router cho mọi đường dẫn /bookings*.
 * - POST /bookings            : tạo booking HOLD (giữ chỗ từng đêm trong 1 transaction).
 * - GET  /bookings            : danh sách booking của chính người dùng (role GUEST), mới nhất trước.
 * - GET  /bookings/{id}       : chi tiết booking của chính người dùng; của người khác/không có/id sai → 404.
 * - POST /bookings/{id}/confirm : bước S1 của saga — kiểm tra giữ chỗ + số dư, gửi OTP, chuyển OTP_SENT.
 * - POST /bookings/{id}/verify-otp : bước S2 của saga — kiểm tra OTP, trừ tiền idempotent,
 *   chuyển CONFIRMED (kèm bù trừ khi thiếu số dư/đổi trạng thái, và email xác nhận async).
 * - POST /bookings/{id}/cancel : bước S3 của saga — hoàn tiền idempotent theo mốc 14:00/48h,
 *   nhả phòng, chuyển CANCELLED, email huỷ async.
 * - GET  /partner/hotels/{id}/bookings : PARTNER chủ sở hữu xem booking của khách sạn mình
 *   (kiểm tra quyền qua hotel-service /internal/hotels/{id}).
 * - GET  /admin/bookings : ADMIN xem mọi booking (lọc status, hotelId).
 * - Method sai cho đường dẫn đã biết → 405 METHOD_NOT_ALLOWED.
 * Chứa thêm releaseBooking(): nhả phòng gắn với cập nhật trạng thái có điều kiện,
 * được dùng chung bởi job hết hạn (HoldSweeper) và về sau bởi cancel/compensation.
 */
public class BookingHandler implements HttpHandler {
    private static final String DB_URL = "jdbc:postgresql://" + System.getenv().getOrDefault("DB_HOST", "localhost") + ":" +
            System.getenv().getOrDefault("DB_PORT", "5432") + "/" + System.getenv().getOrDefault("DB_NAME", "booking_db");
    private static final String DB_USER = System.getenv().getOrDefault("DB_USER", "booking_user");
    private static final String DB_PASS = System.getenv().getOrDefault("DB_PASSWORD", "");
    private static final long HOLD_SECONDS = Long.parseLong(System.getenv().getOrDefault("HOLD_SECONDS", "600"));

    /** Thông tin kết nối DB dùng chung cho các handler nội bộ khác của cùng service. */
    static String dbUrl() { return DB_URL; }
    static String dbUser() { return DB_USER; }
    static String dbPass() { return DB_PASS; }

    /** Các giá trị status hợp lệ dùng cho bộ lọc ?status= của GET /bookings. */
    private static final Set<String> VALID_STATUSES = Set.of(
            "HOLD", "OTP_SENT", "CONFIRMED", "CANCELLED", "EXPIRED", "FAILED");

    /** Định dạng thời điểm ISO 8601 UTC có chữ Z theo api-contract. */
    private static String isoZ(Instant instant) {
        return DateTimeFormatter.ISO_INSTANT.format(instant.truncatedTo(ChronoUnit.SECONDS));
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        Server.initRequestId(exchange);
        Server.logRequest(exchange);
        String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);
        String path = exchange.getRequestURI().getPath();
        try {
            // GET /admin/bookings — ADMIN xem mọi booking (lọc status, hotelId)
            if (path.equals("/admin/bookings")) {
                if (!method.equals("GET")) {
                    throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                handleAdminBookings(exchange);
                return;
            }
            // GET /partner/hotels/{id}/bookings — PARTNER xem booking của khách sạn mình
            if (path.startsWith("/partner/hotels/") && path.endsWith("/bookings")) {
                if (!method.equals("GET")) {
                    throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                String hotelIdSegment = path.substring("/partner/hotels/".length(),
                        path.length() - "/bookings".length());
                handlePartnerBookings(exchange, hotelIdSegment);
                return;
            }
            // Chỉ chấp nhận /bookings hoặc /bookings/... (context "/bookings" cũng khớp
            // các đường lạ như /bookingsXXX, các đường đó trả 404)
            if (!path.equals("/bookings") && !path.startsWith("/bookings/")) {
                throw new HttpException(404, "NOT_FOUND", "Đường dẫn không tồn tại", Map.of());
            }
            String rest = path.length() <= "/bookings".length() ? "" : path.substring("/bookings/".length());
            String[] segments = rest.isEmpty() ? new String[0] : rest.split("/");

            if (segments.length == 0) {
                // /bookings
                switch (method) {
                    case "POST" -> handleCreateBooking(exchange);
                    case "GET" -> handleListBookings(exchange);
                    default -> throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                return;
            }
            if (segments.length == 1) {
                // /bookings/{id}
                if (!method.equals("GET")) {
                    throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                handleGetBooking(exchange, segments[0]);
                return;
            }
            if (segments.length == 2 && segments[1].equals("confirm")) {
                // POST /bookings/{id}/confirm — bước S1 của saga (HOLD -> OTP_SENT)
                if (!method.equals("POST")) {
                    throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                handleConfirmBooking(exchange, segments[0]);
                return;
            }
            if (segments.length == 2 && segments[1].equals("verify-otp")) {
                // POST /bookings/{id}/verify-otp — bước S2 của saga (OTP_SENT -> CONFIRMED)
                if (!method.equals("POST")) {
                    throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                handleVerifyOtpBooking(exchange, segments[0]);
                return;
            }
            if (segments.length == 2 && segments[1].equals("cancel")) {
                // POST /bookings/{id}/cancel — bước S3 của saga (CONFIRMED -> CANCELLED)
                if (!method.equals("POST")) {
                    throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                }
                handleCancelBooking(exchange, segments[0]);
                return;
            }
            throw new HttpException(404, "NOT_FOUND", "Đường dẫn không tồn tại", Map.of());
        } catch (HttpException he) {
            Server.sendError(exchange, he.getHttpStatus(), he.getCode(), he.getMessage(), he.getDetails());
        } catch (Exception e) {
            System.out.println("[booking] Lỗi không mong muốn khi xử lý " + method + " " + path + ": " + e);
            e.printStackTrace();
            Server.sendError(exchange, 500, "INTERNAL_ERROR", "Lỗi nội bộ", Map.of());
        }
    }

    // ------------------------------------------------------------------
    // POST /bookings — tạo booking HOLD
    // ------------------------------------------------------------------

    private void handleCreateBooking(HttpExchange exchange) throws IOException, HttpException {
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Identity id = Identity.fromHeaders(exchange);
        id.requireGuest();

        // JSON sai cú pháp là 400 VALIDATION_ERROR, không phải 500
        Object parsed;
        try {
            parsed = Json.parse(body);
        } catch (Exception pe) {
            throw new HttpException(400, "VALIDATION_ERROR", "Body không phải JSON hợp lệ", Map.of());
        }
        if (!(parsed instanceof Map)) {
            throw new HttpException(400, "VALIDATION_ERROR", "Body phải là JSON object", Map.of());
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> json = (Map<String, Object>) parsed;

        // Validate kiểu dữ liệu: sai kiểu hoặc thiếu trường → 400
        Object guestNameObj = json.get("guestName");
        Object guestPhoneObj = json.get("guestPhone");
        Object checkInObj = json.get("checkIn");
        Object checkOutObj = json.get("checkOut");
        Object roomTypeIdObj = json.get("roomTypeId");
        Object guestsObj = json.get("guests");
        if (!(guestNameObj instanceof String) || !(guestPhoneObj instanceof String)
                || !(checkInObj instanceof String) || !(checkOutObj instanceof String)
                || !(roomTypeIdObj instanceof Number) || !(guestsObj instanceof Number)) {
            throw new HttpException(400, "VALIDATION_ERROR", "Thiếu hoặc sai kiểu dữ liệu trường", Map.of());
        }
        String guestName = (String) guestNameObj;
        String guestPhone = (String) guestPhoneObj;
        String checkInStr = (String) checkInObj;
        String checkOutStr = (String) checkOutObj;
        if (guestName.length() < 1 || guestName.length() > 100) {
            throw new HttpException(400, "VALIDATION_ERROR", "guestName độ dài không hợp lệ (1-100 ký tự)", Map.of());
        }
        if (!guestPhone.matches("\\d{9,11}")) {
            throw new HttpException(400, "VALIDATION_ERROR", "guestPhone phải gồm 9-11 chữ số", Map.of());
        }
        int guests = ((Number) guestsObj).intValue();
        if (guests < 1) {
            throw new HttpException(400, "VALIDATION_ERROR", "guests phải ít nhất 1", Map.of());
        }
        // Sai định dạng ngày (không phải YYYY-MM-DD) là 400; ngày hợp lệ nhưng
        // vi phạm nghiệp vụ (quá khứ, đảo chiều, quá 30 đêm) là 422
        LocalDate checkIn;
        LocalDate checkOut;
        try {
            checkIn = LocalDate.parse(checkInStr);
            checkOut = LocalDate.parse(checkOutStr);
        } catch (DateTimeParseException e) {
            throw new HttpException(400, "VALIDATION_ERROR", "checkIn/checkOut phải có định dạng YYYY-MM-DD", Map.of());
        }
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh"));
        if (checkIn.isBefore(today)) {
            throw new HttpException(422, "INVALID_DATES", "Ngày nhận phòng không được trước hôm nay", Map.of());
        }
        if (!checkOut.isAfter(checkIn)) {
            throw new HttpException(422, "INVALID_DATES", "Ngày trả phòng phải sau ngày nhận phòng", Map.of());
        }
        long nights = ChronoUnit.DAYS.between(checkIn, checkOut);
        if (nights > 30) {
            throw new HttpException(422, "INVALID_DATES", "Quá tối đa 30 đêm", Map.of());
        }
        long roomTypeId = ((Number) roomTypeIdObj).longValue();

        // Gọi hotel-service TRƯỚC khi mở kết nối DB (không giữ kết nối DB chờ HTTP)
        String roomInfoJson = new HotelClient().getRoomType(String.valueOf(roomTypeId),
                (String) exchange.getAttribute("requestId"));
        Object roomParsed;
        try {
            roomParsed = Json.parse(roomInfoJson);
        } catch (Exception pe) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi hotel-service không phải JSON hợp lệ", Map.of());
        }
        if (!(roomParsed instanceof Map)) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi hotel-service không đúng cấu trúc", Map.of());
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> roomInfoMap = (Map<String, Object>) roomParsed;
        // Cấu trúc response hotel-service theo hợp đồng:
        // { id, name, capacity, pricePerNight, totalRooms,
        //   hotel: { id, name, ownerId, status } }
        // status và hotelName nằm trong object lồng "hotel", không phải root.
        @SuppressWarnings("unchecked")
        Map<String, Object> hotelInfo = (Map<String, Object>) roomInfoMap.get("hotel");
        if (hotelInfo == null) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi hotel-service thiếu trường hotel", Map.of());
        }
        String status = (String) hotelInfo.get("status");
        if (!"APPROVED".equalsIgnoreCase(status)) {
            throw new HttpException(422, "HOTEL_NOT_AVAILABLE", "Khách sạn không nhận đặt phòng", Map.of());
        }
        Number priceNum = (Number) roomInfoMap.get("pricePerNight");
        Number capacityNum = (Number) roomInfoMap.get("capacity");
        Number totalRoomsNum = (Number) roomInfoMap.get("totalRooms");
        Number ownerIdNum = (Number) hotelInfo.get("ownerId");
        Number hotelIdNum = (Number) hotelInfo.get("id");
        if (priceNum == null || capacityNum == null || totalRoomsNum == null
                || ownerIdNum == null || hotelIdNum == null) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi hotel-service thiếu trường dữ liệu", Map.of());
        }
        long price = priceNum.longValue();
        int capacity = capacityNum.intValue();
        int totalRooms = totalRoomsNum.intValue();
        long ownerId = ownerIdNum.longValue();
        long hotelId = hotelIdNum.longValue();
        String hotelName = (String) hotelInfo.get("name");
        String roomName = (String) roomInfoMap.get("name");
        if (guests > capacity) {
            throw new HttpException(422, "GUESTS_EXCEED_CAPACITY", "Số khách vượt sức chứa loại phòng", Map.of());
        }

        long totalAmount = price * nights;
        Instant holdExpires = Instant.now().plusSeconds(HOLD_SECONDS);
        long bookingId;
        Instant createdAt;
        Instant updatedAt;

        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS)) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement insertBooking = conn.prepareStatement(
                        "INSERT INTO bookings " +
                        "(user_id, hotel_id, owner_id, room_type_id, hotel_name, room_type_name, " +
                        " check_in, check_out, nights, guests, price_per_night, total_amount, " +
                        " guest_name, guest_phone, status, hold_expires_at) " +
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        Statement.RETURN_GENERATED_KEYS)) {
                    insertBooking.setLong(1, Long.parseLong(id.userId));
                    insertBooking.setLong(2, hotelId);
                    insertBooking.setLong(3, ownerId);
                    insertBooking.setLong(4, roomTypeId);
                    insertBooking.setString(5, hotelName);
                    insertBooking.setString(6, roomName);
                    insertBooking.setDate(7, Date.valueOf(checkIn));
                    insertBooking.setDate(8, Date.valueOf(checkOut));
                    insertBooking.setInt(9, (int) nights);
                    insertBooking.setInt(10, guests);
                    insertBooking.setLong(11, price);
                    insertBooking.setLong(12, totalAmount);
                    insertBooking.setString(13, guestName);
                    insertBooking.setString(14, guestPhone);
                    insertBooking.setString(15, "HOLD");
                    insertBooking.setTimestamp(16, Timestamp.from(holdExpires));
                    insertBooking.executeUpdate();
                    try (ResultSet rs = insertBooking.getGeneratedKeys()) {
                        if (!rs.next()) throw new SQLException("Không lấy được booking id");
                        bookingId = rs.getLong(1);
                    }
                }
                // Lấy created_at/updated_at do DB sinh để trả đủ đối tượng Booking
                try (PreparedStatement getTs = conn.prepareStatement(
                        "SELECT created_at, updated_at FROM bookings WHERE id = ?")) {
                    getTs.setLong(1, bookingId);
                    try (ResultSet trs = getTs.executeQuery()) {
                        if (!trs.next()) throw new SQLException("Không đọc được booking vừa tạo");
                        createdAt = trs.getTimestamp("created_at").toInstant();
                        updatedAt = trs.getTimestamp("updated_at").toInstant();
                    }
                }
                try (PreparedStatement insertNight = conn.prepareStatement(
                        "INSERT INTO booking_nights (booking_id, room_type_id, stay_date) VALUES (?,?,?)");
                     // Tạo sẵn hàng tồn kho cho đêm chưa có (total lấy từ hotel-service).
                     PreparedStatement upsertInv = conn.prepareStatement(
                        "INSERT INTO room_inventory (room_type_id, stay_date, total, booked) " +
                        "VALUES (?,?,?,0) ON CONFLICT (room_type_id, stay_date) DO NOTHING");
                     // UPDATE CÓ ĐIỀU KIỆN booked < total là chốt chặn chống bán quá phòng:
                     // nếu đêm đã đầy, điều kiện sai → affected = 0 → rollback toàn bộ,
                     // không bao giờ để booking được tạo mà thiếu một đêm nào đó.
                     PreparedStatement updateInv = conn.prepareStatement(
                        "UPDATE room_inventory SET booked = booked + 1 " +
                        "WHERE room_type_id=? AND stay_date=? AND booked < total")) {
                    // Duyệt từng đêm THEO THỨ TỪ NGÀY TĂNG DẦN: mọi transaction đồng thời
                    // đều khoá các hàng room_inventory theo cùng một thứ tự nên không
                    // khoá chéo nhau → không xảy ra deadlock.
                    LocalDate day = checkIn;
                    while (day.isBefore(checkOut)) {
                        upsertInv.setLong(1, roomTypeId);
                        upsertInv.setDate(2, Date.valueOf(day));
                        upsertInv.setInt(3, totalRooms);
                        upsertInv.executeUpdate();
                        insertNight.setLong(1, bookingId);
                        insertNight.setLong(2, roomTypeId);
                        insertNight.setDate(3, Date.valueOf(day));
                        insertNight.executeUpdate();
                        updateInv.setLong(1, roomTypeId);
                        updateInv.setDate(2, Date.valueOf(day));
                        int affected = updateInv.executeUpdate();
                        if (affected == 0) {
                            // Đêm này hết phòng: trả 409, connection đóng sẽ rollback
                            // toàn bộ transaction (booking + các đêm đã tăng dở bị huỷ).
                            throw new HttpException(409, "ROOM_UNAVAILABLE",
                                    "Không đủ phòng cho mọi đêm", Map.of());
                        }
                        day = day.plusDays(1);
                    }
                }
                conn.commit();
            } catch (Exception tx) {
                // Mọi lỗi trong transaction: rollback toàn bộ rồi mới ném tiếp
                try { conn.rollback(); } catch (SQLException ignore) {}
                throw tx;
            }
        } catch (HttpException he) {
            throw he;
        } catch (Exception db) {
            throw new RuntimeException("Lỗi DB khi tạo booking", db);
        }

        // Đối tượng Booking đúng hợp đồng (đủ 18 trường, thời điểm ISO UTC có Z)
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("id", bookingId);
        resp.put("userId", Long.parseLong(id.userId));
        resp.put("hotelId", hotelId);
        resp.put("hotelName", hotelName);
        resp.put("roomTypeId", roomTypeId);
        resp.put("roomTypeName", roomName);
        resp.put("checkIn", checkIn.toString());
        resp.put("checkOut", checkOut.toString());
        resp.put("nights", nights);
        resp.put("guests", guests);
        resp.put("pricePerNight", price);
        resp.put("totalAmount", totalAmount);
        resp.put("guestName", guestName);
        resp.put("guestPhone", guestPhone);
        resp.put("status", "HOLD");
        resp.put("holdExpiresAt", isoZ(holdExpires));
        resp.put("createdAt", isoZ(createdAt));
        resp.put("updatedAt", isoZ(updatedAt));
        Server.sendJson(exchange, 201, resp);
    }

    // ------------------------------------------------------------------
    // GET /bookings — danh sách booking của chính người dùng
    // ------------------------------------------------------------------

    private void handleListBookings(HttpExchange exchange) throws IOException, HttpException {
        Identity id = Identity.fromHeaders(exchange);
        id.requireGuest();

        // Bộ lọc ?status= tuỳ chọn: giá trị không nằm trong danh sách → 400
        String statusFilter = null;
        String query = exchange.getRequestURI().getRawQuery();
        if (query != null && !query.isBlank()) {
            for (String part : query.split("&")) {
                int eq = part.indexOf('=');
                String key = eq < 0 ? part : part.substring(0, eq);
                String value = eq < 0 ? "" : part.substring(eq + 1);
                if (key.equals("status")) {
                    statusFilter = value;
                }
            }
        }
        if (statusFilter != null && !VALID_STATUSES.contains(statusFilter)) {
            throw new HttpException(400, "VALIDATION_ERROR",
                    "status không hợp lệ (HOLD, OTP_SENT, CONFIRMED, CANCELLED, EXPIRED, FAILED)", Map.of());
        }

        List<Map<String, Object>> items = new ArrayList<>();
        String sql = "SELECT * FROM bookings WHERE user_id = ?" +
                (statusFilter != null ? " AND status = ?" : "") +
                " ORDER BY created_at DESC, id DESC";
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setLong(1, Long.parseLong(id.userId));
            if (statusFilter != null) ps.setString(2, statusFilter);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    items.add(mapBooking(rs));
                }
            }
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi đọc danh sách booking", e);
        }
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("items", items);
        Server.sendJson(exchange, 200, resp);
    }

    // ------------------------------------------------------------------
    // GET /bookings/{id} — chi tiết booking của chính người dùng
    // ------------------------------------------------------------------

    private void handleGetBooking(HttpExchange exchange, String idSegment) throws IOException, HttpException {
        Identity id = Identity.fromHeaders(exchange);
        id.requireGuest();

        // id không phải số: coi như không tồn tại → 404 (không phải 400,
        // vì hợp đồng quy định id sai định dạng trả 404 để không lộ dữ liệu)
        long bookingId;
        try {
            bookingId = Long.parseLong(idSegment);
        } catch (NumberFormatException e) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }

        Map<String, Object> booking = null;
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement("SELECT * FROM bookings WHERE id = ?")) {
            ps.setLong(1, bookingId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    booking = mapBooking(rs);
                }
            }
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi đọc booking", e);
        }
        // Không tồn tại HOẶC của người khác: đều 404 để không lộ sự tồn tại của booking
        if (booking == null || !String.valueOf(booking.get("userId")).equals(id.userId)) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }
        Server.sendJson(exchange, 200, booking);
    }

    // ------------------------------------------------------------------
    // POST /bookings/{id}/confirm — bước S1 của saga (HOLD -> OTP_SENT)
    // ------------------------------------------------------------------

    /**
     * Thứ tự kiểm tra theo hợp đồng:
     * 404 (không tồn tại / không phải của mình) -> 409 (sai trạng thái)
     * -> 410 (giữ chỗ hết hạn, đồng thời releaseBooking về EXPIRED, cho phép từ HOLD/OTP_SENT)
     * -> 422 (số dư không đủ) -> gửi OTP (chuyển nguyên 429/502/503 từ otp-service)
     * -> UPDATE có điều kiện sang OTP_SENT (0 dòng -> 410).
     * Kết nối DB luôn đóng trước khi gọi service khác (không giữ kết nối DB chờ mạng).
     */
    private void handleConfirmBooking(HttpExchange exchange, String idSegment) throws IOException, HttpException {
        String requestId = (String) exchange.getAttribute("requestId");
        Identity id = Identity.fromHeaders(exchange);
        id.requireGuest();
        // Confirm không có body: đọc và bỏ qua để không để kết nối treo
        exchange.getRequestBody().readAllBytes();
        long bookingId;
        try {
            bookingId = Long.parseLong(idSegment);
        } catch (NumberFormatException e) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }
        long userId = Long.parseLong(id.userId);

        // Đọc booking bằng kết nối ngắn rồi đóng NGAY trước khi gọi service khác
        Map<String, Object> booking;
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement("SELECT * FROM bookings WHERE id = ?")) {
            ps.setLong(1, bookingId);
            try (ResultSet rs = ps.executeQuery()) {
                booking = rs.next() ? mapBooking(rs) : null;
            }
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi đọc booking", e);
        }
        // Không tồn tại HOẶC của người khác: đều 404 để không lộ sự tồn tại
        if (booking == null || !String.valueOf(booking.get("userId")).equals(id.userId)) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }
        String status = (String) booking.get("status");
        if (!"HOLD".equals(status) && !"OTP_SENT".equals(status)) {
            throw new HttpException(409, "INVALID_STATE", "Booking không thể xác nhận ở trạng thái hiện tại", Map.of());
        }
        String holdExpiresStr = (String) booking.get("holdExpiresAt");
        if (holdExpiresStr != null && Instant.parse(holdExpiresStr).isBefore(Instant.now())) {
            // Quá hạn giữ chỗ: về EXPIRED kèm nhả phòng (releaseBooking chỉ nhả đúng
            // một lần dù có nhiều luồng/job gọi cùng lúc) rồi trả 410
            releaseBooking(bookingId, "EXPIRED", List.of("HOLD", "OTP_SENT"));
            throw new HttpException(410, "HOLD_EXPIRED", "Giữ chỗ đã hết hạn", Map.of());
        }
        long totalAmount = ((Number) booking.get("totalAmount")).longValue();

        // 1) Kiểm tra số dư qua payment-service (kết nối DB đã đóng từ trước)
        DownstreamResponse wallet = new PaymentClient().getWallet(userId, requestId);
        if (wallet.status() != 200) throw downstreamError(wallet, "payment-service trả lỗi");
        Map<String, Object> walletMap = asMap(wallet.body(), "payment-service");
        Number balanceNum = (Number) walletMap.get("balance");
        if (balanceNum == null) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi payment-service thiếu balance", Map.of());
        }
        if (balanceNum.longValue() < totalAmount) {
            // Thiếu số dư: booking giữ nguyên HOLD, trả 422
            throw new HttpException(422, "INSUFFICIENT_BALANCE", "Số dư không đủ để thanh toán", Map.of());
        }

        // 2) Lấy email và họ tên người nhận OTP từ auth-service (người trả tiền là chủ booking)
        DownstreamResponse user = new AuthClient().getUser(String.valueOf(userId), requestId);
        if (user.status() != 200) throw downstreamError(user, "auth-service trả lỗi");
        Map<String, Object> userMap = asMap(user.body(), "auth-service");
        String email = (String) userMap.get("email");
        String fullName = (String) userMap.get("fullName");
        if (email == null || fullName == null) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi auth-service thiếu email/fullName", Map.of());
        }

        // 3) Gọi otp-service gửi OTP; 429 OTP_RESEND_TOO_SOON, 502 EMAIL_SEND_FAILED, 503
        //    được chuyển NGUYÊN status/code/message/details cho client
        DownstreamResponse otp = new OtpClient().sendOtp(bookingId, email, fullName, requestId);
        if (otp.status() != 200) throw downstreamError(otp, "otp-service trả lỗi");
        Map<String, Object> otpMap = asMap(otp.body(), "otp-service");
        Number expNum = (Number) otpMap.get("expiresInSeconds");
        String sentTo = (String) otpMap.get("sentTo");
        if (sentTo == null) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi otp-service thiếu sentTo", Map.of());
        }

        // 4) Chuyển sang OTP_SENT CÓ ĐIỀU KIỆN: chỉ khi vẫn còn HOLD/OTP_SENT và chưa
        //    hết hạn — chống race với job hết hạn (HoldSweeper) và confirm song song.
        //    (Không nhả phòng ở đây: OTP_SENT vẫn phải giữ chỗ chờ thanh toán.)
        int updated;
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE bookings SET status = 'OTP_SENT', updated_at = now() " +
                     "WHERE id = ? AND status IN ('HOLD','OTP_SENT') AND hold_expires_at > now()")) {
            ps.setLong(1, bookingId);
            updated = ps.executeUpdate();
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi chuyển OTP_SENT", e);
        }
        if (updated == 0) {
            // Giữ chỗ đã hết hạn trong lúc gọi service: về EXPIRED + nhả phòng, trả 410
            releaseBooking(bookingId, "EXPIRED", List.of("HOLD", "OTP_SENT"));
            throw new HttpException(410, "HOLD_EXPIRED", "Giữ chỗ đã hết hạn", Map.of());
        }

        // 5) Trả đúng hợp đồng: booking (đã OTP_SENT) + thông tin OTP
        Map<String, Object> bookingJson;
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement("SELECT * FROM bookings WHERE id = ?")) {
            ps.setLong(1, bookingId);
            try (ResultSet rs = ps.executeQuery()) {
                bookingJson = rs.next() ? mapBooking(rs) : null;
            }
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi đọc lại booking", e);
        }
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("booking", bookingJson);
        Map<String, Object> otpOut = new LinkedHashMap<>();
        otpOut.put("expiresInSeconds", expNum != null ? expNum.longValue() : 300L);
        otpOut.put("sentTo", sentTo);
        resp.put("otp", otpOut);
        Server.sendJson(exchange, 200, resp);
    }

    // ------------------------------------------------------------------
    // POST /bookings/{id}/verify-otp — bước S2 của saga (OTP_SENT -> CONFIRMED)
    // ------------------------------------------------------------------

    /** Executor riêng cho email xác nhận: gửi nền, không chặn luồng HTTP hay sweeper. */
    private static final java.util.concurrent.ExecutorService EMAIL_EXECUTOR =
            java.util.concurrent.Executors.newCachedThreadPool(r -> {
                Thread t = new Thread(r, "email-notify");
                t.setDaemon(true);
                return t;
            });

    /**
     * Gửi email xác nhận BẤT ĐỒNG BỘ sau khi booking CONFIRMED (gọi từ verify-otp
     * và từ HoldSweeper khi đối soát). Lỗi gửi email chỉ ghi log, KHÔNG ảnh hưởng
     * kết quả giao dịch: tiền đã trừ, phòng đã giữ — hợp đồng quy định rõ điều này.
     */
    static void sendConfirmationEmailAsync(long bookingId, String requestId) {
        EMAIL_EXECUTOR.submit(() -> {
            try {
                Map<String, Object> b = loadBookingById(bookingId);
                if (b == null) return;
                long userId = ((Number) b.get("userId")).longValue();
                DownstreamResponse user = new AuthClient().getUser(String.valueOf(userId), requestId);
                if (user.status() != 200) {
                    System.out.println("[booking] Không lấy được thông tin user " + userId
                            + " để gửi email xác nhận booking " + bookingId + " (bỏ qua)");
                    return;
                }
                Map<String, Object> um = asMap(user.body(), "auth-service");
                String email = (String) um.get("email");
                String fullName = (String) um.get("fullName");
                if (email == null || fullName == null) {
                    System.out.println("[booking] auth-service thiếu email/fullName cho booking " + bookingId + " (bỏ qua)");
                    return;
                }
                DownstreamResponse r = new OtpClient().notifyBookingConfirmed(
                        "BOOKING_CONFIRMED", email, fullName, b, null, requestId);
                System.out.println("[booking] Email xác nhận booking " + bookingId + ": HTTP " + r.status());
            } catch (Exception e) {
                // Lỗi email KHÔNG làm hỏng giao dịch, chỉ ghi log
                System.out.println("[booking] Gửi email xác nhận booking " + bookingId + " thất bại (bỏ qua): " + e.getMessage());
            }
        });
    }

    /** Nạp booking theo id (kết nối mở-đóng gọn trong hàm); trả null nếu không tồn tại. */
    static Map<String, Object> loadBookingById(long bookingId) {
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement("SELECT * FROM bookings WHERE id = ?")) {
            ps.setLong(1, bookingId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? mapBooking(rs) : null;
            }
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi đọc booking", e);
        }
    }

    /**
     * Thứ tự xử lý theo hợp đồng:
     * 404 (không tồn tại/không phải của mình) -> 400 (otp không đúng 6 chữ số)
     * -> 409 (trạng thái khác OTP_SENT) -> 410 (giữ chỗ hết hạn)
     * -> kiểm tra OTP (chuyển nguyên 400/410/429 từ otp-service)
     * -> gia hạn giữ chỗ chống job hết hạn -> trừ tiền idempotent "pay-{id}"
     * -> CONFIRMED (+ email async) hoặc bù trừ (refund khi thua race, FAILED khi thiếu số dư).
     * Lỗi mạng khi trừ tiền KHÔNG được coi là thất bại — trả 503, đối soát sau.
     */
    private void handleVerifyOtpBooking(HttpExchange exchange, String idSegment) throws IOException, HttpException {
        String requestId = (String) exchange.getAttribute("requestId");
        Identity id = Identity.fromHeaders(exchange);
        id.requireGuest();
        long bookingId;
        try {
            bookingId = Long.parseLong(idSegment);
        } catch (NumberFormatException e) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }
        long userId = Long.parseLong(id.userId);

        // 1) Đọc booking bằng kết nối ngắn rồi đóng NGAY trước khi gọi mạng
        Map<String, Object> booking = loadBookingById(bookingId);
        if (booking == null || !String.valueOf(booking.get("userId")).equals(id.userId)) {
            // Không tồn tại HOẶC của người khác: đều 404 để không lộ sự tồn tại
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }

        // 2) Body {"otp": "123456"} — thiếu/sai kiểu/không đúng 6 chữ số là 400
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Object parsed;
        try {
            parsed = Json.parse(body);
        } catch (Exception pe) {
            throw new HttpException(400, "VALIDATION_ERROR", "Body không phải JSON hợp lệ", Map.of());
        }
        String otp;
        if (parsed instanceof Map) {
            @SuppressWarnings("unchecked")
            Map<String, Object> json = (Map<String, Object>) parsed;
            otp = json.get("otp") instanceof String s ? s : null;
        } else {
            otp = null;
        }
        if (otp == null || !otp.matches("\\d{6}")) {
            throw new HttpException(400, "VALIDATION_ERROR", "otp phải là chuỗi 6 chữ số", Map.of());
        }

        // 3) Trạng thái: chỉ OTP_SENT được verify (HOLD là chưa confirm → 409)
        String status = (String) booking.get("status");
        if (!"OTP_SENT".equals(status)) {
            throw new HttpException(409, "INVALID_STATE", "Booking không ở trạng thái chờ OTP", Map.of());
        }

        // 4) Hết hạn giữ chỗ -> 410. KHÔNG nhả phòng ở đây: sweeper sẽ ĐỐI SOÁT với
        //    payment trước khi expire (có thể tiền đã trừ mà booking kẹt OTP_SENT).
        String holdExpiresStr = (String) booking.get("holdExpiresAt");
        if (holdExpiresStr != null && Instant.parse(holdExpiresStr).isBefore(Instant.now())) {
            throw new HttpException(410, "HOLD_EXPIRED", "Giữ chỗ đã hết hạn", Map.of());
        }
        long totalAmount = ((Number) booking.get("totalAmount")).longValue();

        // 5) Kiểm tra OTP: 400 OTP_INVALID (kèm details.remainingAttempts),
        //    410 OTP_EXPIRED, 429 OTP_LOCKED được chuyển NGUYÊN từ otp-service.
        //    Lỗi mạng/timeout -> InternalClient ném 503, không đổi trạng thái.
        DownstreamResponse verify = new OtpClient().verifyOtp(bookingId, otp, requestId);
        if (verify.status() != 200) throw downstreamError(verify, "otp-service trả lỗi");

        // 6) BẢO VỆ CHỐNG JOB HẾT HẠN: ngay sau khi OTP đúng, gia hạn giữ chỗ thêm
        //    ít nhất 2 phút. VÌ SAO CẦN: job quét có thể thấy booking OTP_SENT quá hạn
        //    và chuyển EXPIRED + NHẢ PHÒNG đúng lúc ta đang gọi payment trừ tiền —
        //    kết quả là booking CONFIRMED (đã trừ tiền) nhưng phòng lại trống và có thể
        //    bị bán cho người khác. Chỉ gia hạn khi còn OTP_SENT và chưa hết hạn;
        //    0 dòng nghĩa là job đã xử lý xong booking này — trả 410.
        int extended;
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE bookings SET hold_expires_at = GREATEST(hold_expires_at, now() + interval '2 minutes') " +
                     "WHERE id = ? AND status = 'OTP_SENT' AND hold_expires_at > now()")) {
            ps.setLong(1, bookingId);
            extended = ps.executeUpdate();
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi gia hạn giữ chỗ", e);
        }
        if (extended == 0) {
            throw new HttpException(410, "HOLD_EXPIRED", "Giữ chỗ đã hết hạn", Map.of());
        }

        // 7) Trừ tiền IDEMPOTENT: VÌ SAO DÙNG key "pay-{bookingId}" — mỗi booking chỉ có
        //    đúng một key nên dù pay được gọi lại bao nhiêu lần (mạng chậm, client retry,
        //    sweeper đối soát) payment-service cũng chỉ trừ đúng MỘT lần và trả lại
        //    kết quả cũ với replayed=true; không bao giờ trừ hai lần cho một booking.
        DownstreamResponse pay = new PaymentClient().pay(userId, totalAmount, bookingId, "pay-" + bookingId, requestId);
        if (pay.status() == 200) {
            Map<String, Object> payMap = asMap(pay.body(), "payment-service");
            Number txNum = (Number) payMap.get("transactionId");
            Number amountNum = (Number) payMap.get("amount");
            Number balanceNum = (Number) payMap.get("balanceAfter");
            if (txNum == null || amountNum == null || balanceNum == null) {
                throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi payment-service thiếu trường giao dịch", Map.of());
            }
            // Chuyển sang CONFIRMED có điều kiện: chỉ khi vẫn còn OTP_SENT (chống race
            // với job hết hạn hoặc một verify song song khác)
            int updated;
            try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
                 PreparedStatement ps = conn.prepareStatement(
                         "UPDATE bookings SET status = 'CONFIRMED', updated_at = now() " +
                         "WHERE id = ? AND status = 'OTP_SENT'")) {
                ps.setLong(1, bookingId);
                updated = ps.executeUpdate();
            } catch (SQLException e) {
                throw new RuntimeException("Lỗi DB khi chuyển CONFIRMED", e);
            }
            if (updated == 0) {
                // Thua race: ai đó đã đổi trạng thái (job expire / verify song song)
                // trong lúc ta trừ tiền — tiền vừa trừ là THỪA, hoàn lại ngay bằng
                // refund cùng quy ước idempotent "refund-{bookingId}".
                try {
                    new PaymentClient().refund(userId, totalAmount, bookingId, "refund-" + bookingId, requestId);
                } catch (Exception re) {
                    System.out.println("[booking] Refund bù trừ booking " + bookingId + " lỗi (sweeper sẽ đối soát): " + re.getMessage());
                }
                throw new HttpException(409, "INVALID_STATE", "Booking không còn ở trạng thái chờ OTP", Map.of());
            }
            // Gửi email xác nhận bất đồng bộ — lỗi email không ảnh hưởng kết quả
            sendConfirmationEmailAsync(bookingId, requestId);
            Map<String, Object> bookingJson = loadBookingById(bookingId);
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("booking", bookingJson);
            Map<String, Object> paymentOut = new LinkedHashMap<>();
            paymentOut.put("transactionId", txNum.longValue());
            paymentOut.put("amount", amountNum.longValue());
            paymentOut.put("balanceAfter", balanceNum.longValue());
            resp.put("payment", paymentOut);
            Server.sendJson(exchange, 200, resp);
        } else if (pay.status() == 422) {
            // Không đủ số dư: BÙ TRỪ — booking về FAILED và NHẢ PHÒNG ngay
            // (releaseBooking chỉ nhả đúng một lần nhờ UPDATE có điều kiện)
            releaseBooking(bookingId, "FAILED", List.of("OTP_SENT"));
            throw new HttpException(422, "INSUFFICIENT_BALANCE", "Số dư không đủ để thanh toán", Map.of());
        } else {
            // Mã không lường trước từ payment-service
            throw new HttpException(502, "DOWNSTREAM_ERROR",
                    "payment-service trả mã không mong đợi: " + pay.status(), Map.of());
        }
        // Lưu ý: HttpException 503 SERVICE_UNAVAILABLE từ PaymentClient.pay (timeout,
        // mất kết nối) được NÉM NGUYÊN VẸN lên handler cha — không bù trừ, không đổi
        // trạng thái. VÌ SAO LỖI MẠNG KHÔNG PHẢI THẤT BẠI: khi timeout ta KHÔNG biết
        // tiền đã trừ hay chưa; nếu vội vàng coi là thất bại và nhả phòng thì khi tiền
        // thực sự đã bị trừ, khách mất tiền mà phòng cũng mất. Client gọi lại verify
        // (pay cùng key là an toàn vì idempotent) hoặc sweeper sẽ đối soát bằng
        // GET /internal/payments/by-key để đưa booking về trạng thái đúng.
    }

    /**
     * Gửi email HUỶ bất đồng bộ sau khi booking CANCELLED (gọi từ cancel và các
     * luồng saga sau này). Lỗi gửi email chỉ ghi log, không ảnh hưởng kết quả.
     */
    static void sendCancellationEmailAsync(long bookingId, long refundAmount, String requestId) {
        EMAIL_EXECUTOR.submit(() -> {
            try {
                Map<String, Object> b = loadBookingById(bookingId);
                if (b == null) return;
                long userId = ((Number) b.get("userId")).longValue();
                DownstreamResponse user = new AuthClient().getUser(String.valueOf(userId), requestId);
                if (user.status() != 200) {
                    System.out.println("[booking] Không lấy được thông tin user " + userId
                            + " để gửi email huỷ booking " + bookingId + " (bỏ qua)");
                    return;
                }
                Map<String, Object> um = asMap(user.body(), "auth-service");
                String email = (String) um.get("email");
                String fullName = (String) um.get("fullName");
                if (email == null || fullName == null) {
                    System.out.println("[booking] auth-service thiếu email/fullName cho booking " + bookingId + " (bỏ qua)");
                    return;
                }
                DownstreamResponse r = new OtpClient().notifyBookingConfirmed(
                        "BOOKING_CANCELLED", email, fullName, b, refundAmount, requestId);
                System.out.println("[booking] Email huỷ booking " + bookingId + ": HTTP " + r.status());
            } catch (Exception e) {
                System.out.println("[booking] Gửi email huỷ booking " + bookingId + " thất bại (bỏ qua): " + e.getMessage());
            }
        });
    }

    // ------------------------------------------------------------------
    // POST /bookings/{id}/cancel — bước S3 của saga (CONFIRMED -> CANCELLED)
    // ------------------------------------------------------------------

    /**
     * Thứ tự theo hợp đồng:
     * 404 (không tồn tại / không phải của mình) -> 409 (trạng thái khác CONFIRMED)
     * -> 422 CANCEL_NOT_ALLOWED nếu đã qua mốc 14:00 (Asia/Ho_Chi_Minh) ngày check_in
     * -> hoàn tiền idempotent "refund-{id}" (≥48h đến mốc: 100%, <48h: 50% làm tròn xuống)
     * -> releaseBooking sang CANCELLED (chỉ từ CONFIRMED; thua race -> 409)
     * -> email huỷ bất đồng bộ -> 200 {"booking":..., "refund":{amount, percent, balanceAfter}}.
     * Kết nối DB luôn đóng trước khi gọi service khác.
     */
    private void handleCancelBooking(HttpExchange exchange, String idSegment) throws IOException, HttpException {
        String requestId = (String) exchange.getAttribute("requestId");
        Identity id = Identity.fromHeaders(exchange);
        id.requireGuest();
        // Cancel không có body: đọc và bỏ qua để không để kết nối treo
        exchange.getRequestBody().readAllBytes();
        long bookingId;
        try {
            bookingId = Long.parseLong(idSegment);
        } catch (NumberFormatException e) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }
        long userId = Long.parseLong(id.userId);

        // 1) Đọc booking bằng kết nối ngắn rồi đóng NGAY trước khi gọi mạng
        Map<String, Object> booking = loadBookingById(bookingId);
        if (booking == null || !String.valueOf(booking.get("userId")).equals(id.userId)) {
            // Không tồn tại HOẶC của người khác: đều 404 để không lộ sự tồn tại
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy booking", Map.of());
        }
        if (!"CONFIRMED".equals(booking.get("status"))) {
            throw new HttpException(409, "INVALID_STATE", "Chỉ huỷ được booking đã xác nhận", Map.of());
        }
        long totalAmount = ((Number) booking.get("totalAmount")).longValue();

        // 2) Mốc huỷ = 14:00 (Asia/Ho_Chi_Minh) của ngày check_in.
        //    Đã qua mốc -> 422 CANCEL_NOT_ALLOWED; còn >= 48 giờ -> hoàn 100%,
        //    còn < 48 giờ -> hoàn 50% (làm tròn xuống bằng số nguyên).
        ZoneId zone = ZoneId.of("Asia/Ho_Chi_Minh");
        ZonedDateTime now = ZonedDateTime.now(zone);
        ZonedDateTime cutoff = LocalDate.parse((String) booking.get("checkIn"))
                .atTime(14, 0).atZone(zone);
        if (!now.isBefore(cutoff)) {
            throw new HttpException(422, "CANCEL_NOT_ALLOWED", "Đã quá thời điểm được huỷ (14:00 ngày nhận phòng)", Map.of());
        }
        long secondsToCutoff = Duration.between(now, cutoff).toSeconds();
        int percent = secondsToCutoff >= 48L * 3600 ? 100 : 50;
        long refundAmount = totalAmount * percent / 100;

        // 3) Hoàn tiền IDEMPOTENT với key "refund-{bookingId}": một booking chỉ hoàn
        //    đúng một lần dù huỷ được gọi lại (mạng chậm, retry). Nếu 409
        //    IDEMPOTENCY_CONFLICT — lần huỷ trước đã hoàn với số tiền KHÁC (mốc 48h
        //    trôi qua giữa hai lần gọi) — hỏi payment bằng getByKey lấy số tiền đã
        //    hoàn trước đó và dùng tiếp số đó, không hoàn thêm.
        long refundedAmount;
        long balanceAfter;
        if (refundAmount > 0) {
            DownstreamResponse rf = new PaymentClient().refund(userId, refundAmount, bookingId, "refund-" + bookingId, requestId);
            if (rf.status() == 200) {
                Map<String, Object> rfMap = asMap(rf.body(), "payment-service");
                refundedAmount = ((Number) rfMap.get("amount")).longValue();
                Number balNum = (Number) rfMap.get("balanceAfter");
                if (balNum == null) {
                    throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi payment-service thiếu balanceAfter", Map.of());
                }
                balanceAfter = balNum.longValue();
            } else if (rf.status() == 409) {
                DownstreamResponse byKey = new PaymentClient().getPaymentByKey("refund-" + bookingId, requestId);
                if (byKey.status() != 200) {
                    throw new HttpException(502, "DOWNSTREAM_ERROR", "Không đối soát được giao dịch hoàn tiền", Map.of());
                }
                Map<String, Object> oldMap = asMap(byKey.body(), "payment-service");
                refundedAmount = ((Number) oldMap.get("amount")).longValue();
                Number balNum = (Number) oldMap.get("balanceAfter");
                balanceAfter = balNum != null ? balNum.longValue() : 0;
                // percent phản ánh tỷ lệ thực tế đã hoàn
                percent = totalAmount > 0 ? (int) Math.round(refundedAmount * 100.0 / totalAmount) : percent;
            } else {
                throw new HttpException(502, "DOWNSTREAM_ERROR",
                        "payment-service trả mã không mong đợi khi hoàn tiền: " + rf.status(), Map.of());
            }
        } else {
            // Số tiền hoàn tính ra 0: bỏ qua hoàn tiền, chỉ đọc số dư để trả response
            refundedAmount = 0;
            DownstreamResponse wallet = new PaymentClient().getWallet(userId, requestId);
            balanceAfter = wallet.status() == 200
                    ? ((Number) asMap(wallet.body(), "payment-service").get("balance")).longValue() : 0;
        }

        // 4) Nhả phòng + chuyển CANCELLED (chỉ từ CONFIRMED). releaseBooking trả false
        //    nghĩa là luồng khác đã đổi trạng thái trước (huỷ song song) -> 409;
        //    tiền đã gọi hoàn ở trên được bảo vệ bởi idempotency (replayed, không hoàn lần 2).
        boolean released = releaseBooking(bookingId, "CANCELLED", List.of("CONFIRMED"));
        if (!released) {
            throw new HttpException(409, "INVALID_STATE", "Booking đã được xử lý bởi luồng khác", Map.of());
        }

        // 5) Email huỷ bất đồng bộ kèm số tiền đã hoàn — lỗi chỉ ghi log
        sendCancellationEmailAsync(bookingId, refundedAmount, requestId);

        // 6) Trả đúng hợp đồng: booking CANCELLED + thông tin hoàn tiền
        Map<String, Object> bookingJson = loadBookingById(bookingId);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("booking", bookingJson);
        Map<String, Object> refundOut = new LinkedHashMap<>();
        refundOut.put("amount", refundedAmount);
        refundOut.put("percent", percent);
        refundOut.put("balanceAfter", balanceAfter);
        resp.put("refund", refundOut);
        Server.sendJson(exchange, 200, resp);
    }

    /** Parse body JSON thành Map; sai cú pháp là lỗi của service phía dưới (502). */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(String json, String service) throws HttpException {
        try {
            Object o = Json.parse(json);
            if (o instanceof Map) return (Map<String, Object>) o;
        } catch (Exception ignore) {}
        throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi " + service + " không phải JSON hợp lệ", Map.of());
    }

    /**
     * Chuyển phản hồi lỗi của service nội bộ thành HttpException GIỮ NGUYÊN
     * status, code, message, details (ví dụ 429 OTP_RESEND_TOO_SOON, 502 EMAIL_SEND_FAILED).
     */
    @SuppressWarnings("unchecked")
    private static HttpException downstreamError(DownstreamResponse r, String fallbackMessage) {
        try {
            Object o = Json.parse(r.body());
            if (o instanceof Map) {
                Map<String, Object> m = (Map<String, Object>) o;
                return new HttpException(r.status(),
                        m.get("code") instanceof String c ? c : "DOWNSTREAM_ERROR",
                        m.get("error") instanceof String s ? s : fallbackMessage,
                        m.get("details") instanceof Map ? (Map<String, Object>) m.get("details") : Map.of());
            }
        } catch (Exception ignore) {}
        return new HttpException(502, "DOWNSTREAM_ERROR", fallbackMessage, Map.of());
    }

    // ------------------------------------------------------------------
    // GET /partner/hotels/{id}/bookings — booking của khách sạn (PARTNER)
    // ------------------------------------------------------------------

    /**
     * Chỉ PARTNER (role khác -> 403). Gọi hotel-service GET /internal/hotels/{id}:
     * 404 -> 404 NOT_FOUND; ownerId != X-User-Id -> 403 FORBIDDEN (kiểm tra 2 lớp:
     * đúng role VÀ đúng chủ sở hữu). Trả booking của hotel_id, lọc status tuỳ chọn
     * (giá trị sai -> 400), mới nhất trước, tối đa 500 dòng.
     */
    private void handlePartnerBookings(HttpExchange exchange, String idSegment) throws IOException, HttpException {
        String requestId = (String) exchange.getAttribute("requestId");
        Identity id = Identity.fromHeaders(exchange);
        id.requireRole("PARTNER");
        long hotelId;
        try {
            hotelId = Long.parseLong(idSegment);
        } catch (NumberFormatException e) {
            throw new HttpException(404, "NOT_FOUND", "Không tìm thấy khách sạn", Map.of());
        }
        String statusFilter = statusFilterFrom(exchange);

        // Kiểm tra quyền sở hữu qua hotel-service (kết nối DB chưa mở — không giữ DB chờ mạng)
        String hotelJson = new HotelClient().getHotel(String.valueOf(hotelId), requestId);
        Map<String, Object> hotelMap = asMap(hotelJson, "hotel-service");
        Number ownerIdNum = (Number) hotelMap.get("ownerId");
        if (ownerIdNum == null) {
            throw new HttpException(502, "DOWNSTREAM_ERROR", "Phản hồi hotel-service thiếu ownerId", Map.of());
        }
        if (ownerIdNum.longValue() != Long.parseLong(id.userId)) {
            throw new HttpException(403, "FORBIDDEN", "Bạn không phải chủ sở hữu khách sạn này", Map.of());
        }

        final long hid = hotelId;
        sendBookingsQuery(exchange, "hotel_id = ?", ps -> ps.setLong(1, hid),
                statusFilter, ps -> { if (statusFilter != null) ps.setString(2, statusFilter); });
    }

    // ------------------------------------------------------------------
    // GET /admin/bookings — mọi booking (ADMIN)
    // ------------------------------------------------------------------

    /** ADMIN xem mọi booking; lọc status và hotelId tuỳ chọn (hotelId sai kiểu -> 400). */
    private void handleAdminBookings(HttpExchange exchange) throws IOException, HttpException {
        Identity id = Identity.fromHeaders(exchange);
        id.requireRole("ADMIN");
        String statusFilter = statusFilterFrom(exchange);

        // hotelId tuỳ chọn: phải là số nguyên, sai kiểu là 400
        Long hotelIdFilter = null;
        String query = exchange.getRequestURI().getRawQuery();
        if (query != null && !query.isBlank()) {
            for (String part : query.split("&")) {
                int eq = part.indexOf('=');
                String key = eq < 0 ? part : part.substring(0, eq);
                String value = eq < 0 ? "" : part.substring(eq + 1);
                if (key.equals("hotelId") && !value.isBlank()) {
                    try {
                        hotelIdFilter = Long.parseLong(value);
                    } catch (NumberFormatException e) {
                        throw new HttpException(400, "VALIDATION_ERROR", "hotelId phải là số nguyên", Map.of());
                    }
                }
            }
        }
        final Long hotelId = hotelIdFilter;
        if (hotelId != null) {
            sendBookingsQuery(exchange, "hotel_id = ?", ps -> ps.setLong(1, hotelId),
                    statusFilter, ps -> { if (statusFilter != null) ps.setString(2, statusFilter); });
        } else {
            // Không lọc theo hotelId (1=1): chỉ có duy nhất 1 tham số status nếu có lọc status -> index là 1
            sendBookingsQuery(exchange, "1=1", ps -> {},
                    statusFilter, ps -> { if (statusFilter != null) ps.setString(1, statusFilter); });
        }
    }

    /**
     * Chạy truy vấn booking chung cho partner/admin: WHERE <điều kiện> [AND status = ?]
     * ORDER BY created_at DESC, id DESC LIMIT 500, trả {"items": [Booking]}.
     */
    /** Functional interface cho lambda bind tham số, cho phép ném SQLException. */
    @FunctionalInterface
    private interface SqlBinder {
        void bind(PreparedStatement ps) throws SQLException;
    }

    private void sendBookingsQuery(HttpExchange exchange, String condSql,
                                   SqlBinder bindCond, String statusFilter, SqlBinder bindStatus)
            throws IOException, HttpException {
        List<Map<String, Object>> items = new ArrayList<>();
        String sql = "SELECT * FROM bookings WHERE " + condSql
                + (statusFilter != null ? " AND status = ?" : "")
                + " ORDER BY created_at DESC, id DESC LIMIT 500";
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement(sql)) {
            bindCond.bind(ps);
            if (statusFilter != null) bindStatus.bind(ps);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    items.add(mapBooking(rs));
                }
            }
        } catch (SQLException e) {
            throw new RuntimeException("Lỗi DB khi đọc danh sách booking", e);
        }
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("items", items);
        Server.sendJson(exchange, 200, resp);
    }

    /** Đọc tham số ?status= và kiểm tra giá trị; sai giá trị -> 400 VALIDATION_ERROR. */
    private static String statusFilterFrom(HttpExchange exchange) throws HttpException {
        String query = exchange.getRequestURI().getRawQuery();
        String statusFilter = null;
        if (query != null && !query.isBlank()) {
            for (String part : query.split("&")) {
                int eq = part.indexOf('=');
                String key = eq < 0 ? part : part.substring(0, eq);
                String value = eq < 0 ? "" : part.substring(eq + 1);
                if (key.equals("status")) {
                    statusFilter = value;
                }
            }
        }
        if (statusFilter != null && !VALID_STATUSES.contains(statusFilter)) {
            throw new HttpException(400, "VALIDATION_ERROR",
                    "status không hợp lệ (HOLD, OTP_SENT, CONFIRMED, CANCELLED, EXPIRED, FAILED)", Map.of());
        }
        return statusFilter;
    }

    /**
     * Chuyển một dòng bảng bookings thành đối tượng Booking đúng hợp đồng
     * (đủ 18 trường, timestamp ISO UTC có chữ Z, trường rỗng trả null).
     * Dùng chung cho POST, GET list và GET detail.
     */
    static Map<String, Object> mapBooking(ResultSet rs) throws SQLException {
        Map<String, Object> b = new LinkedHashMap<>();
        b.put("id", rs.getLong("id"));
        b.put("userId", rs.getLong("user_id"));
        b.put("hotelId", rs.getLong("hotel_id"));
        b.put("hotelName", rs.getString("hotel_name"));
        b.put("roomTypeId", rs.getLong("room_type_id"));
        b.put("roomTypeName", rs.getString("room_type_name"));
        b.put("checkIn", rs.getDate("check_in").toString());
        b.put("checkOut", rs.getDate("check_out").toString());
        b.put("nights", rs.getInt("nights"));
        b.put("guests", rs.getInt("guests"));
        b.put("pricePerNight", rs.getLong("price_per_night"));
        b.put("totalAmount", rs.getLong("total_amount"));
        b.put("guestName", rs.getString("guest_name"));
        b.put("guestPhone", rs.getString("guest_phone"));
        b.put("status", rs.getString("status"));
        Timestamp holdExp = rs.getTimestamp("hold_expires_at");
        b.put("holdExpiresAt", holdExp == null ? null : isoZ(holdExp.toInstant()));
        b.put("createdAt", isoZ(rs.getTimestamp("created_at").toInstant()));
        b.put("updatedAt", isoZ(rs.getTimestamp("updated_at").toInstant()));
        return b;
    }

    // ------------------------------------------------------------------
    // releaseBooking — nhả phòng gắn với cập nhật trạng thái có điều kiện
    // ------------------------------------------------------------------

    /**
     * Chuyển booking sang {@code newStatus} nếu trạng thái hiện tại nằm trong
     * {@code allowedFrom}, rồi nhả tồn kho của booking đó. Trả về true nếu
     * chính lời gọi này thực hiện được việc chuyển trạng thái + nhả phòng.
     *
     * VÌ SAO NHẢ PHÒNG PHẢI GẮN VỚI CẬP NHẬT TRẠNG THÁI CÓ ĐIỀU KIỆN:
     * job hết hạn (HoldSweeper), cancel và bù trừ (compensation) có thể chạy
     * SONG SONG trên cùng một booking. Việc trừ booked (booked - 1) KHÔNG
     * idempotent: trừ hai lần là mất tồn kho. Nên ta lấy việc UPDATE bookings
     * WHERE status IN (...) làm "giải thưởng": chỉ MỘT transaction duy nhất
     * khoá được dòng booking và thấy affected = 1; các transaction kia thấy
     * affected = 0 (trạng thái đã đổi) và KHÔNG được trừ tồn kho. Như vậy
     * gọi hai lần hay 10 luồng cùng lúc thì tồn kho cũng chỉ được nhả đúng một lần.
     *
     * Các đêm được trừ theo THỨ TỰ NGÀY TĂNG DẦN — cùng thứ tự khoá với lúc
     * giữ chỗ nên không khoá chéo → không deadlock. Không gọi mạng bên trong
     * hàm này; kết nối được mở và đóng gọn trong hàm.
     */
    public static boolean releaseBooking(long bookingId, String newStatus, Collection<String> allowedFrom) {
        if (allowedFrom.isEmpty()) {
            throw new IllegalArgumentException("allowedFrom không được rỗng");
        }
        String placeholders = String.join(",", Collections.nCopies(allowedFrom.size(), "?"));
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS)) {
            conn.setAutoCommit(false);
            try {
                int updated;
                // UPDATE CÓ ĐIỀU KIỆN: dòng booking bị khoá cho tới commit/rollback,
                // nên chỉ một transaction đồng thời thắng; kẻ thua thấy affected = 0.
                try (PreparedStatement ps = conn.prepareStatement(
                        "UPDATE bookings SET status = ?, updated_at = now() " +
                        "WHERE id = ? AND status IN (" + placeholders + ")")) {
                    ps.setString(1, newStatus);
                    ps.setLong(2, bookingId);
                    int i = 3;
                    for (String from : allowedFrom) {
                        ps.setString(i++, from);
                    }
                    updated = ps.executeUpdate();
                }
                if (updated != 1) {
                    // Thua cuộc (ai đó đã đổi trạng thái trước): không nhả phòng,
                    // rollback để nhả khoá ngay.
                    conn.rollback();
                    return false;
                }
                // Chỉ người thắng cuộc tới được đây: đọc các đêm theo ngày tăng dần
                List<long[]> nights = new ArrayList<>(); // [roomTypeId, epochDay]
                try (PreparedStatement ps = conn.prepareStatement(
                        "SELECT room_type_id, stay_date FROM booking_nights " +
                        "WHERE booking_id = ? ORDER BY stay_date ASC")) {
                    ps.setLong(1, bookingId);
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) {
                            nights.add(new long[]{rs.getLong(1), rs.getDate(2).toLocalDate().toEpochDay()});
                        }
                    }
                }
                try (PreparedStatement ps = conn.prepareStatement(
                        "UPDATE room_inventory SET booked = booked - 1 " +
                        "WHERE room_type_id = ? AND stay_date = ? AND booked > 0")) {
                    for (long[] night : nights) {
                        ps.setLong(1, night[0]);
                        ps.setDate(2, Date.valueOf(LocalDate.ofEpochDay(night[1])));
                        ps.executeUpdate();
                    }
                }
                conn.commit();
                return true;
            } catch (Exception tx) {
                try { conn.rollback(); } catch (SQLException ignore) {}
                throw tx;
            }
        } catch (Exception e) {
            throw new RuntimeException("Lỗi DB khi nhả booking " + bookingId, e);
        }
    }
}
