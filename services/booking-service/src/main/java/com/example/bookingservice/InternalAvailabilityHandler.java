package com.example.bookingservice;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;

/**
 * POST /internal/availability — nội bộ, hotel-service gọi khi tìm kiếm có ngày.
 * Theo docs/api-contract.md mục 3:
 * - Request: {"checkIn": "YYYY-MM-DD", "checkOut": "YYYY-MM-DD",
 *             "roomTypes": [{"roomTypeId": 10, "totalRooms": 5}, ...]} (tối đa 200 phần tử)
 * - Response: {"items": [{"roomTypeId": 10, "available": 3}, ...]}
 * - available = nhỏ nhất theo từng đêm của (total - booked); đêm chưa có hàng tồn kho
 *   coi như booked = 0 và total = totalRooms được gửi lên; không bao giờ âm.
 * - Sai/định dạng ngày sai hoặc checkOut <= checkIn: 400 VALIDATION_ERROR.
 * - Thiếu hoặc sai X-Internal-Key: 403 FORBIDDEN.
 */
public class InternalAvailabilityHandler implements HttpHandler {
    private static final int MAX_ROOM_TYPES = 200;

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        Server.initRequestId(exchange);
        Server.logRequest(exchange);
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        try {
            if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
                throw new HttpException(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
            }
            // Endpoint nội bộ: bắt buộc X-Internal-Key đúng, kiểm tra trước cả khi đọc body
            Server.requireValidInternalKey(exchange);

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

            Object checkInObj = json.get("checkIn");
            Object checkOutObj = json.get("checkOut");
            Object roomTypesObj = json.get("roomTypes");
            if (!(checkInObj instanceof String) || !(checkOutObj instanceof String) || !(roomTypesObj instanceof List)) {
                throw new HttpException(400, "VALIDATION_ERROR", "Thiếu checkIn, checkOut hoặc roomTypes", Map.of());
            }
            LocalDate checkIn;
            LocalDate checkOut;
            try {
                checkIn = LocalDate.parse((String) checkInObj);
                checkOut = LocalDate.parse((String) checkOutObj);
            } catch (DateTimeParseException e) {
                throw new HttpException(400, "VALIDATION_ERROR", "checkIn/checkOut phải có định dạng YYYY-MM-DD", Map.of());
            }
            if (!checkOut.isAfter(checkIn)) {
                throw new HttpException(400, "VALIDATION_ERROR", "checkOut phải sau checkIn", Map.of());
            }
            @SuppressWarnings("unchecked")
            List<Object> roomTypesRaw = (List<Object>) roomTypesObj;
            if (roomTypesRaw.size() > MAX_ROOM_TYPES) {
                throw new HttpException(400, "VALIDATION_ERROR", "roomTypes tối đa " + MAX_ROOM_TYPES + " phần tử", Map.of());
            }

            // Thứ tự giữ nguyên như request để trả items cùng thứ tự
            List<Long> ids = new ArrayList<>();
            Map<Long, Integer> requestTotals = new LinkedHashMap<>();
            for (Object item : roomTypesRaw) {
                if (!(item instanceof Map)) {
                    throw new HttpException(400, "VALIDATION_ERROR", "Phần tử roomTypes phải là object", Map.of());
                }
                @SuppressWarnings("unchecked")
                Map<String, Object> rt = (Map<String, Object>) item;
                Object idObj = rt.get("roomTypeId");
                Object totalObj = rt.get("totalRooms");
                if (!(idObj instanceof Number) || !(totalObj instanceof Number)) {
                    throw new HttpException(400, "VALIDATION_ERROR", "roomTypeId và totalRooms phải là số", Map.of());
                }
                long id = ((Number) idObj).longValue();
                int total = ((Number) totalObj).intValue();
                if (total < 0) {
                    throw new HttpException(400, "VALIDATION_ERROR", "totalRooms không được âm", Map.of());
                }
                ids.add(id);
                requestTotals.put(id, total);
            }

            // Một truy vấn gộp duy nhất cho MỌI loại phòng: lấy toàn bộ hàng tồn kho
            // của các room_type_id yêu cầu trong khoảng [checkIn, checkOut).
            Map<Long, Map<LocalDate, int[]>> inventory = new HashMap<>(); // id -> ngày -> [total, booked]
            try (Connection conn = DriverManager.getConnection(BookingHandler.dbUrl(), BookingHandler.dbUser(), BookingHandler.dbPass());
                 PreparedStatement ps = conn.prepareStatement(
                         "SELECT room_type_id, stay_date, total, booked FROM room_inventory " +
                         "WHERE room_type_id = ANY (?) AND stay_date >= ? AND stay_date < ?")) {
                ps.setArray(1, conn.createArrayOf("bigint", ids.toArray(new Long[0])));
                ps.setDate(2, java.sql.Date.valueOf(checkIn));
                ps.setDate(3, java.sql.Date.valueOf(checkOut));
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        long id = rs.getLong("room_type_id");
                        LocalDate day = rs.getDate("stay_date").toLocalDate();
                        inventory.computeIfAbsent(id, k -> new HashMap<>())
                                .put(day, new int[]{rs.getInt("total"), rs.getInt("booked")});
                    }
                }
            } catch (SQLException e) {
                throw new RuntimeException("Lỗi DB khi truy vấn tồn kho", e);
            }

            // available của mỗi loại phòng = min theo từng đêm của (total - booked),
            // không bao giờ âm. Đêm không có hàng: booked = 0, total = totalRooms gửi lên.
            List<Map<String, Object>> items = new ArrayList<>();
            for (Long id : ids) {
                int available = Integer.MAX_VALUE;
                Map<LocalDate, int[]> rows = inventory.getOrDefault(id, Map.of());
                for (LocalDate day = checkIn; day.isBefore(checkOut); day = day.plusDays(1)) {
                    int[] row = rows.get(day);
                    int total = row != null ? row[0] : requestTotals.get(id);
                    int booked = row != null ? row[1] : 0;
                    available = Math.min(available, Math.max(0, total - booked));
                }
                if (available == Integer.MAX_VALUE) available = 0; // phòng hộ (không bao giờ xảy ra)
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("roomTypeId", id);
                item.put("available", available);
                items.add(item);
            }
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("items", items);
            Server.sendJson(exchange, 200, resp);
        } catch (HttpException he) {
            Server.sendError(exchange, he.getHttpStatus(), he.getCode(), he.getMessage(), he.getDetails());
        } catch (Exception e) {
            System.out.println("[booking] Lỗi không mong muốn tại /internal/availability: " + e);
            e.printStackTrace();
            Server.sendError(exchange, 500, "INTERNAL_ERROR", "Lỗi nội bộ", Map.of());
        }
    }
}
