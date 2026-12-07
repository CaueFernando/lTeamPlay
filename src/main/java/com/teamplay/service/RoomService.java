package com.teamplay.service;

import com.teamplay.model.ChatMessage;
import com.teamplay.model.Participant;
import com.teamplay.model.RoomInfo;
import org.springframework.stereotype.Service;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.CopyOnWriteArrayList;

@Service
public class RoomService {

    private static final int MAX_CHAT_HISTORY = 50;
    private static final int MAX_CHAT_LENGTH = 1000;
    private static final int MAX_NAME_LENGTH = 28;
    private static final int MAX_ROOM_NAME_LENGTH = 32;

    private static final String[] AVATAR_COLORS = {
            "#5865F2", "#23A55A", "#F0B232", "#E67E22",
            "#EB459E", "#00A8FC", "#9B59B6", "#1ABC9C"
    };

    private final List<String> roomOrder = new CopyOnWriteArrayList<>();
    private final Map<String, RoomBucket> rooms = new ConcurrentHashMap<>();
    private final Map<String, Participant> participantsBySession = new ConcurrentHashMap<>();

    public RoomService() {
        registerDefaultRoom("geral", "Geral");
        registerDefaultRoom("jogatina", "Jogatina");
        registerDefaultRoom("reuniao", "Reunião");
        registerDefaultRoom("afk", "AFK");
    }

    private void registerDefaultRoom(String id, String name) {
        rooms.put(id, new RoomBucket(id, name));
        roomOrder.add(id);
    }

    public List<RoomInfo> listRooms() {
        List<RoomInfo> result = new ArrayList<>();
        for (String roomId : roomOrder) {
            RoomBucket bucket = rooms.get(roomId);
            if (bucket != null) {
                result.add(RoomInfo.builder()
                        .id(bucket.id)
                        .name(bucket.name)
                        .participants(bucket.snapshotParticipants())
                        .build());
            }
        }
        return result;
    }

    public synchronized RoomInfo createRoom(String rawName) {
        String cleanName = sanitizeText(rawName, MAX_ROOM_NAME_LENGTH);
        if (cleanName.isEmpty()) {
            throw new IllegalArgumentException("Nome da sala inválido.");
        }

        String baseSlug = slugify(cleanName);
        if (baseSlug.isEmpty()) {
            baseSlug = "sala";
        }

        String candidateId = baseSlug;
        int suffix = 2;
        while (rooms.containsKey(candidateId)) {
            candidateId = baseSlug + "-" + suffix++;
        }

        RoomBucket bucket = new RoomBucket(candidateId, cleanName);
        rooms.put(candidateId, bucket);
        roomOrder.add(candidateId);

        return RoomInfo.builder()
                .id(bucket.id)
                .name(bucket.name)
                .participants(Collections.emptyList())
                .build();
    }

    public JoinResult joinRoom(String sessionId, String roomId, String rawName, boolean muted, boolean deafened) {
        RoomBucket target = rooms.get(roomId);
        if (target == null) {
            throw new IllegalArgumentException("Sala não encontrada: " + roomId);
        }

        Participant previous = leaveRoom(sessionId).orElse(null);
        String cleanName = sanitizeText(rawName, MAX_NAME_LENGTH);
        if (cleanName.isEmpty()) {
            cleanName = "Jogador-" + sessionId.substring(0, Math.min(4, sessionId.length()));
        }

        String color = previous != null
                ? previous.getAvatarColor()
                : AVATAR_COLORS[Math.abs(sessionId.hashCode()) % AVATAR_COLORS.length];

        Participant participant = Participant.builder()
                .id(sessionId)
                .name(cleanName)
                .roomId(roomId)
                .muted(muted)
                .deafened(deafened)
                .screenSharing(false)
                .avatarColor(color)
                .build();

        List<Participant> existingPeers = target.snapshotParticipants();
        target.participants.put(sessionId, participant);
        participantsBySession.put(sessionId, participant);

        return new JoinResult(
                previous != null ? previous.getRoomId() : null,
                roomId,
                copyOf(participant),
                existingPeers,
                target.snapshotMessages()
        );
    }

    public Optional<Participant> leaveRoom(String sessionId) {
        Participant existing = participantsBySession.remove(sessionId);
        if (existing == null) {
            return Optional.empty();
        }
        RoomBucket bucket = rooms.get(existing.getRoomId());
        if (bucket != null) {
            bucket.participants.remove(sessionId);
        }
        return Optional.of(copyOf(existing));
    }

    public Optional<Participant> updateState(
            String sessionId,
            Boolean muted,
            Boolean deafened,
            Boolean screenSharing,
            String rawName
    ) {
        Participant participant = participantsBySession.get(sessionId);
        if (participant == null) {
            return Optional.empty();
        }
        synchronized (participant) {
            if (muted != null) {
                participant.setMuted(muted);
            }
            if (deafened != null) {
                participant.setDeafened(deafened);
            }
            if (screenSharing != null) {
                participant.setScreenSharing(screenSharing);
            }
            if (rawName != null) {
                String cleanName = sanitizeText(rawName, MAX_NAME_LENGTH);
                if (!cleanName.isEmpty()) {
                    participant.setName(cleanName);
                }
            }
            return Optional.of(copyOf(participant));
        }
    }

    public Optional<ChatMessage> addChatMessage(String sessionId, String rawText) {
        Participant sender = participantsBySession.get(sessionId);
        if (sender == null) {
            return Optional.empty();
        }
        String text = sanitizeText(rawText, MAX_CHAT_LENGTH);
        if (text.isEmpty()) {
            return Optional.empty();
        }
        RoomBucket bucket = rooms.get(sender.getRoomId());
        if (bucket == null) {
            return Optional.empty();
        }

        ChatMessage message = ChatMessage.builder()
                .id(UUID.randomUUID().toString())
                .roomId(sender.getRoomId())
                .senderId(sender.getId())
                .senderName(sender.getName())
                .avatarColor(sender.getAvatarColor())
                .text(text)
                .timestamp(System.currentTimeMillis())
                .build();

        bucket.addMessage(message);
        return Optional.of(message);
    }

    public List<String> getRoomParticipantIds(String roomId) {
        RoomBucket bucket = rooms.get(roomId);
        if (bucket == null) {
            return Collections.emptyList();
        }
        return new ArrayList<>(bucket.participants.keySet());
    }

    public Optional<Participant> getParticipant(String sessionId) {
        Participant participant = participantsBySession.get(sessionId);
        return participant == null ? Optional.empty() : Optional.of(copyOf(participant));
    }

    public Optional<String> getRoomName(String roomId) {
        RoomBucket bucket = rooms.get(roomId);
        return bucket == null ? Optional.empty() : Optional.of(bucket.name);
    }

    private Participant copyOf(Participant p) {
        return Participant.builder()
                .id(p.getId())
                .name(p.getName())
                .roomId(p.getRoomId())
                .muted(p.isMuted())
                .deafened(p.isDeafened())
                .screenSharing(p.isScreenSharing())
                .avatarColor(p.getAvatarColor())
                .build();
    }

    private String sanitizeText(String value, int maxLen) {
        if (value == null) {
            return "";
        }
        String trimmed = value.trim();
        if (trimmed.length() > maxLen) {
            return trimmed.substring(0, maxLen);
        }
        return trimmed;
    }

    private String slugify(String input) {
        String normalized = Normalizer.normalize(input, Normalizer.Form.NFD)
                .replaceAll("\\p{InCombiningDiacriticalMarks}+", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("(^-|-$)", "");
        return normalized;
    }

    public record JoinResult(
            String previousRoomId,
            String roomId,
            Participant participant,
            List<Participant> existingPeers,
            List<ChatMessage> recentMessages
    ) {
    }

    private static final class RoomBucket {
        private final String id;
        private final String name;
        private final Map<String, Participant> participants = new ConcurrentHashMap<>();
        private final Deque<ChatMessage> messages = new ConcurrentLinkedDeque<>();

        private RoomBucket(String id, String name) {
            this.id = id;
            this.name = name;
        }

        private List<Participant> snapshotParticipants() {
            List<Participant> list = new ArrayList<>();
            for (Participant p : participants.values()) {
                list.add(Participant.builder()
                        .id(p.getId())
                        .name(p.getName())
                        .roomId(p.getRoomId())
                        .muted(p.isMuted())
                        .deafened(p.isDeafened())
                        .screenSharing(p.isScreenSharing())
                        .avatarColor(p.getAvatarColor())
                        .build());
            }
            return list;
        }

        private void addMessage(ChatMessage msg) {
            messages.addLast(msg);
            while (messages.size() > MAX_CHAT_HISTORY) {
                messages.pollFirst();
            }
        }

        private List<ChatMessage> snapshotMessages() {
            return new ArrayList<>(messages);
        }
    }
}
