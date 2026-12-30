# Private KoSIT validator (AUT-4290). Build context: apps/core-api/einvoice-validator
# Digests: a moved tag would drop the cached JAR layer below, and CI would need Maven Central again.
FROM eclipse-temurin:21-jdk@sha256:a23dfdaf46f0fed2a5332565fe504fc02cfe0149ca68f6a58722ab96020cf68d AS build
WORKDIR /app
ADD --chmod=0644 --checksum=sha256:799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9 \
  https://repo1.maven.org/maven2/org/kosit/validator/1.6.3/validator-1.6.3-standalone.jar validator.jar
COPY KositValidatorService.java ./
RUN javac -cp validator.jar -d classes KositValidatorService.java

FROM eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b
WORKDIR /app
COPY --from=build /app/validator.jar ./
COPY --from=build /app/classes ./classes
COPY bundles ./bundles
RUN useradd --system --uid 10001 validator
USER 10001
ENV VALIDATION_TIMEOUT_MS=2500
EXPOSE 8080
# 512 MiB heap for three rule bundles; the rest of the 1 GiB service is for the JVM itself.
CMD ["java", "-Xmx512m", "-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC", \
  "-cp", "validator.jar:classes", "KositValidatorService", "bundles"]
