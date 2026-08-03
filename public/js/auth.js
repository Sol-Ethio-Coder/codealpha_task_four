(function () {
  const tabs = document.querySelectorAll(".auth-tab");
  const forms = document.querySelectorAll(".auth-form");

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.remove("active"));
      forms.forEach((f) => f.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(tab.dataset.tab + "Form").classList.add("active");
    });
  });

  function setError(id, message) {
    const el = document.getElementById(id);
    el.textContent = message;
    el.style.display = message ? "block" : "none";
  }

  async function postJSON(url, body) {
    const res = await fetch(API_BASE + url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.message || "Request failed");
    return data;
  }

  function saveSession(data) {
    localStorage.setItem("signal_token", data.token);
    localStorage.setItem("signal_user", JSON.stringify(data.user));
  }

  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setError("loginError", "");
    const fd = new FormData(e.target);
    try {
      const data = await postJSON("/api/auth/login", {
        email: fd.get("email"),
        password: fd.get("password"),
      });
      saveSession(data);
      showToast(`Welcome back, ${data.user.name.split(" ")[0]}!`, "success");
      setTimeout(() => (window.location.href = "/dashboard.html"), 500);
    } catch (err) {
      setError("loginError", err.message);
    }
  });

  document.getElementById("registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setError("registerError", "");
    const fd = new FormData(e.target);
    try {
      const data = await postJSON("/api/auth/register", {
        name: fd.get("name"),
        email: fd.get("email"),
        password: fd.get("password"),
      });
      saveSession(data);
      showToast(`Account created — welcome, ${data.user.name.split(" ")[0]}!`, "success");
      setTimeout(() => (window.location.href = "/dashboard.html"), 500);
    } catch (err) {
      setError("registerError", err.message);
    }
  });

  document.getElementById("guestForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setError("guestError", "");
    const fd = new FormData(e.target);
    try {
      const data = await postJSON("/api/auth/guest", { name: fd.get("name") });
      saveSession(data);
      showToast(`You're in, ${data.user.name.split(" ")[0]}!`, "success");
      setTimeout(() => (window.location.href = "/dashboard.html"), 500);
    } catch (err) {
      setError("guestError", err.message);
    }
  });

  // If already logged in, skip straight to dashboard.
  if (localStorage.getItem("signal_token") && window.location.pathname === "/") {
    // Soft redirect only — don't force it in case token expired server-side.
  }
})();
