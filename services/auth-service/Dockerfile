FROM php:8.3-cli

# Cài đặt thư viện libpq-dev (yêu cầu bởi pdo_pgsql) và extension pdo_pgsql
RUN apt-get update && \
    apt-get install -y --no-install-recommends libpq-dev && \
    docker-php-ext-install pdo_pgsql && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy toàn bộ source code vào container
COPY . .

# PHP built-in server mặc định chạy đơn luồng; đặt PHP_CLI_SERVER_WORKERS=4 để xử lý song song hơn
ENV PHP_CLI_SERVER_WORKERS=4

EXPOSE 8001

# Khởi chạy PHP built-in server với router.php làm front-controller
CMD ["php", "-S", "0.0.0.0:8001", "router.php"]
