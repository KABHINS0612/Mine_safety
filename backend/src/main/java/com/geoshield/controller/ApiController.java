package com.geoshield.controller;

import com.geoshield.service.GeoShieldService;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class ApiController {
    private final GeoShieldService service;

    public ApiController(GeoShieldService service) {
        this.service = service;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        return service.dashboardStatus();
    }

    @GetMapping("/location-a")
    public Map<String, Object> locationA() {
        return service.locationStatus("A");
    }

    @GetMapping("/location-b")
    public Map<String, Object> locationB() {
        return service.locationStatus("B");
    }

    @GetMapping("/history")
    public List<Map<String, Object>> history(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String location,
            @RequestParam(defaultValue = "200") int limit) {
        return service.history(validLocation(location), validDate(date), safeLimit(limit));
    }

    @GetMapping("/vibrations")
    public List<Map<String, Object>> vibrations(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String location,
            @RequestParam(defaultValue = "200") int limit) {
        return service.vibrations(validLocation(location), validDate(date), safeLimit(limit));
    }

    @GetMapping("/alerts")
    public List<Map<String, Object>> alerts(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String location,
            @RequestParam(defaultValue = "200") int limit) {
        return service.alerts(validLocation(location), validDate(date), safeLimit(limit));
    }

    @GetMapping("/buzzer-history")
    public List<Map<String, Object>> buzzerHistory(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String location,
            @RequestParam(defaultValue = "200") int limit) {
        return service.buzzerHistory(validLocation(location), validDate(date), safeLimit(limit));
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return service.apiHealth();
    }

    @GetMapping(value = "/export/csv", produces = "text/csv")
    public ResponseEntity<String> exportCsv(
            @RequestParam(defaultValue = "readings") String type,
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String location) {
        String supportedType = List.of("readings", "vibrations", "alerts", "buzzers").contains(type) ? type : "readings";
        String body = service.exportCsv(supportedType, validLocation(location), validDate(date));
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv"))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"geoshield-" + supportedType + ".csv\"")
                .body(body);
    }

    private String validLocation(String value) {
        return "A".equals(value) || "B".equals(value) ? value : null;
    }

    private String validDate(String value) {
        return value != null && value.matches("\\d{4}-\\d{2}-\\d{2}") ? value : null;
    }

    private int safeLimit(int value) {
        return Math.min(Math.max(value, 1), 5000);
    }
}