package com.geoshield.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import com.fasterxml.jackson.core.JsonProcessingException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.util.UriComponentsBuilder;

@Service
public class BlynkClient {
    private static final List<String> PINS = List.of("v0", "v1", "v2", "v3", "v4", "v5");

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;
    private final String apiBaseUrl;
    private final long timeoutMs;
    private final List<Device> devices;

    public BlynkClient(
            HttpClient httpClient,
            ObjectMapper objectMapper,
            @Value("${BLYNK_API_BASE_URL:https://blynk.cloud}") String apiBaseUrl,
            @Value("${REQUEST_TIMEOUT_MS:8000}") long timeoutMs,
            @Value("${BLYNK_LOCATION_A_TOKEN:}") String tokenA,
            @Value("${BLYNK_LOCATION_B_TOKEN:}") String tokenB) {
        this.httpClient = httpClient;
        this.objectMapper = objectMapper;
        this.apiBaseUrl = apiBaseUrl.replaceAll("/$", "");
        this.timeoutMs = timeoutMs;
        if (!this.apiBaseUrl.startsWith("https://")) {
            throw new IllegalArgumentException("BLYNK_API_BASE_URL must use HTTPS.");
        }
        this.devices = List.of(
                new Device("A", "Location A", "TMPL3trqQzAP6", tokenA),
                new Device("B", "Location B", "TMPL3uaWFVMS4", tokenB));
    }

    public List<Device> devices() {
        return devices;
    }

    public FetchResult fetch(Device device) {
        if (device.token() == null || device.token().isBlank() || device.token().startsWith("YOUR_NEW_")) {
            return new FetchResult(device, "ERROR", false, null, "Auth token is not configured.");
        }
        try {
            if (!hardwareConnected(device)) {
                return new FetchResult(device, "OFFLINE", false, null, null);
            }
            Map<String, Double> values = readPins(device);
            if (values.values().stream().anyMatch(value -> value == null)) {
                return new FetchResult(device, "ERROR", true, values, "A required datastream value is missing or invalid.");
            }
            return new FetchResult(device, "ONLINE", true, values, null);
        } catch (BlynkRequestException exception) {
            String status = exception.statusCode() >= 400 && exception.statusCode() < 500 ? "ERROR" : "OFFLINE";
            return new FetchResult(device, status, false, null, exception.getMessage());
        } catch (HttpTimeoutException exception) {
            return new FetchResult(device, "OFFLINE", false, null, "Blynk request timed out.");
        } catch (JsonProcessingException | InvalidDataException exception) {
            return new FetchResult(device, "ERROR", true, null, "Blynk returned an invalid response.");
        } catch (IOException exception) {
            return new FetchResult(device, "OFFLINE", false, null, "Blynk request failed.");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return new FetchResult(device, "OFFLINE", false, null, "Blynk request was interrupted.");
        } catch (RuntimeException exception) {
            return new FetchResult(device, "OFFLINE", false, null, "Blynk request failed.");
        }
    }

    private boolean hardwareConnected(Device device) throws IOException, InterruptedException {
        URI uri = UriComponentsBuilder.fromUriString(apiBaseUrl + "/external/api/isHardwareConnected")
                .queryParam("token", device.token()).build().encode().toUri();
        String response = send(uri).trim();
        if ("true".equalsIgnoreCase(response)) return true;
        if ("false".equalsIgnoreCase(response)) return false;
        throw new InvalidDataException("Blynk connection response was not a boolean.");
    }

    private Map<String, Double> readPins(Device device) throws IOException, InterruptedException {
        UriComponentsBuilder builder = UriComponentsBuilder.fromUriString(apiBaseUrl + "/external/api/get")
                .queryParam("token", device.token());
        for (String pin : PINS) builder.queryParam(pin);
        JsonNode response = objectMapper.readTree(send(builder.build().encode().toUri()));
        Map<String, Double> values = new LinkedHashMap<>();
        for (String pin : PINS) {
            JsonNode value = response.isArray() ? response.path(PINS.indexOf(pin)) : response.path(pin);
            if (value.isMissingNode()) value = response.path(pin.toUpperCase());
            values.put(pin, parseNumber(value));
        }
        return values;
    }

    private Double parseNumber(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull() || node.asText().isBlank()) return null;
        try {
            return node.isNumber() ? node.doubleValue() : Double.parseDouble(node.asText());
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private String send(URI uri) throws IOException, InterruptedException {
        HttpRequest request = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofMillis(timeoutMs))
                .header("Accept", "application/json, text/plain")
                .GET()
                .build();
        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new BlynkRequestException(response.statusCode());
        }
        return response.body();
    }

    public record Device(String key, String name, String templateId, String token) { }

    public record FetchResult(Device device, String status, boolean connected, Map<String, Double> pins, String error) { }

    private static class BlynkRequestException extends IOException {
        private final int statusCode;

        BlynkRequestException(int statusCode) {
            super("Blynk returned HTTP " + statusCode + ".");
            this.statusCode = statusCode;
        }

        int statusCode() {
            return statusCode;
        }
    }

    private static class InvalidDataException extends IOException {
        InvalidDataException(String message) {
            super(message);
        }
    }
}