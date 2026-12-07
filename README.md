# TeamPlay

Clone local e leve estilo Discord para **voz em tempo real**, **compartilhamento de tela (com áudio)** e **chat de texto** na rede local (LAN), usando **Java 25**, **Spring Boot 4**, **Lombok**, **WebSocket** e **WebRTC (P2P)**.

## Pré-requisitos
- **JDK 25** (`C:\Program Files\Eclipse Adoptium\jdk-25.0.2.10-hotspot`)
- **Maven 3.9+**

## Como rodar

1. **Gere o certificado HTTPS local** (só precisa fazer uma vez, ou se o IP da sua LAN mudar):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\generate-cert.ps1
```

2. **Suba o servidor** com o JDK 25 (como seu sistema também tem o JDK 20 no `PATH`, garanta que o `JAVA_HOME` aponte para o JDK 25 no terminal ou nas Variáveis de Ambiente do Windows):

```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-25.0.2.10-hotspot"
mvn spring-boot:run
```

Ao iniciar, o servidor vai exibir no console os endereços prontos para abrir:
- Local: `https://localhost:8443`
- Rede local (LAN): `https://<SEU-IP-LAN>:8443`

> **Aviso de certificado no navegador:** como o HTTPS usa um certificado autoassinado (necessário para o navegador liberar microfone e captura de tela fora de `localhost`), na primeira vez que abrir pela LAN clique em **Avançado → Continuar para o site**.

> **Firewall do Windows:** se outro PC na mesma rede Wi-Fi/cabo não conseguir abrir a página, libere a porta `8443` (TCP) no Firewall do Windows para redes Privadas.

## Atualizar o certificado se o IP da LAN mudar

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\generate-cert.ps1
```
