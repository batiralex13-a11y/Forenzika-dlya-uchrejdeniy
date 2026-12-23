const express = require("express");
const path = require("path");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "25mb" }));
// Отдаём только файлы сайта: server.js, package.json и node_modules наружу не попадают
["app.js", "bio-scan-section.js", "style.css"].forEach((file) => {
  app.get(`/${file}`, (req, res) => res.sendFile(path.join(__dirname, file)));
});

// Не больше 10 запросов к ИИ в минуту с одного адреса, чтобы не израсходовать квоту ключа
app.set("trust proxy", 1);
const scanHits = new Map();
app.use("/api/", (req, res, next) => {
  const now = Date.now();
  const recent = (scanHits.get(req.ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= 10) {
    return res.status(429).json({ error: "Слишком много запросов. Повторите через минуту." });
  }
  recent.push(now);
  scanHits.set(req.ip, recent);
  next();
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

    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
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

    const contents = [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          {
            text: `${prompt}\nПараметры: тип=${scanType || "face"}, файл=${sourceName || "unknown"}, sha256=${sha256 || "n/a"}`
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
    const detail =
      err?.message ||
      err?.error?.message ||
      (typeof err === "string" ? err : "Неизвестная ошибка Gemini API");
    res.status(500).json({ error: `Ошибка Gemini API: ${detail}` });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
