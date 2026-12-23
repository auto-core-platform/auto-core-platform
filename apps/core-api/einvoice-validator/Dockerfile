# Private KoSIT validator (AUT-4290). Build context: apps/core-api/einvoice-validator
FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
ADD --chmod=0644 --checksum=sha256:799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9 \
  https://repo1.maven.org/maven2/org/kosit/validator/1.6.3/validator-1.6.3-standalone.jar validator.jar
COPY KositValidatorService.java ./
RUN javac -cp validator.jar -d classes KositValidatorService.java

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/validator.jar ./
COPY --from=build /app/classes ./classes
COPY bundles ./bundles
RUN useradd --system --uid 10001 validator
USER 10001
ENV VALIDATION_TIMEOUT_MS=2500
EXPOSE 8080
CMD ["java", "-Xmx224m", "-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC", \
  "-cp", "validator.jar:classes", "KositValidatorService", "bundles"]
