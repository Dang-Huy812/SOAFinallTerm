# Tầng build: cài dependencies và build ứng dụng React thành file tĩnh
FROM node:22 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Tầng chạy: nginx chỉ phục vụ file tĩnh và chuyển tiếp /api/ về gateway
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
