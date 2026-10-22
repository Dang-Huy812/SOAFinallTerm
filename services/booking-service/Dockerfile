# syntax=docker/dockerfile:1
# Build stage
FROM maven:3.9-eclipse-temurin-21 AS builder
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -q package -DskipTests

# Runtime stage
FROM eclipse-temurin:21-jre AS runtime
WORKDIR /app
COPY --from=builder /app/target/booking-service-1.0.0.jar ./booking-service.jar
# No server yet, entrypoint can be overridden when running
CMD ["java", "-cp", "booking-service.jar", "com.example.bookingservice.Server"]
