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
 * Xử lý POST /bookings.
 * - Kiểm tra danh tính (X-User-Id, X-User-Role) và yêu cầu role GUEST.
 * - Validate body (thiếu trường / sai kiểu / sai định dạng → 400).
 * - Gọi HotelClient (không giữ kết nối DB trong lúc gọi service khác).
 * - Trong MỘT transaction: INSERT bookings (HOLD + snapshot), INSERT booking_nights,
 *   và với từng đêm theo thứ tự ngày tăng dần: tạo hàng room_inventory nếu thiếu
 *   rồi UPDATE booked = booked + 1 WHERE booked < total; UPDATE ảnh hưởng 0 dòng
 *   → rollback toàn bộ và trả 409 ROOM_UNAVAILABLE.
 * - Trả 201 với đối tượng Booking đúng hợp đồng.
 */
public class BookingHandler implements HttpHandler {
    private static final String DB_URL = "jdbc:postgresql://" + System.getenv().getOrDefault("DB_HOST", "localhost") + ":" +
            System.getenv().getOrDefault("DB_PORT", "5432") + "/" + System.getenv().getOrDefault("DB_NAME", "booking_db");
    private static final String DB_USER = System.getenv().getOrDefault("DB_USER", "booking_user");
    private static final String DB_PASS = System.getenv().getOrDefault("DB_PASSWORD", "");
    private static final long HOLD_SECONDS = Long.parseLong(System.getenv().getOrDefault("HOLD_SECONDS", "600"));

    /** Định dạng thời điểm ISO 8601 UTC có chữ Z theo api-contract. */
    private static String isoZ(Instant instant) {
        return DateTimeFormatter.ISO_INSTANT.format(instant.truncatedTo(ChronoUnit.SECONDS));
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        Server.initRequestId(exchange);
        Server.logRequest(exchange);
        if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            Server.sendError(exchange, 405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
            return;
        }
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        try {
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
        } catch (HttpException he) {
            Server.sendError(exchange, he.getHttpStatus(), he.getCode(), he.getMessage(), he.getDetails());
        } catch (Exception e) {
            // Lỗi không lường trước: in stack trace vào log server (docker logs),
            // client chỉ nhận 500 INTERNAL_ERROR không lộ chi tiết nội bộ
            System.out.println("[booking] Lỗi không mong muốn khi tạo booking: " + e);
            e.printStackTrace();
            Server.sendError(exchange, 500, "INTERNAL_ERROR", "Lỗi nội bộ", Map.of());
        }
    }
}
