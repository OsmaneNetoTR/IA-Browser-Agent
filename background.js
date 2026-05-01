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

// --- MSAL Token helpers (Microsoft Graph API) ---

function saveMsalToken(token) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    const exp = payload.exp || 0;
    chrome.storage.local.set({ msalToken: token, msalTokenExp: exp });
    console.log("[IA Browser] MSAL token salvo, expira:", new Date(exp * 1000).toISOString());
  } catch (e) {
    chrome.storage.local.set({ msalToken: token, msalTokenExp: 0 });
  }
}

async function getStoredMsalToken() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["msalToken", "msalTokenExp"], (data) => {
      if (data.msalToken && data.msalTokenExp && Date.now() / 1000 < data.msalTokenExp - 300) {
        resolve(data.msalToken);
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

  // MSAL token capturado pelo msal-token-extractor.js
  if (message.type === "MSAL_TOKEN_CAPTURED" && message.token) {
    saveMsalToken(message.token);
    if (sender.tab && sender.tab.id) {
      chrome.storage.local.get(["msalLoginTabId"], (data) => {
        if (data.msalLoginTabId === sender.tab.id) {
          chrome.tabs.remove(sender.tab.id).catch(() => {});
          chrome.storage.local.remove("msalLoginTabId");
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

  if (message.type === "START_MSAL_LOGIN") {
    const msalUrl = "https://aideployment-prod.plexus.gcs.int.thomsonreuters.com/207870/msal-auth/";
    chrome.tabs.create({ url: msalUrl }, (tab) => {
      chrome.storage.local.set({ msalLoginTabId: tab.id });
      sendResponse({ status: "msal_login_tab_opened", tabId: tab.id });
    });
    return true;
  }

  if (message.type === "GET_MSAL_TOKEN") {
    getStoredMsalToken().then((t) => sendResponse({ token: t }));
    return true;
  }

  // Azure DevOps: org name capturada automaticamente da URL
  if (message.type === "ADO_ORG_CAPTURED" && message.org) {
    chrome.storage.local.set({ adoOrgName: message.org });
    console.log("[IA Browser] ADO org capturada: " + message.org);
    return;
  }

  // Azure DevOps: PAT capturado da pagina de tokens
  if (message.type === "ADO_PAT_CAPTURED" && message.pat) {
    chrome.storage.local.set({ adoPat: message.pat });
    console.log("[IA Browser] ADO PAT capturado (" + message.pat.length + " chars)");
    // Fecha tab de login ADO
    if (sender.tab && sender.tab.id) {
      chrome.storage.local.get(["adoLoginTabId"], (data) => {
        if (data.adoLoginTabId === sender.tab.id) {
          chrome.tabs.remove(sender.tab.id).catch(() => {});
          chrome.storage.local.remove("adoLoginTabId");
        }
      });
    }
    return;
  }

  if (message.type === "START_ADO_LOGIN") {
    // Abre dev.azure.com — content script captura org e redireciona para tokens
    const adoUrl = message.tokensPage
      ? "https://dev.azure.com/" + message.org + "/_usersSettings/tokens"
      : "https://dev.azure.com/";
    chrome.tabs.create({ url: adoUrl }, (tab) => {
      chrome.storage.local.set({ adoLoginTabId: tab.id });
      sendResponse({ status: "ado_login_tab_opened", tabId: tab.id });
    });
    return true;
  }

  if (message.type === "GET_ADO_CREDENTIALS") {
    chrome.storage.local.get(["adoOrgName", "adoPat", "adoProject", "adoTeam"], (data) => {
      sendResponse({ org: data.adoOrgName || null, pat: data.adoPat || null, project: data.adoProject || null, team: data.adoTeam || null });
    });
    return true;
  }

  if (message.type === "EXPORT_TOKENS_FOR_CLI") {
    chrome.storage.local.get(["token", "tokenExp", "msalToken", "msalTokenExp"], (data) => {
      const json = JSON.stringify(data, null, 2);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      chrome.downloads.download({
        url: url,
        filename: "ia-browser-tokens.json",
        saveAs: false,
        conflictAction: "overwrite"
      }, (downloadId) => {
        sendResponse({ status: "exported", downloadId: downloadId });
      });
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

  // Captura console via chrome.debugger (pega erros reais do DevTools)
  if (message.type === "CAPTURE_CONSOLE") {
    const tabId = message.tabId;
    if (!tabId) { sendResponse({ logs: [], error: "Sem tabId" }); return true; }

    const logs = [];
    const MAX = 300;
    const target = { tabId: tabId };

    function onEvent(source, method, params) {
      if (source.tabId !== tabId) return;
      if (logs.length >= MAX) return;

      if (method === "Runtime.consoleAPICalled") {
        const type = (params.type || "log").toUpperCase();
        const typeMap = { LOG: "LOG", ERROR: "ERROR", WARNING: "WARN", WARN: "WARN", INFO: "INFO", DEBUG: "LOG", DIR: "LOG", TABLE: "LOG", ASSERT: "ERROR" };
        const msg = (params.args || []).map(a => a.value || a.description || a.preview && a.preview.description || String(a.type)).join(" ");
        logs.push({ type: typeMap[type] || type, time: new Date(params.timestamp).toISOString().substring(11, 19), message: msg, source: "js" });
      }

      if (method === "Runtime.exceptionThrown") {
        const ex = params.exceptionDetails || {};
        const text = ex.text || "";
        const desc = (ex.exception && (ex.exception.description || ex.exception.value)) || "";
        const url = ex.url || "";
        const line = ex.lineNumber || 0;
        logs.push({ type: "ERROR", time: new Date(params.timestamp).toISOString().substring(11, 19), message: text + (desc ? " " + desc : "") + (url ? " at " + url + ":" + line : ""), source: "exception" });
      }

      if (method === "Log.entryAdded") {
        const entry = params.entry || {};
        const level = (entry.level || "info").toUpperCase();
        const typeMap = { ERROR: "ERROR", WARNING: "WARN", INFO: "INFO", VERBOSE: "LOG" };
        logs.push({ type: typeMap[level] || level, time: new Date(entry.timestamp).toISOString().substring(11, 19), message: (entry.text || "") + (entry.url ? " (" + entry.url + ")" : ""), source: "browser" });
      }
    }

    chrome.debugger.onEvent.addListener(onEvent);

    chrome.debugger.attach(target, "1.3", () => {
      if (chrome.runtime.lastError) {
        chrome.debugger.onEvent.removeListener(onEvent);
        sendResponse({ logs: [], error: chrome.runtime.lastError.message });
        return;
      }

      // Ativa os dominios necessarios
      Promise.all([
        new Promise(r => chrome.debugger.sendCommand(target, "Runtime.enable", {}, r)),
        new Promise(r => chrome.debugger.sendCommand(target, "Log.enable", {}, r)),
        new Promise(r => chrome.debugger.sendCommand(target, "Console.enable", {}, r))
      ]).then(() => {
        // Espera 1.5s para coletar logs em tempo real, depois desconecta
        setTimeout(() => {
          chrome.debugger.onEvent.removeListener(onEvent);
          chrome.debugger.detach(target, () => {
            sendResponse({ logs: logs });
          });
        }, 1500);
      });
    });

    return true;
  }

  // Captura WebSocket frames via chrome.debugger
  if (message.type === "CAPTURE_WEBSOCKET") {
    const tabId = message.tabId;
    const duration = message.duration || 8000;
    if (!tabId) { sendResponse({ frames: [], error: "Sem tabId" }); return true; }

    const frames = [];
    const MAX = 200;
    const target = { tabId: tabId };

    function onEvent(source, method, params) {
      if (source.tabId !== tabId) return;
      if (frames.length >= MAX) return;

      if (method === "Network.webSocketFrameSent") {
        let data = params.response ? params.response.payloadData : "";
        frames.push({ dir: "sent", time: new Date(params.timestamp * 1000).toISOString().substring(11, 19), data: data, opcode: params.response ? params.response.opcode : 0 });
      }
      if (method === "Network.webSocketFrameReceived") {
        let data = params.response ? params.response.payloadData : "";
        frames.push({ dir: "recv", time: new Date(params.timestamp * 1000).toISOString().substring(11, 19), data: data, opcode: params.response ? params.response.opcode : 0 });
      }
      if (method === "Network.webSocketCreated") {
        frames.push({ dir: "info", time: "", data: "WS created: " + (params.url || ""), opcode: 0 });
      }
      if (method === "Network.webSocketClosed") {
        frames.push({ dir: "info", time: "", data: "WS closed", opcode: 0 });
      }
    }

    chrome.debugger.onEvent.addListener(onEvent);

    chrome.debugger.attach(target, "1.3", () => {
      if (chrome.runtime.lastError) {
        chrome.debugger.onEvent.removeListener(onEvent);
        sendResponse({ frames: [], error: chrome.runtime.lastError.message });
        return;
      }

      new Promise(r => chrome.debugger.sendCommand(target, "Network.enable", {}, r)).then(() => {
        // Captura por 'duration' ms, depois desconecta
        setTimeout(() => {
          chrome.debugger.onEvent.removeListener(onEvent);
          chrome.debugger.detach(target, () => {
            sendResponse({ frames: frames });
          });
        }, duration);
      });
    });

    return true;
  }

  // Handler generico CDP — executa comandos e coleta eventos via chrome.debugger
  if (message.type === "CAPTURE_CDP") {
    const tabId = message.tabId;
    const enableDomains = message.enableDomains || [];
    const commands = message.commands || [];
    const listenEvents = message.listenEvents || [];
    const duration = message.duration || 0;
    if (!tabId) { sendResponse({ error: "Sem tabId" }); return true; }

    const target = { tabId: tabId };
    const collectedEvents = [];
    const MAX_EVENTS = message.maxEvents || 500;

    function onEvent(source, method, params) {
      if (source.tabId !== tabId) return;
      if (collectedEvents.length >= MAX_EVENTS) return;
      if (listenEvents.length === 0 || listenEvents.indexOf(method) !== -1) {
        collectedEvents.push({ method: method, params: params });
      }
    }

    if (listenEvents.length > 0) {
      chrome.debugger.onEvent.addListener(onEvent);
    }

    chrome.debugger.attach(target, "1.3", () => {
      if (chrome.runtime.lastError) {
        chrome.debugger.onEvent.removeListener(onEvent);
        sendResponse({ error: chrome.runtime.lastError.message });
        return;
      }

      // Enable all requested domains
      var enablePromises = enableDomains.map(function(domain) {
        return new Promise(function(r) {
          chrome.debugger.sendCommand(target, domain + ".enable", {}, function(res) { r(res); });
        });
      });

      Promise.all(enablePromises).then(function() {
        // Execute all commands sequentially
        var cmdResults = [];
        var chain = Promise.resolve();
        commands.forEach(function(cmd) {
          chain = chain.then(function() {
            return new Promise(function(r) {
              chrome.debugger.sendCommand(target, cmd.method, cmd.params || {}, function(res) {
                cmdResults.push({ method: cmd.method, result: res, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : null });
                r();
              });
            });
          });
        });

        chain.then(function() {
          function finish() {
            chrome.debugger.onEvent.removeListener(onEvent);
            chrome.debugger.detach(target, function() {
              sendResponse({ commands: cmdResults, events: collectedEvents });
            });
          }
          if (duration > 0) {
            setTimeout(finish, duration);
          } else {
            finish();
          }
        });
      });
    });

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
        let rawText = null;
        let errorDetail = null;
        try {
          rawText = await res.text();
          data = JSON.parse(rawText);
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
          else if (rawText && rawText.length < 500) errorMsg += ": " + rawText;
          else if (errorDetail) errorMsg += ": " + errorDetail;

          sendResponse({ error: errorMsg, status: status, retryable: status >= 500 || status === 429 });
          return;
        }

        var respHeaders = {};
        var mcpSid = res.headers.get("mcp-session-id");
        if (mcpSid) respHeaders["mcp-session-id"] = mcpSid;

        sendResponse({ data: data || rawText, status: status, payloadSize: payloadSize, isJson: !!data, respHeaders: respHeaders });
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

// --- MCP Agent WebSocket proxy (background) ---
// Usa Port para streaming de respostas

const MCP_WS_URL = "wss://wymocw0zke.execute-api.us-east-1.amazonaws.com/prod";

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "mcp-agent") return;

  let ws = null;

  port.onMessage.addListener((msg) => {
    if (msg.type === "MCP_CONNECT") {
      const wsUrl = MCP_WS_URL + "?Authorization=" + msg.token;
      try {
        ws = new WebSocket(wsUrl);
      } catch (e) {
        port.postMessage({ type: "error", error: "Falha ao criar WebSocket: " + e.message });
        return;
      }

      ws.onopen = () => {
        port.postMessage({ type: "connected" });
      };

      ws.onmessage = (event) => {
        port.postMessage({ type: "frame", data: event.data });
      };

      ws.onerror = () => {
        port.postMessage({ type: "error", error: "WebSocket erro de conexao" });
      };

      ws.onclose = (event) => {
        port.postMessage({ type: "closed", code: event.code, reason: event.reason || "" });
      };
    }

    if (msg.type === "MCP_SEND") {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(msg.payload);
      } else {
        port.postMessage({ type: "error", error: "WebSocket nao esta conectado" });
      }
    }

    if (msg.type === "MCP_CLOSE") {
      if (ws) { try { ws.close(); } catch (_) {} }
    }
  });

  port.onDisconnect.addListener(() => {
    if (ws) { try { ws.close(); } catch (_) {} ws = null; }
  });
});

// Abre side panel ao clicar no icone
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("[IA Browser] Extensao instalada");
});
