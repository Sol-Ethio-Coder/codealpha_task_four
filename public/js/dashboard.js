(function () {
  const token = localStorage.getItem("signal_token");
  const userRaw = localStorage.getItem("signal_user");

  if (!token || !userRaw) {
    window.location.href = "/";
    return;
  }
  const user = JSON.parse(userRaw);

  const pill = document.getElementById("userPill");
  const initials = user.name.split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();
  pill.innerHTML = `<span class="av" style="background:${user.avatarColor || "#6366f1"}">${initials}</span> ${user.name}`;

  document.getElementById("logoutBtn").addEventListener("click", () => {
    localStorage.removeItem("signal_token");
    localStorage.removeItem("signal_user");
    window.location.href = "/";
  });

  document.getElementById("isPrivate").addEventListener("change", (e) => {
    document.getElementById("passcodeField").style.display = e.target.checked ? "flex" : "none";
  });

  async function authFetch(url, opts = {}) {
    const res = await fetch(API_BASE + url, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(opts.headers || {}),
      },
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.message || "Request failed");
    return data;
  }

  function pushRecent(roomId, name) {
    const list = JSON.parse(localStorage.getItem("signal_recent") || "[]");
    const filtered = list.filter((r) => r.roomId !== roomId);
    filtered.unshift({ roomId, name, at: Date.now() });
    localStorage.setItem("signal_recent", JSON.stringify(filtered.slice(0, 6)));
  }

  function renderRecent() {
    const list = JSON.parse(localStorage.getItem("signal_recent") || "[]");
    const el = document.getElementById("recentList");
    if (!list.length) {
      el.innerHTML = `<div style="font-size:0.82rem; color:var(--text-faint);">No rooms yet — start one!</div>`;
      return;
    }
    el.innerHTML = list
      .map(
        (r) => `
      <div class="recent-item">
        <div>
          <div style="font-weight:600; font-size:0.88rem;">${r.name}</div>
          <div class="mono" style="font-size:0.72rem; color:var(--text-faint);">${r.roomId}</div>
        </div>
        <button class="btn sm" data-room="${r.roomId}">Rejoin</button>
      </div>`
      )
      .join("");

    el.querySelectorAll("button[data-room]").forEach((btn) => {
      btn.addEventListener("click", () => (window.location.href = `/room/${btn.dataset.room}`));
    });
  }
  renderRecent();

  document.getElementById("createBtn").addEventListener("click", async () => {
    const btn = document.getElementById("createBtn");
    const name = document.getElementById("roomName").value.trim() || "Untitled Room";
    const isPrivate = document.getElementById("isPrivate").checked;
    const passcode = document.getElementById("passcode").value.trim();

    btn.disabled = true;
    btn.textContent = "Creating…";
    try {
      const data = await authFetch("/api/rooms", {
        method: "POST",
        body: JSON.stringify({ name, isPrivate, passcode }),
      });
      pushRecent(data.room.roomId, data.room.name);
      showToast("Room created — jumping in!", "success");
      setTimeout(() => (window.location.href = `/room/${data.room.roomId}`), 400);
    } catch (err) {
      showToast(err.message, "error");
      btn.disabled = false;
      btn.textContent = "Create room";
    }
  });

  document.getElementById("joinBtn").addEventListener("click", async () => {
    const code = document.getElementById("joinCode").value.trim();
    if (!code) return showToast("Enter a room code first", "error");

    const btn = document.getElementById("joinBtn");
    btn.disabled = true;
    btn.textContent = "Checking…";
    try {
      const data = await authFetch(`/api/rooms/${code}`);
      pushRecent(data.room.roomId, data.room.name);
      window.location.href = `/room/${data.room.roomId}`;
    } catch (err) {
      showToast(err.message || "Room not found", "error");
      btn.disabled = false;
      btn.textContent = "Join room";
    }
  });
})();
