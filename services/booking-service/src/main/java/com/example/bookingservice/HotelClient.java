package com.example.bookingservice;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;

/**
 * Client gọi hotel-service để lấy thông tin room type.
 * Không giữ kết nối DB, chỉ thực hiện HTTP call.
 */
public class HotelClient {
    private final String hotelUrl;
    private final String internalKey;
    private final HttpClient client;

    public HotelClient() {
        this.hotelUrl = System.getenv("HOTEL_URL");
        this.internalKey = System.getenv("INTERNAL_KEY");
        this.client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
    }

    // Constructor for testing – inject URL, key and custom HttpClient
    HotelClient(String hotelUrl, String internalKey, HttpClient client) {
        this.hotelUrl = hotelUrl;
        this.internalKey = internalKey;
        this.client = client;
    }


    /**
     * Gọi GET /internal/room-types/{id}.
     * @return JSON string của response body (được trả về bởi hotel-service).
     * @throws HttpException với mã lỗi theo yêu cầu.
     */
    public String getRoomType(String id, String requestId) throws HttpException {
        try {
            String url = hotelUrl + "/internal/room-types/" + id;
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(5))
                    .GET()
                    .header("X-Internal-Key", internalKey)
                    .header("X-Request-ID", requestId)
                    .build();
            HttpResponse<String> resp = client.send(request, HttpResponse.BodyHandlers.ofString());
            int sc = resp.statusCode();
            if (sc == 200) {
                return resp.body();
            } else if (sc == 404) {
                throw new HttpException(404, "NOT_FOUND", "Không tìm thấy room type", Map.of());
            } else if (sc >= 500 && sc < 600) {
                // treat 5xx as downstream error
                throw new HttpException(502, "DOWNSTREAM_ERROR", "Lỗi máy chủ downstream", Map.of());
            } else {
                throw new HttpException(502, "DOWNSTREAM_ERROR", "Lỗi không xác định", Map.of());
            }
        } catch (java.net.http.HttpTimeoutException e) {
            throw new HttpException(503, "SERVICE_UNAVAILABLE", "Timeout khi gọi hotel-service", Map.of());
        } catch (java.io.IOException | InterruptedException e) {
            throw new HttpException(503, "SERVICE_UNAVAILABLE", "Không thể kết nối tới hotel-service", Map.of());
        }
    }

    /**
     * Gọi GET /internal/hotels/{id} — owner_id, status của khách sạn
     * (dùng để kiểm tra quyền sở hữu cho GET /partner/hotels/{id}/bookings).
     * @return JSON body; 404 -> HttpException 404 NOT_FOUND; lỗi khác -> 502; mạng -> 503.
     */
    public String getHotel(String id, String requestId) throws HttpException {
        try {
            String url = hotelUrl + "/internal/hotels/" + id;
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(5))
                    .GET()
                    .header("X-Internal-Key", internalKey)
                    .header("X-Request-ID", requestId)
                    .build();
            HttpResponse<String> resp = client.send(request, HttpResponse.BodyHandlers.ofString());
            int sc = resp.statusCode();
            if (sc == 200) {
                return resp.body();
            } else if (sc == 404) {
                throw new HttpException(404, "NOT_FOUND", "Không tìm thấy khách sạn", Map.of());
            } else {
                throw new HttpException(502, "DOWNSTREAM_ERROR", "Lỗi máy chủ downstream", Map.of());
            }
        } catch (java.net.http.HttpTimeoutException e) {
            throw new HttpException(503, "SERVICE_UNAVAILABLE", "Timeout khi gọi hotel-service", Map.of());
        } catch (java.io.IOException | InterruptedException e) {
            throw new HttpException(503, "SERVICE_UNAVAILABLE", "Không thể kết nối tới hotel-service", Map.of());
        }
    }
}
