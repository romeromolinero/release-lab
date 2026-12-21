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
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.LongAdder;
import java.util.stream.Collectors;

public final class Gateway {
    private final Ledger ledger;
    private final byte[] authorization;
    private final LongAdder liveRequests = new LongAdder();
    private final LongAdder unavailable = new LongAdder();
    private final LongAdder denied = new LongAdder();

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
    }

    private boolean authorized(HttpExchange x) {
        var headers = x.getRequestHeaders().get("Authorization");
        return headers != null && headers.size() == 1
                && MessageDigest.isEqual(authorization, headers.getFirst().getBytes(StandardCharsets.UTF_8));
    }

    private void state(HttpExchange x) throws IOException {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = Arrays.stream(Slot.values())
                    .map(slot -> CompletableFuture.supplyAsync(() -> slot.request("/readyz"), pool)).toList();
            String slots = futures.stream().map(f -> f.join().json()).collect(Collectors.joining(","));
            var snapshot = ledger.read();
            Servers.json(x, 200, "{" + snapshot.json() + ",\"slots\":[" + slots + "]}");
        }
    }

    private void change(HttpExchange x, String path) throws IOException {
        if (!authorized(x)) {
            denied.increment();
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
        var route = result.snapshot();
        Servers.json(x, result.status(), """
                {"outcome":"%s","active":"%s","revision":%d}"""
                .formatted(result.outcome(), route.active(), route.revision()));
    }

    private void live(HttpExchange x) throws IOException {
        var snapshot = ledger.read();
        liveRequests.increment();
        var result = snapshot.active().request("/version");
        x.getResponseHeaders().set("X-Route-Revision", Long.toString(snapshot.revision()));
        if (result.ready()) Servers.json(x, 200, result.body());
        else {
            unavailable.increment();
            Servers.error(x, 503, "active_unavailable");
        }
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
                case "/app.css" -> Servers.send(x, 200, "text/css", Files.readString(Path.of("web/app.css")));
                case "/api/state" -> state(x);
                case "/api/access" -> Servers.json(x, 200, "{\"operator\":" + authorized(x) + "}");
                case "/live" -> live(x);
                case "/healthz" -> Servers.json(x, 200, "{\"alive\":true}");
                case "/metrics" -> Servers.send(x, 200, "text/plain", """
                        # TYPE release_lab_revision gauge
                        release_lab_revision %d
                        # TYPE release_lab_live_requests_total counter
                        release_lab_live_requests_total %d
                        # TYPE release_lab_live_failures_total counter
                        release_lab_live_failures_total %d
                        # TYPE release_lab_unauthorized_writes_total counter
                        release_lab_unauthorized_writes_total %d
                        """.formatted(ledger.read().revision(), liveRequests.sum(), unavailable.sum(), denied.sum()));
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
