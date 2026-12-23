CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location TEXT NOT NULL CHECK(location IN ('A', 'B')),
    movement REAL,
    vibration INTEGER,
    buzzer INTEGER,
    wifi INTEGER,
    mpu6050 INTEGER,
    person_movement INTEGER,
    connection_status TEXT NOT NULL,
    recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS readings_location_time ON readings(location, recorded_at DESC);

CREATE TABLE IF NOT EXISTS vibration_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_seconds INTEGER
);

CREATE TABLE IF NOT EXISTS buzzer_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location TEXT NOT NULL,
    turned_on_at TEXT NOT NULL,
    turned_off_at TEXT,
    duration_seconds INTEGER,
    reason TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT NOT NULL,
    location TEXT NOT NULL,
    alert_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    sensor_value REAL,
    description TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_connection_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location TEXT NOT NULL,
    status TEXT NOT NULL,
    changed_at TEXT NOT NULL,
    detail TEXT
);

CREATE TABLE IF NOT EXISTS location_state (
    location TEXT PRIMARY KEY,
    connection_status TEXT NOT NULL,
    severity TEXT NOT NULL,
    updated_at TEXT NOT NULL
);