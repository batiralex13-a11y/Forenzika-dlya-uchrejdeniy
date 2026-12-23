(function initStandaloneBioScanSection() {
  function formatAiDescriptionText(rawText) {
    return String(rawText || "").replace(/\*\*/g, "").trim();
  }

  function ensureBioScanContainer() {
    let host = document.getElementById("bio-scan-section");
    if (!host) {
      host = document.createElement("div");
      host.id = "bio-scan-section";
      host.style.marginTop = "16px";
      host.style.marginBottom = "16px";
    }

    const appRoot = document.getElementById("app-root");
    if (appRoot && appRoot.children.length > 1) {
      const anchor = appRoot.children[1];
      if (host.parentNode !== appRoot || host.previousElementSibling !== anchor) {
        appRoot.insertBefore(host, anchor.nextSibling);
      }
    } else if (appRoot && host.parentNode !== appRoot) {
      appRoot.appendChild(host);
    } else if (!appRoot) {
      const tabContent = document.getElementById("tab-content");
      if (tabContent && tabContent.parentNode && host.parentNode !== tabContent.parentNode) {
        tabContent.parentNode.insertBefore(host, tabContent.nextSibling);
      } else if (!host.parentNode) {
        document.body.appendChild(host);
      }
    }

    return host;
  }

  window.renderBioScanSection = function renderBioScanSection() {
    if (typeof state === "undefined") return;
    const host = ensureBioScanContainer();

    // Показываем отдельный раздел сканера только во вкладке "Лаборатория и расследование ПК"
    if (state.tab !== "lab" || !getCurrentProfile()) {
      host.innerHTML = "";
      return;
    }

    const rep = state.bioForensicReport;
    const cleanAiDesc = formatAiDescriptionText(state.bioAiDescription);
    const safeEscape = typeof escapeHtml === "function"
      ? escapeHtml
      : (str) => String(str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

    host.innerHTML = `
      <section class="card" id="standalone-bio-scan">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <div>
            <span class="status-tag tag-done">DFIR • ОТДЕЛЬНЫЙ РАЗДЕЛ ФИКСАЦИИ И AI-АНАЛИЗА</span>
            <h3 style="margin:6px 0 4px;">Криминалистический скан фото и отпечатка пальца</h3>
            <div class="muted">Проверяет сигнатуру заголовка (magic bytes), контраст и LSB-энтропию пикселей, фиксирует SHA-256 и описывает сцену через ИИ</div>
          </div>
        </div>

        <div class="bio-scan-grid">
          <div class="panel">
            <label class="muted" for="bio-scan-type" style="display:block; margin-bottom:6px;">Категория образца</label>
            <select id="bio-scan-type" style="width:100%; margin-bottom:12px;" onchange="updateBioScanConfig()">
              <option value="face" ${state.bioScanType === "face" ? "selected" : ""}>Портретный / фото-образец</option>
              <option value="fingerprint" ${state.bioScanType === "fingerprint" ? "selected" : ""}>Папиллярный узор / отпечаток (WSQ)</option>
            </select>

            <label class="muted" for="bio-scan-upload" style="display:block; margin-bottom:6px;">Загрузить файл изображения</label>
            <input
              id="bio-scan-upload"
              type="file"
              accept="image/*"
              style="width:100%; margin-bottom:10px;"
              onchange="handleBioPhotoUpload(this)"
            />
            ${state.bioUploadedImage ? `
              <div style="margin-bottom:12px;">
                <button type="button" onclick="clearUploadedBioPhoto()">Сбросить на тестовый шаблон</button>
              </div>
            ` : ""}

            <label class="muted" for="bio-scan-file" style="display:block; margin-bottom:6px;">Имя файла / источник</label>
            <input
              id="bio-scan-file"
              type="text"
              class="mono"
              value="${safeEscape(state.bioScanSourceName)}"
              style="width:100%; margin-bottom:12px;"
              oninput="state.bioScanSourceName = this.value"
            />

            <label class="muted" for="bio-scan-q" style="display:block; margin-bottom:6px;">
              Порог подавления шума превью: <strong id="bio-scan-q-val">${state.bioScanQuality}%</strong>
            </label>
            <input
              id="bio-scan-q"
              type="range"
              min="25"
              max="100"
              value="${state.bioScanQuality}"
              style="width:100%; margin-bottom:12px;"
              oninput="state.bioScanQuality = Number(this.value); document.getElementById('bio-scan-q-val').textContent = this.value + '%'; if (typeof drawBioScanPreview === 'function') drawBioScanPreview();"
            />

            <button type="button" class="primary" style="width:100%;" onclick="runBiometricScan()">
              Провести криминалистический скан и SHA-256
            </button>
            ${rep ? `<button type="button" style="width:100%; margin-top:8px;" onclick="downloadBioReport()">Скачать отчёт (.txt)</button>` : ""}
            <p class="muted" style="font-size:0.8rem; margin:10px 0 0;">Загруженное фото отправляется в Google Gemini. Не загружайте снимки людей без их согласия, документы и чужие отпечатки. Описание ИИ может ошибаться.</p>
          </div>

          <div class="panel">
            <div class="bio-canvas-wrap">
              <canvas id="bio-scan-canvas" width="340" height="210"></canvas>
            </div>
            <div class="feedback-box mono" style="margin-top:10px; word-break:break-all;">
              <div><strong>Источник:</strong> ${safeEscape(state.bioScanSourceName || "не указан")}</div>
              <div><strong>SHA-256:</strong> ${safeEscape(state.bioScanHash || "ожидает запуска скана")}</div>
              ${rep ? `
                <div style="margin-top:8px; padding-top:8px; border-top:1px solid rgba(148,163,184,0.25);">
                  <div><strong>Вещдок:</strong> ${safeEscape(rep.evidenceId)} • ${safeEscape(rep.timestamp)}</div>
                  <div><strong>Сигнатура:</strong> ${safeEscape(rep.sigText)}${rep.mismatch ? " [РАСХОЖДЕНИЕ С РАСШИРЕНИЕМ]" : ""}</div>
                  <div><strong>Размер:</strong> ${safeEscape(rep.dimsText)} • <strong>Яркость:</strong> ${rep.avgLum}% • <strong>Контраст:</strong> ${rep.contrastPct}%</div>
                  <div><strong>LSB-энтропия:</strong> ${rep.lsbEntropy} бит/пиксель</div>
                  <div style="margin-top:4px; color:${rep.mismatch ? "#fca5a5" : "#6ee7b7"};">
                    <strong>Наблюдения:</strong> ${safeEscape(rep.anomaliesText)}
                  </div>
                </div>
              ` : (state.bioScanMessage ? `<div style="margin-top:6px; color:#6ee7b7;">${safeEscape(state.bioScanMessage)}</div>` : "")}
              ${state.bioAiLoading ? `
                <div style="margin-top:10px; padding-top:8px; border-top:1px solid rgba(148,163,184,0.25); color:#7dd3fc;">
                  <strong>AI-осмотр кадра:</strong> анализ изображения через Gemini...
                </div>
              ` : (cleanAiDesc ? `
                <div style="margin-top:10px; padding-top:8px; border-top:1px solid rgba(148,163,184,0.25); white-space:pre-line; color:#e2e8f0;">
                  <strong style="color:#6ee7b7;">AI-описание сцены и объектов:</strong>\n${safeEscape(cleanAiDesc)}
                </div>
              ` : "")}
            </div>
          </div>
        </div>
      </section>
    `;

    if (typeof drawBioScanPreview === "function") {
      drawBioScanPreview();
    }
  };

  if (typeof renderAll === "function") {
    const originalRenderAll = renderAll;
    window.renderAll = function patchedRenderAll() {
      originalRenderAll();
      window.renderBioScanSection();
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => window.renderBioScanSection(), { once: true });
  } else {
    window.renderBioScanSection();
  }
})();