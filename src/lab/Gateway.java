package lab;

import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;

public final class Gateway {
    private final Ledger ledger;
    private final Path performance;
    private final byte[] authorization;
    private final Metrics metrics = new Metrics();

    Gateway(Path dir) throws IOException {
        Files.createDirectories(dir);
        var token = dir.resolve("operator.token");
        if (Files.notExists(token)) {
            var ownerOnly = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"));
            Files.createFile(token, ownerOnly);
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            Files.writeString(token, HexFormat.of().formatHex(random) + "\n");
        }
        var secret = Files.readString(token).strip();
        if (!secret.matches("[a-f0-9]{64}")) throw new IOException("Invalid operator token file");
        authorization = ("Bearer " + secret).getBytes(StandardCharsets.UTF_8);
        ledger = new Ledger(dir);
        performance = dir.resolve("performance.json");
    }

    private boolean authorized(HttpExchange x) {
        var headers = x.getRequestHeaders().get("Authorization");
        return headers != null && headers.size() == 1
                && MessageDigest.isEqual(authorization, headers.getFirst().getBytes(StandardCharsets.UTF_8));
    }

    private List<Slot.Probe> probes() {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = Arrays.stream(Slot.values())
                    .map(slot -> CompletableFuture.supplyAsync(() -> slot.request("/readyz"), pool)).toList();
            return futures.stream().map(CompletableFuture::join).toList();
        }
    }

    private void state(HttpExchange x) throws IOException {
        String slots = probes().stream().map(Slot.Probe::json).collect(Collectors.joining(","));
        var snapshot = ledger.read();
        Servers.json(x, 200, "{" + snapshot.json() + ",\"slots\":[" + slots + "]}");
    }

    private void change(HttpExchange x, String path) throws IOException {
        if (!authorized(x)) {
            metrics.unauthorized();
            x.getResponseHeaders().set("WWW-Authenticate", "Bearer");
            Servers.error(x, 401, "operator_required");
            return;
        }
        Slot target = null;
        if (!path.equals("/api/rollback")) {
            target = Slot.named(path.substring("/api/promote/".length())).orElse(null);
            if (target == null) {
                Servers.error(x, 404, "unknown_slot");
                return;
            }
        }
        Ledger.Result result;
        try {
            result = ledger.change(x.getRequestHeaders().getFirst("If-Match"), target);
        } catch (IOException storageError) {
            System.err.println("Route could not be persisted. No change applied.");
            Servers.error(x, 500, "storage_failure");
            return;
        }
        if (result.status() == 503) metrics.blocked(target == null);
        var route = result.snapshot();
        Servers.json(x, result.status(), """
                {"outcome":"%s","active":"%s","revision":%d}"""
                .formatted(result.outcome(), route.active(), route.revision()));
    }

    private void live(HttpExchange x) throws IOException {
        var snapshot = ledger.read();
        long start = System.nanoTime();
        var result = snapshot.active().request("/version");
        metrics.live(System.nanoTime() - start, result.ready());
        x.getResponseHeaders().set("X-Route-Revision", Long.toString(snapshot.revision()));
        if (result.ready()) Servers.json(x, 200, result.body());
        else Servers.error(x, 503, "active_unavailable");
    }

    private void handle(HttpExchange x) throws IOException {
        try (x) {
            String path = x.getRequestURI().getRawPath();
            boolean mutation = path.equals("/api/rollback") || path.startsWith("/api/promote/");
            String allowed = mutation ? "POST" : "GET";
            if (!x.getRequestMethod().equals(allowed)) {
                x.getResponseHeaders().set("Allow", allowed);
                Servers.error(x, 405, "wrong_method");
                return;
            }
            if (mutation) {
                change(x, path);
                return;
            }
            switch (path) {
                case "/" -> Servers.send(x, 200, "text/html", Files.readString(Path.of("web/index.html")));
                case "/app.js" -> Servers.send(x, 200, "text/javascript", Files.readString(Path.of("web/app.js")));
                case "/Manrope.ttf" -> Servers.sendBytes(x, 200, "font/ttf", Files.readAllBytes(Path.of("web/Manrope.ttf")));
                case "/OFL.txt" -> Servers.send(x, 200, "text/plain", Files.readString(Path.of("web/OFL.txt")));
                case "/app.css" -> Servers.send(x, 200, "text/css", Files.readString(Path.of("web/app.css")));
                case "/api/performance" -> Servers.json(x, 200, Files.exists(performance) ? Files.readString(performance) : "null");
                case "/api/state" -> state(x);
                case "/api/access" -> Servers.json(x, 200, "{\"operator\":" + authorized(x) + "}");
                case "/live" -> live(x);
                case "/healthz" -> Servers.json(x, 200, "{\"alive\":true}");
                case "/metrics" -> {
                    var current = probes();
                    Servers.send(x, 200, "text/plain; version=0.0.4", metrics.render(ledger.read(), current));
                }
                default -> Servers.error(x, 404, "not_found");
            }
        }
    }

    public static void main(String[] args) throws IOException {
        var gateway = new Gateway(Path.of(args[1]));
        var server = Servers.create(Integer.parseInt(args[0]));
        server.createContext("/", gateway::handle);
        server.start();
    }
}
