package com.example.bookingservice;

import com.sun.net.httpserver.HttpServer;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.util.Map;

/**
 * Test class for {@link HotelClient}. Runs a tiny HTTP server that returns
 * various status codes based on the requested {@code id} and checks that the
 * {@code HotelClient#getRoomType} method maps them to the correct {@link HttpException}.
 *
 * The test prints a simple PASS/FAIL table to stdout.
 */
public class HotelClientTest {
    private static final String TEST_KEY = "test-key";
    private static final String REQUEST_ID = "test-request-id";

    public static void main(String[] args) throws Exception {
        int port = startMockServer();
        String baseUrl = "http://localhost:" + port;
        HttpClient client = HttpClient.newHttpClient();
        HotelClient hotelClient = new HotelClient(baseUrl, TEST_KEY, client);

        runTest("200", hotelClient, true);
        runTest("404", hotelClient, false);
        runTest("500", hotelClient, false);
        runTest("timeout", hotelClient, false);
    }

    private static void runTest(String id, HotelClient client, boolean expectSuccess) {
        try {
            String result = client.getRoomType(id, REQUEST_ID);
            if (expectSuccess) {
                System.out.println("[PASS] id=" + id + " returned body: " + result);
            } else {
                System.out.println("[FAIL] id=" + id + " expected exception but got success");
            }
        } catch (HttpException e) {
            // Verify mapping according to id
            boolean ok = false;
            switch (id) {
                case "404":
                    ok = e.getHttpStatus() == 404 && "NOT_FOUND".equals(e.getCode());
                    break;
                case "500":
                    ok = e.getHttpStatus() == 502 && "DOWNSTREAM_ERROR".equals(e.getCode());
                    break;
                case "timeout":
                    ok = e.getHttpStatus() == 503 && "SERVICE_UNAVAILABLE".equals(e.getCode());
                    break;
                default:
                    ok = false;
            }
            System.out.println(ok ? "[PASS] id=" + id + " -> " + e.getCode() : "[FAIL] id=" + id + " -> unexpected exception: " + e.getMessage());
        } catch (Exception ex) {
            System.out.println("[FAIL] id=" + id + " -> unexpected error: " + ex);
        }
    }

    /** Starts a simple HttpServer on an OS‑assigned port.
     *  The server responds to /internal/room-types/{id} with:
     *   - 200 for id "200"
     *   - 404 for id "404"
     *   - 500 for id "500"
     *   - sleeps 6 s then 200 for id "timeout" (triggers client timeout)
     */
    private static int startMockServer() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/internal/room-types", new HttpHandler() {
            @Override
            public void handle(HttpExchange exchange) throws IOException {
                String path = exchange.getRequestURI().getPath();
                // Expected path: /internal/room-types/{id}
                String[] parts = path.split("/");
                String id = parts[parts.length - 1];
                try {
                    if ("timeout".equals(id)) {
                        // Sleep longer than client timeout (5s)
                        Thread.sleep(6000);
                    }
                    int status;
                    switch (id) {
                        case "200":
                        case "timeout":
                            status = 200;
                            break;
                        case "404":
                            status = 404;
                            break;
                        case "500":
                            status = 500;
                            break;
                        default:
                            status = 400;
                    }
                    byte[] resp = ("{\"id\":\"" + id + "\"}").getBytes();
                    exchange.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
                    exchange.sendResponseHeaders(status, resp.length);
                    try (OutputStream os = exchange.getResponseBody()) {
                        os.write(resp);
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        });
        server.setExecutor(java.util.concurrent.Executors.newSingleThreadExecutor());
        server.start();
        return server.getAddress().getPort();
    }
}
