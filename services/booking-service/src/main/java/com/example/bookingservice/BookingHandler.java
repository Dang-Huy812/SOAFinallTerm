package com.example.bookingservice;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.sql.Date;
import java.util.*;

/**
 * Xử lý POST /bookings.
 * - Kiểm tra danh tính (X-User-Id, X-User-Role) và yêu cầu role GUEST.
 * - Đọc body JSON, validate các trường (guestName, guestPhone, checkIn, checkOut, roomTypeId, guests).
 * - Gọi HotelClient để lấy thông tin loại phòng.
 * - Kiểm tra hotel status APPROVED, capacity.
 * - Ghi booking và booking_nights trong một transaction, thực hiện UPDATE room_inventory
 *   tuần tự tăng dần ngày, nếu bất kỳ UPDATE nào trả 0 dòng thì rollback và trả 409 ROOM_UNAVAILABLE.
 * - Trả kết quả 201 với dữ liệu booking.
 */
public class BookingHandler implements HttpHandler {
    private static final String DB_URL = "jdbc:postgresql://" + System.getenv().getOrDefault("DB_HOST", "localhost") + ":" +
            System.getenv().getOrDefault("DB_PORT", "5432") + "/" + System.getenv().getOrDefault("DB_NAME", "booking_db");
    private static final String DB_USER = System.getenv().getOrDefault("DB_USER", "booking_user");
    private static final String DB_PASS = System.getenv().getOrDefault("DB_PASSWORD", "");
    private static final long HOLD_SECONDS = Long.parseLong(System.getenv().getOrDefault("HOLD_SECONDS", "600"));

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        Server.initRequestId(exchange);
        Server.logRequest(exchange);
        if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            Server.sendError(exchange, 405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
            return;
        }
        // body size already checked by Server.checkBodySize via NotFoundHandler; here we read all
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        try {
            Identity id = Identity.fromHeaders(exchange);
            id.requireGuest();
            // parse JSON
            @SuppressWarnings("unchecked")
            Map<String, Object> json = (Map<String, Object>) Json.parse(body);
            // validate required fields
            String guestName = (String) json.get("guestName");
            String guestPhone = (String) json.get("guestPhone");
            String checkInStr = (String) json.get("checkIn");
            String checkOutStr = (String) json.get("checkOut");
            Number roomTypeIdNum = (Number) json.get("roomTypeId");
            Number guestsNum = (Number) json.get("guests");
            if (guestName == null || guestPhone == null || checkInStr == null || checkOutStr == null || roomTypeIdNum == null || guestsNum == null) {
                throw new HttpException(400, "VALIDATION_ERROR", "Thiếu hoặc sai định dạng trường", Map.of());
            }
            if (guestName.length() < 1 || guestName.length() > 100) {
                throw new HttpException(400, "VALIDATION_ERROR", "guestName độ dài không hợp lệ", Map.of());
            }
            if (!guestPhone.matches("\\d{9,11}")) {
                throw new HttpException(400, "VALIDATION_ERROR", "guestPhone không hợp lệ", Map.of());
            }
            int guests = guestsNum.intValue();
            if (guests < 1) {
                throw new HttpException(400, "VALIDATION_ERROR", "Số khách không hợp lệ", Map.of());
            }
            // parse dates (Asia/Ho_Chi_Minh)
            ZoneId zone = ZoneId.of("Asia/Ho_Chi_Minh");
            LocalDate checkIn = LocalDate.parse(checkInStr);
            LocalDate checkOut = LocalDate.parse(checkOutStr);
            LocalDate today = LocalDate.now(zone);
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
            long roomTypeId = roomTypeIdNum.longValue();
            // call hotel service
            String roomInfoJson = new HotelClient().getRoomType(String.valueOf(roomTypeId), (String) exchange.getAttribute("requestId"));
            @SuppressWarnings("unchecked")
            Map<String, Object> roomInfoMap = (Map<String, Object>) Json.parse(roomInfoJson);
            // Cấu trúc response hotel-service trả về:
            // { id, name, capacity, pricePerNight, totalRooms,
            //   hotel: { id, name, ownerId, status } }
            // Phải đọc status và hotelName từ object lồng "hotel", không phải root.
            @SuppressWarnings("unchecked")
            Map<String, Object> hotelInfo = (Map<String, Object>) roomInfoMap.get("hotel");
            if (hotelInfo == null) {
                throw new HttpException(502, "DOWNSTREAM_ERROR", "Phan hoi hotel-service thieu truong hotel", Map.of());
            }
            String status = (String) hotelInfo.get("status");
            if (!"APPROVED".equalsIgnoreCase(status)) {
                throw new HttpException(422, "HOTEL_NOT_AVAILABLE", "Khach san chua duoc duyet", Map.of());
            }
            // pricePerNight ở root, hotelName lấy từ hotel.name
            Number priceNum = (Number) roomInfoMap.get("pricePerNight");
            long price = priceNum != null ? priceNum.longValue() : 0L;
            String hotelName = (String) hotelInfo.get("name");
            String roomName = (String) roomInfoMap.get("name");
            Number capacityNum = (Number) roomInfoMap.get("capacity");
            int capacity = capacityNum != null ? capacityNum.intValue() : 0;
            if (guests > capacity) {
                throw new HttpException(422, "GUESTS_EXCEED_CAPACITY", "Số khách vượt sức chứa phòng", Map.of());
            }
            // ownerId, hotelId từ object hotel lồng trong response
            Number ownerIdNum = (Number) hotelInfo.get("ownerId");
            long ownerId = ownerIdNum != null ? ownerIdNum.longValue() : 0L;
            Number hotelIdNum = (Number) hotelInfo.get("id");
            long hotelId = hotelIdNum != null ? hotelIdNum.longValue() : 0L;
            Number totalRoomsNum = (Number) roomInfoMap.get("totalRooms");
            long totalRooms = totalRoomsNum != null ? totalRoomsNum.longValue() : 0L;
            // Remove duplicated validation using undefined roomInfo
            // (lines 98-103 have been removed)
            // Begin transaction
            try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS)) {
                conn.setAutoCommit(false);
                try (PreparedStatement insertBooking = conn.prepareStatement(
                        "INSERT INTO bookings " +
                        "(user_id, hotel_id, owner_id, room_type_id, hotel_name, room_type_name, " +
                        " check_in, check_out, nights, guests, price_per_night, total_amount, " +
                        " guest_name, guest_phone, status, hold_expires_at) " +
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        Statement.RETURN_GENERATED_KEYS);
                     PreparedStatement insertNight = conn.prepareStatement(
                        "INSERT INTO booking_nights (booking_id, stay_date) VALUES (?,?) ON CONFLICT DO NOTHING");
                     // Giải thích: UPDATE có điều kiện AND booked < total đảm bảo không bán quá số phòng.
                     // Nếu booked đã bằng total, điều kiện sai → affected = 0 → rollback toàn bộ.
                     // Kết hợp với thứ tự tăng dần, tránh deadlock giữa các transaction đồng thời.
                     PreparedStatement upsertInv = conn.prepareStatement(
                        "INSERT INTO room_inventory (room_type_id, stay_date, total, booked) " +
                        "VALUES (?, ?, ?, 0) ON CONFLICT (room_type_id, stay_date) DO NOTHING");
                     PreparedStatement updateInv = conn.prepareStatement(
                        "UPDATE room_inventory SET booked = booked + 1 " +
                        "WHERE room_type_id=? AND stay_date=? AND booked < total")) {
                    long totalAmount = price * nights;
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
                    insertBooking.setTimestamp(16, Timestamp.from(Instant.now().plusSeconds(HOLD_SECONDS)));
                    insertBooking.executeUpdate();
                    ResultSet rs = insertBooking.getGeneratedKeys();
                    if (!rs.next()) throw new SQLException("Failed to obtain booking id");
                    long bookingId = rs.getLong(1);
                    // loop each night theo thứ tự ngày TĂNG DẦN
                    LocalDate day = checkIn;
                    boolean anyFail = false;
                    while (!day.isEqual(checkOut)) {
                        // Đảm bảo hàng room_inventory tồn tại (ON CONFLICT DO NOTHING)
                        upsertInv.setLong(1, roomTypeId);
                        upsertInv.setDate(2, Date.valueOf(day));
                        upsertInv.setLong(3, totalRooms);
                        upsertInv.executeUpdate();
                        // insert night record
                        insertNight.setLong(1, bookingId);
                        insertNight.setDate(2, Date.valueOf(day));
                        insertNight.executeUpdate();
                        // UPDATE có điều kiện booked < total đảm bảo không bán quá phòng.
                        // Nếu affected = 0 → phòng đầy → rollback toàn bộ.
                        updateInv.setLong(1, roomTypeId);
                        updateInv.setDate(2, Date.valueOf(day));
                        int affected = updateInv.executeUpdate();
                        if (affected == 0) {
                            anyFail = true;
                            break;
                        }
                        day = day.plusDays(1);
                    }
                    if (anyFail) {
                        conn.rollback();
                        throw new HttpException(409, "ROOM_UNAVAILABLE", "Phòng không còn khả dụng cho một ngày", Map.of());
                    }
                    conn.commit();
                    // build response JSON
                    Map<String, Object> resp = new LinkedHashMap<>();
                    resp.put("bookingId", bookingId);
                    resp.put("status", "HOLD");
                    resp.put("totalAmount", totalAmount);
                    resp.put("hotelName", hotelName);
                    resp.put("roomTypeName", roomName);
                    resp.put("pricePerNight", price);
                    Server.sendJson(exchange, 201, resp);
                }
            }
        } catch (HttpException he) {
            Server.sendError(exchange, he.getHttpStatus(), he.getCode(), he.getMessage(), he.getDetails());
        } catch (Exception e) {
            // unexpected error
            Server.sendError(exchange, 500, "INTERNAL_ERROR", "Lỗi nội bộ", Map.of("exception", e.getMessage()));
        }
    }
}
