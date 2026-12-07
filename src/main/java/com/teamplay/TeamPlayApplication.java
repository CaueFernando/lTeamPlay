package com.teamplay;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.event.EventListener;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;

@Slf4j
@SpringBootApplication
public class TeamPlayApplication {

    @Value("${server.port:8443}")
    private int configuredPort;

    @Value("${server.ssl.enabled:true}")
    private boolean sslEnabled;

    public static void main(String[] args) {
        SpringApplication.run(TeamPlayApplication.class, args);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void logAccessUrls(ApplicationReadyEvent event) {
        int serverPort = configuredPort;
        if (event.getApplicationContext() instanceof WebServerApplicationContext webCtx) {
            serverPort = webCtx.getWebServer().getPort();
        }
        String scheme = sslEnabled ? "https" : "http";
        log.info("============================================================");
        log.info(" TeamPlay pronto! Acesse pelo navegador:");
        log.info("   Local: {}://localhost:{}", scheme, serverPort);
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback() || nif.isVirtual()) {
                    continue;
                }
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                        log.info("   LAN:   {}://{}:{} ({})", scheme, addr.getHostAddress(), serverPort, nif.getDisplayName());
                    }
                }
            }
        } catch (Exception e) {
            log.debug("Nao foi possivel listar interfaces de rede", e);
        }
        log.info("============================================================");
    }
}
