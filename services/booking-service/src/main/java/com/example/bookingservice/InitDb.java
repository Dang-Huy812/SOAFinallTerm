package com.example.bookingservice;

import java.io.*;
import java.nio.file.*;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import java.util.List;
import java.util.ArrayList;
import java.sql.*;

/**
 * Khởi tạo schema cho booking‑service.
 * Đọc file SQL từ classpath (src/main/resources/schema.sql) và thực thi
 * từng câu lệnh riêng biệt. Nếu kết nối thất bại sẽ thử lại tối đa 5 lần
 * với khoảng nghỉ 2 giây giữa các lần.
 */
public class InitDb {
    private static final int MAX_RETRIES = 5;
    private static final long RETRY_DELAY_MS = 2000L;

    public static void main(String[] args) throws Exception {
        String host = System.getenv().getOrDefault("DB_HOST", "localhost");
        String port = System.getenv().getOrDefault("DB_PORT", "5432");
        String db   = System.getenv().getOrDefault("DB_NAME", "booking_db");
        String user = System.getenv().getOrDefault("DB_USER", "booking_user");
        String pass = System.getenv().getOrDefault("DB_PASSWORD", "");
        String url = "jdbc:postgresql://" + host + ":" + port + "/" + db;

        // Read schema from classpath
        InputStream is = InitDb.class.getClassLoader().getResourceAsStream("schema.sql");
        if (is == null) {
            System.err.println("Schema file not found on classpath.");
            System.exit(1);
        }
        String sql = new String(is.readAllBytes(), StandardCharsets.UTF_8);
        // Split by ';' but keep statements that may span multiple lines
        List<String> statements = new ArrayList<>();
        StringBuilder sb = new StringBuilder();
        for (String line : sql.split("\n")) {
            line = line.trim();
            if (line.isEmpty() || line.startsWith("--")) continue;
            sb.append(line).append(' ');
            if (line.endsWith(";")) {
                statements.add(sb.toString());
                sb.setLength(0);
            }
        }
        if (sb.length() > 0) statements.add(sb.toString());

        int attempt = 0;
        while (true) {
            try (Connection conn = DriverManager.getConnection(url, user, pass)) {
                conn.setAutoCommit(true);
                try (Statement st = conn.createStatement()) {
                    for (String stmt : statements) {
                        st.execute(stmt);
                    }
                }
                System.out.println("Schema applied successfully.");
                break;
            } catch (SQLException e) {
                attempt++;
                if (attempt >= MAX_RETRIES) {
                    System.err.println("Failed to connect after " + attempt + " attempts: " + e.getMessage());
                    System.exit(1);
                }
                System.err.println("Connection failed (" + attempt + "/" + MAX_RETRIES + "): " + e.getMessage());
                Thread.sleep(RETRY_DELAY_MS);
            }
        }
    }
}
