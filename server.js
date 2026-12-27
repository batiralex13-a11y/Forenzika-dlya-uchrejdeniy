const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 3000;

app.disable("x-powered-by");

// Базовые защитные заголовки: запрет встраивания сайта в чужие страницы и угадывания типа файлов
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000"
  });
  next();
});
// Отдаём только файлы сайта: server.js, package.json и node_modules наружу не попадают
["app.js", "bio-scan-section.js", "scene3d.js", "style.css", "admin.js", "logo.webp"].forEach((file) => {
  app.get(`/${file}`, (req, res) => res.sendFile(path.join(__dirname, file)));
});

// Библиотеку three.js отдаём со своего сервера, без сторонних CDN
["three.module.js", "three.core.js"].forEach((file) => {
  app.get(`/vendor/${file}`, (req, res) => res.sendFile(path.join(__dirname, "node_modules", "three", "build", file)));
});

// Не больше 10 запросов к ИИ в минуту с одного адреса, чтобы не израсходовать квоту ключа
app.set("trust proxy", 1);
// Плюс общий предел на всех, если кто-то будет менять адреса
const scanHits = new Map();
let totalHits = [];
app.use("/api/", (req, res, next) => {
  const now = Date.now();
  totalHits = totalHits.filter((t) => now - t < 60000);
  for (const [ip, times] of scanHits) {
    if (now - times[times.length - 1] >= 60000) scanHits.delete(ip);
  }
  const recent = (scanHits.get(req.ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= 10 || totalHits.length >= 60) {
    return res.status(429).json({ error: "Слишком много запросов. Повторите через минуту." });
  }
  recent.push(now);
  scanHits.set(req.ip, recent);
  totalHits.push(now);
  next();
});

// Тело запроса читаем только после проверки лимита; клиент присылает сжатое фото до 800 px
app.use("/api/", express.json({ limit: "3mb" }));

// ---------- Сброс забытого пароля по коду администратора ----------
// Пароли учеников сервер не получает и не хранит. ADMIN_PASSWORD задаётся в Render → Environment.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const RESET_TTL_MS = 30 * 60 * 1000;
// Короткий пароль администратора отключает сброс: его можно было бы подобрать
const resetKey = ADMIN_PASSWORD.length >= 14
  ? crypto.scryptSync(ADMIN_PASSWORD, "cyberforensics-reset-v1", 32)
  : null;

const sha = (text) => crypto.createHash("sha256").update(String(text)).digest();
const sameText = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const signReset = (login, expires) =>
  crypto.createHmac("sha256", resetKey).update(JSON.stringify([login, expires])).digest("hex").slice(0, 16);
const cleanLogin = (value) => (typeof value === "string" ? value.trim().slice(0, 64) : "");

const adminFails = new Map();
app.post("/api/admin/reset-code", (req, res) => {
  if (!resetKey) {
    return res.status(503).json({ error: "Сброс не настроен: задайте ADMIN_PASSWORD (не короче 14 символов)." });
  }
  const now = Date.now();
  const fails = (adminFails.get(req.ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (fails.length >= 5) {
    return res.status(429).json({ error: "Слишком много неверных попыток. Подождите 15 минут." });
  }
  const { adminPassword, login } = req.body || {};
  if (typeof adminPassword !== "string" || !sameText(adminPassword, ADMIN_PASSWORD)) {
    fails.push(now);
    adminFails.set(req.ip, fails);
    return res.status(403).json({ error: "Неверный пароль администратора." });
  }
  const name = cleanLogin(login);
  if (!name) return res.status(400).json({ error: "Укажите логин ученика." });
  const expires = now + RESET_TTL_MS;
  res.json({ code: `${expires.toString(36)}-${signReset(name, expires)}` });
});

app.post("/api/reset-verify", (req, res) => {
  const { login, code } = req.body || {};
  const match = /^([0-9a-z]{6,12})-([0-9a-f]{16})$/.exec(String(code || "").trim().toLowerCase());
  const expires = match ? parseInt(match[1], 36) : 0;
  if (!resetKey || !match || expires < Date.now() || !sameText(match[2], signReset(cleanLogin(login), expires))) {
    return res.status(400).json({ error: "Код неверный или просрочен." });
  }
  res.json({ ok: true, expires });
});

app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "admin.html"));
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableError(err) {
  const status = err?.status || err?.error?.code;
  const msg = String(err?.message || err?.error?.message || "").toLowerCase();
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    msg.includes("high demand") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("quota") ||
    msg.includes("resource_exhausted")
  );
}

async function generateWithRetryAndFallback(ai, contents) {
  const models = ["gemini-3.5-flash-lite"];
  let lastErr = null;

  for (const model of models) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await ai.models.generateContent({ model, contents });
        return { response, usedModel: model };
      } catch (err) {
        lastErr = err;
        console.warn(`[Gemini] Модель ${model}, попытка ${attempt}/3 упала:`, err?.status || err?.message || err);
        if (!isRetryableError(err)) {
          throw err;
        }
        if (attempt < 3) {
          await sleep(1200 * attempt);
        }
      }
    }
  }

  throw lastErr;
}

app.post("/api/forensic-image-scan", async (req, res) => {
  try {
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return res.status(500).json({
        error: "Не задан GEMINI_API_KEY в переменных окружения."
      });
    }

    const ai = new GoogleGenAI({ apiKey });
    const { dataUrl, scanType, sourceName, sha256 } = req.body || {};

    if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
      return res.status(400).json({ error: "Не передано изображение в формате dataUrl." });
    }

    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) {
      return res.status(400).json({ error: "Некорректный формат Base64." });
    }

    const mimeType = match[1];
    const base64Data = match[2];

    const prompt = [
      "Ты — ассистент модуля кибер-криминалистического осмотра изображений.",
      "Опиши то, что реально видно на кадре, нейтрально и по пунктам на русском языке:",
      "1. Обстановка и сцена: помещение, улица, стол, фон, освещение.",
      "2. Люди (если есть): примерный возрастной диапазон, телосложение/осанка, одежда, поза и действия.",
      "3. Предметы: документы, техника, бумаги, гаджеты, контейнеры, прочие детали на столе или рядом.",
      "4. Качество кадра и детали: резкость, размытие, засветы, перекрытия.",
      "Не выдумывай то, чего не видно; если деталь неразличима, прямо напиши об этом."
    ].join("\n");

    const safeType = scanType === "fingerprint" ? "fingerprint" : "face";
    const safeName = String(sourceName || "unknown").replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 80);
    const safeHash = /^[a-f0-9]{64}$/.test(sha256) ? sha256 : "n/a";

    const contents = [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          {
            text: `${prompt}\nПараметры: тип=${safeType}, файл=${safeName}, sha256=${safeHash}`
          }
        ]
      }
    ];

    const { response, usedModel } = await generateWithRetryAndFallback(ai, contents);

    const description =
      response?.text ||
      response?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join("\n") ||
      "Описание не сформировано.";

    res.json({ description, model: usedModel });
  } catch (err) {
    console.error("Forensic AI scan error:", err);
    // Подробности ошибки остаются только в логах сервера
    res.status(500).json({ error: "Сервис ИИ временно недоступен. Повторите позже." });
  }
});

// Ошибки разбора запроса не должны раскрывать пути и стек сервера
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 413 ? "Файл слишком большой." : "Некорректный запрос." });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
