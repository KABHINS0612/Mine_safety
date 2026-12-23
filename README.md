# GeoShield

GeoShield is a responsive monitoring prototype for two independent ESP32 nodes. The project is split into a React frontend and a Java Spring Boot backend. Blynk Auth Tokens stay in the backend environment; Live Hardware mode never substitutes simulated values when a device, API, or backend is unavailable.

Movement values are shown as raw V0 readings because no unit or displacement datastream is configured. Prototype thresholds are configurable and are not certified mine-safety limits.

## Project layout

- `frontend/` contains the React, TypeScript, and Vite dashboard.
- `backend/` contains the Spring Boot API, Blynk integration, and SQLite database configuration.
- `backend/data/geoshield.sqlite` is created at runtime and persists readings and event histories.

## Requirements

- Java Development Kit (JDK) 17 or later
- Apache Maven 3.9 or later
- Node.js 20 LTS or later with npm
- Internet access from the Java backend to Blynk Cloud
- One Blynk device and one ESP32 per template

## Install and run

Copy the backend environment template:

```powershell
Copy-Item backend/.env.example backend/.env
```

Edit `backend/.env` and set the newly generated token for each corresponding device. Never put tokens in frontend files or commit `backend/.env`.

Start the backend in one terminal:

```powershell
cd backend
mvn spring-boot:run
```

Start the frontend in a second terminal:

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

Open the Vite URL printed in the terminal, normally `http://localhost:5173`. Vite proxies `/api` requests to Spring Boot on port `8080`. The Java process loads `backend/.env` when started from the `backend` directory. SQLite is stored under `backend/data/`.

Build checks:

```powershell
# From backend/
mvn clean package

# From frontend/
npm.cmd run build
```

For deployment, serve the built frontend and reverse-proxy its `/api` path to the Java backend on the same origin. Keep `.env` and the SQLite database outside the public web root.

## Blynk setup

Create or confirm these two separate templates and keep exactly one device assigned to each:

| GeoShield location | Template ID | Backend token variable |
| --- | --- | --- |
| Location A / Device 1 | `TMPL3trqQzAP6` | `BLYNK_LOCATION_A_TOKEN` |
| Location B / Device 2 | `TMPL3uaWFVMS4` | `BLYNK_LOCATION_B_TOKEN` |

Configure these datastreams in both templates:

| Pin | Name | Type | Expected meaning |
| --- | --- | --- | --- |
| V0 | Movement Value | Double | Raw movement reading from the prototype |
| V1 | Vibration Alert | Integer | `0` clear, `1` detected |
| V2 | Buzzer Status | Integer | `0` off, `1` on |
| V3 | WiFi Status | Integer | `0` unavailable, `1` connected |
| V4 | MPU6050 Status | Integer | `0` sensor error/offline, `1` sensor ready |
| V5 | Person Movement | Integer | `0` no movement, `1` movement detected |

For each ESP32, use that device's template ID, device name, and newly generated Auth Token in its private firmware/build configuration. Publish the actual hardware values to V0–V5, update V3 from the network state and V4 from successful MPU6050 initialization, and periodically refresh values so stale readings can be detected. Enter each device's same regenerated token only into its matching backend environment variable. Keep the A and B tokens separate.

Spring Boot independently calls the supported HTTPS API for each device:

- `GET https://blynk.cloud/external/api/isHardwareConnected?token=...`
- `GET https://blynk.cloud/external/api/get?token=...&v0&v1&v2&v3&v4&v5`

The multi-pin response is parsed by pin key. See Blynk's official [Get Multiple Datastream Values](https://docs.blynk.io/en/blynk.cloud/device-https-api/get-multiple-datastream-values) and [Is Device Connected](https://docs.blynk.io/en/blynk.cloud/device-https-api/is-device-connected) references. The device Auth Token authenticates the API request; the template ID is retained in backend mapping and health output, not sent as an API credential. The server never returns tokens to the browser or logs token-bearing URLs.

The vibration datastream has no independent sensor-health pin, so the dashboard shows each vibration sensor as **UNVERIFIED** even when V1 is zero. Displacement is not inferred from movement; integration remains unconfigured until a separate calibrated datastream is created.

## Thresholds and statuses

Initial `.env` values are configurable prototype settings:

- `MOVEMENT_WARNING_THRESHOLD=0.65`
- `MOVEMENT_DANGER_THRESHOLD=1.5`
- `POLL_INTERVAL_MS=5000`
- `REQUEST_TIMEOUT_MS=8000`
- `STALE_AFTER_MS=30000`

Calibrate thresholds for the prototype; these are not regulatory or certified safety limits. Overall status priority is DANGER, WARNING, SENSOR ERROR, OFFLINE, then NORMAL. Stale or missing required signals cannot show NORMAL. A last observed danger or warning remains higher priority than connectivity status so an outage does not silently hide it.

## Modes

- **Live Hardware** is the default and uses backend data only. Missing hardware/backend readings stay unavailable and are never simulated.
- **Demo Mode** is an explicit, labeled frontend simulator with Normal, Warning, and Danger scenarios. Demo values are not written to SQLite or mixed with live history. Demo exports use a `geoshield-demo-*` filename.

## API routes

Spring Boot serves these endpoints on port `8080`:

| Route | Purpose |
| --- | --- |
| `GET /api/status` | Overall status, both locations, recent readings, and event summaries |
| `GET /api/location-a` | Location A latest reading and connection state |
| `GET /api/location-b` | Location B latest reading and connection state |
| `GET /api/history?date=YYYY-MM-DD&location=A` | Stored sensor readings; optional date/location/limit filters |
| `GET /api/vibrations` | Vibration transition records |
| `GET /api/alerts` | Alert history |
| `GET /api/buzzer-history` | Buzzer transition records |
| `GET /api/health` | Template IDs, token-configured flags, and connection status; never tokens |
| `GET /api/export/csv?type=readings` | Stored readings, vibration, alert, or buzzer CSV with optional date/location filters |

Vibration and buzzer records open and close only on state transitions, avoiding duplicate events during polling. Readings are timestamped in UTC. The database stores readings, vibration events, alerts, buzzer history, device connection transitions, and current device states.

## Verify each device independently

After setting both tokens and starting the services, run these in PowerShell:

```powershell
Invoke-RestMethod http://localhost:8080/api/health | ConvertTo-Json -Depth 5
Invoke-RestMethod http://localhost:8080/api/location-a | ConvertTo-Json -Depth 5
Invoke-RestMethod http://localhost:8080/api/location-b | ConvertTo-Json -Depth 5
```

Confirm Location A reports the values from Device 1 and Location B reports Device 2. A configured-token flag alone does not validate the token; each location must report ONLINE and match its own Blynk datastreams. Live device tokens were not supplied with this project, so that end-to-end hardware check must be performed after setup.