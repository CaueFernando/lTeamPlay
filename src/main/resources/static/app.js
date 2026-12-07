(() => {
    "use strict";

    // =========================================================================
    // Estado Global
    // =========================================================================
    const state = {
        ws: null,
        selfId: null,
        nickname: localStorage.getItem("teamplay_nickname") || "",
        selfColor: "#5865F2",
        rooms: [],
        currentRoomId: null,
        currentRoomName: "",
        muted: false,
        deafened: false,
        screenSharing: false,
        chatOpen: true,
        unreadCount: 0,
        localMicStream: null,
        localScreenStream: null,
        // peerId -> { info, pc, makingOffer, ignoreOffer, isSettingRemoteAnswerPending, micAudioEl, micStreamId, screenStream, screenStreamId, volume, speaking, analyser }
        peers: new Map(),
        activeScreenPeerId: null, // "self" ou peerId
        screenAudioMuted: false,
        audioContext: null,
        localAnalyser: null,
        localSpeaking: false,
        reconnectTimer: null
    };

    // =========================================================================
    // Referências DOM
    // =========================================================================
    const el = {
        nicknameModal: document.getElementById("nickname-modal"),
        nicknameForm: document.getElementById("nickname-form"),
        nicknameInput: document.getElementById("nickname-input"),
        createRoomModal: document.getElementById("create-room-modal"),
        createRoomForm: document.getElementById("create-room-form"),
        roomNameInput: document.getElementById("room-name-input"),
        openCreateRoomBtn: document.getElementById("open-create-room-btn"),
        cancelRoomBtn: document.getElementById("cancel-room-btn"),

        wsDot: document.getElementById("ws-dot"),
        wsStatusText: document.getElementById("ws-status-text"),
        roomsList: document.getElementById("rooms-list"),

        voiceStatusBar: document.getElementById("voice-status-bar"),
        voiceStatusRoom: document.getElementById("voice-status-room"),
        quickScreenBtn: document.getElementById("quick-screen-btn"),
        disconnectBtn: document.getElementById("disconnect-btn"),

        changeNameBtn: document.getElementById("change-name-btn"),
        selfAvatar: document.getElementById("self-avatar"),
        selfName: document.getElementById("self-name"),
        selfMicLabel: document.getElementById("self-mic-label"),
        muteBtn: document.getElementById("mute-btn"),
        micOnIcon: document.getElementById("mic-on-icon"),
        micOffIcon: document.getElementById("mic-off-icon"),
        deafenBtn: document.getElementById("deafen-btn"),
        deafenOffIcon: document.getElementById("deafen-off-icon"),
        deafenOnIcon: document.getElementById("deafen-on-icon"),

        activeRoomTitle: document.getElementById("active-room-title"),
        participantCount: document.getElementById("participant-count"),
        toggleChatBtn: document.getElementById("toggle-chat-btn"),
        chatUnreadBadge: document.getElementById("chat-unread-badge"),

        emptyState: document.getElementById("empty-state"),
        roomStage: document.getElementById("room-stage"),
        screenStage: document.getElementById("screen-stage"),
        screenTabs: document.getElementById("screen-tabs"),
        screenVideo: document.getElementById("screen-video"),
        screenLabel: document.getElementById("screen-label"),
        screenMuteBtn: document.getElementById("screen-mute-btn"),
        screenFullscreenBtn: document.getElementById("screen-fullscreen-btn"),
        participantsGrid: document.getElementById("participants-grid"),

        callMuteBtn: document.getElementById("call-mute-btn"),
        callScreenBtn: document.getElementById("call-screen-btn"),
        callScreenLabel: document.getElementById("call-screen-label"),
        callLeaveBtn: document.getElementById("call-leave-btn"),

        chatPanel: document.getElementById("chat-panel"),
        closeChatBtn: document.getElementById("close-chat-btn"),
        chatMessages: document.getElementById("chat-messages"),
        chatForm: document.getElementById("chat-form"),
        chatInput: document.getElementById("chat-input"),

        remoteAudioContainer: document.getElementById("remote-audio-container"),
        toastContainer: document.getElementById("toast-container")
    };

    // =========================================================================
    // Inicialização
    // =========================================================================
    function init() {
        bindEvents();
        if (state.nickname) {
            el.nicknameInput.value = state.nickname;
            el.nicknameModal.classList.add("hidden");
            updateSelfDock();
            connectWebSocket();
        } else {
            el.nicknameInput.focus();
        }
        startSpeakingLoop();
    }

    function bindEvents() {
        el.nicknameForm.addEventListener("submit", (e) => {
            e.preventDefault();
            const val = el.nicknameInput.value.trim();
            if (!val) return;
            const hadName = Boolean(state.nickname);
            state.nickname = val.slice(0, 28);
            localStorage.setItem("teamplay_nickname", state.nickname);
            el.nicknameModal.classList.add("hidden");
            updateSelfDock();
            if (!hadName || !state.ws || state.ws.readyState !== WebSocket.OPEN) {
                connectWebSocket();
            } else if (state.currentRoomId) {
                sendSignal({ type: "state-update", payload: { name: state.nickname } });
                renderParticipants();
            }
        });

        el.changeNameBtn.addEventListener("click", () => {
            el.nicknameInput.value = state.nickname;
            el.nicknameModal.classList.remove("hidden");
            el.nicknameInput.focus();
            el.nicknameInput.select();
        });

        el.openCreateRoomBtn.addEventListener("click", () => {
            el.roomNameInput.value = "";
            el.createRoomModal.classList.remove("hidden");
            el.roomNameInput.focus();
        });

        el.cancelRoomBtn.addEventListener("click", () => {
            el.createRoomModal.classList.add("hidden");
        });

        el.createRoomForm.addEventListener("submit", (e) => {
            e.preventDefault();
            const name = el.roomNameInput.value.trim();
            if (!name) return;
            sendSignal({ type: "create-room", payload: { name } });
            el.createRoomModal.classList.add("hidden");
        });

        el.muteBtn.addEventListener("click", toggleMute);
        el.callMuteBtn.addEventListener("click", toggleMute);
        el.deafenBtn.addEventListener("click", toggleDeafen);
        el.quickScreenBtn.addEventListener("click", toggleScreenShare);
        el.callScreenBtn.addEventListener("click", toggleScreenShare);
        el.disconnectBtn.addEventListener("click", leaveCurrentRoom);
        el.callLeaveBtn.addEventListener("click", leaveCurrentRoom);

        el.toggleChatBtn.addEventListener("click", () => setChatOpen(!state.chatOpen));
        el.closeChatBtn.addEventListener("click", () => setChatOpen(false));

        el.chatForm.addEventListener("submit", (e) => {
            e.preventDefault();
            const text = el.chatInput.value.trim();
            if (!text || !state.currentRoomId) return;
            sendSignal({ type: "chat", payload: { text } });
            el.chatInput.value = "";
        });

        el.screenMuteBtn.addEventListener("click", () => {
            state.screenAudioMuted = !state.screenAudioMuted;
            updateScreenStage();
        });

        el.screenFullscreenBtn.addEventListener("click", () => {
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
            } else if (el.screenVideo.requestFullscreen) {
                el.screenVideo.requestFullscreen().catch(() => {});
            }
        });
    }

    // =========================================================================
    // WebSocket & Sinalização
    // =========================================================================
    function connectWebSocket() {
        if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const wsUrl = `${proto}//${location.host}/ws`;
        setWsStatus(false, "Conectando...");

        const ws = new WebSocket(wsUrl);
        state.ws = ws;

        ws.onopen = () => {
            setWsStatus(true, "Online (LAN)");
            if (state.reconnectTimer) {
                clearTimeout(state.reconnectTimer);
                state.reconnectTimer = null;
            }
        };

        ws.onmessage = (event) => {
            let msg;
            try {
                msg = JSON.parse(event.data);
            } catch {
                return;
            }
            handleSignalMessage(msg);
        };

        ws.onclose = () => {
            setWsStatus(false, "Reconectando...");
            cleanupCallResources(false);
            state.currentRoomId = null;
            updateRoomUiState();
            if (!state.reconnectTimer) {
                state.reconnectTimer = setTimeout(() => {
                    state.reconnectTimer = null;
                    connectWebSocket();
                }, 2500);
            }
        };

        ws.onerror = () => {
            ws.close();
        };
    }

    function sendSignal(msg) {
        if (state.ws && state.ws.readyState === WebSocket.OPEN) {
            state.ws.send(JSON.stringify(msg));
        }
    }

    function setWsStatus(online, text) {
        el.wsDot.className = `status-dot ${online ? "online" : "offline"}`;
        el.wsStatusText.textContent = text;
    }

    async function handleSignalMessage(msg) {
        const payload = msg.payload || {};
        switch (msg.type) {
            case "welcome":
                state.selfId = payload.selfId;
                state.rooms = payload.rooms || [];
                renderRooms();
                break;

            case "rooms-update":
                state.rooms = payload.rooms || [];
                renderRooms();
                break;

            case "room-created":
                if (payload.room) {
                    showToast(`Sala "${payload.room.name}" criada!`, "success");
                    joinRoom(payload.room.id);
                }
                break;

            case "room-joined":
                await onRoomJoined(payload);
                break;

            case "peer-joined":
                if (payload.peer) {
                    showToast(`${payload.peer.name} entrou na sala`);
                    ensurePeerConnection(payload.peer);
                    renderParticipants();
                }
                break;

            case "peer-left":
                if (msg.senderId) {
                    const peer = state.peers.get(msg.senderId);
                    if (peer) {
                        showToast(`${peer.info.name} saiu da sala`);
                    }
                    removePeer(msg.senderId);
                    renderParticipants();
                    updateScreenStage();
                }
                break;

            case "peer-state":
                if (payload.peer) {
                    if (payload.peer.id === state.selfId) {
                        state.selfColor = payload.peer.avatarColor || state.selfColor;
                        updateSelfDock();
                    } else {
                        const peer = state.peers.get(payload.peer.id);
                        if (peer) {
                            peer.info = payload.peer;
                            if (!payload.peer.screenSharing && peer.screenStream) {
                                peer.screenStream = null;
                                peer.screenStreamId = null;
                            }
                        }
                    }
                    renderParticipants();
                    updateScreenStage();
                }
                break;

            case "offer":
            case "answer":
            case "ice-candidate":
                await handleWebRtcSignal(msg);
                break;

            case "chat":
                if (payload.message) {
                    appendChatMessage(payload.message);
                    if (!state.chatOpen && payload.message.senderId !== state.selfId) {
                        state.unreadCount++;
                        updateUnreadBadge();
                    }
                }
                break;

            case "error":
                showToast(payload.message || "Erro no servidor", "error");
                break;
        }
    }

    // =========================================================================
    // Entrar / Sair de Sala & Captura de Áudio/Tela
    // =========================================================================
    async function joinRoom(roomId) {
        if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
            showToast("Aguarde conectar ao servidor...", "warn");
            return;
        }
        if (state.currentRoomId === roomId) {
            return;
        }

        ensureAudioContext();
        await ensureLocalMicrophone();

        // Fecha conexões da sala anterior (mantendo microfone ativo)
        closeAllPeers();
        stopScreenShareInternal(false);

        sendSignal({
            type: "join",
            roomId,
            senderName: state.nickname,
            payload: {
                name: state.nickname,
                muted: state.muted,
                deafened: state.deafened
            }
        });
    }

    async function onRoomJoined(payload) {
        state.currentRoomId = payload.roomId;
        state.currentRoomName = payload.roomName || payload.roomId;
        if (payload.self) {
            state.selfColor = payload.self.avatarColor || state.selfColor;
        }

        updateSelfDock();
        updateRoomUiState();
        renderChatHistory(payload.messages || []);

        const existingPeers = payload.peers || [];
        for (const peerInfo of existingPeers) {
            if (peerInfo.id !== state.selfId) {
                ensurePeerConnection(peerInfo);
            }
        }

        renderParticipants();
        updateScreenStage();
        renderRooms();
    }

    function leaveCurrentRoom() {
        if (!state.currentRoomId) return;
        sendSignal({ type: "leave", roomId: state.currentRoomId });
        cleanupCallResources(true);
        state.currentRoomId = null;
        state.currentRoomName = "";
        updateSelfDock();
        updateRoomUiState();
        renderRooms();
    }

    function cleanupCallResources(stopMic) {
        closeAllPeers();
        stopScreenShareInternal(false);
        if (stopMic && state.localMicStream) {
            state.localMicStream.getTracks().forEach((t) => t.stop());
            state.localMicStream = null;
            state.localAnalyser = null;
            state.localSpeaking = false;
        }
    }

    async function ensureLocalMicrophone() {
        if (state.localMicStream) {
            applyLocalMicMute();
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showToast("Microfone indisponível (use HTTPS na rede local). Entrando só para ouvir.", "warn");
            state.muted = true;
            updateControlButtons();
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                },
                video: false
            });
            state.localMicStream = stream;
            applyLocalMicMute();
            state.localAnalyser = createVolumeAnalyser(stream);
        } catch (err) {
            console.warn("Sem acesso ao microfone:", err);
            showToast("Sem acesso ao microfone — entrando em modo ouvinte.", "warn");
            state.muted = true;
            updateControlButtons();
        }
    }

    function applyLocalMicMute() {
        if (!state.localMicStream) return;
        const enabled = !state.muted && !state.deafened;
        state.localMicStream.getAudioTracks().forEach((track) => {
            track.enabled = enabled;
        });
    }

    function toggleMute() {
        if (!state.localMicStream && state.currentRoomId) {
            ensureLocalMicrophone().then(() => {
                if (state.localMicStream) {
                    state.muted = false;
                    applyLocalMicMute();
                    syncSelfState();
                }
            });
            return;
        }
        state.muted = !state.muted;
        if (!state.muted && state.deafened) {
            state.deafened = false;
            applyDeafenToRemoteAudio();
        }
        applyLocalMicMute();
        syncSelfState();
    }

    function toggleDeafen() {
        state.deafened = !state.deafened;
        applyLocalMicMute();
        applyDeafenToRemoteAudio();
        syncSelfState();
    }

    function applyDeafenToRemoteAudio() {
        for (const peer of state.peers.values()) {
            if (peer.micAudioEl) {
                peer.micAudioEl.muted = state.deafened;
            }
        }
        updateScreenStage();
    }

    function syncSelfState() {
        updateControlButtons();
        updateSelfDock();
        if (state.currentRoomId) {
            sendSignal({
                type: "state-update",
                payload: {
                    muted: state.muted || state.deafened,
                    deafened: state.deafened,
                    screenSharing: state.screenSharing
                }
            });
            renderParticipants();
        }
    }

    async function toggleScreenShare() {
        if (!state.currentRoomId) {
            showToast("Entre em uma sala de voz primeiro.", "warn");
            return;
        }
        if (state.screenSharing) {
            stopScreenShareInternal(true);
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
            showToast("Compartilhamento de tela requer HTTPS no navegador.", "error");
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({
                video: {
                    frameRate: { ideal: 30, max: 60 }
                },
                audio: true
            });

            state.localScreenStream = stream;
            state.screenSharing = true;

            const videoTrack = stream.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.onended = () => {
                    stopScreenShareInternal(true);
                };
            }

            // Adiciona trilhas de tela em todas as conexões ativas
            for (const peer of state.peers.values()) {
                attachScreenTracksToPeer(peer, stream);
            }

            state.activeScreenPeerId = "self";
            syncSelfState();
            updateScreenStage();
            showToast("Compartilhamento de tela iniciado!", "success");
        } catch (err) {
            if (err && err.name !== "AbortError" && err.name !== "NotAllowedError") {
                showToast("Não foi possível iniciar o compartilhamento de tela.", "error");
            }
        }
    }

    function stopScreenShareInternal(notify) {
        if (!state.localScreenStream && !state.screenSharing) return;

        for (const peer of state.peers.values()) {
            detachScreenTracksFromPeer(peer);
        }

        if (state.localScreenStream) {
            state.localScreenStream.getTracks().forEach((t) => t.stop());
            state.localScreenStream = null;
        }

        state.screenSharing = false;
        if (state.activeScreenPeerId === "self") {
            state.activeScreenPeerId = null;
        }

        if (notify) {
            syncSelfState();
            updateScreenStage();
            showToast("Compartilhamento de tela encerrado.");
        }
    }

    // =========================================================================
    // WebRTC (Perfect Negotiation)
    // =========================================================================
    function ensurePeerConnection(peerInfo) {
        const existing = state.peers.get(peerInfo.id);
        if (existing) {
            existing.info = peerInfo;
            return existing;
        }

        const pc = new RTCPeerConnection({
            iceServers: [] // Rede local LAN: candidatos host diretos, sem depender da internet
        });

        const micAudioEl = document.createElement("audio");
        micAudioEl.autoplay = true;
        micAudioEl.playsInline = true;
        micAudioEl.muted = state.deafened;
        el.remoteAudioContainer.appendChild(micAudioEl);

        const peer = {
            id: peerInfo.id,
            info: peerInfo,
            pc,
            polite: String(state.selfId) < String(peerInfo.id),
            makingOffer: false,
            ignoreOffer: false,
            isSettingRemoteAnswerPending: false,
            micAudioEl,
            micStreamId: null,
            screenStream: null,
            screenStreamId: null,
            screenSenders: [],
            volume: 1.0,
            speaking: false,
            analyser: null
        };

        state.peers.set(peerInfo.id, peer);

        // Adiciona microfone local
        if (state.localMicStream) {
            state.localMicStream.getTracks().forEach((track) => {
                pc.addTrack(track, state.localMicStream);
            });
        }

        // Se já estivermos compartilhando tela, envia também para o novo participante
        if (state.localScreenStream) {
            attachScreenTracksToPeer(peer, state.localScreenStream);
        }

        pc.onnegotiationneeded = async () => {
            try {
                peer.makingOffer = true;
                await pc.setLocalDescription();
                sendSignal({
                    type: "offer",
                    roomId: state.currentRoomId,
                    targetId: peer.id,
                    payload: { description: pc.localDescription }
                });
            } catch (err) {
                console.warn("Erro na negociação com", peer.id, err);
            } finally {
                peer.makingOffer = false;
            }
        };

        pc.onicecandidate = ({ candidate }) => {
            if (candidate) {
                sendSignal({
                    type: "ice-candidate",
                    roomId: state.currentRoomId,
                    targetId: peer.id,
                    payload: { candidate }
                });
            }
        };

        pc.ontrack = (event) => {
            const track = event.track;
            const stream = event.streams && event.streams[0]
                ? event.streams[0]
                : new MediaStream([track]);

            if (track.kind === "video") {
                peer.screenStream = stream;
                peer.screenStreamId = stream.id;

                // Se por acaso um track de áudio desse stream foi jogado no micAudioEl, remove de lá
                if (peer.micStreamId === stream.id) {
                    peer.micStreamId = null;
                    peer.micAudioEl.srcObject = null;
                }

                if (!state.activeScreenPeerId) {
                    state.activeScreenPeerId = peer.id;
                }
                updateScreenStage();

                track.onended = () => {
                    if (peer.screenStreamId === stream.id) {
                        peer.screenStream = null;
                        peer.screenStreamId = null;
                        updateScreenStage();
                    }
                };
            } else if (track.kind === "audio") {
                const isScreenStream =
                    stream.getVideoTracks().length > 0 ||
                    (peer.screenStreamId && stream.id === peer.screenStreamId) ||
                    (peer.micStreamId && stream.id !== peer.micStreamId);

                if (isScreenStream) {
                    peer.screenStream = stream;
                    peer.screenStreamId = stream.id;
                    updateScreenStage();
                } else {
                    peer.micStreamId = stream.id;
                    peer.micAudioEl.srcObject = stream;
                    peer.micAudioEl.volume = peer.volume;
                    peer.micAudioEl.muted = state.deafened;
                    peer.micAudioEl.play().catch(() => {});
                    peer.analyser = createVolumeAnalyser(stream);
                }
            }
        };

        pc.oniceconnectionstatechange = () => {
            if (pc.iceConnectionState === "failed") {
                pc.restartIce();
            }
        };

        return peer;
    }

    function attachScreenTracksToPeer(peer, stream) {
        detachScreenTracksFromPeer(peer);
        stream.getTracks().forEach((track) => {
            const sender = peer.pc.addTrack(track, stream);
            peer.screenSenders.push(sender);
        });
    }

    function detachScreenTracksFromPeer(peer) {
        if (!peer.screenSenders || peer.screenSenders.length === 0) return;
        for (const sender of peer.screenSenders) {
            try {
                peer.pc.removeTrack(sender);
            } catch {
                // ignore
            }
        }
        peer.screenSenders = [];
    }

    async function handleWebRtcSignal(msg) {
        const senderId = msg.senderId;
        if (!senderId || !state.currentRoomId) return;

        let peer = state.peers.get(senderId);
        if (!peer) {
            peer = ensurePeerConnection({
                id: senderId,
                name: msg.senderName || "Participante",
                avatarColor: "#5865F2"
            });
        }

        const pc = peer.pc;
        const payload = msg.payload || {};

        try {
            if (msg.type === "offer" || msg.type === "answer") {
                const description = payload.description;
                if (!description) return;

                const readyForOffer =
                    !peer.makingOffer &&
                    (pc.signalingState === "stable" || peer.isSettingRemoteAnswerPending);
                const offerCollision = description.type === "offer" && !readyForOffer;

                peer.ignoreOffer = !peer.polite && offerCollision;
                if (peer.ignoreOffer) {
                    return;
                }

                peer.isSettingRemoteAnswerPending = description.type === "answer";
                await pc.setRemoteDescription(description);
                peer.isSettingRemoteAnswerPending = false;

                if (description.type === "offer") {
                    await pc.setLocalDescription();
                    sendSignal({
                        type: "answer",
                        roomId: state.currentRoomId,
                        targetId: peer.id,
                        payload: { description: pc.localDescription }
                    });
                }
            } else if (msg.type === "ice-candidate") {
                if (!payload.candidate) return;
                try {
                    await pc.addIceCandidate(payload.candidate);
                } catch (err) {
                    if (!peer.ignoreOffer) {
                        console.warn("Erro ao adicionar ICE candidate:", err);
                    }
                }
            }
        } catch (err) {
            console.warn("Erro ao processar sinal WebRTC:", err);
        }
    }

    function removePeer(peerId) {
        const peer = state.peers.get(peerId);
        if (!peer) return;
        try {
            peer.pc.close();
        } catch {
            // ignore
        }
        if (peer.micAudioEl) {
            peer.micAudioEl.srcObject = null;
            peer.micAudioEl.remove();
        }
        state.peers.delete(peerId);
        if (state.activeScreenPeerId === peerId) {
            state.activeScreenPeerId = null;
        }
    }

    function closeAllPeers() {
        for (const peerId of Array.from(state.peers.keys())) {
            removePeer(peerId);
        }
        state.activeScreenPeerId = null;
    }

    // =========================================================================
    // Detecção de Voz (Anel Verde)
    // =========================================================================
    function ensureAudioContext() {
        if (!state.audioContext) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx) {
                state.audioContext = new Ctx();
            }
        }
        if (state.audioContext && state.audioContext.state === "suspended") {
            state.audioContext.resume().catch(() => {});
        }
    }

    function createVolumeAnalyser(stream) {
        try {
            ensureAudioContext();
            if (!state.audioContext || stream.getAudioTracks().length === 0) return null;
            const source = state.audioContext.createMediaStreamSource(stream);
            const analyser = state.audioContext.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            const data = new Uint8Array(analyser.frequencyBinCount);
            return { analyser, data };
        } catch {
            return null;
        }
    }

    function computeLevel(analyserObj) {
        if (!analyserObj) return 0;
        analyserObj.analyser.getByteTimeDomainData(analyserObj.data);
        let sum = 0;
        for (let i = 0; i < analyserObj.data.length; i++) {
            const v = (analyserObj.data[i] - 128) / 128;
            sum += v * v;
        }
        return Math.sqrt(sum / analyserObj.data.length);
    }

    function startSpeakingLoop() {
        const THRESHOLD = 0.028;
        setInterval(() => {
            if (!state.currentRoomId) return;

            const selfNow =
                !state.muted &&
                !state.deafened &&
                computeLevel(state.localAnalyser) > THRESHOLD;
            if (selfNow !== state.localSpeaking) {
                state.localSpeaking = selfNow;
                const selfCard = document.querySelector(`[data-peer-card="self"]`);
                if (selfCard) selfCard.classList.toggle("speaking", selfNow);
            }

            for (const peer of state.peers.values()) {
                const isSpeaking =
                    !peer.info.muted &&
                    computeLevel(peer.analyser) > THRESHOLD;
                if (isSpeaking !== peer.speaking) {
                    peer.speaking = isSpeaking;
                    const card = document.querySelector(`[data-peer-card="${CSS.escape(peer.id)}"]`);
                    if (card) card.classList.toggle("speaking", isSpeaking);
                }
            }
        }, 120);
    }

    // =========================================================================
    // Renderização UI
    // =========================================================================
    function renderRooms() {
        el.roomsList.innerHTML = "";
        for (const room of state.rooms) {
            const group = document.createElement("div");
            group.className = "room-group";

            const btn = document.createElement("button");
            btn.className = `room-item ${room.id === state.currentRoomId ? "active" : ""}`;
            btn.innerHTML = `
                <div class="room-item-left">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
                    </svg>
                    <span>${escapeHtml(room.name)}</span>
                </div>
                ${room.participants && room.participants.length > 0
                    ? `<span class="room-count">${room.participants.length}</span>`
                    : ""}
            `;
            btn.addEventListener("click", () => joinRoom(room.id));
            group.appendChild(btn);

            if (room.participants && room.participants.length > 0) {
                const membersWrap = document.createElement("div");
                membersWrap.className = "room-members-mini";
                for (const p of room.participants) {
                    const row = document.createElement("div");
                    row.className = "room-member-row";
                    row.innerHTML = `
                        <div class="room-member-left">
                            <span class="mini-avatar" style="background:${escapeHtml(p.avatarColor || "#5865F2")}">${escapeHtml(initials(p.name))}</span>
                            <span class="mini-name">${escapeHtml(p.name)}</span>
                        </div>
                        ${p.screenSharing ? `<span class="live-pill">TELA</span>` : ""}
                    `;
                    membersWrap.appendChild(row);
                }
                group.appendChild(membersWrap);
            }

            el.roomsList.appendChild(group);
        }
    }

    function updateSelfDock() {
        const displayName = state.nickname || "Convidado";
        el.selfName.textContent = displayName;
        el.selfAvatar.textContent = initials(displayName);
        el.selfAvatar.style.background = state.selfColor;
        el.selfMicLabel.textContent = state.currentRoomId
            ? (state.deafened ? "Ensurdecido" : state.muted ? "Mutado" : "Na voz")
            : "Fora de sala";
        updateControlButtons();
    }

    function updateControlButtons() {
        const effectiveMuted = state.muted || state.deafened;
        el.muteBtn.classList.toggle("active-danger", effectiveMuted);
        el.micOnIcon.classList.toggle("hidden", effectiveMuted);
        el.micOffIcon.classList.toggle("hidden", !effectiveMuted);

        el.deafenBtn.classList.toggle("active-danger", state.deafened);
        el.deafenOffIcon.classList.toggle("hidden", state.deafened);
        el.deafenOnIcon.classList.toggle("hidden", !state.deafened);

        el.callMuteBtn.classList.toggle("active-danger", effectiveMuted);
        el.callMuteBtn.querySelector("span").textContent = effectiveMuted ? "Desmutar" : "Microfone";

        el.callScreenBtn.classList.toggle("active-green", state.screenSharing);
        el.quickScreenBtn.classList.toggle("active-green", state.screenSharing);
        el.callScreenLabel.textContent = state.screenSharing ? "Parar Tela" : "Compartilhar Tela";
    }

    function updateRoomUiState() {
        const inRoom = Boolean(state.currentRoomId);
        el.emptyState.classList.toggle("hidden", inRoom);
        el.roomStage.classList.toggle("hidden", !inRoom);
        el.voiceStatusBar.classList.toggle("hidden", !inRoom);
        el.toggleChatBtn.classList.toggle("hidden", !inRoom);
        el.participantCount.classList.toggle("hidden", !inRoom);

        if (inRoom) {
            el.activeRoomTitle.textContent = state.currentRoomName;
            el.voiceStatusRoom.textContent = state.currentRoomName;
            setChatOpen(state.chatOpen);
        } else {
            el.activeRoomTitle.textContent = "Selecione uma sala de voz";
            el.chatPanel.classList.add("hidden");
            state.unreadCount = 0;
            updateUnreadBadge();
        }
    }

    function renderParticipants() {
        if (!state.currentRoomId) return;
        const total = 1 + state.peers.size;
        el.participantCount.textContent = `${total} ${total === 1 ? "pessoa" : "pessoas"}`;

        el.participantsGrid.innerHTML = "";

        // Card próprio
        const selfCard = document.createElement("div");
        selfCard.className = `participant-card ${state.localSpeaking ? "speaking" : ""}`;
        selfCard.dataset.peerCard = "self";
        const selfBadges = [`<span class="p-badge self">Você</span>`];
        if (state.muted || state.deafened) selfBadges.push(`<span class="p-badge muted">Mutado</span>`);
        if (state.deafened) selfBadges.push(`<span class="p-badge muted">Sem áudio</span>`);
        if (state.screenSharing) selfBadges.push(`<span class="p-badge live">Compartilhando tela</span>`);

        selfCard.innerHTML = `
            <div class="participant-avatar" style="background:${escapeHtml(state.selfColor)}">${escapeHtml(initials(state.nickname))}</div>
            <div class="participant-name">${escapeHtml(state.nickname)}</div>
            <div class="participant-badges">${selfBadges.join("")}</div>
        `;
        el.participantsGrid.appendChild(selfCard);

        // Cards remotos
        for (const peer of state.peers.values()) {
            const p = peer.info;
            const card = document.createElement("div");
            card.className = `participant-card ${peer.speaking ? "speaking" : ""}`;
            card.dataset.peerCard = peer.id;

            const badges = [];
            if (p.muted) badges.push(`<span class="p-badge muted">Mutado</span>`);
            if (p.deafened) badges.push(`<span class="p-badge muted">Sem áudio</span>`);
            if (p.screenSharing || peer.screenStream) badges.push(`<span class="p-badge live">Ao vivo</span>`);

            card.innerHTML = `
                <div class="participant-avatar" style="background:${escapeHtml(p.avatarColor || "#5865F2")}">${escapeHtml(initials(p.name))}</div>
                <div class="participant-name">${escapeHtml(p.name)}</div>
                <div class="participant-badges">${badges.join("")}</div>
                <div class="volume-control">
                    <span>Vol</span>
                    <input type="range" min="0" max="100" value="${Math.round(peer.volume * 100)}">
                </div>
            `;

            const slider = card.querySelector('input[type="range"]');
            slider.addEventListener("input", () => {
                peer.volume = Number(slider.value) / 100;
                if (peer.micAudioEl) {
                    peer.micAudioEl.volume = peer.volume;
                }
            });

            el.participantsGrid.appendChild(card);
        }
    }

    function updateScreenStage() {
        const available = [];
        if (state.screenSharing && state.localScreenStream) {
            available.push({
                id: "self",
                label: `${state.nickname} (Sua tela)`,
                stream: state.localScreenStream,
                isSelf: true
            });
        }
        for (const peer of state.peers.values()) {
            if (peer.screenStream && peer.screenStream.getVideoTracks().length > 0) {
                available.push({
                    id: peer.id,
                    label: `Tela de ${peer.info.name}`,
                    stream: peer.screenStream,
                    isSelf: false
                });
            }
        }

        if (available.length === 0) {
            el.screenStage.classList.add("hidden");
            el.screenVideo.srcObject = null;
            state.activeScreenPeerId = null;
            return;
        }

        el.screenStage.classList.remove("hidden");

        let selected = available.find((item) => item.id === state.activeScreenPeerId);
        if (!selected) {
            selected = available[0];
            state.activeScreenPeerId = selected.id;
        }

        // Renderiza abas caso haja 1 ou mais telas compartilhadas
        el.screenTabs.innerHTML = "";
        for (const item of available) {
            const tab = document.createElement("button");
            tab.className = `screen-tab ${item.id === selected.id ? "active" : ""}`;
            tab.innerHTML = `<span class="live-pill">LIVE</span> ${escapeHtml(item.label)}`;
            tab.addEventListener("click", () => {
                state.activeScreenPeerId = item.id;
                updateScreenStage();
            });
            el.screenTabs.appendChild(tab);
        }

        if (el.screenVideo.srcObject !== selected.stream) {
            el.screenVideo.srcObject = selected.stream;
            el.screenVideo.play().catch(() => {});
        }
        // Sempre muta a própria prévia para evitar eco
        el.screenVideo.muted = selected.isSelf || state.deafened || state.screenAudioMuted;
        el.screenLabel.textContent = selected.label;
        el.screenMuteBtn.classList.toggle("hidden", selected.isSelf);
        el.screenMuteBtn.textContent = state.screenAudioMuted ? "Som da tela: OFF" : "Som da tela: ON";
    }

    // =========================================================================
    // Chat de Texto
    // =========================================================================
    function setChatOpen(open) {
        state.chatOpen = open;
        if (!state.currentRoomId) {
            el.chatPanel.classList.add("hidden");
            return;
        }
        el.chatPanel.classList.toggle("hidden", !open);
        if (open) {
            state.unreadCount = 0;
            updateUnreadBadge();
            el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
        }
    }

    function updateUnreadBadge() {
        el.chatUnreadBadge.textContent = String(state.unreadCount);
        el.chatUnreadBadge.classList.toggle("hidden", state.unreadCount === 0);
    }

    function renderChatHistory(messages) {
        el.chatMessages.innerHTML = "";
        if (!messages || messages.length === 0) {
            el.chatMessages.innerHTML = `<div class="chat-empty">Nenhuma mensagem ainda nesta sala.</div>`;
            return;
        }
        for (const msg of messages) {
            appendChatMessage(msg);
        }
    }

    function appendChatMessage(msg) {
        const empty = el.chatMessages.querySelector(".chat-empty");
        if (empty) empty.remove();

        const row = document.createElement("div");
        row.className = "chat-msg";
        const time = new Date(msg.timestamp || Date.now()).toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit"
        });

        row.innerHTML = `
            <span class="mini-avatar" style="background:${escapeHtml(msg.avatarColor || "#5865F2")}">${escapeHtml(initials(msg.senderName))}</span>
            <div class="chat-msg-body">
                <div class="chat-msg-head">
                    <span class="chat-author" style="color:${escapeHtml(msg.avatarColor || "#f2f3f5")}">${escapeHtml(msg.senderName)}</span>
                    <span class="chat-time">${time}</span>
                </div>
                <div class="chat-text">${escapeHtml(msg.text)}</div>
            </div>
        `;
        el.chatMessages.appendChild(row);
        el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    }

    // =========================================================================
    // Helpers
    // =========================================================================
    function showToast(text, type = "info") {
        const toast = document.createElement("div");
        toast.className = `toast ${type}`;
        toast.textContent = text;
        el.toastContainer.appendChild(toast);
        setTimeout(() => toast.remove(), 3600);
    }

    function initials(name) {
        if (!name) return "?";
        const parts = name.trim().split(/\s+/);
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function escapeHtml(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    init();
})();
