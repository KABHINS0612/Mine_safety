package com.geoshield;

import io.github.cdimascio.dotenv.Dotenv;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class GeoShieldApplication {
    public static void main(String[] args) {
        Dotenv.configure().directory(".").ignoreIfMissing().load().entries()
                .forEach(entry -> System.setProperty(entry.getKey(), entry.getValue()));
        SpringApplication.run(GeoShieldApplication.class, args);
    }
}