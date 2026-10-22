package com.example.bookingservice;

import java.util.Map;

/**
 * Exception đại diện cho lỗi HTTP trả về cho client.
 */
public class HttpException extends Exception {
    public final int httpStatus;
    public final String code;
    public final Map<String, Object> details;

    public HttpException(int httpStatus, String code, String message, Map<String, Object> details) {
        super(message);
        this.httpStatus = httpStatus;
        this.code = code;
        this.details = details;
    }

    /** Trả về mã HTTP */
    public int getHttpStatus() { return httpStatus; }
    /** Trả về mã lỗi theo api‑contract */
    public String getCode() { return code; }
    public Map<String, Object> getDetails() { return details; }
}
