package com.geoshield.service;

import com.geoshield.service.BlynkClient.Device;
import com.geoshield.service.BlynkClient.FetchResult;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.context.event.EventListener;
import org.springframework.boot.context.event.ApplicationReadyEvent;

@Service
public class GeoShieldService {
    private final JdbcTemplate jdbc;
    private final BlynkClient blynkClient;
    private final TransactionTemplate transactionTemplate;
    private final double warningThreshold;
    private final double dangerThreshold;
    private final long staleAfterMs;
    private final Map<String, FetchResult> latestResults = new ConcurrentHashMap<>();
    private final AtomicReference<String> lastSuccessfulApiAt = new AtomicReference<>();

    public GeoShieldService(
            JdbcTemplate jdbc,
            BlynkClient blynkClient,
            TransactionTemplate transactionTemplate,
            @Value("${MOVEMENT_WARNING_THRESHOLD:0.65}") double warningThreshold,
            @Value("${MOVEMENT_DANGER_THRESHOLD:1.5}") double dangerThreshold,
            @Value("${STALE_AFTER_MS:30000}") long staleAfterMs) {
        if (dangerThreshold <= warningThreshold) {
            throw new IllegalArgumentException("MOVEMENT_DANGER_THRESHOLD must be greater than MOVEMENT_WARNING_THRESHOLD.");
        }
        this.jdbc = jdbc;
        this.blynkClient = blynkClient;
        this.transactionTemplate = transactionTemplate;
        this.warningThreshold = warningThreshold;
        this.dangerThreshold = dangerThreshold;
        this.staleAfterMs = staleAfterMs;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void initialPoll() {
        pollOnce();
    }

    @Scheduled(fixedDelayString = "${POLL_INTERVAL_MS:5000}")
    public void scheduledPoll() {
        pollOnce();
    }

    public void pollOnce() {
        List<CompletableFuture<FetchResult>> requests = blynkClient.devices().stream()
                .map(device -> CompletableFuture.supplyAsync(() -> blynkClient.fetch(device)))
                .toList();
        List<FetchResult> results = requests.stream().map(CompletableFuture::join).toList();
        String timestamp = Instant.now().toString();
        transactionTemplate.executeWithoutResult(status -> results.forEach(result -> saveResult(result, timestamp)));
        results.forEach(result -> latestResults.put(result.device().key(), result));
        if (results.stream().anyMatch(result -> "ONLINE".equals(result.status()))) {
            lastSuccessfulApiAt.set(timestamp);
        }
    }

    private void saveResult(FetchResult result, String timestamp) {
        String location = result.device().key();
        Map<String, Object> previousReading = latestReadingRow(location);
        String previousSeverity = stateValue(location, "severity");
        recordConnection(location, result.status(), timestamp, result.error());

        if (result.pins() != null) {
            Double movement = result.pins().get("v0");
            Integer vibration = asInteger(result.pins().get("v1"));
            Integer buzzer = asInteger(result.pins().get("v2"));
            Integer wifi = asInteger(result.pins().get("v3"));
            Integer mpu6050 = asInteger(result.pins().get("v4"));
            Integer personMovement = asInteger(result.pins().get("v5"));
            jdbc.update("""
                    INSERT INTO readings(location, movement, vibration, buzzer, wifi, mpu6050, person_movement, connection_status, recorded_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, location, movement, vibration, buzzer, wifi, mpu6050, personMovement, result.status(), timestamp);

            if (vibration != null) recordVibrationTransition(location, vibration, timestamp);
            if (buzzer != null) recordBuzzerTransition(location, buzzer, movement, timestamp);
            String severity = mpu6050 != null && mpu6050 == 0 ? "SENSOR ERROR" : severityFor(movement, vibration);
            recordAlertTransition(location, previousSeverity, severity, movement, timestamp);
            saveLocationState(location, result.status(), severity, timestamp);
            return;
        }

        String severity = "ERROR".equals(result.status()) ? "SENSOR ERROR" : "OFFLINE";
        if ("SENSOR ERROR".equals(severity)) {
            recordAlertTransition(location, previousSeverity, severity,
                    previousReading == null ? null : asDouble(previousReading.get("movement")), timestamp);
        }
        saveLocationState(location, result.status(), severity, timestamp);
    }

    private void recordConnection(String location, String status, String timestamp, String detail) {
        String previous = stateValue(location, "connection_status");
        if (!status.equals(previous)) {
            jdbc.update("INSERT INTO device_connection_history(location, status, changed_at, detail) VALUES (?, ?, ?, ?)",
                    location, status, timestamp, detail);
        }
    }

    private void recordVibrationTransition(String location, int value, String timestamp) {
        List<Map<String, Object>> open = jdbc.queryForList("""
                SELECT id, started_at FROM vibration_events
                WHERE location = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1
                """, location);
        if (value == 1 && open.isEmpty()) {
            jdbc.update("INSERT INTO vibration_events(location, started_at) VALUES (?, ?)", location, timestamp);
        } else if (value == 0 && !open.isEmpty()) {
            Map<String, Object> event = open.get(0);
            jdbc.update("UPDATE vibration_events SET ended_at = ?, duration_seconds = ? WHERE id = ?",
                    timestamp, durationSeconds(event.get("started_at"), timestamp), event.get("id"));
        }
    }

    private void recordBuzzerTransition(String location, int value, Double movement, String timestamp) {
        List<Map<String, Object>> open = jdbc.queryForList("""
                SELECT id, turned_on_at FROM buzzer_events
                WHERE location = ? AND turned_off_at IS NULL ORDER BY id DESC LIMIT 1
                """, location);
        if (value == 1 && open.isEmpty()) {
            String reason = movement != null && movement >= dangerThreshold
                    ? "Movement danger threshold" : "Device buzzer state activated";
            jdbc.update("INSERT INTO buzzer_events(location, turned_on_at, reason) VALUES (?, ?, ?)", location, timestamp, reason);
        } else if (value == 0 && !open.isEmpty()) {
            Map<String, Object> event = open.get(0);
            jdbc.update("UPDATE buzzer_events SET turned_off_at = ?, duration_seconds = ? WHERE id = ?",
                    timestamp, durationSeconds(event.get("turned_on_at"), timestamp), event.get("id"));
        }
    }

    private void recordAlertTransition(String location, String previousSeverity, String severity, Double movement, String timestamp) {
        if ("NORMAL".equals(severity) || severity.equals(previousSeverity)) return;
        String type = switch (severity) {
            case "DANGER" -> "Movement threshold";
            case "WARNING" -> "Movement / vibration threshold";
            default -> "Sensor / communication error";
        };
        String description = switch (severity) {
            case "DANGER" -> "Movement value reached the configured danger threshold (" + dangerThreshold + ").";
            case "WARNING" -> "Movement or vibration reached a configured prototype warning condition.";
            default -> "Required live sensor data is missing, invalid, or unavailable.";
        };
        jdbc.update("""
                INSERT INTO alerts(event_key, location, alert_type, severity, sensor_value, description, occurred_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, location + ":" + severity + ":" + timestamp, location, type, severity, movement, description, timestamp);
    }

    private void saveLocationState(String location, String connectionStatus, String severity, String timestamp) {
        jdbc.update("""
                INSERT INTO location_state(location, connection_status, severity, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(location) DO UPDATE SET connection_status = excluded.connection_status,
                    severity = excluded.severity, updated_at = excluded.updated_at
                """, location, connectionStatus, severity, timestamp);
    }

    private String severityFor(Double movement, Integer vibration) {
        if (movement != null && movement >= dangerThreshold) return "DANGER";
        if ((movement != null && movement >= warningThreshold) || (vibration != null && vibration == 1)) return "WARNING";
        return "NORMAL";
    }

    public Map<String, Object> dashboardStatus() {
        long now = System.currentTimeMillis();
        Map<String, Object> locationA = locationReading("A", now);
        Map<String, Object> locationB = locationReading("B", now);
        List<Map<String, Object>> locations = List.of(locationA, locationB);
        boolean danger = locations.stream().anyMatch(item -> atThreshold(item.get("movement"), dangerThreshold));
        boolean warning = locations.stream().anyMatch(item -> atThreshold(item.get("movement"), warningThreshold)
                || Integer.valueOf(1).equals(item.get("vibration")));
        boolean sensorError = locations.stream().anyMatch(item -> "ERROR".equals(item.get("connectionStatus"))
                || Integer.valueOf(0).equals(item.get("mpu6050")));
        boolean offline = locations.stream().anyMatch(item -> Boolean.TRUE.equals(item.get("stale"))
                || "OFFLINE".equals(item.get("connectionStatus")) || Integer.valueOf(0).equals(item.get("wifi")));
        String overall = danger ? "DANGER" : warning ? "WARNING" : sensorError ? "SENSOR ERROR" : offline ? "OFFLINE" : "NORMAL";
        boolean anyError = locations.stream().anyMatch(item -> "ERROR".equals(item.get("connectionStatus")));
        boolean bothOnline = locations.stream().allMatch(item -> "ONLINE".equals(item.get("connectionStatus")));
        String communication = anyError ? "ERROR" : bothOnline ? "ONLINE" : "OFFLINE";

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("mode", "live");
        result.put("overallStatus", overall);
        result.put("locations", Map.of("A", locationA, "B", locationB));
        result.put("lastSuccessfulApiAt", lastSuccessfulTimestamp());
        result.put("communicationStatus", communication);
        result.put("thresholds", Map.of("warning", warningThreshold, "danger", dangerThreshold));
        result.put("readings", recentReadings(40));
        result.put("vibrations", events("vibration_events", "started_at", "id, location, started_at AS startedAt, ended_at AS endedAt, duration_seconds AS durationSeconds", null, null, 20));
        result.put("alerts", events("alerts", "occurred_at", "id, occurred_at AS occurredAt, location, alert_type AS type, severity, sensor_value AS value, description", null, null, 20));
        result.put("buzzerHistory", events("buzzer_events", "turned_on_at", "id, location, turned_on_at AS turnedOnAt, turned_off_at AS turnedOffAt, duration_seconds AS durationSeconds, reason", null, null, 20));
        result.put("sensorHealth", sensorHealth(locationA, locationB, communication));
        return result;
    }

    public Map<String, Object> locationStatus(String key) {
        return locationReading(key, System.currentTimeMillis());
    }

    private Map<String, Object> locationReading(String key, long now) {
        Map<String, Object> row = latestReadingRow(key);
        FetchResult result = latestResults.get(key);
        Map<String, Object> reading = new LinkedHashMap<>();
        reading.put("location", key);
        reading.put("name", "Location " + key);
        reading.put("movement", row == null ? null : row.get("movement"));
        reading.put("vibration", row == null ? null : row.get("vibration"));
        reading.put("buzzer", row == null ? null : row.get("buzzer"));
        reading.put("wifi", row == null ? null : row.get("wifi"));
        reading.put("mpu6050", row == null ? null : row.get("mpu6050"));
        reading.put("personMovement", row == null ? null : row.get("person_movement"));
        String updated = row == null ? null : String.valueOf(row.get("recorded_at"));
        boolean stale = updated == null;
        if (updated != null) {
            try {
                stale = now - Instant.parse(updated).toEpochMilli() > staleAfterMs;
            } catch (RuntimeException exception) {
                stale = true;
            }
        }
        String status = result != null ? result.status() : row == null ? "OFFLINE" : String.valueOf(row.get("connection_status"));
        if (stale && "ONLINE".equals(status)) status = "OFFLINE";
        reading.put("connectionStatus", status);
        reading.put("lastUpdatedAt", updated);
        reading.put("stale", stale);
        return reading;
    }

    private List<Map<String, Object>> sensorHealth(Map<String, Object> a, Map<String, Object> b, String communication) {
        List<Map<String, Object>> values = new ArrayList<>();
        addHealth(values, "Location A MPU6050", sensorStatus(a, "mpu6050", true));
        addHealth(values, "Location A vibration sensor", "UNVERIFIED", vibrationDetail(a.get("vibration")));
        addHealth(values, "Location B MPU6050", sensorStatus(b, "mpu6050", true));
        addHealth(values, "Location B vibration sensor", "UNVERIFIED", vibrationDetail(b.get("vibration")));
        addHealth(values, "Location A Wi-Fi", sensorStatus(a, "wifi", false));
        addHealth(values, "Location B Wi-Fi", sensorStatus(b, "wifi", false));
        addHealth(values, "ESP32 Device 1", String.valueOf(a.get("connectionStatus")));
        addHealth(values, "ESP32 Device 2", String.valueOf(b.get("connectionStatus")));
        addHealth(values, "Blynk API connection", communication);
        return values;
    }

    private String sensorStatus(Map<String, Object> location, String key, boolean errorOnZero) {
        Object value = location.get(key);
        if (value == null) return String.valueOf(location.get("connectionStatus"));
        if (Integer.valueOf(0).equals(value)) return errorOnZero ? "ERROR" : "OFFLINE";
        return "ONLINE";
    }

    private void addHealth(List<Map<String, Object>> target, String name, String status) {
        addHealth(target, name, status, null);
    }

    private void addHealth(List<Map<String, Object>> target, String name, String status, String detail) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("name", name);
        item.put("status", status);
        if (detail != null) item.put("detail", detail);
        target.add(item);
    }

    private String vibrationDetail(Object value) {
        if (!(value instanceof Number number)) {
            return "No recent V1 signal; sensor health is not independently reported.";
        }
        String input = switch (number.intValue()) {
            case 0 -> "CLEAR";
            case 1 -> "DETECTED";
            default -> "UNKNOWN";
        };
        return "Latest V1 input: " + input + "; sensor health is not independently reported.";
    }

    public Map<String, Object> apiHealth() {
        List<Map<String, Object>> devices = new ArrayList<>();
        for (Device device : blynkClient.devices()) {
            FetchResult result = latestResults.get(device.key());
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("location", device.key());
            item.put("templateId", device.templateId());
            item.put("tokenConfigured", device.token() != null && !device.token().isBlank() && !device.token().startsWith("YOUR_NEW_"));
            item.put("connectionStatus", result == null ? "OFFLINE" : result.status());
            devices.add(item);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", devices.stream().allMatch(item -> "ONLINE".equals(item.get("connectionStatus"))) ? "ONLINE" : "DEGRADED");
        result.put("locations", devices);
        result.put("lastSuccessfulApiAt", lastSuccessfulTimestamp());
        return result;
    }

    public List<Map<String, Object>> history(String location, String date, int limit) {
        return events("readings", "recorded_at", "id, location, movement, vibration, buzzer, wifi, mpu6050, person_movement, connection_status, recorded_at", location, date, limit);
    }

    public List<Map<String, Object>> vibrations(String location, String date, int limit) {
        return events("vibration_events", "started_at", "id, location, started_at AS startedAt, ended_at AS endedAt, duration_seconds AS durationSeconds", location, date, limit);
    }

    public List<Map<String, Object>> alerts(String location, String date, int limit) {
        return events("alerts", "occurred_at", "id, event_key AS eventKey, location, alert_type AS type, severity, sensor_value AS value, description, occurred_at AS occurredAt", location, date, limit);
    }

    public List<Map<String, Object>> buzzerHistory(String location, String date, int limit) {
        return events("buzzer_events", "turned_on_at", "id, location, turned_on_at AS turnedOnAt, turned_off_at AS turnedOffAt, duration_seconds AS durationSeconds, reason", location, date, limit);
    }

    public String exportCsv(String type, String location, String date) {
        ExportSpec spec = switch (type) {
            case "vibrations" -> new ExportSpec("vibration_events", "started_at", List.of("started_at", "ended_at", "location", "duration_seconds"));
            case "alerts" -> new ExportSpec("alerts", "occurred_at", List.of("occurred_at", "id", "location", "alert_type", "severity", "sensor_value", "description"));
            case "buzzers" -> new ExportSpec("buzzer_events", "turned_on_at", List.of("turned_on_at", "turned_off_at", "location", "duration_seconds", "reason"));
            default -> new ExportSpec("readings", "recorded_at", List.of("recorded_at", "location", "movement", "vibration", "mpu6050", "wifi", "buzzer", "person_movement"));
        };
        List<Map<String, Object>> rows = events(spec.table(), spec.timeColumn(), String.join(", ", spec.columns()), location, date, 0);
        List<String> lines = new ArrayList<>();
        lines.add(String.join(",", spec.columns()));
        for (Map<String, Object> row : rows) {
            lines.add(spec.columns().stream().map(column -> csvCell(row.get(column))).reduce((left, right) -> left + "," + right).orElse(""));
        }
        return String.join("\r\n", lines);
    }

    private List<Map<String, Object>> events(String table, String timeColumn, String columns, String location, String date, int limit) {
        StringBuilder sql = new StringBuilder("SELECT ").append(columns).append(" FROM ").append(table).append(" WHERE 1=1");
        List<Object> parameters = new ArrayList<>();
        if ("A".equals(location) || "B".equals(location)) {
            sql.append(" AND location = ?");
            parameters.add(location);
        }
        if (date != null && date.matches("\\d{4}-\\d{2}-\\d{2}")) {
            sql.append(" AND substr(").append(timeColumn).append(", 1, 10) = ?");
            parameters.add(date);
        }
        sql.append(" ORDER BY ").append(timeColumn).append(" DESC");
        if (limit > 0) {
            sql.append(" LIMIT ?");
            parameters.add(Math.min(Math.max(limit, 1), 5000));
        }
        return jdbc.queryForList(sql.toString(), parameters.toArray());
    }

    private List<Map<String, Object>> recentReadings(int limit) {
        return jdbc.queryForList("""
                SELECT id, location, movement, vibration, buzzer, wifi, mpu6050,
                       person_movement AS personMovement, connection_status AS connectionStatus,
                       recorded_at AS recordedAt
                FROM readings ORDER BY recorded_at DESC LIMIT ?
                """, limit);
    }

    private Map<String, Object> latestReadingRow(String location) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM readings WHERE location = ? ORDER BY recorded_at DESC LIMIT 1", location);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private String stateValue(String location, String column) {
        if (!List.of("severity", "connection_status").contains(column)) throw new IllegalArgumentException("Invalid state column.");
        List<String> values = jdbc.queryForList("SELECT " + column + " FROM location_state WHERE location = ?", String.class, location);
        return values.isEmpty() ? null : values.get(0);
    }

    private String lastSuccessfulTimestamp() {
        String latest = lastSuccessfulApiAt.get();
        if (latest != null) return latest;
        List<String> values = jdbc.queryForList("SELECT MAX(recorded_at) FROM readings WHERE connection_status = 'ONLINE'", String.class);
        return values.isEmpty() ? null : values.get(0);
    }

    private long durationSeconds(Object started, String ended) {
        try {
            return Math.max(0, Duration.between(Instant.parse(String.valueOf(started)), Instant.parse(ended)).toSeconds());
        } catch (RuntimeException exception) {
            return 0;
        }
    }

    private Integer asInteger(Double value) {
        return value == null ? null : value.intValue();
    }

    private Double asDouble(Object value) {
        return value instanceof Number number ? number.doubleValue() : null;
    }

    private boolean atThreshold(Object value, double threshold) {
        Double number = asDouble(value);
        return number != null && number >= threshold;
    }

    private String csvCell(Object value) {
        String text = value == null ? "" : String.valueOf(value);
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }

    private record ExportSpec(String table, String timeColumn, List<String> columns) { }
}