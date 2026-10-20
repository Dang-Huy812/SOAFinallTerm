# Stage 1: Build binary bằng Go compiler
FROM golang:1.23-alpine AS builder

WORKDIR /app

# Sao chép toàn bộ mã nguồn
COPY . .

# Biên dịch binary tĩnh tối ưu cho container tối giản
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o api-gateway .

# Stage 2: Môi trường chạy tối giản với alpine:3.20
FROM alpine:3.20

RUN apk --no-cache add ca-certificates tzdata wget

WORKDIR /app

COPY --from=builder /app/api-gateway .

EXPOSE 8080

CMD ["./api-gateway"]
