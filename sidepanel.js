/**
 * Popup principal - credenciais + login + chat.
 *
 * Fluxo identico ao IAutomator:
 *   1. Credenciais salvas em chrome.storage (equivalente ao .env)
 *   2. Clica Login → abre aiplatform → SSO auto-fill → PingID manual
 *   3. Token capturado do localStorage → pronto para chat
 *
 * API copiada do IAutomator OpenArenaChatClient.java:
 *   POST https://aiopenarena.gcs.int.thomsonreuters.com/v1/inference
 */

const OPEN_ARENA_API = "https://aiopenarena.gcs.int.thomsonreuters.com/v1/inference";
const FILE_UPLOAD_API = "https://aiopenarena.thomsonreuters.com/v3/document/file_upload";
const WS_URL = "wss://wymocw0zke.execute-api.us-east-1.amazonaws.com/prod";
const DEFAULT_WORKFLOW_ID = "04d8d46e-0806-4653-b8ba-e718d919c567"; // Ask Claude 4.6 Sonnet
const MAX_CONTEXT_CHARS = 120000; // ~30K tokens — Claude suporta 200K

// Quick Actions — templates de prompt para os 3 casos de uso TR
const QUICK_ACTIONS = [
  // Resumos
  {
    id: "resumir-pagina",
    category: "resumos",
    title: "Resumir pagina",
    prompt: "Resuma esta pagina em topicos objetivos. Destaque: pontos principais, decisoes tomadas e informacoes criticas. Seja conciso mas completo.",
    requires: "page",
    directSend: true
  },
  {
    id: "extrair-tarefas",
    title: "Extrair tarefas",
    prompt: "Liste todas as tarefas, proximos passos (next steps) e prazos mencionados nesta pagina ou documento. Formato: checklist com responsavel (se mencionado) e prazo. Se nao houver tarefas explicitas, identifique acoes implicitas.",
    requires: "page_or_file",
    directSend: true
  },
  {
    id: "resumir-documento",
    title: "Resumir documento",
    prompt: "Resuma este documento destacando: objetivo principal, pontos-chave, conclusoes e recomendacoes. Organize em secoes claras.",
    requires: "file",
    directSend: true
  },
  // Brainstorming & Redacao
  {
    id: "redigir-email",
    title: "Redigir email",
    prompt: "Me ajude a redigir um email profissional. Contexto: [descreva o assunto e destinatario]. Tom: profissional e cordial. Inclua saudacao, corpo objetivo e encerramento.",
    requires: "none",
    directSend: false,
    placeholder: "[descreva o assunto e destinatario]"
  },
  {
    id: "criar-apresentacao",
    title: "Criar apresentacao",
    prompt: "Crie um roteiro de apresentacao sobre [tema e publico-alvo]. Para cada slide sugira: titulo, topicos-chave (3-4 bullets) e notas do apresentador. Estrutura: abertura impactante, desenvolvimento com dados, conclusao com call-to-action.",
    requires: "none",
    directSend: false,
    placeholder: "[tema e publico-alvo]"
  },
  {
    id: "melhorar-texto",
    title: "Melhorar texto",
    prompt: "Revise e melhore o texto abaixo mantendo o tom profissional. Corrija erros gramaticais, melhore clareza e fluidez, e sugira alternativas onde apropriado:\n\n[cole seu texto aqui]",
    requires: "none",
    directSend: false,
    placeholder: "[cole seu texto aqui]"
  },
  // Analise de Dados
  {
    id: "analisar-dados",
    title: "Analisar dados",
    prompt: "Analise os dados disponibilizados (pagina ou arquivo anexado). Identifique: padroes relevantes, anomalias, tendencias e insights acionaveis. Apresente em formato estruturado com exemplos concretos dos dados.",
    requires: "page_or_file",
    directSend: true
  },
  {
    id: "gerar-relatorio",
    title: "Gerar relatorio",
    prompt: "Com base nas informacoes disponiveis (pagina e/ou arquivos), gere um relatorio executivo com: resumo executivo (3-5 linhas), analise detalhada, conclusoes e recomendacoes de acao.",
    requires: "page_or_file",
    directSend: true
  },
  {
    id: "comparar-info",
    title: "Comparar informacoes",
    prompt: "Compare as informacoes apresentadas (pagina e/ou arquivos). Destaque: semelhancas, diferencas significativas, pontos de atencao e recomendacoes. Organize em formato tabular quando possivel.",
    requires: "page_or_file",
    directSend: true
  }
];

let currentWorkflowId = DEFAULT_WORKFLOW_ID;
let token = null;
let pageContext = null;
let conversationId = null;
let isProcessing = false;

// OCR state
let ocrWorker = null;
let ocrAvailable = null; // null = nao verificado, true/false

// DOM
const chatArea = document.getElementById("chatArea");
const inputField = document.getElementById("inputField");
const btnSend = document.getElementById("btnSend");
const btnCapture = document.getElementById("btnCapture");
const btnLogin = document.getElementById("btnLogin");
const tokenIndicator = document.getElementById("tokenIndicator");
const tokenStatus = document.getElementById("tokenStatus");
const inputUser = document.getElementById("inputUser");
const inputPass = document.getElementById("inputPass");
const btnSaveCreds = document.getElementById("btnSaveCreds");
const credsStatus = document.getElementById("credsStatus");
const credsSection = document.getElementById("credsSection");
const inputWorkflow = document.getElementById("inputWorkflow");
const btnSaveWorkflow = document.getElementById("btnSaveWorkflow");
const workflowStatus = document.getElementById("workflowStatus");
const btnSettings = document.getElementById("btnSettings");
const settingsPanel = document.getElementById("settingsPanel");
const btnConsole = document.getElementById("btnConsole");
const btnNetwork = document.getElementById("btnNetwork");
const captureInfo = document.getElementById("captureInfo");
const btnDevTools = document.getElementById("btnDevTools");
const devToolsPanel = document.getElementById("devToolsPanel");
const dtTokenInfo = document.getElementById("dtTokenInfo");
const dtTokenDecoded = document.getElementById("dtTokenDecoded");
const dtNetworkList = document.getElementById("dtNetworkList");
const dtNetCount = document.getElementById("dtNetCount");

let consoleLogs = null;
let networkLogs = null;
let uploadedFiles = []; // { name, size, content, ext }

// File upload DOM
const btnFile = document.getElementById("btnFile");
const fileInput = document.getElementById("fileInput");
const filePreview = document.getElementById("filePreview");
const btnNewChat = document.getElementById("btnNewChat");

// Settings: credenciais editaveis
const settingsUser = document.getElementById("settingsUser");
const settingsPass = document.getElementById("settingsPass");
const btnSettingsCreds = document.getElementById("btnSettingsCreds");
const settingsCredsStatus = document.getElementById("settingsCredsStatus");

// History DOM
const btnHistory = document.getElementById("btnHistory");
const historyPanel = document.getElementById("historyPanel");
const historyList = document.getElementById("historyList");
const btnClearHistory = document.getElementById("btnClearHistory");

// Quick Actions DOM
const onboardingActions = document.getElementById("onboardingActions");
const contextSuggestions = document.getElementById("contextSuggestions");

// Multi-conversation state
const MAX_CONVERSATIONS = 50;
let conversations = [];   // Array de {id, title, conversationId, messages, createdAt, updatedAt}
let activeConvId = null;   // ID local da conversa ativa
let _restoring = false;    // Guard para nao salvar durante restore do DOM

let pageMonitorId = null; // Para cleanup do setInterval
let isCapturing = false;  // Guard contra race condition

document.addEventListener("DOMContentLoaded", init);

async function init() {
  btnSend.addEventListener("click", sendMessage);
  inputField.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  inputField.addEventListener("input", autoResizeInput);

  btnCapture.addEventListener("click", capturePage);
  btnLogin.addEventListener("click", startLogin);
  btnSaveCreds.addEventListener("click", saveCredentials);
  btnSaveWorkflow.addEventListener("click", saveWorkflowId);
  btnSettings.addEventListener("click", () => settingsPanel.classList.toggle("open"));
  btnConsole.addEventListener("click", captureConsole);
  btnNetwork.addEventListener("click", captureNetwork);
  btnNewChat.addEventListener("click", startNewChat);
  btnSettingsCreds.addEventListener("click", saveCredentialsFromSettings);
  btnHistory.addEventListener("click", toggleHistoryPanel);
  btnClearHistory.addEventListener("click", clearAllHistory);

  // Dev Tools
  btnDevTools.addEventListener("click", toggleDevToolsPanel);
  document.getElementById("btnCopyBearer").addEventListener("click", copyTokenToClipboard);
  document.getElementById("btnDecodeToken").addEventListener("click", decodeTokenDisplay);

  // Quick Actions — delegated click on qa-cards
  chatArea.addEventListener("click", (e) => {
    const card = e.target.closest(".qa-card");
    if (card && card.dataset.action) {
      executeQuickAction(card.dataset.action);
    }
  });

  // File upload
  btnFile.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", handleFileSelect);

  // Drag & drop no chat
  chatArea.addEventListener("dragover", (e) => { e.preventDefault(); chatArea.classList.add("drag-over"); });
  chatArea.addEventListener("dragleave", () => chatArea.classList.remove("drag-over"));
  chatArea.addEventListener("drop", handleFileDrop);

  // Paste (Ctrl+V) para arquivos e imagens
  document.addEventListener("paste", handlePaste);

  // Clique no indicador de token → copia Bearer para clipboard
  tokenIndicator.addEventListener("click", copyTokenToClipboard);
  tokenStatus.addEventListener("click", copyTokenToClipboard);

  // Escuta token capturado pelo background
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "TOKEN_CAPTURED" && msg.token) {
      token = msg.token;
      setTokenOnline();
      addSystemMsg("Token capturado! Pronto para usar.");
    }
  });

  await loadWorkflowId();
  await loadCredentials();
  await loadConversations();
  startPageMonitor();
  await checkToken();
}

// --- Historico de conversas (multi-conversa persistente) ---

function generateConvId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "conv-" + Date.now() + "-" + Math.random().toString(36).substring(2, 8);
}

function getConvTitle(messages) {
  const firstUser = messages.find(m => m.type === "user");
  if (!firstUser || !firstUser.text) return "Nova conversa";
  const title = firstUser.text.trim();
  return title.length > 50 ? title.substring(0, 50) + "..." : title;
}

function extractMessagesFromDOM() {
  const messages = [];
  chatArea.querySelectorAll(".user-msg, .ai-msg, .system-msg").forEach((el) => {
    if (el.classList.contains("user-msg")) {
      messages.push({ type: "user", text: el.textContent });
    } else if (el.classList.contains("ai-msg")) {
      const label = el.querySelector(".label");
      const content = el.querySelector(".md-content");
      if (content) {
        messages.push({ type: "ai", html: content.innerHTML, label: label ? label.textContent : "Open Arena" });
      }
    } else if (el.classList.contains("system-msg")) {
      messages.push({ type: "system", text: el.textContent });
    }
  });
  return messages;
}

function hasUserMessages(messages) {
  return messages.some(m => m.type === "user");
}

function saveConversations() {
  chrome.storage.local.set({ conversations: conversations, activeConversationId: activeConvId });
}

function saveChatHistory() {
  if (_restoring || !activeConvId) return;
  const conv = conversations.find(c => c.id === activeConvId);
  if (!conv) return;
  const messages = extractMessagesFromDOM();
  conv.messages = messages;
  conv.title = getConvTitle(messages);
  conv.conversationId = conversationId;
  conv.updatedAt = Date.now();
  saveConversations();
}

async function loadConversations() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["conversations", "activeConversationId", "chatHistory", "chatConversationId"], (data) => {
      // Migracao do formato antigo (single conversation)
      if (!data.conversations && data.chatHistory && data.chatHistory.length > 0) {
        const migrated = {
          id: generateConvId(),
          title: getConvTitle(data.chatHistory),
          conversationId: data.chatConversationId || null,
          messages: data.chatHistory,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        conversations = [migrated];
        activeConvId = migrated.id;
        // Limpa formato antigo
        chrome.storage.local.remove(["chatHistory", "chatConversationId"]);
        saveConversations();
        restoreConversationToDOM(migrated);
        resolve();
        return;
      }

      if (data.conversations && data.conversations.length > 0) {
        conversations = data.conversations;
        activeConvId = data.activeConversationId || null;
        const activeConv = activeConvId ? conversations.find(c => c.id === activeConvId) : null;
        if (activeConv) {
          restoreConversationToDOM(activeConv);
        }
      }
      resolve();
    });
  });
}

function restoreConversationToDOM(conv) {
  _restoring = true;
  chatArea.innerHTML = "";
  conversationId = conv.conversationId || null;
  for (const msg of conv.messages) {
    if (msg.type === "user") {
      addUserMsg(msg.text);
    } else if (msg.type === "ai") {
      const div = document.createElement("div");
      div.className = "ai-msg";
      const label = document.createElement("div");
      label.className = "label";
      label.textContent = msg.label || "Open Arena";
      div.appendChild(label);
      const content = document.createElement("div");
      content.className = "md-content";
      content.innerHTML = msg.html;
      div.appendChild(content);
      chatArea.appendChild(div);
    } else if (msg.type === "system") {
      addSystemMsg(msg.text);
    }
  }
  chatArea.scrollTop = chatArea.scrollHeight;
  _restoring = false;
}

function saveCurrentAndCreateNew() {
  // Salva conversa atual se tiver mensagens de usuario
  if (activeConvId) {
    const conv = conversations.find(c => c.id === activeConvId);
    if (conv) {
      const messages = extractMessagesFromDOM();
      conv.messages = messages;
      conv.title = getConvTitle(messages);
      conv.conversationId = conversationId;
      conv.updatedAt = Date.now();
      // Remove conversa vazia (sem mensagens de usuario)
      if (!hasUserMessages(messages)) {
        conversations = conversations.filter(c => c.id !== activeConvId);
      }
    }
  }

  // Cria nova conversa
  const newConv = {
    id: generateConvId(),
    title: "Nova conversa",
    conversationId: null,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  conversations.unshift(newConv);
  // Respeita limite de conversas
  if (conversations.length > MAX_CONVERSATIONS) {
    conversations = conversations.slice(0, MAX_CONVERSATIONS);
  }

  activeConvId = newConv.id;
  conversationId = null;
  saveConversations();
  return newConv;
}

function startNewChat() {
  saveCurrentAndCreateNew();
  chatArea.innerHTML = "";
  uploadedFiles = [];
  renderFilePreview();
  renderOnboardingActions();
  updateContextSuggestions();
  renderHistoryPanel();
}

function switchConversation(id) {
  if (id === activeConvId) return;
  // Salva conversa atual
  if (activeConvId) {
    const current = conversations.find(c => c.id === activeConvId);
    if (current) {
      current.messages = extractMessagesFromDOM();
      current.title = getConvTitle(current.messages);
      current.conversationId = conversationId;
      current.updatedAt = Date.now();
      if (!hasUserMessages(current.messages)) {
        conversations = conversations.filter(c => c.id !== activeConvId);
      }
    }
  }

  const target = conversations.find(c => c.id === id);
  if (!target) return;

  activeConvId = id;
  uploadedFiles = [];
  renderFilePreview();
  restoreConversationToDOM(target);
  saveConversations();
  renderHistoryPanel();
  // Fecha painel apos selecionar
  historyPanel.classList.remove("open");
  btnHistory.classList.remove("active");
}

function deleteConversation(id) {
  conversations = conversations.filter(c => c.id !== id);
  if (id === activeConvId) {
    // Se deletou a ativa, abre nova ou a mais recente
    if (conversations.length > 0) {
      activeConvId = conversations[0].id;
      restoreConversationToDOM(conversations[0]);
    } else {
      activeConvId = null;
      conversationId = null;
      chatArea.innerHTML = "";
    }
  }
  saveConversations();
  renderHistoryPanel();
}

function clearAllHistory() {
  if (conversations.length === 0) return;
  // Mantem apenas a conversa ativa (se tiver msgs)
  const current = conversations.find(c => c.id === activeConvId);
  if (current && hasUserMessages(current.messages)) {
    current.messages = extractMessagesFromDOM();
    current.title = getConvTitle(current.messages);
    current.conversationId = conversationId;
    current.updatedAt = Date.now();
    conversations = [current];
  } else {
    conversations = [];
    activeConvId = null;
    conversationId = null;
    chatArea.innerHTML = "";
  }
  saveConversations();
  renderHistoryPanel();
}

function formatRelativeDate(timestamp) {
  const now = Date.now();
  const diff = now - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Agora";
  if (mins < 60) return mins + " min";
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + "h";
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Ontem";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function toggleHistoryPanel() {
  historyPanel.classList.toggle("open");
  btnHistory.classList.toggle("active");
  if (historyPanel.classList.contains("open")) {
    renderHistoryPanel();
  }
}

function renderHistoryPanel() {
  historyList.innerHTML = "";
  const list = conversations.filter(c => hasUserMessages(c.messages));

  if (list.length === 0) {
    historyList.innerHTML = '<div class="history-empty">Nenhuma conversa salva</div>';
    return;
  }

  // Ordena por updatedAt desc
  const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);

  for (const conv of sorted) {
    const item = document.createElement("div");
    item.className = "history-item" + (conv.id === activeConvId ? " active" : "");

    const content = document.createElement("div");
    content.className = "history-item-content";

    const title = document.createElement("div");
    title.className = "history-item-title";
    title.textContent = conv.title || "Nova conversa";

    const meta = document.createElement("div");
    meta.className = "history-item-meta";
    const msgCount = conv.messages.filter(m => m.type === "user").length;
    meta.textContent = formatRelativeDate(conv.updatedAt) + " · " + msgCount + " msg";

    content.appendChild(title);
    content.appendChild(meta);

    const del = document.createElement("button");
    del.className = "history-delete";
    del.innerHTML = "&#10005;";
    del.title = "Excluir conversa";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteConversation(conv.id);
    });

    item.appendChild(content);
    item.appendChild(del);
    item.addEventListener("click", () => switchConversation(conv.id));
    historyList.appendChild(item);
  }
}

function ensureActiveConversation() {
  if (activeConvId && conversations.find(c => c.id === activeConvId)) return;
  const newConv = {
    id: generateConvId(),
    title: "Nova conversa",
    conversationId: null,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  conversations.unshift(newConv);
  activeConvId = newConv.id;
  saveConversations();
}

// --- Quick Actions ---

function hasContext(requires) {
  if (requires === "none") return true;
  if (requires === "page") return !!pageContext;
  if (requires === "file") return uploadedFiles.length > 0;
  if (requires === "page_or_file") return !!pageContext || uploadedFiles.length > 0;
  return false;
}

function executeQuickAction(actionId) {
  const action = QUICK_ACTIONS.find(a => a.id === actionId);
  if (!action) return;

  // Verifica pre-requisitos
  if (!hasContext(action.requires)) {
    const msgs = {
      page: "Capture uma pagina primeiro (clique \"Ler Pagina\").",
      file: "Anexe um arquivo primeiro (clique no 📎).",
      page_or_file: "Capture uma pagina ou anexe um arquivo primeiro."
    };
    addSystemMsg(msgs[action.requires] || "Contexto necessario.");
    return;
  }

  if (action.directSend) {
    // Envia direto — coloca no input e dispara sendMessage
    inputField.value = action.prompt;
    inputField.disabled = false;
    btnSend.disabled = false;
    sendMessage();
  } else {
    // Pre-preenche e seleciona placeholder
    inputField.value = action.prompt;
    inputField.disabled = false;
    btnSend.disabled = false;
    inputField.focus();
    autoResizeInput();

    if (action.placeholder) {
      const idx = action.prompt.indexOf(action.placeholder);
      if (idx >= 0) {
        inputField.setSelectionRange(idx, idx + action.placeholder.length);
      }
    }
  }
}

function renderOnboardingActions() {
  // Recria o onboarding HTML no chatArea (chamado apos startNewChat)
  const existing = chatArea.querySelector(".quick-actions");
  if (existing) return; // Ja existe

  const div = document.createElement("div");
  div.id = "onboardingActions";
  div.className = "quick-actions";
  div.innerHTML =
    '<div class="qa-header">O que voce gostaria de fazer?</div>' +
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#128196;</span> Resumos</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card" data-action="resumir-pagina"><span class="qa-title">Resumir pagina</span><span class="qa-desc">Pontos principais em topicos</span></button>' +
        '<button type="button" class="qa-card" data-action="extrair-tarefas"><span class="qa-title">Extrair tarefas</span><span class="qa-desc">Next steps e prazos</span></button>' +
        '<button type="button" class="qa-card" data-action="resumir-documento"><span class="qa-title">Resumir documento</span><span class="qa-desc">Objetivo, conclusoes e pontos-chave</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#9997;</span> Brainstorming &amp; Redacao</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card" data-action="redigir-email"><span class="qa-title">Redigir email</span><span class="qa-desc">Email profissional e cordial</span></button>' +
        '<button type="button" class="qa-card" data-action="criar-apresentacao"><span class="qa-title">Criar apresentacao</span><span class="qa-desc">Roteiro slide a slide</span></button>' +
        '<button type="button" class="qa-card" data-action="melhorar-texto"><span class="qa-title">Melhorar texto</span><span class="qa-desc">Revisao e sugestoes</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#128202;</span> Analise de Dados</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card" data-action="analisar-dados"><span class="qa-title">Analisar dados</span><span class="qa-desc">Padroes, tendencias e insights</span></button>' +
        '<button type="button" class="qa-card" data-action="gerar-relatorio"><span class="qa-title">Gerar relatorio</span><span class="qa-desc">Relatorio executivo completo</span></button>' +
        '<button type="button" class="qa-card" data-action="comparar-info"><span class="qa-title">Comparar informacoes</span><span class="qa-desc">Diferencas e semelhancas</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="qa-hint">Capture uma pagina ou anexe arquivos para desbloquear mais acoes.</div>';

  // Insere no inicio do chatArea
  if (chatArea.firstChild) {
    chatArea.insertBefore(div, chatArea.firstChild);
  } else {
    chatArea.appendChild(div);
  }
}

function removeOnboardingIfNeeded() {
  const ob = chatArea.querySelector(".quick-actions");
  if (ob) ob.remove();
}

// Contextual suggestions — chips dinamicos baseados no contexto
function updateContextSuggestions() {
  contextSuggestions.innerHTML = "";
  const chips = [];

  if (pageContext) {
    chips.push({ id: "resumir-pagina", icon: "&#128196;", label: "Resumir pagina" });
    chips.push({ id: "extrair-tarefas", icon: "&#9745;", label: "Extrair tarefas" });
  }

  if (uploadedFiles.length > 0) {
    const hasCode = uploadedFiles.some(f =>
      ["js", "ts", "py", "java", "c", "cpp", "go", "rs", "rb", "php", "cs", "jsx", "tsx"].includes(f.ext)
    );
    if (hasCode) {
      chips.push({ id: "revisar-codigo", icon: "&#128187;", label: "Revisar codigo", customPrompt: "Revise este codigo. Identifique: bugs potenciais, problemas de seguranca, melhorias de performance e sugestoes de boas praticas. Seja especifico com numeros de linha quando possivel." });
    }

    const hasData = uploadedFiles.some(f => ["csv", "json", "xml", "sql"].includes(f.ext));
    if (hasData) {
      chips.push({ id: "analisar-dados", icon: "&#128202;", label: "Analisar dados" });
    }

    if (!hasCode && !hasData) {
      chips.push({ id: "resumir-documento", icon: "&#128196;", label: "Resumir documento" });
    }
  }

  if (pageContext && uploadedFiles.length > 0) {
    chips.push({ id: "comparar-info", icon: "&#128260;", label: "Comparar com pagina" });
  }

  if (pageContext || uploadedFiles.length > 0) {
    chips.push({ id: "gerar-relatorio", icon: "&#128203;", label: "Gerar relatorio" });
  }

  if (chips.length === 0) {
    contextSuggestions.classList.remove("visible");
    return;
  }

  for (const chip of chips) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-chip";
    btn.innerHTML = '<span class="ctx-chip-icon">' + chip.icon + '</span>' + chip.label;
    btn.addEventListener("click", () => {
      if (chip.customPrompt) {
        // Acao especial (revisar codigo) — nao esta no QUICK_ACTIONS
        inputField.value = chip.customPrompt;
        inputField.disabled = false;
        btnSend.disabled = false;
        sendMessage();
      } else {
        executeQuickAction(chip.id);
      }
    });
    contextSuggestions.appendChild(btn);
  }
  contextSuggestions.classList.add("visible");
}

// --- Credenciais (equivalente ao .env do IAutomator) ---

async function loadCredentials() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "GET_CREDENTIALS" }, (resp) => {
      if (resp && resp.username) {
        inputUser.value = resp.username;
        inputPass.value = resp.password || "";
        credsStatus.textContent = "Credenciais salvas (ID: " + resp.username + ")";
        credsSection.classList.add("saved");
        // Sincroniza com campos das configuracoes
        settingsUser.value = resp.username;
        settingsPass.value = resp.password || "";
      }
      resolve();
    });
  });
}

function saveCredentials() {
  const user = inputUser.value.trim();
  const pass = inputPass.value;
  if (!user || !pass) {
    credsStatus.textContent = "Preencha ID e senha.";
    return;
  }
  chrome.runtime.sendMessage({
    type: "SAVE_CREDENTIALS",
    username: user,
    password: pass
  }, () => {
    credsStatus.textContent = "Credenciais salvas (ID: " + user + ")";
    credsSection.classList.add("saved");
    // Sincroniza com campos das configuracoes
    settingsUser.value = user;
    settingsPass.value = pass;
    addSystemMsg("Credenciais salvas. Clique \"Login\" para autenticar.");
  });
}

function saveCredentialsFromSettings() {
  const user = settingsUser.value.trim();
  const pass = settingsPass.value;
  if (!user || !pass) {
    settingsCredsStatus.textContent = "Preencha ID e senha.";
    settingsCredsStatus.style.color = "#f44";
    return;
  }
  chrome.runtime.sendMessage({
    type: "SAVE_CREDENTIALS",
    username: user,
    password: pass
  }, () => {
    settingsCredsStatus.textContent = "Credenciais atualizadas (ID: " + user + ")";
    settingsCredsStatus.style.color = "#4f4";
    // Sincroniza com campos principais
    inputUser.value = user;
    inputPass.value = pass;
    credsStatus.textContent = "Credenciais salvas (ID: " + user + ")";
    credsSection.classList.add("saved");
    addSystemMsg("Credenciais atualizadas via configuracoes.");
    // Limpa feedback apos 3s
    setTimeout(() => { settingsCredsStatus.textContent = ""; }, 3000);
  });
}

// --- Workflow ID (chain configuravel) ---

async function loadWorkflowId() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["workflowId"], (data) => {
      if (data.workflowId) {
        currentWorkflowId = data.workflowId;
        inputWorkflow.value = data.workflowId;
        workflowStatus.textContent = "Chain: " + data.workflowId.substring(0, 8) + "...";
      } else {
        inputWorkflow.value = DEFAULT_WORKFLOW_ID;
        workflowStatus.textContent = "Chain padrao (automatizador)";
      }
      resolve();
    });
  });
}

function saveWorkflowId() {
  const wfId = inputWorkflow.value.trim();
  if (!wfId) {
    workflowStatus.textContent = "Informe o Workflow ID.";
    return;
  }
  currentWorkflowId = wfId;
  conversationId = null; // Reset conversa ao trocar chain
  chrome.storage.local.set({ workflowId: wfId }, () => {
    workflowStatus.textContent = "Chain: " + wfId.substring(0, 8) + "...";
    addSystemMsg("Chain atualizada! Nova conversa iniciada.");
  });
}

// --- Auth (mesmo fluxo do IAutomator: SSO auto-fill → PingID manual → token) ---

async function checkToken() {
  setTokenLoading();
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "GET_TOKEN" }, (response) => {
      if (response && response.token) {
        token = response.token;
        setTokenOnline();
      } else {
        setTokenOffline();
      }
      resolve();
    });
  });
}

function startLogin() {
  // Verifica se tem credenciais
  const user = inputUser.value.trim();
  const pass = inputPass.value;
  if (!user || !pass) {
    addSystemMsg("Configure suas credenciais primeiro (ID e Senha).");
    credsSection.classList.remove("saved");
    return;
  }

  // Salva credenciais antes de abrir login (sso-autofill.js vai ler)
  chrome.runtime.sendMessage({
    type: "SAVE_CREDENTIALS",
    username: user,
    password: pass
  });

  btnLogin.disabled = true;
  addSystemMsg("Abrindo Open Arena... Complete o PingID manualmente.");

  let elapsed = 0;
  const maxWait = 600; // 10 min em segundos
  btnLogin.textContent = "10:00";

  chrome.runtime.sendMessage({ type: "START_LOGIN" }, () => {
    const countdown = setInterval(() => {
      elapsed += 2;
      const remaining = maxWait - elapsed;
      const min = Math.floor(remaining / 60);
      const sec = remaining % 60;
      btnLogin.textContent = min + ":" + (sec < 10 ? "0" : "") + sec;
    }, 2000);

    const check = setInterval(async () => {
      const resp = await new Promise((r) =>
        chrome.runtime.sendMessage({ type: "GET_TOKEN" }, r)
      );
      if (resp && resp.token) {
        clearInterval(check);
        clearInterval(countdown);
        token = resp.token;
        setTokenOnline();
        btnLogin.disabled = false;
        btnLogin.textContent = "Login";
        addSystemMsg("Autenticado! Token JWT capturado.");
      }
    }, 2000);

    setTimeout(() => {
      clearInterval(check);
      clearInterval(countdown);
      btnLogin.disabled = false;
      btnLogin.textContent = "Login";
      addSystemMsg("Timeout de login (10 min). Tente novamente.");
    }, maxWait * 1000);
  });
}

function isTokenExpired() {
  if (!token) return true;
  try {
    const parts = token.split(".");
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return Date.now() / 1000 > payload.exp - 300;
  } catch {
    return true;
  }
}

function copyTokenToClipboard() {
  if (!token) {
    tokenStatus.textContent = "Sem token";
    setTimeout(() => tokenStatus.textContent = "Nao autenticado", 1500);
    return;
  }
  navigator.clipboard.writeText(token).then(() => {
    const prev = tokenStatus.textContent;
    tokenStatus.textContent = "Token copiado!";
    setTimeout(() => tokenStatus.textContent = prev, 2000);
  }).catch(() => {
    // Fallback: mostra no console
    console.log("[IA Browser] Bearer token:", token);
    tokenStatus.textContent = "Ver console (F12)";
    setTimeout(() => tokenStatus.textContent = "Autenticado", 2000);
  });
}

// --- Dev Tools Panel ---

function toggleDevToolsPanel() {
  const isOpen = devToolsPanel.classList.toggle("open");
  btnDevTools.classList.toggle("active", isOpen);
  if (isOpen) {
    updateDevToolsToken();
    updateDevToolsNetwork();
  }
}

function updateDevToolsToken() {
  if (!token) {
    dtTokenInfo.textContent = "Sem token ativo";
    dtTokenDecoded.classList.remove("visible");
    return;
  }
  try {
    const parts = token.split(".");
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    const exp = payload.exp ? new Date(payload.exp * 1000) : null;
    const now = Date.now();
    let expStr = "";
    if (exp) {
      const diff = exp.getTime() - now;
      if (diff <= 0) {
        expStr = " (EXPIRADO)";
      } else {
        const min = Math.floor(diff / 60000);
        expStr = " (expira em " + min + " min)";
      }
    }
    dtTokenInfo.textContent = "Bearer ativo" + expStr + " — " + (token.length) + " chars";
  } catch {
    dtTokenInfo.textContent = "Bearer ativo — " + token.length + " chars";
  }
}

function decodeTokenDisplay() {
  if (!token) {
    dtTokenDecoded.textContent = "Sem token para decodificar";
    dtTokenDecoded.classList.add("visible");
    return;
  }
  try {
    const parts = token.split(".");
    const header = JSON.parse(atob(parts[0].replace(/-/g, "+").replace(/_/g, "/")));
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));

    let output = "=== HEADER ===\n" + JSON.stringify(header, null, 2) + "\n\n=== PAYLOAD ===\n";
    // Mostra claims relevantes primeiro
    const important = ["sub", "email", "name", "exp", "iat", "iss", "aud", "scope", "scp"];
    for (const key of important) {
      if (payload[key] !== undefined) {
        let val = payload[key];
        if (key === "exp" || key === "iat") {
          val = val + " (" + new Date(val * 1000).toISOString() + ")";
        }
        output += key + ": " + val + "\n";
      }
    }
    output += "\n--- Todos os claims ---\n" + JSON.stringify(payload, null, 2);
    dtTokenDecoded.textContent = output;
    dtTokenDecoded.classList.add("visible");
  } catch (e) {
    dtTokenDecoded.textContent = "Erro ao decodificar: " + e.message;
    dtTokenDecoded.classList.add("visible");
  }
}

function updateDevToolsNetwork() {
  if (!networkLogs || networkLogs.length === 0) {
    dtNetworkList.innerHTML = '<div style="color:#666;font-size:10px;padding:4px;">Clique "Rede" para capturar requests</div>';
    dtNetCount.textContent = "";
    return;
  }
  dtNetCount.textContent = "(" + networkLogs.length + ")";
  dtNetworkList.innerHTML = "";

  for (let i = 0; i < networkLogs.length; i++) {
    const log = networkLogs[i];
    const statusClass = !log.status ? "s0xx" :
      log.status < 300 ? "s2xx" :
      log.status < 400 ? "s3xx" :
      log.status < 500 ? "s4xx" : "s5xx";

    // URL curta (so path)
    let shortUrl = log.url;
    try {
      const u = new URL(log.url);
      shortUrl = u.pathname + u.search;
    } catch {}

    const row = document.createElement("div");
    row.className = "dt-net-entry";
    row.innerHTML =
      '<span class="dt-net-time">' + (log.time || "") + '</span>' +
      '<span class="dt-net-method">' + (log.method || "GET") + '</span>' +
      '<span class="dt-net-status ' + statusClass + '">' + (log.status || "...") + '</span>' +
      '<span class="dt-net-url" title="' + escapeHtml(log.url) + '">' + escapeHtml(shortUrl) + '</span>';

    // Detail panel (hidden by default)
    const detail = document.createElement("div");
    detail.className = "dt-net-detail";
    detail.innerHTML = buildNetworkDetail(log);

    row.addEventListener("click", () => {
      detail.classList.toggle("open");
    });

    dtNetworkList.appendChild(row);
    dtNetworkList.appendChild(detail);
  }
}

function buildNetworkDetail(log) {
  let html = '<span class="dt-net-detail-section">URL</span>\n' + escapeHtml(log.url) + '\n';

  if (log.requestHeaders && log.requestHeaders.length > 0) {
    html += '\n<span class="dt-net-detail-section">Request Headers</span>\n';
    for (const h of log.requestHeaders) {
      html += escapeHtml(h.name) + ': ' + escapeHtml(h.value) + '\n';
    }
  }

  if (log.responseHeaders && log.responseHeaders.length > 0) {
    html += '\n<span class="dt-net-detail-section">Response Headers</span>\n';
    for (const h of log.responseHeaders) {
      html += escapeHtml(h.name) + ': ' + escapeHtml(h.value || "") + '\n';
    }
  }

  if (log.error) {
    html += '\n<span class="dt-net-detail-section">Error</span>\n' + escapeHtml(log.error) + '\n';
  }

  html += '\n<button class="dt-btn dt-curl-btn">Copiar cURL</button>';

  return html;
}

function generateCurl(log) {
  let cmd = "curl -X " + log.method + " \\\n  '" + log.url + "'";
  if (log.requestHeaders) {
    for (const h of log.requestHeaders) {
      // Escapa aspas simples no valor do header
      const val = h.value.replace(/'/g, "'\\''");
      cmd += " \\\n  -H '" + h.name + ": " + val + "'";
    }
  }
  return cmd;
}

function escapeHtml(str) {
  if (!str) return "";
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Bind global para o botão cURL dentro do detail (usa delegated event)
dtNetworkList.addEventListener("click", (e) => {
  const btn = e.target.closest(".dt-curl-btn");
  if (!btn) return;
  e.stopPropagation(); // Nao colapsa o detail

  // Acha o log correspondente pelo index do detail
  const detail = btn.closest(".dt-net-detail");
  const entries = dtNetworkList.querySelectorAll(".dt-net-detail");
  const idx = Array.from(entries).indexOf(detail);
  if (idx >= 0 && networkLogs[idx]) {
    const curl = generateCurl(networkLogs[idx]);
    navigator.clipboard.writeText(curl).then(() => {
      btn.textContent = "Copiado!";
      setTimeout(() => btn.textContent = "Copiar cURL", 1500);
    }).catch(() => {
      console.log("[IA Browser] cURL:", curl);
      btn.textContent = "Ver console";
      setTimeout(() => btn.textContent = "Copiar cURL", 1500);
    });
  }
});

function setTokenOnline() {
  tokenIndicator.className = "indicator online";
  tokenStatus.textContent = "Autenticado";
  inputField.disabled = false;
  btnSend.disabled = false;
}

function setTokenOffline() {
  tokenIndicator.className = "indicator offline";
  tokenStatus.textContent = "Nao autenticado";
  inputField.disabled = true;
  btnSend.disabled = true;
}

function setTokenLoading() {
  tokenIndicator.className = "indicator loading";
  tokenStatus.textContent = "Verificando...";
}

// --- Auto Capture (monitora mudancas de pagina continuamente) ---

let lastCapturedUrl = null;
let currentTabUrl = null;

function startPageMonitor() {
  // Limpa monitor anterior (previne leak ao re-init)
  if (pageMonitorId) clearInterval(pageMonitorId);

  pageMonitorId = setInterval(async () => {
    if (isCapturing) return; // Guard: nao captura se anterior ainda rodando
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.url) return;

      if (tab.url.startsWith("chrome") || tab.url.startsWith("edge") || tab.url.startsWith("about")) return;

      const tabUrl = tab.url.split("#")[0];
      currentTabUrl = tabUrl;

      if (tabUrl !== lastCapturedUrl) {
        pageContext = null;
        btnCapture.classList.remove("active");
        captureInfo.textContent = "Capturando: " + (tab.title || "").substring(0, 40) + "...";
        isCapturing = true;
        await doAutoCapture(tab);
        isCapturing = false;
      }
    } catch (e) {
      isCapturing = false;
    }
  }, 2000);
}

async function doAutoCapture(tab) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });

    if (results && results[0] && results[0].result) {
      const result = results[0].result;
      // Verifica se a aba ainda e a mesma (usuario pode ter trocado durante a captura)
      if (tab.url.split("#")[0] !== currentTabUrl) return;

      pageContext = result;
      const originalSize = pageContext.text.length;
      if (originalSize > MAX_CONTEXT_CHARS) {
        pageContext.text = pageContext.text.substring(0, MAX_CONTEXT_CHARS);
        captureInfo.textContent = "Capturado: " + pageContext.title.substring(0, 25) +
          " (" + Math.round(MAX_CONTEXT_CHARS / 1024) + "KB de " + Math.round(originalSize / 1024) + "KB)";
      }
      lastCapturedUrl = tab.url.split("#")[0];
      btnCapture.classList.add("active");
      updateCaptureInfo();
      updateContextSuggestions();
    }
  } catch (e) {
    lastCapturedUrl = currentTabUrl; // Evita retry infinito
    const errMsg = e.message || "";
    if (errMsg.includes("Cannot access") || errMsg.includes("chrome://") || errMsg.includes("edge://")) {
      captureInfo.textContent = "Pagina interna do browser (sem acesso)";
    } else if (errMsg.includes("No tab with id") || errMsg.includes("No frame with id")) {
      captureInfo.textContent = "Aba fechada ou navegando...";
      lastCapturedUrl = null; // Permite re-tentar
    } else if (errMsg.includes("Extension manifest must request")) {
      captureInfo.textContent = "Permissao negada para este dominio";
    } else {
      captureInfo.textContent = "Captura indisponivel: " + errMsg.substring(0, 50);
    }
  }
}

// --- Page Capture (Markdown) - botao manual ---

async function capturePage() {
  btnCapture.disabled = true;
  btnCapture.textContent = "...";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("Nenhuma aba ativa");

    if (tab.url.startsWith("chrome") || tab.url.startsWith("edge") || tab.url.startsWith("about")) {
      throw new Error("Paginas internas do browser nao podem ser capturadas");
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });

    if (results && results[0] && results[0].result) {
      pageContext = results[0].result;
      const originalSize = pageContext.text.length;
      let truncated = false;
      if (originalSize > MAX_CONTEXT_CHARS) {
        pageContext.text = pageContext.text.substring(0, MAX_CONTEXT_CHARS);
        truncated = true;
      }
      lastCapturedUrl = tab.url.split("#")[0];
      btnCapture.classList.add("active");
      updateCaptureInfo();

      let msg = "Pagina capturada (Markdown): " + pageContext.title + " (" + pageContext.text.length + " chars)";
      if (truncated) msg += " [truncado de " + originalSize + " chars]";
      addSystemMsg(msg);
      updateContextSuggestions();
    } else {
      throw new Error("Content script nao retornou dados. Pagina pode estar vazia ou bloqueada.");
    }
  } catch (err) {
    const errMsg = err.message || "";
    if (errMsg.includes("Cannot access")) {
      addSystemMsg("Erro: Pagina protegida (chrome://, edge://, extensoes). Sem permissao de inject.");
    } else if (errMsg.includes("No tab with id")) {
      addSystemMsg("Erro: Aba foi fechada durante a captura.");
    } else {
      addSystemMsg("Erro ao capturar: " + errMsg);
    }
  } finally {
    btnCapture.disabled = false;
    btnCapture.textContent = "Ler Pagina";
  }
}

// --- Console Capture ---

async function captureConsole() {
  btnConsole.disabled = true;
  btnConsole.textContent = "...";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("Nenhuma aba ativa");

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["devtools-capture.js"]
    });

    if (results && results[0] && results[0].result) {
      consoleLogs = results[0].result;
      btnConsole.classList.add("active");
      updateCaptureInfo();
      addSystemMsg("Console capturado: " + consoleLogs.length + " logs");
    } else {
      // Primeiro inject - sem logs ainda, mas listener ativo
      consoleLogs = [];
      btnConsole.classList.add("active");
      addSystemMsg("Console listener ativado. Interaja com a pagina e capture novamente para ver os logs.");
    }
  } catch (err) {
    addSystemMsg("Erro ao capturar console: " + err.message);
  } finally {
    btnConsole.disabled = false;
    btnConsole.textContent = "Console";
  }
}

// --- Network Capture ---

async function captureNetwork() {
  btnNetwork.disabled = true;
  btnNetwork.textContent = "...";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("Nenhuma aba ativa");

    const resp = await new Promise((r) =>
      chrome.runtime.sendMessage({ type: "GET_NETWORK_LOGS", tabId: tab.id }, r)
    );
    if (resp && resp.logs) {
      networkLogs = resp.logs;
      btnNetwork.classList.add("active");
      updateCaptureInfo();
      addSystemMsg("Network capturado: " + networkLogs.length + " requests da aba ativa");
      // Atualiza painel Dev Tools se aberto
      if (devToolsPanel.classList.contains("open")) updateDevToolsNetwork();
    }
  } catch (err) {
    addSystemMsg("Erro ao capturar network: " + err.message);
  } finally {
    btnNetwork.disabled = false;
    btnNetwork.textContent = "Rede";
  }
}

// --- Capture info bar ---

function updateCaptureInfo() {
  const parts = [];
  if (pageContext) {
    const sizeKB = Math.round(pageContext.text.length / 1024);
    parts.push(pageContext.title.substring(0, 25) + " (" + sizeKB + "KB)");
  }
  if (consoleLogs) parts.push("Console:" + consoleLogs.length);
  if (networkLogs) parts.push("Net:" + networkLogs.length);
  if (uploadedFiles.length > 0) parts.push("Arq:" + uploadedFiles.length);
  captureInfo.textContent = parts.length > 0 ? parts.join(" | ") : "Nenhuma captura";
}

// --- Chat (API identica ao IAutomator OpenArenaChatClient.java) ---

async function sendMessage() {
  const text = inputField.value.trim();
  if (!text || isProcessing) return;

  ensureActiveConversation();

  if (isTokenExpired()) {
    addSystemMsg("Token expirado. Clique \"Login\" para renovar.");
    setTokenOffline();
    token = null;
    return;
  }

  isProcessing = true;
  inputField.value = "";
  inputField.style.height = "auto";
  inputField.disabled = true;
  btnSend.disabled = true;

  // Mostra nomes dos arquivos no balao do usuario para que fique claro que foram enviados
  const fileNames = uploadedFiles.map(f => f.name);
  if (fileNames.length > 0) {
    addUserMsg(text + "\n[Anexos: " + fileNames.join(", ") + "]");
  } else {
    addUserMsg(text);
  }

  let query = text;
  const contextParts = [];

  if (pageContext) {
    contextParts.push("## Pagina capturada\nTitulo: " + pageContext.title +
      "\nURL: " + pageContext.url +
      "\nFormato: " + (pageContext.format || "texto") +
      "\nTamanho: " + pageContext.text.length + " chars" +
      "\n\n" + pageContext.text);
  }

  if (consoleLogs && consoleLogs.length > 0) {
    const logStr = consoleLogs.map(l => "[" + l.time + " " + l.type + "] " + l.message).join("\n");
    contextParts.push("## Console do navegador (" + consoleLogs.length + " logs)\n" + logStr);
  }

  if (networkLogs && networkLogs.length > 0) {
    const netStr = networkLogs.map(l => {
      let line = "[" + l.time + "] " + l.method + " " + (l.status || "...") + " " + l.type + " " + l.url;
      if (l.contentType) line += " (" + l.contentType + ")";
      if (l.size) line += " " + Math.round(l.size / 1024) + "KB";
      if (l.error) line += " ERROR: " + l.error;
      // Inclui request headers (mascara tokens para a IA nao recusar)
      if (l.requestHeaders && l.requestHeaders.length > 0) {
        for (const h of l.requestHeaders) {
          const name = h.name.toLowerCase();
          let val = h.value;
          if (name === "authorization") val = "Bearer [TOKEN_MASCARADO]";
          else if (name === "cookie") val = "[COOKIES_MASCARADOS]";
          line += "\n  > " + h.name + ": " + val;
        }
      }
      return line;
    }).join("\n");
    contextParts.push("## Network requests (" + networkLogs.length + " reqs)\n" + netStr);
  }

  // Separa imagens de arquivos de texto
  const imageFiles = uploadedFiles.filter(f => f.isImage);
  const textFiles = uploadedFiles.filter(f => !f.isImage);

  if (textFiles.length > 0) {
    let fileStr = "## ARQUIVOS ANEXADOS PELO USUARIO\n";
    fileStr += "IMPORTANTE: O usuario anexou " + textFiles.length + " arquivo(s) diretamente nesta conversa. ";
    fileStr += "Voce TEM acesso ao conteudo completo destes arquivos abaixo. ";
    fileStr += "Quando perguntado, confirme que recebeu e leu os arquivos, citando seus nomes.\n\n";
    for (const f of textFiles) {
      fileStr += "### Arquivo: \"" + f.name + "\" (" + formatFileSize(f.size) + ", " + f.content.length + " chars)\n";
      fileStr += "```" + f.ext + "\n" + f.content + "\n```\n\n";
    }
    contextParts.push(fileStr);
  }

  // Imagens: tenta upload para S3 (visao nativa via WebSocket), fallback para OCR texto
  const uploadResults = []; // {fileKey, presignedUrl} — para sendWithImages()
  const imagesWithOCR = imageFiles.filter(f => f.ocrStatus === "done" && f.ocrText);

  if (imageFiles.length > 0) {
    // Tenta upload para S3 para visao nativa da IA
    for (const f of imageFiles) {
      try {
        const result = await uploadImageForAI(f);
        uploadResults.push(result);
      } catch (e) {
        console.warn("[IA Browser] Upload S3 falhou para " + f.name + ":", e.message);
        // Fallback: usa OCR se disponivel
      }
    }
  }

  // Se nenhuma imagem foi uploadada via S3, usa OCR como fallback no contexto texto
  if (uploadResults.length === 0 && imagesWithOCR.length > 0) {
    let imgStr = "## IMAGENS ANEXADAS (texto extraido via OCR)\n";
    imgStr += "O usuario anexou " + imagesWithOCR.length + " imagem(ns). O texto abaixo foi extraido automaticamente via OCR.\n\n";
    for (const f of imagesWithOCR) {
      imgStr += "### Imagem: \"" + f.name + "\" (" + formatFileSize(f.size) + ") — Texto extraido via OCR:\n";
      imgStr += "```\n" + f.ocrText + "\n```\n\n";
    }
    contextParts.push(imgStr);
  }

  // Imagens sem upload E sem OCR — notifica
  if (uploadResults.length === 0 && imagesWithOCR.length === 0 && imageFiles.length > 0) {
    let noOcrStr = "## IMAGENS ANEXADAS (sem texto extraivel)\n";
    noOcrStr += "O usuario anexou " + imageFiles.length + " imagem(ns) mas o conteudo visual nao esta acessivel.\n";
    for (const f of imageFiles) {
      noOcrStr += "- Imagem: \"" + f.name + "\" (" + formatFileSize(f.size) + ")\n";
    }
    contextParts.push(noOcrStr);
  }

  if (contextParts.length > 0) {
    query = contextParts.join("\n\n---\n\n") + "\n\n---\n\nPergunta do usuario (responda no mesmo idioma): " + text;
  }

  // Limpa arquivos imediatamente apos montar a query (antes do envio)
  const hadFiles = uploadedFiles.length > 0;
  if (hadFiles) {
    uploadedFiles = [];
    renderFilePreview();
    updateContextSuggestions();
  }

  const aiMsgEl = addAiMsgStart();
  const totalChars = query.length;

  // === BRANCH: WebSocket (imagens nativas) vs REST (texto) ===

  if (uploadResults.length > 0) {
    // --- Caminho WebSocket: imagens uploadadas no S3 precisam de ParseFile + SendMessageV3 ---
    try {
      const wsResult = await sendWithImages(query, uploadResults, conversationId, aiMsgEl);
      const answer = wsResult.answer || "";
      if (wsResult.conversationId) conversationId = wsResult.conversationId;
      setAiMsgContent(aiMsgEl, answer || "Sem resposta.");
    } catch (err) {
      const msg = err.message || "Erro desconhecido no WebSocket";
      setAiMsgContent(aiMsgEl, formatErrorMessage({ code: "WS_ERROR", message: msg }));
    }
  } else {
    // --- Caminho REST: mensagens de texto puro (sem imagens nativas) ---
    const maxRetries = 2;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        if (attempt > 0) {
          await sleep(2000 * attempt); // Backoff: 2s, 4s
        }

        const body = {
          workflow_id: currentWorkflowId,
          query: query,
          is_persistence_allowed: true
        };
        if (conversationId) body.conversation_id = conversationId;

        const apiResp = await new Promise((resolve) => {
          chrome.runtime.sendMessage({
            type: "API_REQUEST",
            url: OPEN_ARENA_API,
            method: "POST",
            headers: {
              "Authorization": "Bearer " + token,
              "Content-Type": "application/json"
            },
            body: body
          }, resolve);
        });

        // --- Tratamento de erro granular ---

        if (!apiResp) {
          throw { code: "NO_RESPONSE", message: "Service worker nao respondeu. Recarregue a extensao.", retryable: false };
        }

        if (apiResp.status === 401) {
          aiMsgEl.remove();
          addSystemMsg("Token expirado ou invalido. Faca login novamente.");
          token = null;
          setTokenOffline();
          return;
        }

        if (apiResp.error) {
          const retryable = apiResp.retryable || false;
          const errorCode = apiResp.errorCode || "";

          // Erros com mensagens amigaveis
          if (apiResp.status === 403) {
            throw { code: "FORBIDDEN", message: "Acesso negado. Verifique permissoes da chain ou token.", retryable: false };
          }
          if (apiResp.status === 413 || apiResp.error.includes("PAYLOAD_TOO_LARGE")) {
            const sizeKB = Math.round(totalChars / 1024);
            throw { code: "PAYLOAD_TOO_LARGE", message: "Payload muito grande (" + sizeKB + "KB). Tente com menos contexto.", retryable: false };
          }
          if (apiResp.status === 429 || apiResp.error.includes("RATE_LIMITED")) {
            throw { code: "RATE_LIMITED", message: "Rate limit atingido. Aguarde alguns segundos.", retryable: true };
          }
          if (apiResp.status >= 500 || apiResp.error.includes("SERVER_ERROR") || apiResp.error.includes("SERVICE_UNAVAILABLE")) {
            throw { code: "SERVER_ERROR", message: "Erro no servidor Open Arena (HTTP " + apiResp.status + "). Tentando novamente...", retryable: true };
          }
          if (errorCode === "TIMEOUT") {
            throw { code: "TIMEOUT", message: "API nao respondeu em 3 min. Payload: " + Math.round(totalChars / 1024) + "KB.", retryable: true };
          }
          if (errorCode === "NETWORK_ERROR" || errorCode === "DNS_ERROR") {
            throw { code: errorCode, message: apiResp.error, retryable: true };
          }
          if (errorCode === "CONNECTION_REFUSED" || errorCode === "CONNECTION_TIMEOUT") {
            throw { code: errorCode, message: apiResp.error, retryable: true };
          }

          // Erro generico
          throw { code: "API_ERROR", message: apiResp.error, retryable: retryable };
        }

        // --- Sucesso ---
        const data = apiResp.data;
        if (!data) {
          throw { code: "EMPTY_RESPONSE", message: "API retornou resposta vazia.", retryable: false };
        }

        let answer = "";
        if (data.result && data.result.answer) {
          const answerObj = data.result.answer;
          const modelName = Object.keys(answerObj)[0];
          if (modelName) answer = answerObj[modelName];
        }

        if (data.result && data.result.conversation_id) {
          conversationId = data.result.conversation_id;
        } else if (data.conversation_id) {
          conversationId = data.conversation_id;
        }

        const sizeInfo = apiResp.payloadSize ? " [" + Math.round(apiResp.payloadSize / 1024) + "KB enviado]" : "";
        setAiMsgContent(aiMsgEl, answer || "Sem resposta.");
        if (sizeInfo) captureInfo.textContent = (captureInfo.textContent || "") + sizeInfo;

        break; // Sucesso, sai do loop

      } catch (err) {
        const retryable = err.retryable !== undefined ? err.retryable : false;

        // Se nao pode dar retry, ou ultima tentativa, mostra erro final
        if (!retryable || attempt >= maxRetries) {
          const friendlyMsg = formatErrorMessage(err);
          setAiMsgContent(aiMsgEl, friendlyMsg);
          break;
        }
        // Senao, continua loop (retry)
      }
    }
  }

  isProcessing = false;
  inputField.disabled = false;
  btnSend.disabled = false;
  inputField.focus();
}

function formatErrorMessage(err) {
  const code = err.code || "UNKNOWN";
  const msg = err.message || "Erro desconhecido";

  const icons = {
    TOKEN_EXPIRED: "🔑",
    FORBIDDEN: "🚫",
    PAYLOAD_TOO_LARGE: "📦",
    RATE_LIMITED: "⏳",
    SERVER_ERROR: "💥",
    SERVICE_UNAVAILABLE: "🔧",
    TIMEOUT: "⏰",
    NETWORK_ERROR: "🌐",
    DNS_ERROR: "🌐",
    CONNECTION_REFUSED: "🔌",
    CONNECTION_TIMEOUT: "🔌",
    NO_RESPONSE: "⚙️",
    EMPTY_RESPONSE: "📭",
    API_ERROR: "⚠️",
    WS_ERROR: "🔌",
    UNKNOWN: "❌"
  };

  return (icons[code] || "❌") + " " + msg;
}

function setAiMsgLoading(el, text) {
  const content = el.querySelector("span");
  if (content) {
    content.className = "loading-dots";
    content.textContent = text;
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// --- Textarea auto-resize ---

function autoResizeInput() {
  inputField.style.height = "auto";
  const maxH = 120; // matches CSS max-height
  inputField.style.height = Math.min(inputField.scrollHeight, maxH) + "px";
}

// --- File Upload (com seguranca robusta) ---

const ALLOWED_EXTENSIONS = new Set([
  "txt", "csv", "json", "xml", "html", "htm", "md", "log",
  "js", "ts", "jsx", "tsx", "py", "java", "c", "cpp", "h", "hpp",
  "cs", "go", "rs", "rb", "php", "swift", "kt", "scala",
  "css", "scss", "less", "sql", "yml", "yaml",
  "ini", "cfg", "conf", "properties", "toml",
  "sh", "bat", "ps1", "dockerfile",
  "pdf",
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"
]);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);

const MAX_FILE_SIZE = 5 * 1024 * 1024;     // 5MB por arquivo
const MAX_TOTAL_SIZE = 10 * 1024 * 1024;    // 10MB total
const MAX_FILE_COUNT = 5;
const MAX_FILE_CONTENT_CHARS = 80000;       // Trunca conteudo por arquivo

// Magic bytes de executaveis/binarios perigosos (imagens permitidas — nao incluidas)
const DANGEROUS_SIGNATURES = [
  [0x4D, 0x5A],                   // MZ — Windows EXE/DLL
  [0x7F, 0x45, 0x4C, 0x46],      // ELF — Linux executavel
  [0xCA, 0xFE, 0xBA, 0xBE],      // Mach-O — macOS executavel
  [0xCE, 0xFA, 0xED, 0xFE],      // Mach-O reverse
  [0xCF, 0xFA, 0xED, 0xFE],      // Mach-O 64-bit
  [0x50, 0x4B, 0x03, 0x04],      // PK (ZIP/JAR/DOCX/APK)
  [0x1F, 0x8B],                   // GZIP
  [0x52, 0x61, 0x72, 0x21],      // RAR
  [0x37, 0x7A, 0xBC, 0xAF],      // 7z
  [0x00, 0x00, 0x01, 0x00],      // ICO
  [0x49, 0x44, 0x33],             // MP3
  [0x66, 0x74, 0x79, 0x70],      // MP4 (offset 4, checamos separado)
];

function sanitizeFilename(name) {
  // Remove path traversal
  let safe = name.replace(/\.\.[/\\]/g, "").replace(/[/\\]/g, "");
  // Remove caracteres perigosos (mantém letras, numeros, ., -, _, espaço)
  safe = safe.replace(/[^a-zA-Z0-9.\-_ ]/g, "_");
  // Limita tamanho
  if (safe.length > 100) {
    const ext = safe.split(".").pop();
    safe = safe.substring(0, 95) + "." + ext;
  }
  return safe || "arquivo_sem_nome";
}

function getFileExtension(name) {
  const parts = name.split(".");
  if (parts.length < 2) return "";
  return parts.pop().toLowerCase();
}

async function checkMagicBytes(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const arr = new Uint8Array(e.target.result);
      for (const sig of DANGEROUS_SIGNATURES) {
        if (arr.length >= sig.length) {
          let match = true;
          for (let i = 0; i < sig.length; i++) {
            if (arr[i] !== sig[i]) { match = false; break; }
          }
          if (match) { resolve(true); return; }
        }
      }
      // Check MP4 (ftyp at offset 4)
      if (arr.length >= 8 && arr[4] === 0x66 && arr[5] === 0x74 && arr[6] === 0x79 && arr[7] === 0x70) {
        resolve(true); return;
      }
      resolve(false);
    };
    reader.onerror = () => resolve(false);
    reader.readAsArrayBuffer(file.slice(0, 16));
  });
}

function hasExcessiveNonPrintable(text) {
  if (!text || text.length === 0) return false;
  let nonPrintable = 0;
  const sample = text.substring(0, 2000);
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    // Permite tab, newline, CR, e printable ASCII/Unicode
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) nonPrintable++;
    if (c === 0) nonPrintable += 5; // Null bytes pesam mais
  }
  return (nonPrintable / sample.length) > 0.1; // >10% nao-imprimivel
}

async function validateFile(file) {
  const name = sanitizeFilename(file.name);
  const ext = getFileExtension(file.name);

  // 1. Extensao na whitelist
  if (!ext) {
    return { valid: false, error: "'" + name + "': arquivo sem extensao" };
  }
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { valid: false, error: "'" + name + "': tipo ." + ext + " nao suportado. Aceitos: texto, codigo, CSV, JSON, XML, PDF, imagens" };
  }

  // 2. Tamanho individual
  if (file.size === 0) {
    return { valid: false, error: "'" + name + "': arquivo vazio" };
  }
  if (file.size > MAX_FILE_SIZE) {
    const sizeMB = (file.size / 1024 / 1024).toFixed(1);
    return { valid: false, error: "'" + name + "': muito grande (" + sizeMB + "MB). Max: 5MB" };
  }

  // 3. Quantidade de arquivos
  if (uploadedFiles.length >= MAX_FILE_COUNT) {
    return { valid: false, error: "Maximo de " + MAX_FILE_COUNT + " arquivos atingido" };
  }

  // 4. Tamanho total acumulado
  const totalSize = uploadedFiles.reduce((sum, f) => sum + f.size, 0) + file.size;
  if (totalSize > MAX_TOTAL_SIZE) {
    return { valid: false, error: "Limite total de 10MB excedido. Remova um arquivo primeiro." };
  }

  // 5. Arquivo duplicado
  if (uploadedFiles.some(f => f.name === name && f.size === file.size)) {
    return { valid: false, error: "'" + name + "': arquivo ja anexado" };
  }

  // 6. Magic bytes (executavel disfarçado) — exceto PDF e imagens
  if (ext !== "pdf" && !IMAGE_EXTENSIONS.has(ext)) {
    const isDangerous = await checkMagicBytes(file);
    if (isDangerous) {
      return { valid: false, error: "'" + name + "': conteudo binario detectado (executavel disfarçado)" };
    }
  }

  return { valid: true, name: name, ext: ext };
}

async function readFileContent(file, ext) {
  if (ext === "pdf") {
    return readPdfFile(file);
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return readImageFile(file);
  }
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timeout lendo arquivo")), 10000);
    const reader = new FileReader();

    reader.onload = (e) => {
      clearTimeout(timeout);
      let text = e.target.result;

      // Verifica conteudo binario disfarçado
      if (hasExcessiveNonPrintable(text)) {
        reject(new Error("Conteudo binario detectado (nao e texto legivel)"));
        return;
      }

      // Trunca se muito grande
      if (text.length > MAX_FILE_CONTENT_CHARS) {
        text = text.substring(0, MAX_FILE_CONTENT_CHARS) + "\n\n[... truncado em " + MAX_FILE_CONTENT_CHARS + " chars]";
      }

      resolve(text);
    };

    reader.onerror = () => {
      clearTimeout(timeout);
      reject(new Error("Erro ao ler arquivo"));
    };

    reader.readAsText(file, "UTF-8");
  });
}

async function readPdfFile(file) {
  // Usa pdf.js (Mozilla) para extrair texto limpo de qualquer PDF
  if (typeof pdfjsLib === "undefined") {
    throw new Error("pdf.js nao carregado — reinstale a extensao");
  }

  const arrayBuffer = await file.arrayBuffer();

  // Configura worker local (evita CDN bloqueado pelo CSP)
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdfjs/pdf.worker.min.js");

  let pdf;
  try {
    pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  } catch (e) {
    throw new Error("PDF corrompido ou protegido: " + e.message);
  }

  const totalPages = pdf.numPages;
  const pageTexts = [];

  for (let i = 1; i <= totalPages; i++) {
    try {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();

      // Agrupa items por Y para reconstruir linhas
      let lastY = null;
      let line = "";
      const lines = [];

      for (const item of content.items) {
        if (lastY !== null && Math.abs(item.transform[5] - lastY) > 2) {
          lines.push(line.trimEnd());
          line = "";
        }
        line += item.str;
        lastY = item.transform[5];
      }
      if (line) lines.push(line.trimEnd());

      const pageText = lines.join("\n");
      if (pageText.trim()) {
        pageTexts.push("--- Pagina " + i + " de " + totalPages + " ---\n" + pageText);
      }
    } catch (e) {
      pageTexts.push("--- Pagina " + i + " (erro ao ler) ---");
    }
  }

  pdf.destroy();

  const extracted = pageTexts.join("\n\n");

  if (!extracted || extracted.length < 30) {
    throw new Error("PDF sem texto extraivel (" + totalPages + " paginas). Pode ser escaneado — tente enviar como imagem para OCR.");
  }

  // Trunca se muito grande
  if (extracted.length > MAX_FILE_CONTENT_CHARS) {
    return extracted.substring(0, MAX_FILE_CONTENT_CHARS) + "\n\n[... PDF truncado em " + MAX_FILE_CONTENT_CHARS + " chars — " + totalPages + " paginas total]";
  }

  return extracted;
}

async function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timeout lendo imagem")), 10000);
    const reader = new FileReader();
    reader.onload = (e) => {
      clearTimeout(timeout);
      resolve(e.target.result); // data:image/...;base64,...
    };
    reader.onerror = () => {
      clearTimeout(timeout);
      reject(new Error("Erro ao ler imagem"));
    };
    reader.readAsDataURL(file);
  });
}

// --- Upload de imagens para Open Arena (S3 + context) ---

async function requestPresignedUrl(fileName, workflowId) {
  const body = {
    is_rag_storage_request: false,
    workflow_id: workflowId || currentWorkflowId,
    files_names: [{ file_name: fileName, file_id: fileName }]
  };

  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      type: "API_REQUEST",
      url: FILE_UPLOAD_API,
      method: "POST",
      headers: {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json"
      },
      body: body
    }, (resp) => {
      if (!resp || resp.error) {
        reject(new Error(resp ? resp.error : "Sem resposta do file_upload"));
        return;
      }
      const data = resp.data;
      if (!data || !data.url || data.url.length === 0) {
        reject(new Error("Resposta file_upload invalida"));
        return;
      }
      const fileData = data.url[0];
      if (fileData.status !== "success") {
        reject(new Error("Upload rejeitado: " + (fileData.file_upload_message || "erro")));
        return;
      }
      resolve(fileData);
    });
  });
}

async function uploadImageToS3(presignedData, base64DataUrl, mimeType) {
  const { url: presignedUrlData } = presignedData;

  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      type: "S3_UPLOAD",
      presignedUrl: presignedUrlData.url,
      fields: presignedUrlData.fields,
      base64Data: base64DataUrl,
      fileName: presignedUrlData.file_name,
      mimeType: mimeType || "image/png"
    }, (resp) => {
      if (!resp || !resp.ok) {
        reject(new Error(resp ? resp.error : "Falha no upload S3"));
        return;
      }
      resolve({
        fileKey: presignedUrlData.file_name,
        s3Fields: presignedUrlData.fields
      });
    });
  });
}

async function uploadImageForAI(imageFile) {
  // 1. Obtem presigned URL
  const presignedData = await requestPresignedUrl(imageFile.name, currentWorkflowId);

  // 2. Upload para S3
  const mimeType = "image/" + (imageFile.ext === "jpg" ? "jpeg" : imageFile.ext);
  await uploadImageToS3(presignedData, imageFile.content, mimeType);

  // Retorna dados completos para ParseFile + SendMessageV3
  return {
    fileKey: presignedData.url.file_name,
    presignedUrl: presignedData.url  // {url, fields, file_name} — usado no ParseFile WS
  };
}

// --- WebSocket: ParseFile + SendMessageV3 (para imagens nativas) ---

function sendWithImages(query, uploadResults, convId, aiMsgEl) {
  return new Promise((resolve, reject) => {
    const wsUrl = WS_URL + "?Authorization=" + token;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      reject(new Error("Falha ao conectar WebSocket: " + e.message));
      return;
    }

    let fullAnswer = "";
    let newConvId = convId;
    let parseIndex = 0;
    let resolved = false;

    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        ws.close();
        reject(new Error("WebSocket timeout (90s)"));
      }
    }, 90000);

    function done(result) {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      try { ws.close(); } catch (_) {}
      resolve(result);
    }

    function fail(err) {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      try { ws.close(); } catch (_) {}
      reject(err);
    }

    function parseNextFile() {
      if (parseIndex >= uploadResults.length) {
        // Todos os arquivos parseados — envia mensagem
        sendChatMessage();
        return;
      }
      const r = uploadResults[parseIndex];
      ws.send(JSON.stringify({
        workflow_id: currentWorkflowId,
        presigned_url: r.presignedUrl,
        action: "ParseFile"
      }));
    }

    function sendChatMessage() {
      const msg = {
        action: "SendMessageV3",
        workflow_id: currentWorkflowId,
        query: query,
        is_persistence_allowed: true,
        context: {
          input_type: "file_uuid",
          value: uploadResults.map(r => r.fileKey)
        }
      };
      if (convId) msg.conversation_id = convId;
      ws.send(JSON.stringify(msg));
    }

    ws.onopen = () => {
      parseNextFile();
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        // ParseFile response
        if (data.file_parse) {
          parseIndex++;
          parseNextFile();
          return;
        }

        // Stream started
        if (data.system_status === "stream_started") {
          if (data.conversation_id) newConvId = data.conversation_id;
          return;
        }

        // Stream complete
        if (data.system_status === "stream_complete" || data.system_status === "conversation_stored") {
          if (data.system_status === "stream_complete") {
            done({ answer: fullAnswer, conversationId: newConvId });
          }
          return;
        }

        // Heartbeat
        if (data.action === "heartbeat") {
          ws.send(JSON.stringify({ message: "pong" }));
          return;
        }

        // Streaming answer chunks
        const modelKey = Object.keys(data).find(k =>
          k.includes("anthropic") || k.includes("claude") || k.includes("gpt") || k.includes("openai")
        );
        if (modelKey && data[modelKey].answer) {
          fullAnswer += data[modelKey].answer;
          // Atualiza UI progressivamente (streaming)
          if (aiMsgEl) {
            setAiMsgContent(aiMsgEl, fullAnswer);
          }
          return;
        }
      } catch (_) {
        // Frame nao-JSON — ignora
      }
    };

    ws.onerror = () => {
      fail(new Error("WebSocket erro de conexao"));
    };

    ws.onclose = (event) => {
      if (!resolved && fullAnswer) {
        done({ answer: fullAnswer, conversationId: newConvId });
      } else if (!resolved) {
        fail(new Error("WebSocket fechou inesperadamente (code " + event.code + ")"));
      }
    };
  });
}

// --- OCR via Tesseract.js (extracao de texto de imagens) ---

async function initOCR() {
  if (ocrWorker) return ocrWorker;

  // Verifica se Tesseract esta disponivel
  if (typeof Tesseract === "undefined") {
    ocrAvailable = false;
    console.warn("[IA Browser] Tesseract.js nao encontrado — OCR indisponivel");
    return null;
  }

  try {
    ocrWorker = await Tesseract.createWorker("eng", 1, {
      workerPath: chrome.runtime.getURL("tesseract/worker.min.js"),
      corePath: chrome.runtime.getURL("tesseract/tesseract-core-simd.wasm.js"),
      langPath: chrome.runtime.getURL("tesseract/")
    });
    ocrAvailable = true;
    console.log("[IA Browser] OCR inicializado (Tesseract.js)");
    return ocrWorker;
  } catch (e) {
    ocrAvailable = false;
    ocrWorker = null;
    console.error("[IA Browser] Falha ao inicializar OCR:", e.message);
    return null;
  }
}

async function extractTextFromImage(base64DataUrl) {
  const worker = await initOCR();
  if (!worker) return { text: "", error: "OCR indisponivel" };

  try {
    // Timeout de 30s para imagens complexas
    const result = await Promise.race([
      worker.recognize(base64DataUrl),
      new Promise((_, reject) => setTimeout(() => reject(new Error("OCR_TIMEOUT")), 30000))
    ]);

    const text = (result.data.text || "").trim();
    if (!text) return { text: "", error: null, empty: true };

    return { text: text, error: null, empty: false };
  } catch (e) {
    if (e.message === "OCR_TIMEOUT") {
      return { text: "", error: "OCR timeout (imagem muito complexa)" };
    }
    return { text: "", error: "Erro OCR: " + e.message };
  }
}

async function handleFileSelect(event) {
  const files = event.target.files;
  if (!files || files.length === 0) return;
  await processFiles(Array.from(files));
  fileInput.value = ""; // Reset para permitir re-selecao do mesmo arquivo
}

function handleFileDrop(event) {
  event.preventDefault();
  chatArea.classList.remove("drag-over");
  const files = event.dataTransfer.files;
  if (!files || files.length === 0) return;
  processFiles(Array.from(files));
}

function handlePaste(event) {
  const items = event.clipboardData && event.clipboardData.items;
  if (!items) return;

  const files = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) {
        // Imagem colada do clipboard (screenshot) vem sem nome util
        if (file.type.startsWith("image/") && (!file.name || file.name === "image.png")) {
          const ext = file.type.split("/")[1] === "jpeg" ? "jpg" : file.type.split("/")[1];
          const timestamp = new Date().toISOString().replace(/[:.]/g, "-").substring(0, 19);
          const named = new File([file], "colagem-" + timestamp + "." + ext, { type: file.type });
          files.push(named);
        } else {
          files.push(file);
        }
      }
    }
  }

  if (files.length > 0) {
    // Nao previne default se so tem texto (permite paste de texto normal no input)
    event.preventDefault();
    processFiles(files);
  }
}

async function processFiles(files) {
  for (const file of files) {
    const validation = await validateFile(file);

    if (!validation.valid) {
      addFileError(validation.error);
      continue;
    }

    try {
      const content = await readFileContent(file, validation.ext);

      const isImage = IMAGE_EXTENSIONS.has(validation.ext);
      const fileObj = {
        name: validation.name,
        ext: validation.ext,
        size: file.size,
        content: content,
        isImage: isImage,
        ocrText: null,       // Texto extraido por OCR (null = nao processado)
        ocrStatus: "pending"  // pending | processing | done | error | empty | unavailable
      };

      uploadedFiles.push(fileObj);
      renderFilePreview();
      updateContextSuggestions();

      // Roda OCR em background para imagens
      if (isImage) {
        fileObj.ocrStatus = "processing";
        renderFilePreview();

        const ocrResult = await extractTextFromImage(content);

        if (ocrResult.error === "OCR indisponivel") {
          fileObj.ocrStatus = "unavailable";
        } else if (ocrResult.error) {
          fileObj.ocrStatus = "error";
          fileObj.ocrError = ocrResult.error;
        } else if (ocrResult.empty) {
          fileObj.ocrStatus = "empty";
        } else {
          fileObj.ocrStatus = "done";
          fileObj.ocrText = ocrResult.text;
        }

        renderFilePreview();
      } else {
        fileObj.ocrStatus = "not_image";
      }
    } catch (err) {
      addFileError("'" + validation.name + "': " + err.message);
    }
  }
}

function removeFile(index) {
  uploadedFiles.splice(index, 1);
  renderFilePreview();
  updateContextSuggestions();
}

function renderFilePreview() {
  filePreview.innerHTML = "";
  if (uploadedFiles.length === 0) {
    filePreview.classList.remove("visible");
    btnFile.classList.remove("has-files");
    return;
  }

  filePreview.classList.add("visible");
  btnFile.classList.add("has-files");

  uploadedFiles.forEach((f, i) => {
    const chip = document.createElement("div");
    chip.className = f.isImage ? "file-chip file-chip-image" : "file-chip";

    if (f.isImage && f.content) {
      const thumb = document.createElement("img");
      thumb.className = "file-chip-thumb";
      thumb.src = f.content;
      thumb.alt = f.name;
      chip.appendChild(thumb);
    }

    const nameSpan = document.createElement("span");
    nameSpan.className = "file-chip-name";
    nameSpan.textContent = f.name;
    nameSpan.title = f.name;

    const sizeSpan = document.createElement("span");
    sizeSpan.className = "file-chip-size";
    sizeSpan.textContent = formatFileSize(f.size);

    // OCR status badge para imagens
    if (f.isImage) {
      const ocrBadge = document.createElement("span");
      ocrBadge.className = "ocr-badge";

      if (f.ocrStatus === "processing") {
        ocrBadge.className += " ocr-processing";
        ocrBadge.textContent = "Extraindo texto...";
      } else if (f.ocrStatus === "done" && f.ocrText) {
        ocrBadge.className += " ocr-done";
        ocrBadge.textContent = "OCR: " + f.ocrText.length + " chars";
        ocrBadge.title = f.ocrText.substring(0, 200);
      } else if (f.ocrStatus === "empty") {
        ocrBadge.className += " ocr-empty";
        ocrBadge.textContent = "Sem texto detectado";
      } else if (f.ocrStatus === "error") {
        ocrBadge.className += " ocr-error";
        ocrBadge.textContent = f.ocrError || "Erro OCR";
      } else if (f.ocrStatus === "unavailable") {
        ocrBadge.className += " ocr-unavailable";
        ocrBadge.textContent = "OCR indisponivel";
      }

      if (f.ocrStatus !== "pending") {
        chip.appendChild(ocrBadge);
      }
    }

    const removeBtn = document.createElement("button");
    removeBtn.className = "file-chip-remove";
    removeBtn.textContent = "\u00D7";
    removeBtn.title = "Remover";
    removeBtn.addEventListener("click", () => removeFile(i));

    chip.appendChild(nameSpan);
    chip.appendChild(sizeSpan);
    chip.appendChild(removeBtn);
    filePreview.appendChild(chip);
  });
}

function addFileError(msg) {
  const chip = document.createElement("div");
  chip.className = "file-chip-error";
  chip.textContent = msg;
  filePreview.classList.add("visible");
  filePreview.appendChild(chip);
  // Remove apos 5s
  setTimeout(() => {
    if (chip.parentNode) chip.remove();
    if (uploadedFiles.length === 0 && filePreview.children.length === 0) {
      filePreview.classList.remove("visible");
    }
  }, 5000);
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + "B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + "KB";
  return (bytes / 1024 / 1024).toFixed(1) + "MB";
}

// --- DOM helpers ---

function addSystemMsg(text) {
  const div = document.createElement("div");
  div.className = "system-msg";
  div.textContent = text;
  chatArea.appendChild(div);
  chatArea.scrollTop = chatArea.scrollHeight;
  saveChatHistory();
}

function addUserMsg(text) {
  removeOnboardingIfNeeded();
  const div = document.createElement("div");
  div.className = "user-msg";
  div.textContent = text;
  chatArea.appendChild(div);
  chatArea.scrollTop = chatArea.scrollHeight;
  saveChatHistory();
}

function addAiMsgStart() {
  const div = document.createElement("div");
  div.className = "ai-msg";
  const label = document.createElement("div");
  label.className = "label";
  label.textContent = "Open Arena";
  div.appendChild(label);
  const content = document.createElement("span");
  content.className = "loading-dots";
  content.textContent = "Processando";
  div.appendChild(content);
  chatArea.appendChild(div);
  chatArea.scrollTop = chatArea.scrollHeight;
  return div;
}

function setAiMsgContent(el, text) {
  el.innerHTML = "";
  const label = document.createElement("div");
  label.className = "label";
  label.textContent = "Open Arena";
  el.appendChild(label);
  const content = document.createElement("div");
  content.className = "md-content";
  content.innerHTML = renderMarkdown(text);
  el.appendChild(content);
  chatArea.scrollTop = chatArea.scrollHeight;
  saveChatHistory();
}

/** Parser Markdown leve — converte texto em HTML seguro */
function renderMarkdown(text) {
  if (!text) return "";
  let html = text;

  // Sanitiza HTML perigoso (previne XSS)
  html = html.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Blocos de codigo (``` ... ```)
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const langTag = lang ? '<span class="code-lang">' + lang + '</span>' : "";
    return '<pre>' + langTag + '<code>' + code.trimEnd() + '</code></pre>';
  });

  // Codigo inline (`...`)
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');

  // Tabelas
  html = html.replace(/((?:\|.+\|\n?)+)/g, (tableBlock) => {
    const rows = tableBlock.trim().split("\n").filter(r => r.trim());
    if (rows.length < 2) return tableBlock;
    let tbl = '<table>';
    rows.forEach((row, i) => {
      // Pula linha separadora (|---|---|)
      if (/^\|[\s\-:|]+\|$/.test(row.trim())) return;
      const cells = row.split("|").filter((c, idx, arr) => idx > 0 && idx < arr.length - 1);
      const tag = i === 0 ? "th" : "td";
      tbl += '<tr>' + cells.map(c => '<' + tag + '>' + c.trim() + '</' + tag + '>').join("") + '</tr>';
    });
    tbl += '</table>';
    return tbl;
  });

  // Headings (## ...)
  html = html.replace(/^#### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // Blockquotes (&gt; ...)
  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

  // Horizontal rule (---)
  html = html.replace(/^---$/gm, '<hr>');

  // Bold + Italic (***text*** ou ___text___)
  html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  // Bold (**text** ou __text__)
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');
  // Italic (*text* ou _text_)
  html = html.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, '<em>$1</em>');
  html = html.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, '<em>$1</em>');

  // Links [text](url)
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // Listas nao-ordenadas (- item ou * item)
  html = html.replace(/((?:^[\-\*] .+\n?)+)/gm, (block) => {
    const items = block.trim().split("\n").map(l => '<li>' + l.replace(/^[\-\*] /, "") + '</li>');
    return '<ul>' + items.join("") + '</ul>';
  });

  // Listas ordenadas (1. item)
  html = html.replace(/((?:^\d+\. .+\n?)+)/gm, (block) => {
    const items = block.trim().split("\n").map(l => '<li>' + l.replace(/^\d+\. /, "") + '</li>');
    return '<ol>' + items.join("") + '</ol>';
  });

  // Paragrafos (linhas duplas)
  html = html.replace(/\n{2,}/g, '</p><p>');
  // Line breaks simples
  html = html.replace(/\n/g, '<br>');

  // Wrap em paragrafo se nao comeca com tag de bloco
  if (!/^<(h[1-4]|pre|table|ul|ol|blockquote|hr)/.test(html.trim())) {
    html = '<p>' + html + '</p>';
  }

  // Limpa <p> vazios e <br> em excesso
  html = html.replace(/<p>\s*<\/p>/g, "");
  html = html.replace(/<br>\s*<br>/g, "<br>");

  return html;
}
