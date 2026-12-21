package lab;

import java.util.List;

/** Only fixed labels. Routing state survives a restart, instrumentation starts over. */
final class Metrics {
    private static final double[] LIMITS = {.001, .0025, .005, .01, .025, .05, .1, .25, .5, 1, 2.5};
    private final long[] buckets = new long[LIMITS.length];
    private long requests, failures, nanos, denied, blockedPromotions, blockedRollbacks;

    synchronized void live(long elapsedNanos, boolean success) {
        requests++;
        if (!success) failures++;
        nanos += elapsedNanos;
        double seconds = elapsedNanos / 1e9;
        for (int i = 0; i < LIMITS.length; i++) {
            if (seconds <= LIMITS[i]) buckets[i]++;
        }
    }

    synchronized void unauthorized() { denied++; }

    synchronized void blocked(boolean rollback) {
        if (rollback) blockedRollbacks++;
        else blockedPromotions++;
    }

    // All network I/O is outside this lock. Count, buckets and total share a snapshot.
    synchronized String render(Ledger.Snapshot route, List<Slot.Probe> probes) {
        var out = new StringBuilder();
        out.append("# TYPE release_lab_revision gauge\nrelease_lab_revision ").append(route.revision()).append('\n');
        out.append("# TYPE release_lab_active gauge\n");
        for (Slot slot : Slot.values()) {
            out.append("release_lab_active{slot=\"").append(slot).append("\"} ")
                    .append(slot == route.active() ? 1 : 0).append('\n');
        }
        out.append("# TYPE release_lab_slot_ready gauge\n");
        for (var probe : probes) {
            out.append("release_lab_slot_ready{slot=\"").append(probe.slot()).append("\"} ")
                    .append(probe.ready() ? 1 : 0).append('\n');
        }
        out.append("""
                # TYPE release_lab_unauthorized_writes_total counter
                release_lab_unauthorized_writes_total %d
                # TYPE release_lab_blocked_changes_total counter
                release_lab_blocked_changes_total{action="promote"} %d
                release_lab_blocked_changes_total{action="rollback"} %d
                # TYPE release_lab_live_requests_total counter
                release_lab_live_requests_total %d
                # TYPE release_lab_live_failures_total counter
                release_lab_live_failures_total %d
                # HELP release_lab_live_duration_seconds Gateway to backend round trip for /live including failures.
                # TYPE release_lab_live_duration_seconds histogram
                """.formatted(denied, blockedPromotions, blockedRollbacks, requests, failures));
        for (int i = 0; i < LIMITS.length; i++) {
            out.append("release_lab_live_duration_seconds_bucket{le=\"").append(LIMITS[i])
                    .append("\"} ").append(buckets[i]).append('\n');
        }
        out.append("release_lab_live_duration_seconds_bucket{le=\"+Inf\"} ").append(requests).append('\n');
        out.append("release_lab_live_duration_seconds_count ").append(requests).append('\n');
        out.append("release_lab_live_duration_seconds_sum ").append(nanos / 1e9).append('\n');
        return out.toString();
    }
}
