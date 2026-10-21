package com.example.bookingservice;

import java.util.*;

/**
 * Simple test harness for Json utility. No JUnit used (pom cannot add other deps).
 * Runs a series of test cases and prints "PASS" or "FAIL" for each.
 */
public class JsonTest {
    public static void main(String[] args) throws Exception {
        int failures = 0;
        // 1. Vietnamese string with diacritics
        String viet = "\u0110\u1EBF n\u1ED5i th\u1ECD a\u0300"; // "Đẹp noi thà"
        Map<String,Object> obj1 = new LinkedHashMap<>();
        obj1.put("msg", viet);
        String json1 = Json.stringify(obj1);
        Object parsed1 = Json.parse(json1);
        if (!obj1.equals(parsed1)) { failures++; System.out.println("FAIL: Vietnamese string"); }

        // 2. Escape characters
        String esc = "Quote: \" backslash: \\ newline:\n tab:\t";
        Map<String,Object> obj2 = new LinkedHashMap<>();
        obj2.put("esc", esc);
        String json2 = Json.stringify(obj2);
        Object parsed2 = Json.parse(json2);
        if (!obj2.equals(parsed2)) { failures++; System.out.println("FAIL: Escape chars"); }

        // 3. Large long number
        Map<String,Object> obj3 = Map.of("big", 9223372036854775807L);
        String json3 = Json.stringify(obj3);
        Object parsed3 = Json.parse(json3);
        if (!obj3.equals(parsed3)) { failures++; System.out.println("FAIL: Large long"); }

        // 4. Nested array and object
        List<Object> inner = List.of(1L, 2L, Map.of("a", true));
        Map<String,Object> obj4 = Map.of("list", inner);
        String json4 = Json.stringify(obj4);
        Object parsed4 = Json.parse(json4);
        if (!obj4.equals(parsed4)) { failures++; System.out.println("FAIL: Nested structures"); }

        // 5. null and boolean
        Map<String,Object> obj5 = new LinkedHashMap<>();
        obj5.put("nil", null);
        obj5.put("flag", false);
        String json5 = Json.stringify(obj5);
        Object parsed5 = Json.parse(json5);
        if (!obj5.equals(parsed5)) { failures++; System.out.println("FAIL: Null/boolean"); }

        // 6. Invalid JSON should throw
        try {
            Json.parse("{unquoted:123}");
            failures++; System.out.println("FAIL: Invalid JSON not detected");
        } catch (Exception e) {
            // expected
        }

        System.out.println(failures == 0 ? "ALL PASS" : failures + " FAILURES");
    }
}
