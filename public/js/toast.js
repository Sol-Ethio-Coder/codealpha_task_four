// Small shared toast utility used across every page.
function showToast(message, type = "info", duration = 3200) {
  const stack = document.getElementById("toastStack");
  if (!stack) return;

  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);

  setTimeout(() => {
    el.style.transition = "opacity .3s, transform .3s";
    el.style.opacity = "0";
    el.style.transform = "translateX(30px)";
    setTimeout(() => el.remove(), 300);
  }, duration);
}
