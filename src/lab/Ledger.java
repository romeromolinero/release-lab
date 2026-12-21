package lab;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Single gateway, one writer, immutable snapshots. A failed disk write cannot switch the route. */
final class Ledger {
    enum Action { START, PROMOTE, ROLLBACK, BLOCKED }
    record Event(Instant at, Action action, Slot target, long revision) {
        String line() { return at + " " + action + " " + target + " " + revision; }

        static Event parse(String line) {
            String[] fields = line.split(" ");
            if (fields.length != 4) throw new IllegalArgumentException("Invalid event");
            return new Event(Instant.parse(fields[0]), Action.valueOf(fields[1]),
                    Slot.valueOf(fields[2]), Long.parseLong(fields[3]));
        }

        String json() {
            return """
                    {"at":"%s","action":"%s","target":"%s","revision":%d}"""
                    .formatted(at, action, target, revision);
        }
    }

    record Snapshot(long revision, Slot active, Slot previous, List<Event> events) {
        String tag() { return "\"" + revision + "\""; }

        String json() {
            String history = events.stream().map(Event::json).collect(Collectors.joining(","));
            return """
                    "revision":%d,"active":"%s","previous":%s,"events":[%s]"""
                    .formatted(revision, active, previous == null ? "null" : "\"" + previous + "\"", history);
        }

        String serialize() {
            return revision + " " + active + " " + (previous == null ? "-" : previous) + "\n"
                    + events.stream().map(Event::line).collect(Collectors.joining("\n")) + "\n";
        }

        static Snapshot parse(List<String> lines) {
            String[] fields = lines.getFirst().split(" ");
            if (fields.length != 3) throw new IllegalArgumentException("Invalid routing state");
            long revision = Long.parseLong(fields[0]);
            Slot active = Slot.valueOf(fields[1]);
            Slot previous = fields[2].equals("-") ? null : Slot.valueOf(fields[2]);
            List<Event> events = lines.stream().skip(1).map(Event::parse).toList();
            if (revision < 0 || (revision == 0) != (previous == null) || active == previous
                    || events.isEmpty() || events.size() > 50 || events.getFirst().revision != revision) {
                throw new IllegalArgumentException("Inconsistent routing state");
            }
            return new Snapshot(revision, active, previous, events);
        }
    }

    record Result(int status, String outcome, Snapshot snapshot) {}
    private final Path file;
    private volatile Snapshot current;

    Ledger(Path dir) throws IOException {
        file = dir.resolve("routing.txt");
        if (Files.exists(file)) current = Snapshot.parse(Files.readAllLines(file));
        else store(new Snapshot(0, Slot.blue, null, List.of(new Event(Instant.now(), Action.START, Slot.blue, 0))));
    }

    private void store(Snapshot next) throws IOException {
        Path tmp = file.resolveSibling("routing.tmp");
        Files.writeString(tmp, next.serialize());
        Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        current = next;
    }

    Snapshot read() { return current; }

    synchronized Result change(String expected, Slot requested) throws IOException {
        Snapshot before = current;
        if (expected == null) return new Result(428, "revision_required", before);
        if (!expected.equals(before.tag())) return new Result(412, "stale_revision", before);
        boolean rollback = requested == null;
        Slot target = rollback ? before.previous : requested;
        if (target == null) return new Result(409, "no_previous_release", before);
        if (target == before.active) return new Result(409, "already_active", before);

        boolean pass = target.request("/readyz").ready() && target.request("/version").ready();
        long revision = pass ? Math.incrementExact(before.revision) : before.revision;
        Action action = !pass ? Action.BLOCKED : rollback ? Action.ROLLBACK : Action.PROMOTE;
        var event = new Event(Instant.now(), action, target, revision);
        var events = Stream.concat(Stream.of(event), before.events.stream()).limit(50).toList();
        store(new Snapshot(revision, pass ? target : before.active, pass ? before.active : before.previous, events));
        return new Result(pass ? 200 : 503, pass ? "switched" : "gate_failed", current);
    }
}
