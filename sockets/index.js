const { verifySocketToken } = require("../middleware/auth");
const Room = require("../models/Room");
const Message = require("../models/Message");
const { encrypt } = require("../config/encryption");

// In-memory presence map: roomId -> Map(socketId -> participant info)
// (For multi-instance scaling you'd back this with Redis + the socket.io-redis adapter.)
const rooms = new Map();

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, new Map());
  return rooms.get(roomId);
}

function publicParticipants(roomId) {
  const room = getRoom(roomId);
  return Array.from(room.values()).map((p) => ({
    socketId: p.socketId,
    userId: p.userId,
    name: p.name,
    avatarColor: p.avatarColor,
    muted: p.muted,
    videoOff: p.videoOff,
    handRaised: p.handRaised,
    isHost: p.isHost,
  }));
}

function registerSocketHandlers(io) {
  // Auth middleware for the socket handshake — every connection must carry a valid JWT.
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    const decoded = token ? verifySocketToken(token) : null;

    if (!decoded) {
      return next(new Error("Authentication error: invalid or missing token"));
    }
    socket.user = decoded;
    next();
  });

  io.on("connection", (socket) => {
    console.log(`🔌  Socket connected: ${socket.id} (${socket.user.name})`);

    let currentRoomId = null;

    // ---------- JOIN ROOM ----------
    socket.on("room:join", async ({ roomId, avatarColor }, ack) => {
      try {
        if (!roomId) return ack?.({ success: false, message: "roomId is required" });

        currentRoomId = roomId;
        socket.join(roomId);

        const roomMap = getRoom(roomId);
        const isFirstParticipant = roomMap.size === 0;

        roomMap.set(socket.id, {
          socketId: socket.id,
          userId: socket.user.id,
          name: socket.user.name,
          avatarColor: avatarColor || "#6366f1",
          muted: false,
          videoOff: false,
          handRaised: false,
          isHost: isFirstParticipant,
        });

        // Tell existing participants someone new arrived, and give the newcomer the roster.
        socket.to(roomId).emit("room:peer-joined", { socketId: socket.id, name: socket.user.name });
        io.to(roomId).emit("room:participants", publicParticipants(roomId));

        io.to(roomId).emit("chat:system", {
          text: `${socket.user.name} joined the room`,
          at: Date.now(),
        });

        Room.findOneAndUpdate(
          { roomId },
          { $inc: { activeParticipants: 1 } },
          { upsert: false }
        ).catch(() => {});

        ack?.({ success: true, participants: publicParticipants(roomId), isHost: isFirstParticipant });
      } catch (err) {
        console.error(err);
        ack?.({ success: false, message: "Failed to join room" });
      }
    });

    // ---------- WEBRTC SIGNALING (mesh) ----------
    // A newcomer sends an SDP offer to each existing peer; peers reply with answers;
    // ICE candidates are relayed both ways. The server just forwards — it never
    // touches media, so encryption of the actual audio/video is end-to-end via WebRTC's
    // mandatory DTLS-SRTP.
    socket.on("webrtc:offer", ({ to, offer }) => {
      io.to(to).emit("webrtc:offer", { from: socket.id, offer, name: socket.user.name });
    });

    socket.on("webrtc:answer", ({ to, answer }) => {
      io.to(to).emit("webrtc:answer", { from: socket.id, answer });
    });

    socket.on("webrtc:ice-candidate", ({ to, candidate }) => {
      io.to(to).emit("webrtc:ice-candidate", { from: socket.id, candidate });
    });

    // ---------- MEDIA STATE (mute / camera / screen share) ----------
    socket.on("media:state", ({ muted, videoOff }) => {
      if (!currentRoomId) return;
      const roomMap = getRoom(currentRoomId);
      const p = roomMap.get(socket.id);
      if (!p) return;
      if (typeof muted === "boolean") p.muted = muted;
      if (typeof videoOff === "boolean") p.videoOff = videoOff;
      io.to(currentRoomId).emit("room:participants", publicParticipants(currentRoomId));
    });

    socket.on("screen:start", () => {
      if (!currentRoomId) return;
      socket.to(currentRoomId).emit("screen:start", { socketId: socket.id, name: socket.user.name });
    });

    socket.on("screen:stop", () => {
      if (!currentRoomId) return;
      socket.to(currentRoomId).emit("screen:stop", { socketId: socket.id });
    });

    // ---------- RAISE HAND ----------
    socket.on("hand:toggle", ({ raised }) => {
      if (!currentRoomId) return;
      const roomMap = getRoom(currentRoomId);
      const p = roomMap.get(socket.id);
      if (!p) return;
      p.handRaised = !!raised;
      io.to(currentRoomId).emit("room:participants", publicParticipants(currentRoomId));
    });

    // ---------- EMOJI REACTIONS (ephemeral, floats on screen) ----------
    socket.on("reaction:send", ({ emoji }) => {
      if (!currentRoomId || !emoji) return;
      io.to(currentRoomId).emit("reaction:receive", {
        emoji: String(emoji).slice(0, 8),
        name: socket.user.name,
        at: Date.now(),
      });
    });

    // ---------- WHITEBOARD (real-time drawing sync) ----------
    socket.on("whiteboard:draw", (stroke) => {
      if (!currentRoomId) return;
      socket.to(currentRoomId).emit("whiteboard:draw", { ...stroke, socketId: socket.id });
    });

    socket.on("whiteboard:clear", () => {
      if (!currentRoomId) return;
      io.to(currentRoomId).emit("whiteboard:clear");
    });

    socket.on("whiteboard:cursor", ({ x, y }) => {
      if (!currentRoomId) return;
      socket.to(currentRoomId).emit("whiteboard:cursor", { x, y, socketId: socket.id, name: socket.user.name });
    });

    // ---------- CHAT (persisted, AES-256-GCM encrypted at rest) ----------
    socket.on("chat:message", async ({ text }, ack) => {
      try {
        if (!currentRoomId || !text || !text.trim()) return ack?.({ success: false });

        const clean = text.slice(0, 2000);
        const ciphertext = encrypt(clean);

        if (!String(socket.user.id).startsWith("guest_")) {
          await Message.create({
            roomId: currentRoomId,
            sender: socket.user.id,
            senderName: socket.user.name,
            ciphertext,
            type: "text",
          });
        }

        const payload = {
          senderName: socket.user.name,
          socketId: socket.id,
          text: clean,
          type: "text",
          createdAt: Date.now(),
        };
        io.to(currentRoomId).emit("chat:message", payload);
        ack?.({ success: true });
      } catch (err) {
        console.error(err);
        ack?.({ success: false });
      }
    });

    // ---------- FILE SHARE NOTIFICATION (actual bytes uploaded via REST /api/upload) ----------
    socket.on("chat:file", async (fileMeta) => {
      if (!currentRoomId || !fileMeta?.url) return;

      try {
        if (!String(socket.user.id).startsWith("guest_")) {
          await Message.create({
            roomId: currentRoomId,
            sender: socket.user.id,
            senderName: socket.user.name,
            ciphertext: encrypt(fileMeta.originalName || "file"),
            type: "file",
            fileMeta,
          });
        }
      } catch (err) {
        console.error(err);
      }

      io.to(currentRoomId).emit("chat:file", {
        senderName: socket.user.name,
        socketId: socket.id,
        fileMeta,
        createdAt: Date.now(),
      });
    });

    // ---------- TYPING INDICATOR ----------
    socket.on("chat:typing", ({ isTyping }) => {
      if (!currentRoomId) return;
      socket.to(currentRoomId).emit("chat:typing", {
        socketId: socket.id,
        name: socket.user.name,
        isTyping: !!isTyping,
      });
    });

    // ---------- CONNECTION QUALITY PING ----------
    socket.on("net:ping", (clientSentAt, ack) => {
      ack?.({ serverAt: Date.now(), clientSentAt });
    });

    // ---------- HOST CONTROLS ----------
    socket.on("host:mute-all", () => {
      if (!currentRoomId) return;
      const roomMap = getRoom(currentRoomId);
      const requester = roomMap.get(socket.id);
      if (!requester?.isHost) return;
      socket.to(currentRoomId).emit("host:force-mute");
    });

    socket.on("host:remove-participant", ({ socketId }) => {
      if (!currentRoomId) return;
      const roomMap = getRoom(currentRoomId);
      const requester = roomMap.get(socket.id);
      if (!requester?.isHost) return;
      io.to(socketId).emit("host:removed");
      io.sockets.sockets.get(socketId)?.leave(currentRoomId);
      roomMap.delete(socketId);
      io.to(currentRoomId).emit("room:participants", publicParticipants(currentRoomId));
    });

    // ---------- DISCONNECT / LEAVE ----------
    function leaveCurrentRoom() {
      if (!currentRoomId) return;
      const roomMap = getRoom(currentRoomId);
      const wasHost = roomMap.get(socket.id)?.isHost;
      roomMap.delete(socket.id);

      // Promote the next participant to host if the host left.
      if (wasHost && roomMap.size > 0) {
        const next = roomMap.values().next().value;
        next.isHost = true;
      }

      socket.to(currentRoomId).emit("room:peer-left", { socketId: socket.id });
      io.to(currentRoomId).emit("room:participants", publicParticipants(currentRoomId));
      io.to(currentRoomId).emit("chat:system", {
        text: `${socket.user.name} left the room`,
        at: Date.now(),
      });

      Room.findOneAndUpdate(
        { roomId: currentRoomId },
        { $inc: { activeParticipants: -1 } }
      ).catch(() => {});

      if (roomMap.size === 0) rooms.delete(currentRoomId);
      currentRoomId = null;
    }

    socket.on("room:leave", () => leaveCurrentRoom());
    socket.on("disconnect", () => {
      console.log(`❌  Socket disconnected: ${socket.id}`);
      leaveCurrentRoom();
    });
  });
}

module.exports = { registerSocketHandlers };
