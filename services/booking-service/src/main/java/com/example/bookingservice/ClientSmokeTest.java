package com.example.bookingservice;

import com.sun.net.httpserver.HttpServer;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Test thủ công (có main) cho AuthClient, OtpClient, PaymentClient.
 * Dựng một HTTP server giả trên cổng ngẫu nhiên và kiểm tra:
 * - 200 trả (statusCode, body) nguyên vẹn;
 * - 4xx/5xx truyền nguyên để handler tự quyết;
 * - timeout (mock trả chậm hơn 5s) -> HttpException 503 SERVICE_UNAVAILABLE;
 * - mất kết nối (cổng không có server) -> HttpException 503 SERVICE_UNAVAILABLE;
 * - mọi lời gọi đều mang X-Internal-Key và X-Request-ID đúng.
 *
 * Chạy: java -cp booking-service.jar com.example.bookingservice.ClientSmokeTest
 * Thoát mã 0 khi tất cả PASS, 1 khi có FAIL. In bảng PASS/FAIL ra stdout.
 */
public class ClientSmokeTest {
    private static final String KEY = "test-internal-key";
    private static final String REQ_ID = "req-123";
    private static int passed = 0;
    private static int failed = 0;
    // Mock server ghi lại header của lần gọi gần nhất để test kiểm tra
    private static final AtomicReference<String> seenInternalKey = new AtomicReference<>("");
    private static final AtomicReference<String> seenRequestId = new AtomicReference<>("");
    // Chế độ của mock /internal/otp/send, đổi giữa các test case
    private static volatile String otpMode = "ok";

    public static void main(String[] args) throws Exception {
        int port = startMockServer();
        String base = "http://localhost:" + port;
        HttpClient hc = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

        AuthClient auth = new AuthClient(base, KEY, hc);
        OtpClient otp = new OtpClient(base, KEY, hc);
        PaymentClient pay = new PaymentClient(base, KEY, hc);

        // --- AuthClient ---
        DownstreamResponse r = auth.getUser("1", REQ_ID);
        check("AuthClient 200 trả (status, body) nguyên", r.status() == 200 && r.body().contains("Nguyễn Văn A"));
        check("Header X-Internal-Key được gửi kèm", KEY.equals(seenInternalKey.get()));
        check("Header X-Request-ID được chuyển tiếp", REQ_ID.equals(seenRequestId.get()));
        r = auth.getUser("404", REQ_ID);
        check("AuthClient 404 truyền nguyên", r.status() == 404 && r.body().contains("NOT_FOUND"));
        r = auth.getUser("500", REQ_ID);
        check("AuthClient 500 truyền nguyên", r.status() == 500);

        // --- OtpClient ---
        otpMode = "ok";
        r = otp.sendOtp(99, "a@b.c", "Khách A", REQ_ID);
        check("OtpClient send 200", r.status() == 200 && r.body().contains("sentTo"));
        otpMode = "429";
        r = otp.sendOtp(99, "a@b.c", "Khách A", REQ_ID);
        check("OtpClient 429 OTP_RESEND_TOO_SOON truyền nguyên", r.status() == 429 && r.body().contains("OTP_RESEND_TOO_SOON"));
        otpMode = "502";
        r = otp.sendOtp(99, "a@b.c", "Khách A", REQ_ID);
        check("OtpClient 502 EMAIL_SEND_FAILED truyền nguyên", r.status() == 502 && r.body().contains("EMAIL_SEND_FAILED"));
        otpMode = "timeout";
        try {
            otp.sendOtp(99, "a@b.c", "Khách A", REQ_ID);
            check("OtpClient timeout -> HttpException 503", false, "không ném exception");
        } catch (HttpException e) {
            check("OtpClient timeout -> HttpException 503",
                    e.getHttpStatus() == 503 && "SERVICE_UNAVAILABLE".equals(e.getCode()), e.getCode());
        }

        // --- PaymentClient ---
        otpMode = "ok";
        r = pay.getWallet(1, REQ_ID);
        check("PaymentClient getWallet 200", r.status() == 200 && r.body().contains("balance"));
        r = pay.getWallet(9, REQ_ID);
        check("PaymentClient getWallet 500 truyền nguyên", r.status() == 500);
        r = pay.pay(1, 1200000, 5, "pay-5", REQ_ID);
        check("PaymentClient pay 200", r.status() == 200 && r.body().contains("transactionId"));
        r = pay.refund(1, 600000, 5, "refund-5", REQ_ID);
        check("PaymentClient refund 200", r.status() == 200);
        r = pay.getPaymentByKey("k-exist", REQ_ID);
        check("PaymentClient by-key 200", r.status() == 200);
        r = pay.getPaymentByKey("k-none", REQ_ID);
        check("PaymentClient by-key 404 truyền nguyên", r.status() == 404);

        // --- Mất kết nối -> 503 ---
        AuthClient dead = new AuthClient("http://localhost:59999", KEY, hc);
        try {
            dead.getUser("1", REQ_ID);
            check("Mất kết nối -> HttpException 503", false, "không ném exception");
        } catch (HttpException e) {
            check("Mất kết nối -> HttpException 503",
                    e.getHttpStatus() == 503 && "SERVICE_UNAVAILABLE".equals(e.getCode()), e.getCode());
        }

        System.out.println();
        System.out.println("KẾT QUẢ: " + passed + " PASS, " + failed + " FAIL");
        System.exit(failed == 0 ? 0 : 1);
    }

    private static void check(String name, boolean ok) {
        check(name, ok, "");
    }

    private static void check(String name, boolean ok, String extra) {
        if (ok) {
            passed++;
            System.out.println("[PASS] " + name);
        } else {
            failed++;
            System.out.println("[FAIL] " + name + (extra.isEmpty() ? "" : " (" + extra + ")"));
        }
    }

    /** HTTP server giả: mỗi endpoint trả theo kịch bản, ghi lại header nhận được. */
    private static int startMockServer() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/", (HttpExchange ex) -> {
            seenInternalKey.set(ex.getRequestHeaders().getFirst("X-Internal-Key"));
            seenRequestId.set(ex.getRequestHeaders().getFirst("X-Request-ID"));
            // Đọc bỏ body của request để kết nối không treo
            ex.getRequestBody().readAllBytes();
            String path = ex.getRequestURI().getPath();
            String method = ex.getRequestMethod();
            try {
                if (path.startsWith("/internal/users/")) {
                    String uid = path.substring(path.lastIndexOf('/') + 1);
                    switch (uid) {
                        case "1" -> reply(ex, 200, "{\"id\":1,\"fullName\":\"Nguyễn Văn A\",\"phone\":\"0901111111\",\"email\":\"guest1@example.com\",\"role\":\"GUEST\"}");
                        case "404" -> reply(ex, 404, "{\"error\":\"Không tìm thấy người dùng\",\"code\":\"NOT_FOUND\",\"details\":{}}");
                        default -> reply(ex, 500, "{\"error\":\"Lỗi giả lập\",\"code\":\"INTERNAL_ERROR\",\"details\":{}}");
                    }
                } else if (path.equals("/internal/otp/send")) {
                    switch (otpMode) {
                        case "timeout" -> { Thread.sleep(6000); reply(ex, 200, "{\"expiresInSeconds\":300,\"sentTo\":\"a***c\"}"); }
                        case "429" -> reply(ex, 429, "{\"error\":\"Xin OTP lại quá sớm\",\"code\":\"OTP_RESEND_TOO_SOON\",\"details\":{}}");
                        case "502" -> reply(ex, 502, "{\"error\":\"Gửi email thất bại\",\"code\":\"EMAIL_SEND_FAILED\",\"details\":{}}");
                        default -> reply(ex, 200, "{\"expiresInSeconds\":300,\"sentTo\":\"a***c\"}");
                    }
                } else if (path.startsWith("/internal/wallets/")) {
                    String uid = path.substring(path.lastIndexOf('/') + 1);
                    if ("9".equals(uid)) reply(ex, 500, "{\"error\":\"Lỗi giả lập\",\"code\":\"INTERNAL_ERROR\",\"details\":{}}");
                    else reply(ex, 200, "{\"userId\":" + uid + ",\"balance\":5000000}");
                } else if (path.equals("/internal/payments") && method.equals("POST")) {
                    reply(ex, 200, "{\"transactionId\":501,\"amount\":1200000,\"balanceAfter\":3800000,\"replayed\":false}");
                } else if (path.equals("/internal/refunds") && method.equals("POST")) {
                    reply(ex, 200, "{\"transactionId\":502,\"amount\":600000,\"balanceAfter\":4400000,\"replayed\":false}");
                } else if (path.startsWith("/internal/payments/by-key/")) {
                    String key = path.substring(path.lastIndexOf('/') + 1);
                    if ("k-exist".equals(key)) reply(ex, 200, "{\"transactionId\":501,\"idempotencyKey\":\"k-exist\"}");
                    else reply(ex, 404, "{\"error\":\"Không có giao dịch\",\"code\":\"NOT_FOUND\",\"details\":{}}");
                } else {
                    reply(ex, 404, "{\"error\":\"Mock không biết đường dẫn này\",\"code\":\"NOT_FOUND\",\"details\":{}}");
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        // Single thread: đủ cho test tuần tự, đơn giản và không race
        server.setExecutor(Executors.newSingleThreadExecutor());
        server.start();
        return server.getAddress().getPort();
    }

    private static void reply(HttpExchange ex, int status, String json) throws IOException {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
        ex.sendResponseHeaders(status, body.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(body);
        }
    }
}
