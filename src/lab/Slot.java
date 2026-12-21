package lab;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Optional;

enum Slot {
    blue("1.0.0"), green("1.1.0"), preview("1.2.0-rc.1");

    private final String version;
    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(600))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    Slot(String version) { this.version = version; }

    static Optional<Slot> named(String value) {
        for (var slot : values()) if (slot.name().equals(value)) return Optional.of(slot);
        return Optional.empty();
    }

    private String identity() {
        return "{\"slot\":\"" + name() + "\",\"version\":\"" + version + "\"}";
    }

    // Only the deployment configuration selects these hosts. Never interpolate a request parameter.
    private URI endpoint(String path) {
        boolean container = "compose".equals(System.getenv("LAB_NETWORK"));
        int base = Integer.parseInt(System.getenv().getOrDefault("LAB_PORT", "8080"));
        return URI.create("http://" + (container ? name() + ":8080" : "127.0.0.1:" + (base + ordinal() + 1)) + path);
    }

    record Probe(Slot slot, boolean ready, long millis, String body) {
        String json() {
            return """
                    {"name":"%s","version":"%s","ready":%s,"ms":%d}"""
                    .formatted(slot, slot.version, ready, millis);
        }
    }

    Probe request(String path) {
        long start = System.nanoTime();
        try {
            var req = HttpRequest.newBuilder(endpoint(path)).timeout(Duration.ofMillis(1200)).GET().build();
            var response = CLIENT.send(req, HttpResponse.BodyHandlers.ofString());
            boolean valid = response.statusCode() == 200 && identity().equals(response.body());
            return new Probe(this, valid, (System.nanoTime() - start) / 1_000_000, valid ? response.body() : "");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (IOException unavailable) {
            // A missing container, DNS failure or timeout must never grant a promotion.
        }
        return new Probe(this, false, -1, "");
    }

    // Each slot runs in its own JVM. Preview deliberately starts but fails the readiness check.
    public static void main(String[] args) throws IOException {
        Slot slot = valueOf(args[0]);
        var server = Servers.create(Integer.parseInt(args[1]));
        server.createContext("/", x -> {
            try (x) {
                if (!x.getRequestMethod().equals("GET")) {
                    Servers.error(x, 405, "get_required");
                    return;
                }
                switch (x.getRequestURI().getRawPath()) {
                    case "/healthz" -> Servers.json(x, 200, "{\"alive\":true}");
                    case "/readyz", "/version" -> {
                        if (slot == preview) Servers.error(x, 503, "not_ready");
                        else Servers.json(x, 200, slot.identity());
                    }
                    default -> Servers.error(x, 404, "not_found");
                }
            }
        });
        server.start();
    }
}
