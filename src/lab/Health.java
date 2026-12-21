package lab;

import java.net.HttpURLConnection;
import java.net.URI;

/** Liveness only. Preview is meant to run and fail its separate readiness probe. */
public final class Health {
    public static void main(String[] args) throws Exception {
        var connection = (HttpURLConnection) URI.create("http://127.0.0.1:8080/healthz").toURL().openConnection();
        connection.setConnectTimeout(1000);
        connection.setReadTimeout(1000);
        connection.setInstanceFollowRedirects(false);
        if (connection.getResponseCode() != 200) System.exit(1);
    }
}
