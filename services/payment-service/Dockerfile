# Stage 1: Build ứng dụng bằng Go compiler
FROM golang:1.23-alpine AS builder

WORKDIR /app

# Sao chép toàn bộ mã nguồn vào trước để go mod tidy phân tích được các import
COPY . .

# Phân tích import và tải dependency
RUN go mod tidy

# Build binary tĩnh gọn nhẹ
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o payment-service .

# Stage 2: Môi trường chạy tối giản
FROM alpine:3.20

RUN apk --no-cache add ca-certificates tzdata

WORKDIR /app

COPY --from=builder /app/payment-service .
COPY --from=builder /app/db ./db

EXPOSE 8004

CMD ["./payment-service"]
