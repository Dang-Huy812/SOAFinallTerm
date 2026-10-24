package com.example.bookingservice;

import java.util.*;
import java.util.regex.*;

/**
 * Simple JSON utility (very limited). Supports objects (Map<String,Object>), arrays (List<Object>),
 * strings (escaped), numbers (long), booleans, and null. No external library used.
 * It is sufficient for the unit‑tests in JsonTest.
 */
public class Json {
    // ---------- serialization ----------
    public static String stringify(Object obj) {
        if (obj == null) return "null";
        if (obj instanceof String) return "\"" + escape((String) obj) + "\"";
        if (obj instanceof Number) return obj.toString();
        if (obj instanceof Boolean) return obj.toString();
        if (obj instanceof Map) {
            @SuppressWarnings("unchecked")
            Map<String,Object> map = (Map<String,Object>) obj;
            StringBuilder sb = new StringBuilder();
            sb.append('{');
            boolean first = true;
            for (Map.Entry<String,Object> e : map.entrySet()) {
                if (!first) sb.append(',');
                sb.append(stringify(e.getKey()));
                sb.append(':');
                sb.append(stringify(e.getValue()));
                first = false;
            }
            sb.append('}');
            return sb.toString();
        }
        if (obj instanceof List) {
            @SuppressWarnings("unchecked")
            List<Object> list = (List<Object>) obj;
            StringBuilder sb = new StringBuilder();
            sb.append('[');
            boolean first = true;
            for (Object v : list) {
                if (!first) sb.append(',');
                sb.append(stringify(v));
                first = false;
            }
            sb.append(']');
            return sb.toString();
        }
        throw new IllegalArgumentException("Unsupported type: " + obj.getClass());
    }

    private static String escape(String s) {
        StringBuilder sb = new StringBuilder();
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        return sb.toString();
    }

    // ---------- parsing ----------
    // Parser phải thread-safe: HTTP server xử lý nhiều request song song,
    // mỗi lần parse dùng một instance riêng, không dùng biến static dùng chung.
    public static Object parse(String json) throws Exception {
        if (json == null) throw new Exception("JSON null");
        Parser p = new Parser(json.trim());
        Object val = p.parseValue();
        p.skipWhitespace();
        if (p.index != p.src.length()) throw new Exception("Extra characters after JSON value");
        return val;
    }

    private static final class Parser {
        private final String src;
        private int index;

        Parser(String src) { this.src = src; }

        Object parseValue() throws Exception {
            skipWhitespace();
            if (index >= src.length()) throw new Exception("Unexpected end of JSON");
            char c = src.charAt(index);
            return switch (c) {
                case '{' -> parseObject();
                case '[' -> parseArray();
                case '"' -> parseString();
                case 't', 'f' -> parseBoolean();
                case 'n' -> parseNull();
                default -> {
                    if (c == '-' || (c >= '0' && c <= '9')) yield parseNumber();
                    else throw new Exception("Invalid JSON character: " + c);
                }
            };
        }

        private Map<String,Object> parseObject() throws Exception {
            Map<String,Object> map = new LinkedHashMap<>();
            index++; // skip '{'
            skipWhitespace();
            if (peek() == '}') { index++; return map; }
            while (true) {
                skipWhitespace();
                String key = parseString();
                skipWhitespace();
                if (nextChar() != ':') throw new Exception("Expected ':' after object key");
                Object value = parseValue();
                map.put(key, value);
                skipWhitespace();
                char ch = nextChar();
                if (ch == '}') break;
                if (ch != ',') throw new Exception("Expected ',' or '}' in object");
            }
            return map;
        }

        private List<Object> parseArray() throws Exception {
            List<Object> list = new ArrayList<>();
            index++; // skip '['
            skipWhitespace();
            if (peek() == ']') { index++; return list; }
            while (true) {
                Object v = parseValue();
                list.add(v);
                skipWhitespace();
                char ch = nextChar();
                if (ch == ']') break;
                if (ch != ',') throw new Exception("Expected ',' or ']' in array");
            }
            return list;
        }

        private String parseString() throws Exception {
            StringBuilder sb = new StringBuilder();
            if (nextChar() != '"') throw new Exception("String must start with \"");
            while (true) {
                if (index >= src.length()) throw new Exception("Unterminated string");
                char c = src.charAt(index++);
                if (c == '\\') {
                    if (index >= src.length()) throw new Exception("Unterminated escape");
                    char esc = src.charAt(index++);
                    sb.append(switch (esc) {
                        case '"' -> '"';
                        case '\\' -> '\\';
                        case '/' -> '/';
                        case 'b' -> '\b';
                        case 'f' -> '\f';
                        case 'n' -> '\n';
                        case 'r' -> '\r';
                        case 't' -> '\t';
                        case 'u' -> {
                            if (index + 4 > src.length()) throw new Exception("Invalid unicode escape");
                            String hex = src.substring(index, index + 4);
                            index += 4;
                            yield (char) Integer.parseInt(hex, 16);
                        }
                        default -> throw new Exception("Invalid escape character: "+esc);
                    });
                } else if (c == '"') {
                    break;
                } else {
                    sb.append(c);
                }
            }
            return sb.toString();
        }

        private Boolean parseBoolean() throws Exception {
            if (src.startsWith("true", index)) { index += 4; return Boolean.TRUE; }
            if (src.startsWith("false", index)) { index += 5; return Boolean.FALSE; }
            throw new Exception("Invalid token for boolean");
        }

        private Object parseNull() throws Exception {
            if (src.startsWith("null", index)) { index += 4; return null; }
            throw new Exception("Invalid token for null");
        }

        private Number parseNumber() throws Exception {
            int start = index;
            if (src.charAt(index) == '-') index++;
            while (index < src.length() && Character.isDigit(src.charAt(index))) index++;
            // ignore fractional/exponent for simplicity – treat everything as long
            String numStr = src.substring(start, index);
            try {
                return Long.parseLong(numStr);
            } catch (NumberFormatException e) {
                throw new Exception("Invalid number: " + numStr);
            }
        }

        private void skipWhitespace() {
            while (index < src.length() && Character.isWhitespace(src.charAt(index))) index++;
        }

        private char peek() { return index < src.length() ? src.charAt(index) : '\0'; }
        private char nextChar() { return src.charAt(index++); }
    }
}
