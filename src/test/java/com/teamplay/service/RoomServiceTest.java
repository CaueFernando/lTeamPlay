package com.teamplay.service;

import com.teamplay.model.ChatMessage;
import com.teamplay.model.Participant;
import com.teamplay.model.RoomInfo;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

class RoomServiceTest {

    @Test
    void defaultRoomsAreInitialized() {
        RoomService service = new RoomService();
        List<RoomInfo> rooms = service.listRooms();
        assertTrue(rooms.size() >= 4);
        assertEquals("geral", rooms.getFirst().getId());
    }

    @Test
    void joinSwitchAndLeaveRoomUpdatesParticipants() {
        RoomService service = new RoomService();

        RoomService.JoinResult first = service.joinRoom("s1", "geral", "Alice", false, false);
        assertNull(first.previousRoomId());
        assertEquals("geral", first.roomId());
        assertTrue(first.existingPeers().isEmpty());

        RoomService.JoinResult second = service.joinRoom("s2", "geral", "Bob", true, false);
        assertEquals(1, second.existingPeers().size());
        assertEquals("s1", second.existingPeers().getFirst().getId());

        RoomService.JoinResult switched = service.joinRoom("s2", "jogatina", "Bob", false, false);
        assertEquals("geral", switched.previousRoomId());
        assertEquals("jogatina", switched.roomId());
        assertEquals(List.of("s1"), service.getRoomParticipantIds("geral"));
        assertEquals(List.of("s2"), service.getRoomParticipantIds("jogatina"));

        Optional<Participant> left = service.leaveRoom("s1");
        assertTrue(left.isPresent());
        assertTrue(service.getRoomParticipantIds("geral").isEmpty());
    }

    @Test
    void createRoomAndChatHistoryWork() {
        RoomService service = new RoomService();
        RoomInfo custom = service.createRoom("Squad CS2!");
        assertEquals("squad-cs2", custom.getId());

        service.joinRoom("s1", custom.getId(), "Ana", false, false);
        Optional<ChatMessage> msg = service.addChatMessage("s1", "Bora jogar?");
        assertTrue(msg.isPresent());
        assertEquals("Bora jogar?", msg.get().getText());

        RoomService.JoinResult joiner = service.joinRoom("s2", custom.getId(), "Leo", false, false);
        assertEquals(1, joiner.recentMessages().size());
        assertEquals("Bora jogar?", joiner.recentMessages().getFirst().getText());
    }
}
