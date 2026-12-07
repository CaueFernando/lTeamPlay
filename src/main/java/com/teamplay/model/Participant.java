package com.teamplay.model;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class Participant {
    private String id;
    private String name;
    private String roomId;
    private boolean muted;
    private boolean deafened;
    private boolean screenSharing;
    private String avatarColor;
}
