package com.example.bookingservice;

import java.net.http.HttpClient;
import java.time.Duration;

/**
 * Client gọi auth-service.
 * GET /internal/users/{id}: họ tên, email, SĐT của người dùng (lấy email gửi OTP).
 */
public class AuthClient extends InternalClient {

    public AuthClient() {
        this(System.getenv("AUTH_URL"), System.getenv("INTERNAL_KEY"),
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    }

    /** Constructor cho test: inject URL, key và HttpClient riêng. */
    AuthClient(String baseUrl, String internalKey, HttpClient client) {
        super(baseUrl, internalKey, client);
    }

    /** Trả (statusCode, body) thô; 404 nghĩa là user không tồn tại. */
    public DownstreamResponse getUser(String userId, String requestId) throws HttpException {
        return get("/internal/users/" + userId, requestId);
    }
}
