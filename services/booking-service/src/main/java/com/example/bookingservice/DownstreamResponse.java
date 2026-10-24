package com.example.bookingservice;

/** Kết quả thô của một lời gọi service nội bộ: mã trạng thái HTTP và body JSON. */
public record DownstreamResponse(int status, String body) {}
