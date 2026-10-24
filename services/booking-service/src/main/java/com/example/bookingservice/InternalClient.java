package com.example.bookingservice;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/**
 * Lớp nền chung cho các client gọi service nội bộ (auth/otp/payment).
 * - Timeout 5 giây cho cả kết nối lẫn request.
 * - Luôn gửi X-Internal-Key và chuyển tiếp X-Request-ID để truy vết.
 * - Trả về (statusCode, body) thô để handler tự quyết cách ánh xạ lỗi;
 *   riêng lỗi mạng/timeout ném HttpException 503 SERVICE_UNAVAILABLE.
 * - Không mở kết nối DB ở đây: handler phải đóng kết nối DB trước khi gọi.
 */
abstract class InternalClient {
    protected final String baseUrl;
    protected final String internalKey;
    protected final HttpClient client;

    protected InternalClient(String baseUrl, String internalKey, HttpClient client) {
        this.baseUrl = baseUrl;
        this.internalKey = internalKey;
        this.client = client;
    }

    protected DownstreamResponse get(String path, String requestId) throws HttpException {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(5))
                .GET()
                .header("X-Internal-Key", internalKey);
        if (requestId != null && !requestId.isBlank()) b.header("X-Request-ID", requestId);
        return send(b.build());
    }

    protected DownstreamResponse post(String path, String jsonBody, String requestId) throws HttpException {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("X-Internal-Key", internalKey)
                .POST(HttpRequest.BodyPublishers.ofString(jsonBody == null ? "" : jsonBody, StandardCharsets.UTF_8));
        if (requestId != null && !requestId.isBlank()) b.header("X-Request-ID", requestId);
        return send(b.build());
    }

    private DownstreamResponse send(HttpRequest request) throws HttpException {
        try {
            HttpResponse<String> resp = client.send(request, HttpResponse.BodyHandlers.ofString());
            return new DownstreamResponse(resp.statusCode(), resp.body());
        } catch (java.net.http.HttpTimeoutException e) {
            throw new HttpException(503, "SERVICE_UNAVAILABLE", "Service nội bộ không phản hồi trong 5 giây", java.util.Map.of());
        } catch (java.io.IOException | InterruptedException e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            throw new HttpException(503, "SERVICE_UNAVAILABLE", "Không kết nối được service nội bộ", java.util.Map.of());
        }
    }
}
