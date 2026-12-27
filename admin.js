document.getElementById("admin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const out = document.getElementById("admin-result");
  out.textContent = "...";
  try {
    const resp = await fetch("/api/admin/reset-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adminPassword: document.getElementById("admin-pass").value,
        login: document.getElementById("admin-login").value
      })
    });
    const data = await resp.json();
    out.textContent = resp.ok ? `Код: ${data.code}` : data.error;
  } catch {
    out.textContent = "Ошибка сети.";
  }
});
