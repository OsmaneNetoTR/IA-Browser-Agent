/**
 * Service Worker - gerencia autenticacao, token, network monitoring e proxy de API.
 */

const LOGIN_URL = "https://aiplatform.thomsonreuters.com/ai-platform/ai-experiences";

// --- Token helpers ---

function saveToken(token) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    const exp = payload.exp || 0;
    chrome.storage.local.set({ token: token, tokenExp: exp });
    console.log("[IA Browser] Token salvo, expira:", new Date(exp * 1000).toISOString());
  } catch (e) {
    chrome.storage.local.set({ token: token, tokenExp: 0 });
  }
}

async function getStoredToken() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["token", "tokenExp"], (data) => {
      if (data.token && data.tokenExp && Date.now() / 1000 < data.tokenExp - 300) {
        resolve(data.token);
      } else {
        resolve(null);
      }
    });
  });
}

async function refreshFromExistingTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ url: "https://aiplatform.thomsonreuters.com/*" }, async (tabs) => {
      if (!tabs || tabs.length === 0) { resolve(null); return; }
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tabs[0].id },
          files: ["token-extractor.js"]
        });
        setTimeout(() => getStoredToken().then(resolve), 1500);
      } catch (e) {
        resolve(null);
      }
    });
  });
}

// --- Network monitoring (por tab) ---

const networkLogsByTab = {};
const MAX_NETWORK_LOGS = 500;

function getTabLogs(tabId) {
  if (!networkLogsByTab[tabId]) networkLogsByTab[tabId] = [];
  return networkLogsByTab[tabId];
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!details.tabId || details.tabId < 0) return;
    const logs = getTabLogs(details.tabId);
    if (logs.length >= MAX_NETWORK_LOGS) logs.shift();
    logs.push({
      requestId: details.requestId,
      type: details.type,
      method: details.method || "GET",
      url: details.url,
      time: new Date(details.timeStamp).toISOString().substring(11, 23),
      initiator: details.initiator || "",
      status: null,
      contentType: null,
      size: null
    });
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!details.tabId || details.tabId < 0) return;
    const logs = getTabLogs(details.tabId);
    const entry = logs.find(l => l.requestId === details.requestId);
    if (entry && details.requestHeaders) {
      entry.requestHeaders = details.requestHeaders;
    }
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"]
);

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (!details.tabId || details.tabId < 0) return;
    const logs = getTabLogs(details.tabId);
    const entry = logs.find(l => l.requestId === details.requestId);
    if (entry) {
      entry.status = details.statusCode;
      if (details.responseHeaders) {
        entry.responseHeaders = details.responseHeaders;
        const ct = details.responseHeaders.find(h => h.name.toLowerCase() === "content-type");
        if (ct) entry.contentType = ct.value.split(";")[0].trim();
        const cl = details.responseHeaders.find(h => h.name.toLowerCase() === "content-length");
        if (cl) entry.size = parseInt(cl.value);
      }
    }
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders", "extraHeaders"]
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    if (!details.tabId || details.tabId < 0) return;
    const logs = getTabLogs(details.tabId);
    const entry = logs.find(l => l.requestId === details.requestId);
    if (entry) {
      entry.status = 0;
      entry.error = details.error;
    } else {
      if (logs.length >= MAX_NETWORK_LOGS) logs.shift();
      logs.push({
        requestId: details.requestId,
        type: details.type,
        method: details.method || "GET",
        url: details.url,
        time: new Date(details.timeStamp).toISOString().substring(11, 23),
        status: 0,
        error: details.error
      });
    }
  },
  { urls: ["<all_urls>"] }
);

chrome.tabs.onRemoved.addListener((tabId) => {
  delete networkLogsByTab[tabId];
});

// --- Listener unico para todas as mensagens ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // Token capturado pelo token-extractor.js
  if (message.type === "TOKEN_CAPTURED" && message.token) {
    saveToken(message.token);
    if (sender.tab && sender.tab.id) {
      chrome.storage.local.get(["loginTabId"], (data) => {
        if (data.loginTabId === sender.tab.id) {
          chrome.tabs.remove(sender.tab.id).catch(() => {});
          chrome.storage.local.remove("loginTabId");
        }
      });
    }
    return;
  }

  if (message.type === "GET_TOKEN") {
    getStoredToken().then((t) => sendResponse({ token: t }));
    return true;
  }

  if (message.type === "START_LOGIN") {
    chrome.tabs.create({ url: LOGIN_URL }, (tab) => {
      chrome.storage.local.set({ loginTabId: tab.id });
      sendResponse({ status: "login_tab_opened", tabId: tab.id });
    });
    return true;
  }

  if (message.type === "SAVE_CREDENTIALS") {
    chrome.storage.local.set({ username: message.username, password: message.password }, () => {
      sendResponse({ status: "ok" });
    });
    return true;
  }

  if (message.type === "GET_CREDENTIALS") {
    chrome.storage.local.get(["username", "password"], (data) => {
      sendResponse({ username: data.username || "", password: data.password || "" });
    });
    return true;
  }

  if (message.type === "REFRESH_TOKEN") {
    refreshFromExistingTab().then((t) => sendResponse({ token: t }));
    return true;
  }

  // Network logs
  if (message.type === "GET_NETWORK_LOGS") {
    const tabId = message.tabId;
    sendResponse({ logs: tabId ? (networkLogsByTab[tabId] || []) : [] });
    return true;
  }

  if (message.type === "CLEAR_NETWORK_LOGS") {
    if (message.tabId) delete networkLogsByTab[message.tabId];
    sendResponse({ status: "ok" });
    return true;
  }

  // Proxy de API — roteia fetch pelo service worker para evitar CORS
  if (message.type === "API_REQUEST") {
    const { url, method, headers, body } = message;
    const payloadStr = body ? JSON.stringify(body) : undefined;
    const payloadSize = payloadStr ? payloadStr.length : 0;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180000);

    fetch(url, {
      method: method || "POST",
      headers: headers || {},
      body: payloadStr,
      signal: controller.signal
    })
      .then(async (res) => {
        clearTimeout(timeout);
        const status = res.status;

        let data = null;
        let errorDetail = null;
        try {
          const text = await res.text();
          data = JSON.parse(text);
        } catch (e) {
          errorDetail = "Resposta nao-JSON do servidor";
        }

        if (!res.ok) {
          let errorMsg = "HTTP " + status;
          if (status === 401) errorMsg = "TOKEN_EXPIRED";
          else if (status === 403) errorMsg = "FORBIDDEN";
          else if (status === 413) errorMsg = "PAYLOAD_TOO_LARGE";
          else if (status === 429) errorMsg = "RATE_LIMITED";
          else if (status === 500) errorMsg = "SERVER_ERROR";
          else if (status === 502 || status === 503 || status === 504) errorMsg = "SERVICE_UNAVAILABLE";

          if (data && data.error) errorMsg += ": " + (data.error.message || data.error);
          else if (data && data.message) errorMsg += ": " + data.message;
          else if (errorDetail) errorMsg += ": " + errorDetail;

          sendResponse({ error: errorMsg, status: status, retryable: status >= 500 || status === 429 });
          return;
        }

        sendResponse({ data: data, status: status, payloadSize: payloadSize });
      })
      .catch((err) => {
        clearTimeout(timeout);
        let errorMsg = err.message;
        let errorCode = "UNKNOWN";

        if (err.name === "AbortError") {
          errorCode = "TIMEOUT";
          errorMsg = "Timeout: API nao respondeu em 3 minutos";
        } else if (err.message.includes("Failed to fetch") || err.message.includes("NetworkError")) {
          errorCode = "NETWORK_ERROR";
          errorMsg = "Erro de rede: verifique VPN/conexao corporativa";
        } else if (err.message.includes("ERR_NAME_NOT_RESOLVED")) {
          errorCode = "DNS_ERROR";
          errorMsg = "DNS: servidor nao encontrado — verifique VPN";
        } else if (err.message.includes("ERR_CONNECTION_REFUSED")) {
          errorCode = "CONNECTION_REFUSED";
          errorMsg = "Conexao recusada pelo servidor";
        } else if (err.message.includes("ERR_CONNECTION_TIMED_OUT")) {
          errorCode = "CONNECTION_TIMEOUT";
          errorMsg = "Timeout de conexao — servidor inacessivel";
        }

        sendResponse({ error: errorMsg, errorCode: errorCode, retryable: errorCode !== "TIMEOUT" });
      });
    return true;
  }

  // Upload de arquivo para S3 via presigned URL (multipart/form-data)
  if (message.type === "S3_UPLOAD") {
    const { presignedUrl, fields, base64Data, fileName, mimeType } = message;

    try {
      // Converte base64 data URL para Blob
      const base64 = base64Data.split(",")[1];
      const binaryStr = atob(base64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: mimeType || "application/octet-stream" });

      // Monta FormData com campos do presigned + arquivo
      const formData = new FormData();
      for (const [key, value] of Object.entries(fields)) {
        formData.append(key, value);
      }
      formData.append("file", blob, fileName);

      fetch(presignedUrl, { method: "POST", body: formData })
        .then((res) => {
          if (res.ok || res.status === 204) {
            sendResponse({ ok: true, status: res.status });
          } else {
            res.text().then((text) => {
              sendResponse({ ok: false, status: res.status, error: "S3 upload falhou: HTTP " + res.status });
            });
          }
        })
        .catch((err) => {
          sendResponse({ ok: false, error: "S3 upload erro: " + err.message });
        });
    } catch (err) {
      sendResponse({ ok: false, error: "Erro ao preparar upload: " + err.message });
    }
    return true;
  }
});

// Abre side panel ao clicar no icone
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("[IA Browser] Extensao instalada");
});
