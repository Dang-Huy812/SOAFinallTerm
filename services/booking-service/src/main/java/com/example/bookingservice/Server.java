package com.example.bookingservice;

import com.sun.net.httpserver.HttpServer;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.util.Map;
import java.util.HashMap;
import java.util.concurrent.Executors;
import java.time.Instant;

/**
 * Main class for Booking Service HTTP server.
 * - Starts HTTP server on port from env (default 8003).
 * - Configures a fixed thread pool of 32 workers.
 * - Registers routing for /health and generic error handling (404, 405, 413).
 * - Reads identity headers X-User-Id, X-User-Role.
 * - Checks X-Internal-Key for internal endpoints (not used yet).
 * - Enforces request body size limit of 1 MB.
 * - Logs each request with X-Request-ID.
 * - Calls InitDb to apply schema on start.
 */
public class Server {
    private static final int DEFAULT_PORT = 8003;
    private static final int MAX_BODY_SIZE = 1 * 1024 * 1024; // 1 MB
    private static final int THREAD_POOL_SIZE = 32;

    public static void main(String[] args) throws Exception {
        // Apply DB schema first
        InitDb.main(new String[]{});

        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", String.valueOf(DEFAULT_PORT)));
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/health", new HealthHandler());
        // Một handler duy nhất cho /bookings*, /partner/hotels/{id}/bookings, /admin/bookings
        BookingHandler bookingHandler = new BookingHandler();
        server.createContext("/bookings", bookingHandler);
        server.createContext("/partner", bookingHandler);
        server.createContext("/admin", bookingHandler);
        server.createContext("/internal", new InternalAvailabilityHandler());
        // Catch‑all context for unknown paths
        server.createContext("/", new NotFoundHandler());
        server.setExecutor(Executors.newFixedThreadPool(THREAD_POOL_SIZE));
        System.out.println("Booking‑service started on port " + port + " at " + Instant.now());
        server.start();
        // Job nền tự động hết hạn giữ chỗ (HOLD/OTP_SENT quá hạn → EXPIRED + nhả phòng)
        new HoldSweeper().start();
    }

    /** Simple health check */
    static class HealthHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            // Enforce body size limit for any request
            initRequestId(exchange);
            if (!checkBodySize(exchange)) {
                return;
            }
            logRequest(exchange);
            if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendError(exchange, 405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                return;
            }
            // No body needed for GET /health
            Map<String, Object> resp = new java.util.LinkedHashMap<>();
            resp.put("status", "ok");
            resp.put("service", "booking-service");
            sendJson(exchange, 200, resp);
        }
    }

    /** Handler for any unmapped path – returns 404 */
    static class NotFoundHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            initRequestId(exchange);
            if (!checkBodySize(exchange)) {
                return;
            }
            logRequest(exchange);
            // Check if the requested path matches a known endpoint but wrong method
            String path = exchange.getRequestURI().getPath();
            if ("/health".equals(path)) {
                // method already handled in HealthHandler; fall back to 405 if reached here
                sendError(exchange, 405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ", Map.of());
                return;
            }
            sendError(exchange, 404, "NOT_FOUND", "Đường dẫn không tồn tại", Map.of());
        }
    }

    /** Utility: log request with X-Request-ID (if present) */
// Utility: log request (just logs, header already set)
    /**
     * Kiểm tra X-Internal-Key cho các đường /internal/*
     * Nếu thiếu hoặc không khớp, ném HttpException 403 FORBIDDEN.
     */
    static void requireValidInternalKey(HttpExchange exchange) throws HttpException {
        String header = exchange.getRequestHeaders().getFirst("X-Internal-Key");
        String expected = System.getenv("INTERNAL_KEY");
        if (header == null || expected == null) {
            throw new HttpException(403, "FORBIDDEN", "Missing X-Internal-Key", java.util.Collections.emptyMap());
        }
        // Constant‑time comparison
        if (!java.security.MessageDigest.isEqual(header.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                expected.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
            throw new HttpException(403, "FORBIDDEN", "Invalid X-Internal-Key", java.util.Collections.emptyMap());
        }
    }

    public static void logRequest(HttpExchange exchange) {
        String requestId = (String) exchange.getAttribute("requestId");
        System.out.println("[" + Instant.now() + "] " + exchange.getRequestMethod() + " " + exchange.getRequestURI() + " X-Request-ID=" + requestId);
    }
    // Initialize request ID: generate (or use client-provided), store as attribute, add header once
    public static void initRequestId(HttpExchange exchange) {
        String requestId = getOrGenerateRequestId(exchange);
        exchange.setAttribute("requestId", requestId);
        exchange.getResponseHeaders().add("X-Request-ID", requestId);
    }
    private static String getOrGenerateRequestId(HttpExchange exchange) {
        String header = exchange.getRequestHeaders().getFirst("X-Request-ID");
        if (header != null && !header.isBlank()) {
            return header;
        }
        // Generate 16‑byte random hex using SecureRandom
        java.security.SecureRandom rnd = new java.security.SecureRandom();
        byte[] bytes = new byte[16];
        rnd.nextBytes(bytes);
        StringBuilder sb = new StringBuilder(32);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }



    /** Utility: enforce body size limit for POST/PUT etc. */
    private static boolean checkBodySize(HttpExchange exchange) throws IOException {
        long length = 0;
        var is = exchange.getRequestBody();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = is.read(buffer)) != -1) {
            length += read;
            if (length > MAX_BODY_SIZE) {
                sendError(exchange, 413, "PAYLOAD_TOO_LARGE", "Nội dung gửi lên quá lớn", Map.of());
                return false;
            }
        }
        return true;
    }

    /** Send JSON response */
    public static void sendJson(HttpExchange exchange, int status, Map<String, Object> data) throws IOException {
        String json = Json.stringify(data);
        byte[] bytes = json.getBytes("UTF-8");
        exchange.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }

    /** Send error JSON following api‑contract */
    public static void sendError(HttpExchange exchange, int httpStatus, String code, String message, Map<String, Object> details) throws IOException {
        // Lấy X-Request-ID đã được khởi tạo và lưu trong thuộc tính exchange
        String requestId = (String) exchange.getAttribute("requestId");
        if (requestId == null) {
            // Fallback: generate nếu chưa có (trường hợp hiếm), nhưng không thêm header nữa
            requestId = getOrGenerateRequestId(exchange);
            exchange.setAttribute("requestId", requestId);
        }
        // Không thêm header nữa vì đã thêm một lần trong initRequestId
        Map<String, Object> err = new HashMap<>();
        err.put("error", message);
        err.put("code", code);
        err.put("details", details);
        sendJson(exchange, httpStatus, err);
    }
}
