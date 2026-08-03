(function () {
  // ---------- session / room bootstrap ----------
  const token = localStorage.getItem("signal_token");
  const userRaw = localStorage.getItem("signal_user");
  if (!token || !userRaw) {
    window.location.href = "/";
    return;
  }
  const me = JSON.parse(userRaw);
  const roomId = window.location.pathname.split("/room/")[1];
  document.getElementById("roomIdText").textContent = roomId;

  const ICE_SERVERS = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      // For production behind strict NATs/firewalls, add a TURN server here, e.g.:
      // { urls: "turn:your-turn-server:3478", username: "user", credential: "pass" },
    ],
  };

  const videoGrid = document.getElementById("videoGrid");
  const peers = new Map(); // socketId -> { pc, name, tileEl }
  let localStream = null;
  let screenStream = null;
  let isHost = false;
  let micOn = true;
  let camOn = true;

  // When frontend and backend share an origin, API_BASE is "" and this
  // connects to the same host. When split (Netlify + Render), API_BASE
  // points at the backend and the socket.io client script itself is also
  // loaded from there — see the <script> tag in room.html.
  const socket = io(API_BASE || undefined, { auth: { token } });

  // ---------- helpers ----------
  function initialsOf(name) {
    return (name || "?").split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();
  }
  function colorFor(seed) {
    const colors = ["#6366f1", "#ec4899", "#10b981", "#f59e0b", "#3b82f6", "#a855f7"];
    let hash = 0;
    for (const c of String(seed)) hash = c.charCodeAt(0) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  }

  function makeTile(socketId, name, isLocal) {
    const tile = document.createElement("div");
    tile.className = "video-tile";
    tile.id = `tile-${socketId}`;
    tile.innerHTML = `
      <video autoplay playsinline ${isLocal ? "muted" : ""}></video>
      <div class="avatar-fallback" style="background:${colorFor(name)}">${initialsOf(name)}</div>
      <div class="tile-icons"></div>
      <div class="tile-label">${isLocal ? "You" : escapeHtml(name)}</div>
    `;
    videoGrid.appendChild(tile);
    return tile;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str ?? "";
    return div.innerHTML;
  }

  function setTileStream(tile, stream) {
    const video = tile.querySelector("video");
    video.srcObject = stream;
    const avatar = tile.querySelector(".avatar-fallback");
    const hasVideo = stream.getVideoTracks().some((t) => t.enabled);
    video.style.display = hasVideo ? "block" : "none";
    avatar.style.display = hasVideo ? "none" : "flex";
  }

  // ---------- local media ----------
  async function initLocalMedia() {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch (err) {
      showToast("Couldn't access camera/mic — joining audio/video-off.", "error");
      localStream = new MediaStream();
    }
    const tile = makeTile(socket.id || "local", me.name, true);
    setTileStream(tile, localStream);
  }

  // ---------- WebRTC peer connection lifecycle ----------
  function createPeerConnection(remoteSocketId, remoteName) {
    const pc = new RTCPeerConnection(ICE_SERVERS);

    (localStream?.getTracks() || []).forEach((track) => pc.addTrack(track, localStream));

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        socket.emit("webrtc:ice-candidate", { to: remoteSocketId, candidate: e.candidate });
      }
    };

    pc.ontrack = (e) => {
      let tile = document.getElementById(`tile-${remoteSocketId}`);
      if (!tile) tile = makeTile(remoteSocketId, remoteName, false);
      setTileStream(tile, e.streams[0]);
    };

    pc.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(pc.connectionState)) {
        removePeerTile(remoteSocketId);
      }
    };

    peers.set(remoteSocketId, { pc, name: remoteName });
    return pc;
  }

  function removePeerTile(socketId) {
    document.getElementById(`tile-${socketId}`)?.remove();
    const p = peers.get(socketId);
    if (p) {
      p.pc.close();
      peers.delete(socketId);
    }
  }

  async function callPeer(remoteSocketId, remoteName) {
    const pc = createPeerConnection(remoteSocketId, remoteName);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("webrtc:offer", { to: remoteSocketId, offer });
  }

  socket.on("webrtc:offer", async ({ from, offer, name }) => {
    const pc = createPeerConnection(from, name);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit("webrtc:answer", { to: from, answer });
  });

  socket.on("webrtc:answer", async ({ from, answer }) => {
    const p = peers.get(from);
    if (p) await p.pc.setRemoteDescription(new RTCSessionDescription(answer));
  });

  socket.on("webrtc:ice-candidate", async ({ from, candidate }) => {
    const p = peers.get(from);
    if (p && candidate) {
      try {
        await p.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn("ICE candidate error", err);
      }
    }
  });

  // ---------- join room ----------
  async function joinRoom() {
    await initLocalMedia();

    socket.emit("room:join", { roomId, avatarColor: colorFor(me.name) }, async (res) => {
      if (!res?.success) {
        showToast(res?.message || "Could not join room", "error");
        return;
      }
      isHost = res.isHost;
      document.getElementById("muteAllBtn").style.display = isHost ? "block" : "none";

      // Call every peer that was already in the room when we arrived.
      for (const p of res.participants) {
        if (p.socketId !== socket.id) {
          await callPeer(p.socketId, p.name);
        }
      }
      renderParticipants(res.participants);
    });
  }

  socket.on("room:peer-joined", ({ socketId, name }) => {
    showToast(`${name} joined`, "info", 2000);
    // Existing peers wait for the newcomer's offer — avoids duplicate/glare offers.
  });

  socket.on("room:peer-left", ({ socketId }) => {
    removePeerTile(socketId);
  });

  socket.on("room:participants", (list) => renderParticipants(list));

  socket.on("host:removed", () => {
    showToast("You were removed from the room by the host.", "error", 4000);
    setTimeout(() => (window.location.href = "/dashboard.html"), 1500);
  });

  socket.on("host:force-mute", () => {
    if (micOn) toggleMic();
    showToast("The host muted everyone.", "info");
  });

  socket.on("connect_error", (err) => {
    showToast("Connection error: " + err.message, "error");
  });

  // ---------- participants panel ----------
  function renderParticipants(list) {
    const el = document.getElementById("participantsList");
    el.innerHTML = list
      .map(
        (p) => `
      <div class="participant-row">
        <div class="p-avatar" style="background:${p.avatarColor || colorFor(p.name)}">${initialsOf(p.name)}</div>
        <div class="p-name">${escapeHtml(p.name)} ${p.socketId === socket.id ? "(you)" : ""} ${p.isHost ? "👑" : ""}</div>
        <div class="p-icons">
          ${p.handRaised ? '<span class="hand-badge">✋</span>' : ""}
          ${p.muted ? "🔇" : "🎤"}
          ${p.videoOff ? "📷🚫" : ""}
        </div>
      </div>`
      )
      .join("");

    // Update tile icons + speaking hand badges
    list.forEach((p) => {
      const tile = document.getElementById(`tile-${p.socketId}`);
      if (!tile) return;
      const icons = tile.querySelector(".tile-icons");
      icons.innerHTML = `${p.handRaised ? '<span class="hand-badge">✋</span>' : ""}${p.muted ? "<span>🔇</span>" : ""}`;
      if (p.socketId !== socket.id) {
        const video = tile.querySelector("video");
        const avatar = tile.querySelector(".avatar-fallback");
        if (p.videoOff) {
          video.style.display = "none";
          avatar.style.display = "flex";
        }
      }
    });
  }

  // ---------- controls: mic / cam ----------
  function toggleMic() {
    micOn = !micOn;
    localStream.getAudioTracks().forEach((t) => (t.enabled = micOn));
    document.getElementById("micBtn").textContent = micOn ? "🎤" : "🔇";
    document.getElementById("micBtn").classList.toggle("off", !micOn);
    document.getElementById("micBtn").classList.toggle("active-glow", micOn);
    socket.emit("media:state", { muted: !micOn });
  }
  document.getElementById("micBtn").addEventListener("click", toggleMic);

  function toggleCam() {
    camOn = !camOn;
    localStream.getVideoTracks().forEach((t) => (t.enabled = camOn));
    document.getElementById("camBtn").textContent = camOn ? "📷" : "🚫";
    document.getElementById("camBtn").classList.toggle("off", !camOn);
    document.getElementById("camBtn").classList.toggle("active-glow", camOn);
    const tile = document.getElementById(`tile-${socket.id}`);
    if (tile) {
      tile.querySelector("video").style.display = camOn ? "block" : "none";
      tile.querySelector(".avatar-fallback").style.display = camOn ? "none" : "flex";
    }
    socket.emit("media:state", { videoOff: !camOn });
  }
  document.getElementById("camBtn").addEventListener("click", toggleCam);

  // ---------- screen sharing ----------
  document.getElementById("screenBtn").addEventListener("click", async () => {
    const btn = document.getElementById("screenBtn");
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
      const camTrack = localStream.getVideoTracks()[0];
      for (const { pc } of peers.values()) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
        if (sender && camTrack) sender.replaceTrack(camTrack);
      }
      btn.classList.remove("active-glow");
      socket.emit("screen:stop");
      showToast("Screen sharing stopped", "info");
      return;
    }

    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = screenStream.getVideoTracks()[0];
      for (const { pc } of peers.values()) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
        if (sender) sender.replaceTrack(screenTrack);
      }
      screenTrack.onended = () => document.getElementById("screenBtn").click();
      btn.classList.add("active-glow");
      socket.emit("screen:start");
      showToast("You're sharing your screen", "success");
    } catch (err) {
      // user cancelled the picker — not an error worth surfacing
    }
  });

  socket.on("screen:start", ({ name }) => showToast(`${name} started sharing their screen`, "info"));
  socket.on("screen:stop", () => showToast("Screen sharing ended", "info"));

  // ---------- raise hand ----------
  let handRaised = false;
  document.getElementById("handBtn").addEventListener("click", () => {
    handRaised = !handRaised;
    document.getElementById("handBtn").classList.toggle("active-glow", handRaised);
    socket.emit("hand:toggle", { raised: handRaised });
  });

  // ---------- reactions ----------
  const REACTIONS = ["👍", "❤️", "😂", "🎉", "👏", "😮"];
  document.getElementById("reactionBtn").addEventListener("click", (e) => {
    // simple cycling picker: click cycles suggestion, shift+click sends a random one
    const emoji = REACTIONS[Math.floor(Math.random() * REACTIONS.length)];
    socket.emit("reaction:send", { emoji });
    spawnReaction(emoji, me.name, true);
  });

  socket.on("reaction:receive", ({ emoji, name }) => spawnReaction(emoji, name, false));

  function spawnReaction(emoji, name, mine) {
    const el = document.createElement("div");
    el.className = "reaction-float";
    el.textContent = emoji;
    el.style.left = (mine ? 60 : Math.random() * 80 + 10) + "%";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2700);
  }

  // ---------- host controls ----------
  document.getElementById("muteAllBtn").addEventListener("click", () => {
    socket.emit("host:mute-all");
    showToast("Muted all participants", "success");
  });

  // ---------- leave ----------
  document.getElementById("leaveBtn").addEventListener("click", () => {
    socket.emit("room:leave");
    localStream?.getTracks().forEach((t) => t.stop());
    screenStream?.getTracks().forEach((t) => t.stop());
    peers.forEach((p) => p.pc.close());
    window.location.href = "/dashboard.html";
  });

  window.addEventListener("beforeunload", () => {
    socket.emit("room:leave");
  });

  // ---------- copy invite link ----------
  document.getElementById("copyLinkBtn").addEventListener("click", () => {
    navigator.clipboard.writeText(window.location.href);
    showToast("Invite link copied!", "success");
  });

  // ---------- side panel tabs ----------
  document.querySelectorAll(".side-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".side-tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".side-panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`panel-${tab.dataset.panel}`).classList.add("active");
      if (tab.dataset.panel === "board") resizeWhiteboard();
    });
  });

  // ---------- chat ----------
  const chatList = document.getElementById("chatList");
  const chatInput = document.getElementById("chatInput");

  function appendChatBubble({ senderName, text, mine, system }) {
    const div = document.createElement("div");
    if (system) {
      div.className = "chat-msg system";
      div.textContent = text;
    } else {
      div.className = "chat-msg" + (mine ? " mine" : "");
      div.innerHTML = `<div class="who">${mine ? "You" : escapeHtml(senderName)}</div><div class="bubble">${escapeHtml(text)}</div>`;
    }
    chatList.appendChild(div);
    chatList.scrollTop = chatList.scrollHeight;
  }

  function appendFileCard({ senderName, fileMeta, mine }) {
    const div = document.createElement("div");
    div.className = "chat-msg" + (mine ? " mine" : "");
    const sizeKb = Math.round((fileMeta.size || 0) / 1024);
    const fileUrl = fileMeta.url.startsWith("http") ? fileMeta.url : API_BASE + fileMeta.url;
    div.innerHTML = `
      <div class="who">${mine ? "You" : escapeHtml(senderName)}</div>
      <a class="file-card" href="${fileUrl}" target="_blank" rel="noopener">
        <span>📄</span>
        <div>
          <div style="font-size:0.85rem; font-weight:600;">${escapeHtml(fileMeta.originalName)}</div>
          <div style="font-size:0.72rem; color:var(--text-faint);">${sizeKb} KB</div>
        </div>
      </a>`;
    chatList.appendChild(div);
    chatList.scrollTop = chatList.scrollHeight;
  }

  function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    socket.emit("chat:message", { text }, (res) => {
      if (!res?.success) showToast("Message failed to send", "error");
    });
    appendChatBubble({ senderName: me.name, text, mine: true });
    chatInput.value = "";
    socket.emit("chat:typing", { isTyping: false });
  }
  document.getElementById("sendChatBtn").addEventListener("click", sendChat);
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendChat();
  });

  let typingTimeout;
  chatInput.addEventListener("input", () => {
    socket.emit("chat:typing", { isTyping: true });
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => socket.emit("chat:typing", { isTyping: false }), 1200);
  });

  socket.on("chat:message", (payload) => {
    if (payload.socketId === socket.id) return; // already rendered locally
    appendChatBubble({ senderName: payload.senderName, text: payload.text, mine: false });
  });

  socket.on("chat:file", (payload) => {
    appendFileCard({ senderName: payload.senderName, fileMeta: payload.fileMeta, mine: payload.socketId === socket.id });
  });

  socket.on("chat:system", ({ text }) => appendChatBubble({ system: true, text }));

  const typingUsers = new Map();
  socket.on("chat:typing", ({ socketId, name, isTyping }) => {
    if (isTyping) typingUsers.set(socketId, name);
    else typingUsers.delete(socketId);

    const el = document.getElementById("typingIndicator");
    if (typingUsers.size === 0) {
      el.innerHTML = "";
    } else {
      const names = Array.from(typingUsers.values()).join(", ");
      el.innerHTML = `${escapeHtml(names)} typing <span class="typing-dots"><span></span><span></span><span></span></span>`;
    }
  });

  // ---------- file sharing ----------
  const fileInput = document.getElementById("fileInput");
  document.getElementById("attachBtn").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) return showToast("File is larger than 25MB", "error");

    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch(API_BASE + "/api/upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message);
      socket.emit("chat:file", data.file);
      showToast("File shared", "success");
    } catch (err) {
      showToast(err.message || "Upload failed", "error");
    } finally {
      fileInput.value = "";
    }
  });

  // ---------- whiteboard ----------
  const wb = document.getElementById("whiteboard");
  const wctx = wb.getContext("2d");
  let drawing = false;
  let currentColor = "#111827";
  let lastPoint = null;

  function resizeWhiteboard() {
    const wrap = wb.parentElement;
    const imageData = wb.width ? wctx.getImageData(0, 0, wb.width, wb.height) : null;
    wb.width = wrap.clientWidth;
    wb.height = wrap.clientHeight;
    wctx.lineCap = "round";
    wctx.lineJoin = "round";
    if (imageData) wctx.putImageData(imageData, 0, 0);
  }
  window.addEventListener("resize", resizeWhiteboard);

  function pointerPos(e) {
    const rect = wb.getBoundingClientRect();
    const src = e.touches ? e.touches[0] : e;
    return { x: src.clientX - rect.left, y: src.clientY - rect.top };
  }

  function drawSegment(from, to, color) {
    wctx.strokeStyle = color;
    wctx.lineWidth = 3;
    wctx.beginPath();
    wctx.moveTo(from.x, from.y);
    wctx.lineTo(to.x, to.y);
    wctx.stroke();
  }

  wb.addEventListener("pointerdown", (e) => {
    drawing = true;
    lastPoint = pointerPos(e);
  });
  wb.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const point = pointerPos(e);
    drawSegment(lastPoint, point, currentColor);
    socket.emit("whiteboard:draw", { from: lastPoint, to: point, color: currentColor });
    lastPoint = point;
  });
  window.addEventListener("pointerup", () => (drawing = false));

  socket.on("whiteboard:draw", ({ from, to, color }) => drawSegment(from, to, color));
  socket.on("whiteboard:clear", () => wctx.clearRect(0, 0, wb.width, wb.height));

  document.getElementById("clearBoardBtn").addEventListener("click", () => {
    wctx.clearRect(0, 0, wb.width, wb.height);
    socket.emit("whiteboard:clear");
  });

  document.querySelectorAll(".wb-color").forEach((el) => {
    el.addEventListener("click", () => {
      document.querySelectorAll(".wb-color").forEach((c) => c.classList.remove("selected"));
      el.classList.add("selected");
      currentColor = el.dataset.color;
    });
  });

  // ---------- connection quality ----------
  function pingLoop() {
    const start = Date.now();
    socket.emit("net:ping", start, ({ serverAt, clientSentAt }) => {
      const rtt = Date.now() - clientSentAt;
      const el = document.getElementById("netQuality");
      el.classList.remove("good", "ok", "poor");
      el.classList.add(rtt < 150 ? "good" : rtt < 400 ? "ok" : "poor");
      el.title = `Round-trip: ${rtt}ms`;
    });
  }
  setInterval(pingLoop, 5000);

  // ---------- boot ----------
  joinRoom();
  setTimeout(resizeWhiteboard, 50);
})();
