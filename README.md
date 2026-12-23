# GeoShield

![GeoShield logo](frontend/public/geoshield-logo.svg)

GeoShield is a mine-safety monitoring prototype for two ESP32 sensor nodes. It combines a React dashboard with a Spring Boot service that reads device data from Blynk Cloud and stores readings and event history in SQLite.

> **Safety notice:** GeoShield is a prototype, not a certified mine-safety system. Configure and validate thresholds for your hardware and environment. Do not rely on it as the sole means of detecting hazards.

## What it includes

- **Location A and Location B:** separate device status, sensor readings, and histories.
- **Overall status:** combines both locations and prioritizes danger and warning conditions over connection status.
- **History and reports:** stores timestamped readings and vibration, alert, buzzer, and connection events; supports CSV exports.
- **Sensor health:** reports MPU6050 and Wi-Fi status. Vibration sensor health is marked **UNVERIFIED** because the device does not provide an independent health signal.
- **Live and demo views:** Live Hardware uses backend data only. Demo Mode is a labeled simulator and does not add simulated data to live history.

## Project structure

| Path | Contents |
| --- | --- |
| `frontend/` | React, TypeScript, and Vite dashboard |
| `backend/` | Spring Boot API, Blynk integration, and SQLite persistence |
| `backend/.env.example` | Backend configuration template |
| `backend/data/` | Runtime SQLite database location; database files are ignored by Git |
| `ESP32/Person1/Person1.ino` | Location A firmware sketch |
| `ESP32/Person2/Person2.ino` | Location B firmware sketch |

## Requirements

- JDK 17 or later
- Apache Maven 3.9 or later
- Node.js 20 LTS or later and npm
- Internet access from the backend to Blynk Cloud
- Two ESP32 devices, one assigned to each Blynk template

## Run locally

### 1. Configure the backend

From the project root, copy the example environment file:

```powershell
Copy-Item backend\.env.example backend\.env
```

Edit `backend\.env` and set a newly generated Auth Token for each device:

```dotenv
BLYNK_LOCATION_A_TOKEN=your_location_a_token
BLYNK_LOCATION_B_TOKEN=your_location_b_token
```

Keep tokens private. Do not commit `backend\.env`, put tokens in frontend files, or share tokens in firmware checked into source control.

### 2. Start the backend

Run these commands from the `backend` directory so Spring Boot loads `backend\.env`:

```powershell
cd backend
mvn spring-boot:run
```

The API listens on port `8080`. SQLite data is stored under `backend/data/`.

### 3. Start the frontend

In another terminal, from the project root:

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

Open the Vite URL shown in the terminal (usually `http://localhost:5173`). Vite proxies `/api` requests to the backend.

## Connect Blynk and ESP32 devices

Create two separate Blynk templates and assign one device to each:

| GeoShield location | Template ID | Backend token variable |
| --- | --- | --- |
| Location A / Device 1 | `TMPL3trqQzAP6` | `BLYNK_LOCATION_A_TOKEN` |
| Location B / Device 2 | `TMPL3uaWFVMS4` | `BLYNK_LOCATION_B_TOKEN` |

Configure these datastreams on both templates:

| Pin | Name | Type | Meaning |
| --- | --- | --- | --- |
| V0 | Movement Value | Double | Raw movement reading; no unit or displacement is configured |
| V1 | Vibration Alert | Integer | `0` clear, `1` detected |
| V2 | Buzzer Status | Integer | `0` off, `1` on |
| V3 | Wi-Fi Status | Integer | `0` unavailable, `1` connected |
| V4 | MPU6050 Status | Integer | `0` unavailable/error, `1` ready |
| V5 | Person Movement | Integer | `0` no movement, `1` movement detected |

Open and flash each sketch independently:

1. Open `ESP32/Person1/Person1.ino` for Location A or `ESP32/Person2/Person2.ino` for Location B.
2. Set the Wi-Fi name/password and the matching device's Blynk Auth Token in that sketch.
3. Install the Arduino libraries **Blynk**, **Adafruit MPU6050**, **Adafruit Unified Sensor**, and **LiquidCrystal_I2C**.
4. Flash the sketch and confirm it periodically publishes V0–V5. Set V3 from Wi-Fi connectivity and V4 from MPU6050 initialization.
5. Add the same device token to only its corresponding backend environment variable.

The backend checks device connectivity and reads the configured pins using Blynk's HTTPS API. It does not expose tokens to the browser or log token-bearing URLs. A configured-token flag does not prove that a token is valid; verify that each location reports online and matches its own device readings.

### Prototype limits

- V1 reports vibration detection, not vibration-sensor hardware health. Without a separate health datastream, the dashboard correctly shows vibration health as **UNVERIFIED** and displays the latest V1 input separately.
- V0 is shown as a raw reading. Displacement is not inferred; calibration and a separate datastream are needed before reporting it.
- The default movement thresholds are prototype values, not regulatory or certified safety limits.

## Configuration and status behavior

The example backend configuration includes these defaults:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MOVEMENT_WARNING_THRESHOLD` | `0.65` | Warning threshold |
| `MOVEMENT_DANGER_THRESHOLD` | `1.5` | Danger threshold |
| `POLL_INTERVAL_MS` | `5000` | Blynk polling interval |
| `REQUEST_TIMEOUT_MS` | `8000` | Blynk request timeout |
| `STALE_AFTER_MS` | `30000` | Reading staleness limit |

Overall status priority is **DANGER**, **WARNING**, **SENSOR ERROR**, **OFFLINE**, then **NORMAL**. Missing or stale required signals cannot produce a normal status. A previously observed danger or warning remains higher priority than connectivity status.

## API reference

The Spring Boot API runs on port `8080`:

| Route | Purpose |
| --- | --- |
| `GET /api/status` | Overall status, both locations, latest readings, and event summaries |
| `GET /api/location-a` | Latest Location A reading and connection state |
| `GET /api/location-b` | Latest Location B reading and connection state |
| `GET /api/history?date=YYYY-MM-DD&location=A` | Stored sensor readings; supports optional date, location, and limit filters |
| `GET /api/vibrations` | Vibration transition history |
| `GET /api/alerts` | Alert history |
| `GET /api/buzzer-history` | Buzzer transition history |
| `GET /api/health` | Template IDs, token-configured flags, and connection status; never returns tokens |
| `GET /api/export/csv?type=readings` | CSV export for readings, vibrations, alerts, or buzzer events; supports optional date/location filters |

Event histories record state transitions rather than duplicate entries on every poll. Reading timestamps are stored in UTC.

## Verify the device connections

After configuring both tokens and starting the backend, run in PowerShell:

```powershell
Invoke-RestMethod http://localhost:8080/api/health | ConvertTo-Json -Depth 5
Invoke-RestMethod http://localhost:8080/api/location-a | ConvertTo-Json -Depth 5
Invoke-RestMethod http://localhost:8080/api/location-b | ConvertTo-Json -Depth 5
```

Confirm Location A reports Device 1 and Location B reports Device 2. Live hardware verification requires valid device tokens and connected ESP32 devices.

## Build

Run each command from its project directory:

```powershell
# backend/
mvn clean package

# frontend/
npm.cmd run build
```

## Deployment

Serve the built frontend and reverse-proxy its `/api` path to the Java backend on the same origin. Keep environment files and the SQLite database outside the public web root.

## Blynk API references

- [Get Multiple Datastream Values](https://docs.blynk.io/en/blynk.cloud/device-https-api/get-multiple-datastream-values)
- [Is Device Connected](https://docs.blynk.io/en/blynk.cloud/device-https-api/is-device-connected)
