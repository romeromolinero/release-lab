package lab;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;

final class Servers {
    static HttpServer create(int port) throws IOException {
        var bind = System.getenv().getOrDefault("LAB_BIND", "127.0.0.1");
        var server = HttpServer.create(new InetSocketAddress(bind, port), 32);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        return server;
    }

    static void send(HttpExchange exchange, int status, String mime, String content) throws IOException {
        sendBytes(exchange, status, mime + "; charset=utf-8", content.getBytes(StandardCharsets.UTF_8));
    }

    static void sendBytes(HttpExchange exchange, int status, String mime, byte[] body) throws IOException {
        var headers = exchange.getResponseHeaders();
        headers.set("Content-Type", mime);
        headers.set("Cache-Control", "no-store");
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("X-Frame-Options", "DENY");
        headers.set("Referrer-Policy", "no-referrer");
        headers.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; font-src 'self'; style-src 'self'; "
                + "img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }

    static void json(HttpExchange x, int status, String body) throws IOException {
        send(x, status, "application/json", body);
    }

    static void error(HttpExchange x, int status, String code) throws IOException {
        json(x, status, "{\"error\":\"" + code + "\"}");
    }

    private Servers() {}
}
