import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import de.kosit.validationtool.api.Configuration;
import de.kosit.validationtool.api.InputFactory;
import de.kosit.validationtool.api.Result;
import de.kosit.validationtool.impl.DefaultCheck;
import de.kosit.validationtool.impl.xml.ProcessorProvider;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Stream;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import net.sf.saxon.s9api.Processor;
import org.oclc.purl.dsdl.svrl.FailedAssert;
import org.oclc.purl.dsdl.svrl.SuccessfulReport;

/**
 * Private KoSIT validation service (AUT-4290, ADR-0054 section 6).
 *
 * <p>Loads the pinned rule bundles, verifies every file against the bundle manifest, passes one
 * probe per bundle and only then listens. Cloud Run IAM authenticates callers; this process
 * performs no network access.
 */
public final class KositValidatorService {
  private static final String VALIDATOR_VERSION = "1.6.3";
  private static final int MAX_BODY_BYTES = 5 * 1024 * 1024;
  private static final int EXIT_STUCK = 70;
  private static final List<String> REQUIRED_PROFILES =
      List.of("XRECHNUNG_CII_3_0@3.0.2", "XRECHNUNG_UBL_3_0@3.0.2", "ZUGFERD_EN16931@2.6");

  private record Bundle(
      String profileCode, String profileVersion, String bundleVersion, String sha256,
      DefaultCheck check) {}

  private record Finding(String ruleId, String severity) {}

  private record Outcome(boolean accepted, List<Finding> findings, byte[] report) {}

  private final Map<String, Bundle> bundles;
  private final long timeoutMs;
  private final ExecutorService validation = Executors.newSingleThreadExecutor();

  private KositValidatorService(Map<String, Bundle> bundles, long timeoutMs) {
    this.bundles = bundles;
    this.timeoutMs = timeoutMs;
  }

  public static void main(String[] args) throws Exception {
    Path root = Path.of(args.length > 0 ? args[0] : "bundles").toAbsolutePath();
    int port = Integer.parseInt(env("PORT", "8080"));
    long timeoutMs = Long.parseLong(env("VALIDATION_TIMEOUT_MS", "2500"));

    Map<String, Bundle> bundles = loadBundles(root);
    HttpServer server = HttpServer.create(new InetSocketAddress(port), 16);
    KositValidatorService service = new KositValidatorService(bundles, timeoutMs);
    server.createContext("/validate", service::handleValidate);
    server.createContext("/health", exchange -> respond(exchange, 200, "{\"status\":\"ready\"}"));
    server.setExecutor(Executors.newFixedThreadPool(4));
    server.start();
    System.out.println("READY " + server.getAddress().getPort());
    System.out.flush();
  }

  private static String env(String name, String fallback) {
    String value = System.getenv(name);
    return value == null || value.isBlank() ? fallback : value;
  }

  private record Source(Path directory, String sha256, Properties properties) {
    String key() {
      return required(properties, "profileCode") + "@" + required(properties, "profileVersion");
    }
  }

  private static Map<String, Bundle> loadBundles(Path root) throws Exception {
    List<Path> directories;
    try (Stream<Path> entries = Files.list(root)) {
      directories = entries.filter(Files::isDirectory).sorted().toList();
    }
    // Checksums and completeness first: a broken installation fails before any rule is compiled.
    List<Source> sources = new ArrayList<>();
    for (Path directory : directories) {
      sources.add(readSource(directory));
    }
    List<String> keys = sources.stream().map(Source::key).sorted().toList();
    if (!keys.equals(REQUIRED_PROFILES)) {
      throw new IllegalStateException(
          "Rule bundles " + keys + " do not match required " + REQUIRED_PROFILES);
    }
    // KoSIT's hardened processor: no DOCTYPE, no external entities, no remote resolution.
    Processor processor = ProcessorProvider.getProcessor();
    Map<String, Bundle> loaded = new LinkedHashMap<>();
    for (Source source : sources) {
      loaded.put(source.key(), loadBundle(source, processor));
    }
    return loaded;
  }

  private static Source readSource(Path directory) throws IOException {
    String bundleSha256 = verifyManifest(directory);
    Properties properties = new Properties();
    try (InputStream stream = Files.newInputStream(directory.resolve("bundle.properties"))) {
      properties.load(stream);
    }
    return new Source(directory, bundleSha256, properties);
  }

  private static Bundle loadBundle(Source source, Processor processor) throws Exception {
    Path directory = source.directory();
    Configuration configuration =
        Configuration.load(directory.resolve("scenarios.xml").toUri(), directory.toUri())
            .build(processor);
    Bundle bundle =
        new Bundle(
            required(source.properties(), "profileCode"),
            required(source.properties(), "profileVersion"),
            required(source.properties(), "bundleVersion"),
            source.sha256(),
            new DefaultCheck(processor, configuration));
    Outcome probe = run(bundle, Files.readAllBytes(directory.resolve("probe.xml")));
    if (!probe.accepted()) {
      throw new IllegalStateException(
          "Probe rejected by bundle " + directory.getFileName() + ": " + probe.findings());
    }
    return bundle;
  }

  private static String required(Properties properties, String key) {
    String value = properties.getProperty(key);
    if (value == null || value.isBlank()) {
      throw new IllegalStateException("bundle.properties is missing " + key);
    }
    return value.trim();
  }

  /** Every listed file must match, and no unlisted file may exist. Returns the manifest digest. */
  private static String verifyManifest(Path directory) throws IOException {
    Path manifest = directory.resolve("manifest.sha256");
    Set<String> listed = new TreeSet<>();
    for (String line : Files.readAllLines(manifest, StandardCharsets.UTF_8)) {
      String[] parts = line.split("  ", 2);
      if (parts.length != 2) {
        throw new IllegalStateException("Invalid manifest line in " + manifest);
      }
      Path file = directory.resolve(parts[1]);
      if (!Files.isRegularFile(file) || !sha256(Files.readAllBytes(file)).equals(parts[0])) {
        throw new IllegalStateException("Missing or changed rule file " + file);
      }
      listed.add(parts[1]);
    }
    Set<String> present = new TreeSet<>();
    try (Stream<Path> files = Files.walk(directory)) {
      files
          .filter(Files::isRegularFile)
          .filter(file -> !file.equals(manifest))
          .forEach(file -> present.add(directory.relativize(file).toString().replace('\\', '/')));
    }
    if (!present.equals(listed)) {
      throw new IllegalStateException("Manifest does not cover the files in " + directory);
    }
    return sha256(Files.readAllBytes(manifest));
  }

  private static Outcome run(Bundle bundle, byte[] xml) throws Exception {
    Result result = bundle.check().checkInput(InputFactory.read(xml, "candidate.xml"));
    List<Finding> findings = new ArrayList<>();
    if (!result.isWellformed()) {
      findings.add(new Finding("XML", "fatal"));
    } else if (result.getSchemaViolations() != null && !result.getSchemaViolations().isEmpty()) {
      findings.add(new Finding("XSD", "fatal"));
    }
    findings.addAll(schematronFindings(result));
    boolean accepted =
        result.isProcessingSuccessful()
            && "ACCEPTABLE".equals(result.getAcceptRecommendation().name());
    if (!accepted && findings.isEmpty()) {
      findings.add(new Finding("NO_SCENARIO", "fatal"));
    }
    ByteArrayOutputStream report = new ByteArrayOutputStream();
    if (result.getReportDocument() != null) {
      TransformerFactory.newDefaultInstance()
          .newTransformer()
          .transform(new DOMSource(result.getReportDocument()), new StreamResult(report));
    }
    return new Outcome(accepted, findings, report.toByteArray());
  }

  /** Failed asserts and successful reports, at the severity the scenario assigns them. */
  private static List<Finding> schematronFindings(Result result) {
    // The KoSIT API returns null lists when no scenario matched.
    if (result.getSchematronResult() == null) {
      return List.of();
    }
    Map<Object, String> customLevels = new IdentityHashMap<>();
    if (result.getCustomFailedAsserts() != null) {
      result
          .getCustomFailedAsserts()
          .forEach(
              custom ->
                  customLevels.put(
                      custom.getFailedAssert(), custom.getCustomLevelFlag().value()));
    }
    List<Finding> findings = new ArrayList<>();
    for (var output : result.getSchematronResult()) {
      for (Object entry : output.getActivePatternAndFiredRuleAndFailedAssert()) {
        if (entry instanceof FailedAssert failed) {
          String level = customLevels.getOrDefault(failed, orElse(failed.getFlag(), "fatal"));
          findings.add(new Finding(orElse(failed.getId(), "UNNAMED"), level));
        } else if (entry instanceof SuccessfulReport report) {
          findings.add(
              new Finding(orElse(report.getId(), "UNNAMED"), orElse(report.getFlag(), "warning")));
        }
      }
    }
    return findings;
  }

  private static String orElse(String value, String fallback) {
    return value == null ? fallback : value;
  }

  private void handleValidate(HttpExchange exchange) throws IOException {
    long started = System.nanoTime();
    try {
      if (!"POST".equals(exchange.getRequestMethod())) {
        respond(exchange, 405, error("METHOD_NOT_ALLOWED"));
        return;
      }
      Map<String, String> query = query(exchange.getRequestURI().getRawQuery());
      Bundle bundle = bundles.get(query.get("profileCode") + "@" + query.get("profileVersion"));
      if (bundle == null) {
        respond(exchange, 422, error("UNKNOWN_PROFILE"));
        return;
      }
      byte[] xml = exchange.getRequestBody().readNBytes(MAX_BODY_BYTES + 1);
      if (xml.length > MAX_BODY_BYTES) {
        respond(exchange, 413, error("CANDIDATE_TOO_LARGE"));
        return;
      }
      String digest = sha256(xml);
      if (!digest.equals(exchange.getRequestHeaders().getFirst("X-Content-Sha256"))) {
        respond(exchange, 400, error("DIGEST_MISMATCH"));
        return;
      }
      Future<Outcome> pending = validation.submit(() -> run(bundle, xml));
      long remaining = timeoutMs - TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
      Outcome outcome = pending.get(Math.max(0, remaining), TimeUnit.MILLISECONDS);
      respond(exchange, 200, body(bundle, digest, outcome));
    } catch (TimeoutException timeout) {
      // A running XSLT cannot be interrupted safely: answer, then let Cloud Run replace us.
      try {
        respond(exchange, 503, error("VALIDATION_TIMEOUT"));
      } finally {
        // Also when the caller has already hung up and the answer cannot be written.
        System.exit(EXIT_STUCK);
      }
    } catch (InterruptedException | ExecutionException failure) {
      System.err.println("validation failed: " + failure.getClass().getSimpleName());
      respond(exchange, 500, error("VALIDATION_FAILED"));
    }
  }

  private static String body(Bundle bundle, String xmlSha256, Outcome outcome) {
    List<String> findings =
        outcome.findings().stream()
            .map(f -> "{\"ruleId\":" + json(f.ruleId()) + ",\"severity\":" + json(f.severity()) + "}")
            .toList();
    return "{\"decision\":" + json(outcome.accepted() ? "ACCEPT" : "REJECT")
        + ",\"xmlSha256\":" + json(xmlSha256)
        + ",\"profileCode\":" + json(bundle.profileCode())
        + ",\"profileVersion\":" + json(bundle.profileVersion())
        + ",\"validatorVersion\":" + json(VALIDATOR_VERSION)
        + ",\"bundleVersion\":" + json(bundle.bundleVersion())
        + ",\"bundleSha256\":" + json(bundle.sha256())
        + ",\"reportSha256\":" + json(sha256(outcome.report()))
        + ",\"findings\":[" + String.join(",", findings) + "]}";
  }

  private static Map<String, String> query(String raw) {
    Map<String, String> values = new LinkedHashMap<>();
    if (raw == null) {
      return values;
    }
    for (String pair : raw.split("&")) {
      String[] parts = pair.split("=", 2);
      if (parts.length == 2) {
        values.put(parts[0], parts[1]);
      }
    }
    return values;
  }

  private static String error(String code) {
    return "{\"code\":" + json(code) + "}";
  }

  private static String json(String value) {
    StringBuilder out = new StringBuilder("\"");
    for (char c : value.toCharArray()) {
      if (c == '"' || c == '\\') {
        out.append('\\').append(c);
      } else if (c < 0x20) {
        out.append(String.format("\\u%04x", (int) c));
      } else {
        out.append(c);
      }
    }
    return out.append('"').toString();
  }

  private static String sha256(byte[] bytes) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  private static void respond(HttpExchange exchange, int status, String json) throws IOException {
    byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", "application/json");
    exchange.sendResponseHeaders(status, bytes.length);
    exchange.getResponseBody().write(bytes);
    exchange.close();
  }
}
