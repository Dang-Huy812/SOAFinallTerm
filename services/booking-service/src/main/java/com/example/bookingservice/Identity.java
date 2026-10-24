package com.example.bookingservice;

import com.sun.net.httpserver.HttpExchange;
import java.util.Map;
import java.util.HashMap;

/**
 * Đối tượng đại diện cho danh tính người dùng được truyền qua header.
 * Nếu thiếu thông tin sẽ ném HttpException với mã 401.
 */
public class Identity {
    public final String userId;
    public final String role;

    private Identity(String userId, String role) {
        this.userId = userId;
        this.role = role;
    }

    /**
     * Trích xuất danh tính từ các header X-User-Id và X-User-Role.
     */
    public static Identity fromHeaders(HttpExchange exchange) throws HttpException {
        String id = exchange.getRequestHeaders().getFirst("X-User-Id");
        String role = exchange.getRequestHeaders().getFirst("X-User-Role");
        if (id == null || id.isBlank() || role == null || role.isBlank()) {
            throw new HttpException(401, "UNAUTHORIZED", "Thiếu thông tin người dùng", Map.of());
        }
        return new Identity(id, role);
    }

    /**
     * Kiểm tra role khớp đúng giá trị mong muốn (GUEST/PARTNER/ADMIN),
     * sai quyền ném HttpException 403.
     */
    public void requireRole(String expected) throws HttpException {
        if (!expected.equalsIgnoreCase(this.role)) {
            throw new HttpException(403, "FORBIDDEN", "Quyền không đủ (cần " + expected + ")", Map.of());
        }
    }

    /**
     * Kiểm tra rằng role là GUEST, nếu không sẽ ném HttpException 403.
     */
    public void requireGuest() throws HttpException {
        requireRole("GUEST");
    }
}
