package com.teamplay.model;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SignalMessage {
    private String type;
    private String roomId;
    private String targetId;
    private String senderId;
    private String senderName;
    private Map<String, Object> payload;
}
