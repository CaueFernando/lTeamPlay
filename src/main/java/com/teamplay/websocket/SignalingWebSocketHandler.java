package com.teamplay.websocket;

import com.teamplay.model.ChatMessage;
import com.teamplay.model.Participant;
import com.teamplay.model.RoomInfo;
import com.teamplay.model.SignalMessage;
import com.teamplay.service.RoomService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

@Slf4j
@Component
@RequiredArgsConstructor
public class SignalingWebSocketHandler extends TextWebSocketHandler {

    private final RoomService roomService;
    private final ObjectMapper objectMapper;
    private final Map<String, WebSocketSession> sessions = new ConcurrentHashMap<>();

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        sessions.put(session.getId(), session);
        log.info("Cliente conectado: {}", session.getId());

        Map<String, Object> payload = new HashMap<>();
        payload.put("selfId", session.getId());
        payload.put("rooms", roomService.listRooms());

        sendToSession(session, SignalMessage.builder()
                .type("welcome")
                .payload(payload)
                .build());
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        SignalMessage incoming;
        try {
            incoming = objectMapper.readValue(message.getPayload(), SignalMessage.class);
        } catch (Exception e) {
            log.warn("Mensagem JSON invalida de {}: {}", session.getId(), e.getMessage());
            sendError(session, "Formato de mensagem inválido.");
            return;
        }

        if (incoming.getType() == null) {
            return;
        }

        switch (incoming.getType()) {
            case "join" -> handleJoin(session, incoming);
            case "leave" -> handleLeave(session);
            case "offer", "answer", "ice-candidate" -> handleRelay(session, incoming);
            case "state-update" -> handleStateUpdate(session, incoming);
            case "chat" -> handleChat(session, incoming);
            case "create-room" -> handleCreateRoom(session, incoming);
            case "ping" -> sendToSession(session, SignalMessage.builder().type("pong").build());
            default -> log.debug("Tipo desconhecido '{}' de {}", incoming.getType(), session.getId());
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        sessions.remove(session.getId());
        handleDisconnectCleanup(session.getId());
        log.info("Cliente desconectado: {} ({})", session.getId(), status);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.warn("Erro de transporte WebSocket em {}: {}", session.getId(), exception.getMessage());
    }

    private void handleJoin(WebSocketSession session, SignalMessage incoming) {
        String roomId = incoming.getRoomId();
        Map<String, Object> data = incoming.getPayload() != null ? incoming.getPayload() : Map.of();
        String name = incoming.getSenderName() != null
                ? incoming.getSenderName()
                : asString(data.get("name"));
        boolean muted = asBoolean(data.get("muted"), false);
        boolean deafened = asBoolean(data.get("deafened"), false);

        try {
            RoomService.JoinResult result = roomService.joinRoom(session.getId(), roomId, name, muted, deafened);

            if (result.previousRoomId() != null) {
                broadcastToRoom(result.previousRoomId(), session.getId(), SignalMessage.builder()
                        .type("peer-left")
                        .roomId(result.previousRoomId())
                        .senderId(session.getId())
                        .build());
            }

            Map<String, Object> joinedPayload = new HashMap<>();
            joinedPayload.put("roomId", result.roomId());
            joinedPayload.put("roomName", roomService.getRoomName(result.roomId()).orElse(result.roomId()));
            joinedPayload.put("self", result.participant());
            joinedPayload.put("peers", result.existingPeers());
            joinedPayload.put("messages", result.recentMessages());

            sendToSession(session, SignalMessage.builder()
                    .type("room-joined")
                    .roomId(result.roomId())
                    .payload(joinedPayload)
                    .build());

            Map<String, Object> peerPayload = new HashMap<>();
            peerPayload.put("peer", result.participant());

            broadcastToRoom(result.roomId(), session.getId(), SignalMessage.builder()
                    .type("peer-joined")
                    .roomId(result.roomId())
                    .senderId(session.getId())
                    .payload(peerPayload)
                    .build());

            broadcastRoomsSnapshot();
        } catch (IllegalArgumentException e) {
            sendError(session, e.getMessage());
        }
    }

    private void handleLeave(WebSocketSession session) {
        handleDisconnectCleanup(session.getId());
    }

    private void handleDisconnectCleanup(String sessionId) {
        Optional<Participant> removed = roomService.leaveRoom(sessionId);
        if (removed.isPresent()) {
            String roomId = removed.get().getRoomId();
            broadcastToRoom(roomId, sessionId, SignalMessage.builder()
                    .type("peer-left")
                    .roomId(roomId)
                    .senderId(sessionId)
                    .build());
            broadcastRoomsSnapshot();
        }
    }

    private void handleRelay(WebSocketSession session, SignalMessage incoming) {
        String targetId = incoming.getTargetId();
        if (targetId == null || targetId.isBlank()) {
            return;
        }
        WebSocketSession targetSession = sessions.get(targetId);
        if (targetSession == null || !targetSession.isOpen()) {
            return;
        }

        SignalMessage forwarded = SignalMessage.builder()
                .type(incoming.getType())
                .roomId(incoming.getRoomId())
                .senderId(session.getId())
                .targetId(targetId)
                .payload(incoming.getPayload())
                .build();

        sendToSession(targetSession, forwarded);
    }

    private void handleStateUpdate(WebSocketSession session, SignalMessage incoming) {
        Map<String, Object> data = incoming.getPayload() != null ? incoming.getPayload() : Map.of();
        Boolean muted = data.containsKey("muted") ? asBoolean(data.get("muted"), false) : null;
        Boolean deafened = data.containsKey("deafened") ? asBoolean(data.get("deafened"), false) : null;
        Boolean screenSharing = data.containsKey("screenSharing") ? asBoolean(data.get("screenSharing"), false) : null;
        String name = data.containsKey("name") ? asString(data.get("name")) : null;

        Optional<Participant> updated = roomService.updateState(session.getId(), muted, deafened, screenSharing, name);
        if (updated.isPresent()) {
            Participant participant = updated.get();
            Map<String, Object> payload = new HashMap<>();
            payload.put("peer", participant);

            broadcastToRoom(participant.getRoomId(), null, SignalMessage.builder()
                    .type("peer-state")
                    .roomId(participant.getRoomId())
                    .senderId(session.getId())
                    .payload(payload)
                    .build());

            broadcastRoomsSnapshot();
        }
    }

    private void handleChat(WebSocketSession session, SignalMessage incoming) {
        Map<String, Object> data = incoming.getPayload() != null ? incoming.getPayload() : Map.of();
        String text = asString(data.get("text"));

        Optional<ChatMessage> saved = roomService.addChatMessage(session.getId(), text);
        if (saved.isPresent()) {
            ChatMessage chatMessage = saved.get();
            Map<String, Object> payload = new HashMap<>();
            payload.put("message", chatMessage);

            broadcastToRoom(chatMessage.getRoomId(), null, SignalMessage.builder()
                    .type("chat")
                    .roomId(chatMessage.getRoomId())
                    .senderId(session.getId())
                    .payload(payload)
                    .build());
        }
    }

    private void handleCreateRoom(WebSocketSession session, SignalMessage incoming) {
        Map<String, Object> data = incoming.getPayload() != null ? incoming.getPayload() : Map.of();
        String name = asString(data.get("name"));
        try {
            RoomInfo created = roomService.createRoom(name);
            broadcastRoomsSnapshot();

            Map<String, Object> payload = new HashMap<>();
            payload.put("room", created);
            sendToSession(session, SignalMessage.builder()
                    .type("room-created")
                    .roomId(created.getId())
                    .payload(payload)
                    .build());
        } catch (IllegalArgumentException e) {
            sendError(session, e.getMessage());
        }
    }

    private void broadcastRoomsSnapshot() {
        Map<String, Object> payload = new HashMap<>();
        payload.put("rooms", roomService.listRooms());
        SignalMessage update = SignalMessage.builder()
                .type("rooms-update")
                .payload(payload)
                .build();

        for (WebSocketSession s : sessions.values()) {
            sendToSession(s, update);
        }
    }

    private void broadcastToRoom(String roomId, String excludeSessionId, SignalMessage message) {
        List<String> memberIds = roomService.getRoomParticipantIds(roomId);
        for (String memberId : memberIds) {
            if (excludeSessionId != null && excludeSessionId.equals(memberId)) {
                continue;
            }
            WebSocketSession target = sessions.get(memberId);
            if (target != null) {
                sendToSession(target, message);
            }
        }
    }

    private void sendError(WebSocketSession session, String errorMessage) {
        Map<String, Object> payload = new HashMap<>();
        payload.put("message", errorMessage);
        sendToSession(session, SignalMessage.builder()
                .type("error")
                .payload(payload)
                .build());
    }

    private void sendToSession(WebSocketSession session, SignalMessage message) {
        if (session == null || !session.isOpen()) {
            return;
        }
        try {
            String json = objectMapper.writeValueAsString(message);
            synchronized (session) {
                if (session.isOpen()) {
                    session.sendMessage(new TextMessage(json));
                }
            }
        } catch (IOException e) {
            log.debug("Falha ao enviar mensagem para {}: {}", session.getId(), e.getMessage());
        }
    }

    private String asString(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private boolean asBoolean(Object value, boolean fallback) {
        if (value instanceof Boolean b) {
            return b;
        }
        if (value instanceof String s) {
            return Boolean.parseBoolean(s);
        }
        return fallback;
    }
}
