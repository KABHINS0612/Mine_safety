#define BLYNK_TEMPLATE_ID "TMPL3trqQzAP6"
#define BLYNK_TEMPLATE_NAME "Cave Safety Monitoring"
#define BLYNK_AUTH_TOKEN "PERSON_1_AUTH_TOKEN"

#include <WiFi.h>
#include <BlynkSimpleEsp32.h>
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <LiquidCrystal_I2C.h>
#include <math.h>

// WiFi credentials
char ssid[] = "YOUR_WIFI_NAME";
char pass[] = "YOUR_WIFI_PASSWORD";

// ESP32 pins
#define SDA_PIN 21
#define SCL_PIN 22
#define VIBRATION_PIN 27
#define BUZZER_PIN 25

// SW-420 active LOW
#define VIBRATION_ACTIVE LOW

// Movement threshold
#define MOVEMENT_THRESHOLD 0.30

// Vibration settings
#define VIBRATION_WINDOW 5000
#define VIBRATION_LIMIT 5
#define VIBRATION_DEBOUNCE 150
#define CONTINUOUS_VIBRATION_TIME 5000

Adafruit_MPU6050 mpu;
LiquidCrystal_I2C lcd(0x27, 16, 2);
BlynkTimer timer;

bool mpuConnected = false;
bool personMoving = false;
bool vibrationAlert = false;
bool buzzerStatus = false;

float movementValue = 0.0;

int vibrationCount = 0;
int previousVibrationState = HIGH;

unsigned long vibrationWindowStart = 0;
unsigned long lastVibrationPulse = 0;
unsigned long continuousVibrationStart = 0;

unsigned long lastSensorRead = 0;
unsigned long lastLCDUpdate = 0;

unsigned long lastWiFiAttempt = 0;
unsigned long lastBlynkAttempt = 0;

// Read MPU6050 movement
void readMPU6050() {

  Wire.beginTransmission(0x68);
  byte error = Wire.endTransmission();

  mpuConnected = (error == 0);

  if (mpuConnected) {

    sensors_event_t accel;
    sensors_event_t gyro;
    sensors_event_t temp;

    mpu.getEvent(&accel, &gyro, &temp);

    float totalAcceleration = sqrt(
      accel.acceleration.x * accel.acceleration.x +
      accel.acceleration.y * accel.acceleration.y +
      accel.acceleration.z * accel.acceleration.z
    );

    // Remove gravity
    movementValue = fabs(totalAcceleration - 9.81);

    personMoving = (movementValue > MOVEMENT_THRESHOLD);

  } else {

    movementValue = 0.0;
    personMoving = false;
  }
}

// Read vibration sensor
void readVibration() {

  int currentState = digitalRead(VIBRATION_PIN);
  unsigned long currentTime = millis();

  // Reset 5-second counting window
  if (currentTime - vibrationWindowStart >= VIBRATION_WINDOW) {

    vibrationWindowStart = currentTime;
    vibrationCount = 0;
  }

  // Detect vibration pulse
  if (currentState == VIBRATION_ACTIVE &&
      previousVibrationState != VIBRATION_ACTIVE &&
      currentTime - lastVibrationPulse >= VIBRATION_DEBOUNCE) {

    vibrationCount++;
    lastVibrationPulse = currentTime;
  }

  // Detect continuous vibration
  if (currentState == VIBRATION_ACTIVE) {

    if (continuousVibrationStart == 0) {
      continuousVibrationStart = currentTime;
    }

  } else {

    continuousVibrationStart = 0;
  }

  bool repeatedVibration =
    (vibrationCount >= VIBRATION_LIMIT);

  bool continuousVibration =
    (continuousVibrationStart != 0 &&
     currentTime - continuousVibrationStart >=
     CONTINUOUS_VIBRATION_TIME);

  vibrationAlert = repeatedVibration || continuousVibration;

  previousVibrationState = currentState;

  // Buzzer control
  buzzerStatus = vibrationAlert;
  digitalWrite(BUZZER_PIN, buzzerStatus ? HIGH : LOW);
}

// Person 1 LCD display
void updateLCD() {

  lcd.clear();

  if (vibrationAlert) {

    lcd.setCursor(0, 0);
    lcd.print("EMERGENCY ALERT!");

    lcd.setCursor(0, 1);
    lcd.print("CHECK PERSON 1!");

  }

  else if (mpuConnected && personMoving) {

    lcd.setCursor(0, 0);
    lcd.print("PERSON 1 IS");

    lcd.setCursor(0, 1);
    lcd.print("MOVING...");

  }

  else if (mpuConnected) {

    lcd.setCursor(0, 0);
    lcd.print("PERSON 1 STILL");

    lcd.setCursor(0, 1);
    lcd.print("NO EMERGENCY");

  }

  else {

    lcd.setCursor(0, 0);
    lcd.print("MPU SENSOR ERROR");

    lcd.setCursor(0, 1);
    lcd.print("CHECK CONNECTION");
  }
}

// Send Person 1 data to Blynk
void sendBlynkData() {

  if (Blynk.connected()) {

    Blynk.virtualWrite(V0, movementValue);
    Blynk.virtualWrite(V1, vibrationAlert ? 1 : 0);
    Blynk.virtualWrite(V2, buzzerStatus ? 1 : 0);
    Blynk.virtualWrite(V3,
      WiFi.status() == WL_CONNECTED ? 1 : 0);

    Blynk.virtualWrite(V4, mpuConnected ? 1 : 0);
    Blynk.virtualWrite(V5, personMoving ? 1 : 0);
  }
}

void setup() {

  Serial.begin(115200);

  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setTimeOut(100);

  pinMode(VIBRATION_PIN, INPUT);
  pinMode(BUZZER_PIN, OUTPUT);

  digitalWrite(BUZZER_PIN, LOW);

  // LCD initialization
  lcd.init();
  lcd.backlight();

  lcd.setCursor(0, 0);
  lcd.print("CAVE SAFETY P1");

  lcd.setCursor(0, 1);
  lcd.print("SYSTEM STARTING");

  delay(1500);

  // MPU6050 initialization
  if (mpu.begin(0x68)) {

    mpuConnected = true;

    mpu.setAccelerometerRange(MPU6050_RANGE_4_G);
    mpu.setGyroRange(MPU6050_RANGE_500_DEG);
    mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);

    Serial.println("PERSON 1 MPU CONNECTED");

  } else {

    mpuConnected = false;

    Serial.println("PERSON 1 MPU NOT FOUND");
  }

  // Initialize vibration sensor
  vibrationWindowStart = millis();
  previousVibrationState = digitalRead(VIBRATION_PIN);

  // WiFi connection
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, pass);

  // Blynk configuration
  Blynk.config(BLYNK_AUTH_TOKEN);

  lcd.clear();
  lcd.print("PERSON 1 READY");

  // Blynk update every second
  timer.setInterval(1000L, sendBlynkData);
}

void loop() {

  unsigned long currentTime = millis();

  // Read sensors every 200 ms
  if (currentTime - lastSensorRead >= 200) {

    lastSensorRead = currentTime;

    readMPU6050();
    readVibration();

    Serial.println("--------------------");

    Serial.println("PERSON 1 DATA");

    Serial.print("Movement: ");
    Serial.print(movementValue);
    Serial.println(" m/s2");

    Serial.print("Person Status: ");
    Serial.println(personMoving ? "MOVING" : "STATIONARY");

    Serial.print("Vibration Count: ");
    Serial.println(vibrationCount);

    Serial.print("Emergency: ");
    Serial.println(vibrationAlert ? "YES" : "NO");

    Serial.print("Buzzer: ");
    Serial.println(buzzerStatus ? "ON" : "OFF");
  }

  // LCD update every 500 ms
  if (currentTime - lastLCDUpdate >= 500) {

    lastLCDUpdate = currentTime;

    updateLCD();
  }

  // WiFi reconnection
  if (WiFi.status() != WL_CONNECTED &&
      currentTime - lastWiFiAttempt >= 10000) {

    lastWiFiAttempt = currentTime;
    WiFi.begin(ssid, pass);
  }

  // Blynk reconnection
  if (WiFi.status() == WL_CONNECTED &&
      !Blynk.connected() &&
      currentTime - lastBlynkAttempt >= 5000) {

    lastBlynkAttempt = currentTime;
    Blynk.connect(1000);
  }

  if (Blynk.connected()) {
    Blynk.run();
  }

  timer.run();
}
