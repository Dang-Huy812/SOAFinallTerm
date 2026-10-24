package com.example.bookingservice;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Client gọi payment-service.
 * - GET /internal/wallets/{userId}: số dư (payment tự tạo ví nếu chưa có).
 * - POST /internal/payments: trừ tiền (idempotent theo idempotencyKey).
 * - POST /internal/refunds: hoàn tiền (idempotent).
 * - GET /internal/payments/by-key/{key}: đối soát khi kẹt trạng thái trung gian.
 */
public class PaymentClient extends InternalClient {

    public PaymentClient() {
        this(System.getenv("PAYMENT_URL"), System.getenv("INTERNAL_KEY"),
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    }

    PaymentClient(String baseUrl, String internalKey, HttpClient client) {
        super(baseUrl, internalKey, client);
    }

    /** Trả (statusCode, body); 200 có trường balance. */
    public DownstreamResponse getWallet(long userId, String requestId) throws HttpException {
        return get("/internal/wallets/" + userId, requestId);
    }

    public DownstreamResponse pay(long userId, long amount, long bookingId, String idempotencyKey, String requestId) throws HttpException {
        return postPayment("/internal/payments", userId, amount, bookingId, idempotencyKey, requestId);
    }

    public DownstreamResponse refund(long userId, long amount, long bookingId, String idempotencyKey, String requestId) throws HttpException {
        return postPayment("/internal/refunds", userId, amount, bookingId, idempotencyKey, requestId);
    }

    private DownstreamResponse postPayment(String path, long userId, long amount, long bookingId,
                                           String idempotencyKey, String requestId) throws HttpException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("userId", userId);
        body.put("amount", amount);
        body.put("bookingId", bookingId);
        body.put("idempotencyKey", idempotencyKey);
        return post(path, Json.stringify(body), requestId);
    }

    /** Đối soát giao dịch theo idempotencyKey; 404 nếu chưa có giao dịch. */
    public DownstreamResponse getPaymentByKey(String key, String requestId) throws HttpException {
        return get("/internal/payments/by-key/" + key, requestId);
    }
}
