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
    prompt: "Analise os dados disponibilizados focando em: [descreva o que quer analisar, ex: performance, custos, tendencias de uso].\n\nCriterios:\n- Identifique padroes relevantes e anomalias\n- Apresente numeros e exemplos concretos dos dados\n- Destaque insights acionaveis\n- Ignore informacoes fora do foco solicitado",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[descreva o que quer analisar, ex: performance, custos, tendencias de uso]"
  },
  {
    id: "gerar-relatorio",
    title: "Gerar relatorio",
    prompt: "Gere um relatorio sobre: [descreva o tema/foco do relatorio].\n\nAudiencia: [tecnico | executivo | time geral]\n\nEstrutura obrigatoria:\n1. **Titulo** do relatorio\n2. **Resumo Executivo** (3-5 linhas)\n3. **Analise Detalhada** (organize por topicos relevantes ao foco)\n4. **Conclusoes** (fatos objetivos encontrados)\n5. **Recomendacoes de Acao** (priorizadas: Alta/Media/Baixa)\n\nRegras:\n- Foque APENAS no tema solicitado — ignore dados fora do escopo\n- Use dados concretos do contexto fornecido (pagina, arquivos, rede)\n- Se houver network requests, analise apenas os relevantes ao tema\n- Formate com Markdown rico (tabelas, listas, negrito)",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[descreva o tema/foco do relatorio]",
    autoDownload: true
  },
  {
    id: "comparar-info",
    title: "Comparar informacoes",
    prompt: "Compare as informacoes disponibilizadas focando em: [descreva o que quer comparar, ex: antes vs depois, versao A vs B, opcao 1 vs opcao 2].\n\nCriterios:\n- Organize em tabela comparativa quando possivel\n- Destaque diferencas criticas em negrito\n- Liste semelhancas e diferencas separadamente\n- Conclua com recomendacao de qual opcao/abordagem e melhor e por que",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[descreva o que quer comparar, ex: antes vs depois, versao A vs B, opcao 1 vs opcao 2]"
  },
  // --- Dev Tools & Exploracao ---
  {
    id: "explorar-api",
    category: "dev",
    title: "Explorar API",
    prompt: "Voce e um engenheiro de APIs investigando uma plataforma web. Com base na pagina capturada e nas network requests disponiveis, faca uma analise tecnica completa:\n\n1. **Endpoints descobertos**: liste TODAS as URLs de API encontradas nas network requests (ignore assets CSS/JS/fontes). Para cada endpoint: metodo HTTP, URL, status, content-type.\n\n2. **Padrao REST**: identifique o padrao base da API (ex: /v1/recurso). Infira outros endpoints que provavelmente existem mas nao foram capturados (CRUD completo).\n\n3. **Autenticacao**: como a API autentica? (Bearer token, cookie, API key). Onde o token e enviado?\n\n4. **Estrutura de dados**: com base nos endpoints e na pagina, infira o schema dos recursos principais (campos, tipos, relacoes).\n\n5. **Documentacao**: sugira URLs provaveis de Swagger/OpenAPI (/docs, /openapi.json, /v1/docs, /swagger-ui).\n\n6. **Exemplo pratico**: gere um exemplo de curl funcional para os endpoints mais uteis encontrados (use placeholder [TOKEN] para o bearer).\n\n7. **Proximos passos**: o que o dev deveria testar para entender melhor esta API?\n\nSeja tecnico e direto. Foque nos dados concretos das network requests, nao em suposicoes genericas.",
    requires: "page_or_file",
    directSend: true
  },
  {
    id: "debug-avancado",
    category: "dev",
    title: "Debug avancado",
    prompt: "Voce e um senior developer fazendo troubleshooting. Com base nos erros de console, network requests e conteudo da pagina capturada, faca uma analise profunda:\n\n1. **Mapa de erros**: agrupe todos os erros por categoria (JS runtime, network, CORS, auth, rendering)\n2. **Cadeia causal**: identifique qual erro veio primeiro e quais sao consequencia (efeito domino)\n3. **Requests suspeitas**: destaque requests com status >= 400, tempo de resposta alto, ou padroes anomalos\n4. **Headers relevantes**: analise headers de auth, CORS, cache, rate-limit\n5. **Hipotese de causa raiz**: com base em todos os dados, qual e a causa mais provavel?\n6. **Plano de acao**: passos concretos para resolver, ordenados por impacto\n7. **Comandos uteis**: gere cURLs, queries de log, ou scripts que ajudem a investigar mais\n\nUse os dados reais capturados. Nao generalize.",
    requires: "page_or_file",
    directSend: true
  },
  {
    id: "buscar-workflow",
    category: "dev",
    title: "Buscar Workflow",
    prompt: null,
    requires: "none",
    directSend: false,
    placeholder: "Nome do agent (ex: servicenow, datadog, github, teams)"
  },
  // --- Integracoes MCP (GitHub, ServiceNow, Datadog) ---
  // Prompts alinhados com as ferramentas reais de cada MCP server.
  // Se a chain tiver MCP habilitado: a IA executa a acao via tool call.
  // Se nao tiver: a IA gera o template estruturado para copiar/colar.
  {
    id: "github-geral",
    category: "integracoes",
    title: "GitHub",
    targetWorkflow: "d9881f0c-da13-48a6-98e9-377b4a71ed2a",
    prompt: "[sua pergunta sobre GitHub — ex: liste meus repos, busque issues, veja PRs abertos]",
    requires: "none",
    directSend: false,
    placeholder: "[sua pergunta sobre GitHub — ex: liste meus repos, busque issues, veja PRs abertos]"
  },
  {
    id: "github-criar-issue",
    category: "integracoes",
    title: "Criar issue GitHub",
    targetWorkflow: "d9881f0c-da13-48a6-98e9-377b4a71ed2a",
    prompt: "Crie uma issue no GitHub com base no contexto capturado.\n\nRepositorio: [owner/repo]\n\nUse a tool create_issue (ou add_issue_comment se a issue ja existir) com:\n- **title**: titulo conciso e descritivo do problema\n- **body**: descricao com contexto, passos para reproduzir (se bug), comportamento esperado vs atual. Inclua stack traces de erros de console em code blocks.\n- **labels**: [\"bug\"] ou [\"enhancement\"] conforme o caso\n\nSe nao tiver acesso ao MCP GitHub, gere o conteudo formatado para eu criar manualmente:\n- Titulo\n- Body (Markdown completo)\n- Labels sugeridas",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[owner/repo]"
  },
  {
    id: "github-revisar-pr",
    category: "integracoes",
    title: "Revisar PR",
    targetWorkflow: "d9881f0c-da13-48a6-98e9-377b4a71ed2a",
    prompt: "Revise o conteudo desta pagina como um Pull Request.\n\nFoco: [seguranca | performance | boas praticas | geral]\n\nSe tiver acesso ao MCP GitHub, use get_pull_request para obter detalhes e create_pending_pull_request_review + add_pull_request_review_comment_to_pending_review para postar comentarios.\n\nPara cada ponto encontrado:\n1. Arquivo e trecho relevante\n2. Tipo: bug, seguranca, performance, estilo, sugestao\n3. Severidade: critica / media / baixa\n4. Sugestao de correcao com codigo\n\nFormate como um code review profissional.",
    requires: "page",
    directSend: false,
    placeholder: "[seguranca | performance | boas praticas | geral]"
  },
  {
    id: "servicenow-geral",
    category: "integracoes",
    title: "ServiceNow",
    targetWorkflow: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
    prompt: "[sua pergunta sobre ServiceNow — ex: busque incidentes recentes, status do INC123, crie um ticket]",
    requires: "none",
    directSend: false,
    placeholder: "[sua pergunta sobre ServiceNow — ex: busque incidentes recentes, status do INC123, crie um ticket]"
  },
  {
    id: "servicenow-criar-incidente",
    category: "integracoes",
    title: "Abrir incidente",
    targetWorkflow: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
    prompt: "Crie um incidente no ServiceNow com base nos erros e informacoes capturados.\n\nServico afetado: [nome do servico ou aplicacao]\n\nUse a tool create_incident com os campos:\n- **short_description**: resumo em 1 linha do problema\n- **description**: descricao detalhada com: timeline, erros encontrados (stack traces), URLs afetadas, impacto observado\n- **category**: Software / Hardware / Network\n- **urgency**: 1-Critical / 2-High / 3-Medium / 4-Low\n- **impact**: 1-High / 2-Medium / 3-Low\n- **assignment_group**: sugerido com base no tipo de erro\n\nSe nao tiver acesso ao MCP ServiceNow, gere todos os campos formatados para eu criar manualmente no portal.",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[nome do servico ou aplicacao]"
  },
  {
    id: "datadog-geral",
    category: "integracoes",
    title: "Datadog",
    targetWorkflow: "c2e646f1-c904-4fdf-9515-e454ff5daf9e",
    prompt: "[sua pergunta sobre Datadog — ex: metricas do servico X, logs de erro recentes, alertas ativos]",
    requires: "none",
    directSend: false,
    placeholder: "[sua pergunta sobre Datadog — ex: metricas do servico X, logs de erro recentes, alertas ativos]"
  },
  {
    id: "datadog-correlacionar",
    category: "integracoes",
    title: "Correlacionar logs",
    targetWorkflow: "c2e646f1-c904-4fdf-9515-e454ff5daf9e",
    prompt: "Investigue os erros capturados nesta pagina usando o Datadog.\n\nServico/App: [nome do servico no Datadog]\n\nSe tiver acesso ao MCP Datadog, execute:\n1. get_logs com query: `service:[servico] status:error` nos ultimos 30 minutos\n2. list_metrics para identificar metricas de latencia e error rate do servico\n3. search_events para eventos recentes (deploys, alertas, mudancas de infra)\n\nCom os resultados, faca:\n- **Correlacao**: relacione os erros do browser com logs/metricas do backend\n- **Timeline**: ordene os eventos cronologicamente\n- **Causa raiz**: hipotese baseada nos dados\n- **Proximos passos**: acoes recomendadas\n\nSe nao tiver acesso ao MCP, gere as queries prontas na sintaxe Datadog para eu executar manualmente (ex: `service:nome status:error @http.status_code:>=400`).",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[nome do servico no Datadog]"
  },
  {
    id: "datadog-alertas",
    category: "integracoes",
    title: "Criar monitor",
    targetWorkflow: "c2e646f1-c904-4fdf-9515-e454ff5daf9e",
    prompt: "Sugira monitors/alertas para o Datadog com base nos problemas identificados.\n\nServico: [nome do servico]\n\nSe tiver acesso ao MCP Datadog, use validate_monitor para validar cada definicao antes de sugerir.\n\nPara cada monitor:\n- **Nome**: titulo descritivo\n- **Tipo**: metric / log / apm / synthetic\n- **Query**: sintaxe real Datadog (ex: `avg(last_5m):avg:trace.servlet.request.duration{service:nome} > 2`)\n- **Thresholds**: warning e critical com valores concretos\n- **Mensagem**: template com variaveis Datadog ({{host.name}}, {{value}})\n- **Tags**: service, env, team\n- **Justificativa**: por que este monitor teria detectado o problema atual\n\nPriorize monitors que teriam prevenido ou detectado os problemas encontrados.",
    requires: "page_or_file",
    directSend: false,
    placeholder: "[nome do servico]"
  }
];

let currentWorkflowId = DEFAULT_WORKFLOW_ID;
let token = null;
let pageContext = null;
let conversationId = null;
let mcpConversationIds = {};      // per-agent conversation IDs (nao interfere na chain principal)
let pendingTargetWorkflow = null; // sticky: set por MCP selector ou Quick Action, persiste ate o usuario trocar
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
const inputGithubToken = document.getElementById("inputGithubToken");
const btnSaveGithubToken = document.getElementById("btnSaveGithubToken");
const githubTokenStatus = document.getElementById("githubTokenStatus");
const btnSettings = document.getElementById("btnSettings");
const settingsPanel = document.getElementById("settingsPanel");
const btnConsole = document.getElementById("btnConsole");
const btnNetwork = document.getElementById("btnNetwork");
const btnWebSocket = document.getElementById("btnWebSocket");
const captureInfo = document.getElementById("captureInfo");
const btnDevTools = document.getElementById("btnDevTools");
const devToolsPanel = document.getElementById("devToolsPanel");
const dtTokenInfo = document.getElementById("dtTokenInfo");
const dtTokenDecoded = document.getElementById("dtTokenDecoded");
const dtNetworkList = document.getElementById("dtNetworkList");
const dtNetCount = document.getElementById("dtNetCount");
const errorAlert = document.getElementById("errorAlert");
const btnGuide = document.getElementById("btnGuide");
const guidePanel = document.getElementById("guidePanel");
const guideContent = document.getElementById("guideContent");

let consoleLogs = null;
let networkLogs = null;
let wsFrames = null;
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
let pendingAutoDownload = false; // Flag para auto-download apos resposta da IA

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
  btnSaveGithubToken.addEventListener("click", saveGithubToken);
  document.getElementById("btnSaveDdApiKey").addEventListener("click", saveDdApiKey);
  document.getElementById("btnSaveDdAppKey").addEventListener("click", saveDdAppKey);
  document.getElementById("btnSaveAdoOrg").addEventListener("click", saveAdoOrg);
  document.getElementById("btnLoginM365").addEventListener("click", startMsalLogin);
  document.getElementById("btnSettingsMsalLogin").addEventListener("click", startMsalLogin);
  document.getElementById("btnLoginAdo").addEventListener("click", startAdoLogin);
  document.getElementById("btnClearAdo").addEventListener("click", clearAdoCredentials);
  btnSettings.addEventListener("click", () => settingsPanel.classList.toggle("open"));
  btnConsole.addEventListener("click", captureConsole);
  btnNetwork.addEventListener("click", captureNetwork);
  btnWebSocket.addEventListener("click", captureWebSocket);
  document.getElementById("btnMcpProbe").addEventListener("click", runMcpProbeInChat);
  btnNewChat.addEventListener("click", startNewChat);
  btnSettingsCreds.addEventListener("click", saveCredentialsFromSettings);
  btnHistory.addEventListener("click", toggleHistoryPanel);
  btnClearHistory.addEventListener("click", clearAllHistory);

  // Guide panel
  btnGuide.addEventListener("click", toggleGuidePanel);
  guidePanel.addEventListener("click", function(e) {
    var link = e.target.closest("[data-section]");
    if (link) {
      e.preventDefault();
      var target = guidePanel.querySelector("#" + link.dataset.section);
      if (target) {
        target.open = true;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  });

  // Dev Tools — event delegation (CSP bloqueia onclick inline)
  btnDevTools.addEventListener("click", toggleDevToolsPanel);
  var dtPanel = document.getElementById("devToolsPanel");
  if (dtPanel) {
    addSystemMsg("[DEBUG] DevTools panel encontrado, listener registrado.");
    dtPanel.addEventListener("click", function(e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      var id = btn.id;
      addSystemMsg("[DEBUG] Clique no DevTools: id=" + id);
      if (id === "btnCopyBearer") copyTokenToClipboard();
      else if (id === "btnDecodeToken") decodeTokenDisplay();
      else if (id === "btnProbeApi") probeApiEndpoints();
      else if (id === "btnTestM365") testMcpAgent("65a0eef0-b2b9-4714-b46a-9bfd2ac6845e", "M365 Agent");
      else if (id === "btnTestGithub") testMcpAgent("d9881f0c-da13-48a6-98e9-377b4a71ed2a", "GitHub Agent");
      else if (id === "btnProbeMcp") probeMcpServerDirect();
      else if (id === "btnBatchTest") batchTestM365Params();
    });
  } else {
    addSystemMsg("[DEBUG] ERRO: devToolsPanel NAO encontrado!");
  }
  document.getElementById("btnExport").addEventListener("click", exportConversation);

  // Quick Actions — delegated click on qa-cards
  chatArea.addEventListener("click", (e) => {
    const card = e.target.closest(".qa-card");
    if (card && card.dataset.action) {
      executeQuickAction(card.dataset.action);
      return;
    }
    // Botao de download de relatorio (persistido no historico)
    const dlBtn = e.target.closest(".btn-download-report");
    if (dlBtn) {
      const contentEl = dlBtn.closest(".md-content");
      if (contentEl) downloadReportFromContent(contentEl);
      return;
    }
    // Botao de copiar resposta da IA
    const copyBtn = e.target.closest(".btn-copy-ai");
    if (copyBtn) {
      const aiMsg = copyBtn.closest(".ai-msg");
      if (aiMsg) copyAiMessage(copyBtn, aiMsg);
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
  renderMcpAgentsList();
  renderMcpSelector();
  startPageMonitor();
  await checkToken();
  await checkMsalToken();
  startMsalExpiryWatcher();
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
  conv.mcpConversationIds = mcpConversationIds;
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
  mcpConversationIds = conv.mcpConversationIds || {};
  for (const msg of conv.messages) {
    if (msg.type === "user") {
      addUserMsg(msg.text);
    } else if (msg.type === "ai") {
      const div = document.createElement("div");
      div.className = "ai-msg";
      const label = document.createElement("div");
      const isMcpLabel = msg.label && msg.label !== "Open Arena";
      label.className = "label" + (isMcpLabel ? " mcp-label" : "");
      label.textContent = msg.label || "Open Arena";
      div.appendChild(label);
      const content = document.createElement("div");
      content.className = "md-content";
      content.innerHTML = msg.html;
      div.appendChild(content);
      const actions = document.createElement("div");
      actions.className = "ai-msg-actions";
      actions.innerHTML = '<button type="button" class="btn-copy-ai" title="Copiar resposta">&#128203; Copiar</button>';
      div.appendChild(actions);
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
      conv.mcpConversationIds = mcpConversationIds;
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
    mcpConversationIds: {},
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
  mcpConversationIds = {};
  saveConversations();
  return newConv;
}

function startNewChat() {
  saveCurrentAndCreateNew();
  chatArea.innerHTML = "";
  uploadedFiles = [];
  pendingTargetWorkflow = null;
  renderFilePreview();
  renderOnboardingActions();
  updateContextSuggestions();
  renderMcpSelector();
  updateInputPlaceholder();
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
      current.mcpConversationIds = mcpConversationIds;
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
  pendingTargetWorkflow = null;
  renderFilePreview();
  restoreConversationToDOM(target);
  renderMcpSelector();
  updateInputPlaceholder();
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
    current.mcpConversationIds = mcpConversationIds;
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

  // Instrucao one-time para MCP que requer config externa
  if (action.id.startsWith("github-")) {
    chrome.storage.local.get(["githubMcpConfigured"], (data) => {
      if (!data.githubMcpConfigured) {
        addSystemMsg(
          "Primeira vez usando GitHub MCP: configure seu Personal Access Token (PAT) " +
          "no AI Platform antes de usar. Acesse: aiplatform.thomsonreuters.com > " +
          "AI Experiences > GitHub Agent > insira seu PAT no campo solicitado. " +
          "Isso so precisa ser feito uma vez.",
          "github-setup"
        );
        chrome.storage.local.set({ githubMcpConfigured: true });
      }
    });
  }

  // Skill routing: seta pendingTargetWorkflow para MCP Quick Actions
  if (action.targetWorkflow && isMcpAgent(action.targetWorkflow)) {
    pendingTargetWorkflow = action.targetWorkflow;
    renderMcpSelector();
    updateInputPlaceholder();
  }

  // Acoes especiais (nao enviam para IA)
  if (action.id === "buscar-workflow") {
    inputField.value = "/buscar ";
    inputField.disabled = false;
    btnSend.disabled = false;
    inputField.focus();
    return;
  }

  if (action.autoDownload) pendingAutoDownload = true;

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
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#128736;</span> Dev Tools</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card" data-action="buscar-workflow"><span class="qa-title">Buscar Workflow</span><span class="qa-desc">Descobre agents na plataforma</span></button>' +
        '<button type="button" class="qa-card" data-action="explorar-api"><span class="qa-title">Explorar API</span><span class="qa-desc">Descobre endpoints e schemas</span></button>' +
        '<button type="button" class="qa-card" data-action="debug-avancado"><span class="qa-title">Debug avancado</span><span class="qa-desc">Analise profunda de erros</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#128279;</span> MCP Skills</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card qa-card-mcp" data-action="github-geral"><span class="qa-title">GitHub</span><span class="qa-desc">Repos, issues, PRs, code search</span></button>' +
        '<button type="button" class="qa-card qa-card-mcp" data-action="servicenow-geral"><span class="qa-title">ServiceNow</span><span class="qa-desc">Incidentes, tickets, status</span></button>' +
        '<button type="button" class="qa-card qa-card-mcp" data-action="datadog-geral"><span class="qa-title">Datadog</span><span class="qa-desc">Metricas, logs, alertas</span></button>' +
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

  // Dev Tools — aparecem quando ha network capturado
  if (networkLogs && networkLogs.length > 0 && pageContext) {
    chips.push({ id: "explorar-api", icon: "&#128736;", label: "Explorar API" });
  }

  // Integracoes MCP — aparecem quando ha erros ou network capturados
  const hasErrors = (consoleLogs || []).some(l => l.type === "ERROR" || l.type === "REJECTION");
  const hasFailedRequests = (networkLogs || []).some(l => l.status && l.status >= 400);

  if (hasErrors || hasFailedRequests) {
    chips.push({ id: "github-criar-issue", icon: "&#128025;", label: "Criar issue" });
    chips.push({ id: "servicenow-criar-incidente", icon: "&#127384;", label: "Abrir incidente" });
  }
  if ((hasErrors || hasFailedRequests) && (pageContext || uploadedFiles.length > 0)) {
    chips.push({ id: "datadog-correlacionar", icon: "&#128201;", label: "Correlacionar Datadog" });
  }
  if (pageContext) {
    chips.push({ id: "github-revisar-pr", icon: "&#128269;", label: "Revisar PR" });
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
    chrome.storage.local.get(["workflowId", "githubPat", "ddApiKey", "ddAppKey", "adoOrgName", "adoPat", "adoProject", "adoTeam", "msalToken", "msalTokenExp"], (data) => {
      if (data.workflowId) {
        currentWorkflowId = data.workflowId;
        inputWorkflow.value = data.workflowId;
        workflowStatus.textContent = "Chain: " + data.workflowId.substring(0, 8) + "...";
      } else {
        inputWorkflow.value = DEFAULT_WORKFLOW_ID;
        workflowStatus.textContent = "Chain padrao (automatizador)";
      }
      if (data.githubPat) {
        githubPat = data.githubPat;
        inputGithubToken.value = data.githubPat;
        githubTokenStatus.textContent = "GitHub PAT salvo (" + data.githubPat.substring(0, 7) + "...)";
      }
      if (data.ddApiKey) {
        ddApiKey = data.ddApiKey;
        document.getElementById("inputDdApiKey").value = data.ddApiKey;
        document.getElementById("ddApiKeyStatus").textContent = "DD-API-KEY salva (" + data.ddApiKey.substring(0, 6) + "...)";
      }
      if (data.ddAppKey) {
        ddAppKey = data.ddAppKey;
        document.getElementById("inputDdAppKey").value = data.ddAppKey;
        document.getElementById("ddAppKeyStatus").textContent = "DD-APP-KEY salva (" + data.ddAppKey.substring(0, 6) + "...)";
      }
      if (data.adoOrgName) {
        adoOrgName = data.adoOrgName;
        document.getElementById("inputAdoOrg").value = data.adoOrgName;
      }
      if (data.adoPat) {
        adoPat = data.adoPat;
        document.getElementById("inputAdoPat").value = data.adoPat;
      }
      if (data.adoProject) {
        adoProject = data.adoProject;
        document.getElementById("inputAdoProject").value = data.adoProject;
      }
      if (data.adoTeam) {
        adoTeam = data.adoTeam;
        document.getElementById("inputAdoTeam").value = data.adoTeam;
      }
      if (adoOrgName && adoPat) {
        document.getElementById("adoOrgStatus").textContent = "ADO: " + adoOrgName + " (PAT: " + adoPat.substring(0, 6) + "...)";
        updateAdoStatus();
      }
      if (data.msalToken && data.msalTokenExp && Date.now() / 1000 < data.msalTokenExp - 300) {
        msalToken = data.msalToken;
        updateMsalStatus(true);
      }
      refreshMcpConfigStatus();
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

let githubPat = null;
let ddApiKey = null;
let ddAppKey = null;
let adoOrgName = null;
let adoPat = null;
let adoProject = null;
let adoTeam = null;
let msalToken = null;

function saveGithubToken() {
  const pat = inputGithubToken.value.trim();
  if (!pat) {
    githubTokenStatus.textContent = "Informe o token.";
    return;
  }
  githubPat = pat;
  chrome.storage.local.set({ githubPat: pat }, () => {
    githubTokenStatus.textContent = "GitHub PAT salvo (" + pat.substring(0, 7) + "...)";
    refreshMcpConfigStatus();
  });
}

function saveDdApiKey() {
  const key = document.getElementById("inputDdApiKey").value.trim();
  if (!key) { document.getElementById("ddApiKeyStatus").textContent = "Informe a API Key."; return; }
  ddApiKey = key;
  chrome.storage.local.set({ ddApiKey: key }, () => {
    document.getElementById("ddApiKeyStatus").textContent = "DD-API-KEY salva (" + key.substring(0, 6) + "...)";
    refreshMcpConfigStatus();
  });
}

function saveDdAppKey() {
  const key = document.getElementById("inputDdAppKey").value.trim();
  if (!key) { document.getElementById("ddAppKeyStatus").textContent = "Informe a Application Key."; return; }
  ddAppKey = key;
  chrome.storage.local.set({ ddAppKey: key }, () => {
    document.getElementById("ddAppKeyStatus").textContent = "DD-APP-KEY salva (" + key.substring(0, 6) + "...)";
    refreshMcpConfigStatus();
  });
}

function saveAdoOrg() {
  const org = document.getElementById("inputAdoOrg").value.trim();
  const pat = document.getElementById("inputAdoPat").value.trim();
  const project = document.getElementById("inputAdoProject").value.trim();
  const team = document.getElementById("inputAdoTeam").value.trim();
  const statusEl = document.getElementById("adoOrgStatus");
  if (!org || !pat) { statusEl.textContent = "Org Name e PAT sao obrigatorios."; return; }
  adoOrgName = org;
  adoPat = pat;
  adoProject = project || null;
  adoTeam = team || null;
  chrome.storage.local.set({ adoOrgName: org, adoPat: pat, adoProject: project || "", adoTeam: team || "" }, () => {
    statusEl.textContent = "ADO salvo: " + org + " (PAT: " + pat.substring(0, 6) + "...)" + (project ? " | Proj: " + project : "") + (team ? " | Team: " + team : "");
    refreshMcpConfigStatus();
  });
}

function clearAdoCredentials() {
  adoOrgName = null;
  adoPat = null;
  adoProject = null;
  adoTeam = null;
  chrome.storage.local.remove(["adoOrgName", "adoPat", "adoProject", "adoTeam"], () => {
    document.getElementById("inputAdoOrg").value = "";
    document.getElementById("inputAdoPat").value = "";
    document.getElementById("inputAdoProject").value = "";
    document.getElementById("inputAdoTeam").value = "";
    document.getElementById("adoOrgStatus").textContent = "ADO limpo.";
    updateAdoStatus();
    refreshMcpConfigStatus();
    addSystemMsg("Credenciais Azure DevOps removidas.");
  });
}

function startAdoLogin() {
  const btn = document.getElementById("btnLoginAdo");
  if (btn) { btn.disabled = true; btn.textContent = "..."; }

  // Se ja tem org, abre direto na pagina de tokens
  const hasOrg = adoOrgName && adoOrgName.length > 0;
  const msgPayload = hasOrg
    ? { type: "START_ADO_LOGIN", tokensPage: true, org: adoOrgName }
    : { type: "START_ADO_LOGIN", tokensPage: false };

  if (hasOrg) {
    addSystemMsg("Abrindo Azure DevOps tokens (" + adoOrgName + ")...\n" +
      "Se ja tem um PAT, ele sera capturado automaticamente.\n" +
      "Se precisa criar um novo:\n" +
      "1. Clique **+ New Token**\n" +
      "2. Name: `IA Browser`, Scopes: **Full access**\n" +
      "3. Clique **Create** — o token sera capturado automaticamente");
  } else {
    addSystemMsg("Abrindo Azure DevOps...\n" +
      "1. Faca login com sua conta corporativa\n" +
      "2. A **org** sera detectada automaticamente da URL\n" +
      "3. Depois abra: Perfil (canto superior direito) → **Personal access tokens**\n" +
      "4. Clique **+ New Token** → Name: `IA Browser`, Scopes: **Full access** → **Create**");
  }

  chrome.runtime.sendMessage(msgPayload, () => {
    // Polling: verifica se org e PAT foram capturados
    let elapsed = 0;
    const maxWait = 600; // 10 min (usuario pode precisar criar PAT)
    const check = setInterval(() => {
      elapsed += 3;
      const remaining = maxWait - elapsed;
      const min = Math.floor(remaining / 60);
      const sec = remaining % 60;
      if (btn) btn.textContent = min + ":" + (sec < 10 ? "0" : "") + sec;

      chrome.runtime.sendMessage({ type: "GET_ADO_CREDENTIALS" }, (resp) => {
        if (!resp) return;

        // Auto-preencher campos do Settings conforme dados chegam
        if (resp.org && !adoOrgName) {
          adoOrgName = resp.org;
          const orgInput = document.getElementById("inputAdoOrg");
          if (orgInput) orgInput.value = resp.org;
          addSystemMsg("Org detectada: **" + resp.org + "**");

          // Agora que temos a org, redirecionar para pagina de tokens
          chrome.runtime.sendMessage({ type: "START_ADO_LOGIN", tokensPage: true, org: resp.org });
          addSystemMsg("Redirecionando para pagina de tokens...\n" +
            "Clique **+ New Token** → Name: `IA Browser`, Scopes: **Full access** → **Create**");
        }

        if (resp.pat && !adoPat) {
          adoPat = resp.pat;
          const patInput = document.getElementById("inputAdoPat");
          if (patInput) patInput.value = resp.pat;
          const statusEl = document.getElementById("adoOrgStatus");
          if (statusEl) statusEl.textContent = "ADO: " + (adoOrgName || "?") + " (PAT: " + resp.pat.substring(0, 6) + "...)";
          refreshMcpConfigStatus();
          addSystemMsg("PAT capturado! Azure DevOps configurado.\n" +
            "Org: **" + (adoOrgName || "?") + "** | PAT: `" + resp.pat.substring(0, 6) + "...`\n" +
            "Selecione Azure DevOps no seletor de agents para usar.");
        }

        // Ambos capturados — para polling
        if (adoOrgName && adoPat) {
          clearInterval(check);
          if (btn) { btn.disabled = false; btn.textContent = "ADO"; btn.classList.add("authenticated"); }
        }
      });
    }, 3000);

    // Timeout
    setTimeout(() => {
      clearInterval(check);
      if (btn) { btn.disabled = false; btn.textContent = "ADO"; }
      if (!adoPat) {
        addSystemMsg("Timeout login ADO (10 min)." +
          (adoOrgName ? " Org capturada (" + adoOrgName + ") mas PAT nao detectado. Cole o PAT manualmente nas configuracoes." : " Tente novamente."));
      }
    }, maxWait * 1000);
  });
}

function updateAdoStatus() {
  const btn = document.getElementById("btnLoginAdo");
  if (btn) {
    if (adoOrgName && adoPat) {
      btn.classList.add("authenticated");
    } else {
      btn.classList.remove("authenticated");
    }
  }
}

function refreshMcpConfigStatus() {
  // Atualiza requiresConfig dinamicamente com base nas credenciais salvas
  const dd = MCP_AGENTS["c2e646f1-c904-4fdf-9515-e454ff5daf9e"];
  if (dd) dd.requiresConfig = !(ddApiKey && ddAppKey);
  const ado = MCP_AGENTS["689f22d1-0617-44cf-9845-57e2af81fb31"];
  if (ado) ado.requiresConfig = !(adoOrgName && adoPat);
  const m365 = MCP_AGENTS["65a0eef0-b2b9-4714-b46a-9bfd2ac6845e"];
  if (m365) m365.requiresConfig = !msalToken;
  renderMcpSelector();
  renderMcpAgentsList();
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

// --- MSAL (Microsoft 365) token ---

async function checkMsalToken() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "GET_MSAL_TOKEN" }, (response) => {
      if (response && response.token) {
        msalToken = response.token;
        updateMsalStatus(true);
      } else {
        msalToken = null;
        updateMsalStatus(false);
      }
      resolve();
    });
  });
}

function updateMsalStatus(authenticated) {
  const status = document.getElementById("msalTokenStatus");
  const btn = document.getElementById("btnLoginM365");
  const details = document.getElementById("msalTokenDetails");
  const expiry = document.getElementById("msalTokenExpiry");
  const scopes = document.getElementById("msalTokenScopes");

  if (authenticated && msalToken) {
    if (status) { status.textContent = "Autenticado"; status.style.color = "#4caf50"; }
    if (btn) btn.classList.add("authenticated");

    // Decodificar JWT para mostrar expiracao e info
    try {
      const parts = msalToken.split(".");
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      const expDate = new Date(payload.exp * 1000);
      const remaining = Math.max(0, Math.floor((payload.exp - Date.now() / 1000) / 60));
      if (expiry) expiry.textContent = "Expira: " + expDate.toLocaleTimeString() + " (~" + remaining + " min)";
      if (scopes) {
        const scp = payload.scp || payload.scope || "";
        if (scp) scopes.textContent = "Scopes: " + (typeof scp === "string" ? scp.split(" ").slice(0, 4).join(", ") + "..." : scp);
      }
      if (details) details.style.display = "block";
    } catch (e) {
      if (details) details.style.display = "none";
    }
  } else {
    if (status) { status.textContent = "Nao autenticado"; status.style.color = ""; }
    if (btn) btn.classList.remove("authenticated");
    if (details) details.style.display = "none";
  }
}

function isMsalTokenExpired() {
  if (!msalToken) return true;
  try {
    const parts = msalToken.split(".");
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return Date.now() / 1000 > payload.exp - 300;
  } catch { return true; }
}

let msalLoginInProgress = false;

function startMsalLogin() {
  // Evitar duplo-click / dupla chamada
  if (msalLoginInProgress) return;
  msalLoginInProgress = true;

  const btn = document.getElementById("btnLoginM365");
  const btnSettings = document.getElementById("btnSettingsMsalLogin");
  btn.disabled = true;
  if (btnSettings) btnSettings.disabled = true;
  addSystemMsg("Abrindo autenticacao Microsoft... Aguarde o token MSAL.");

  let elapsed = 0;
  const maxWait = 300; // 5 min (inclui SSO + PingID)
  btn.textContent = "5:00";

  function resetButtons() {
    msalLoginInProgress = false;
    btn.disabled = false;
    btn.textContent = "M365";
    if (btnSettings) btnSettings.disabled = false;
  }

  chrome.runtime.sendMessage({ type: "START_MSAL_LOGIN" }, () => {
    const countdown = setInterval(() => {
      elapsed += 2;
      const remaining = maxWait - elapsed;
      const min = Math.floor(remaining / 60);
      const sec = remaining % 60;
      btn.textContent = min + ":" + (sec < 10 ? "0" : "") + sec;
    }, 2000);

    const check = setInterval(async () => {
      const resp = await new Promise((r) =>
        chrome.runtime.sendMessage({ type: "GET_MSAL_TOKEN" }, r)
      );
      if (resp && resp.token) {
        clearInterval(check);
        clearInterval(countdown);
        msalToken = resp.token;
        resetButtons();
        updateMsalStatus(true);
        refreshMcpConfigStatus();
        startMsalExpiryWatcher(); // reinicia watcher com novo token
        addSystemMsg("Microsoft 365 autenticado! Token MSAL capturado (~73 min validade).");
      }
    }, 2000);

    setTimeout(() => {
      clearInterval(check);
      clearInterval(countdown);
      resetButtons();
      addSystemMsg("Timeout de login M365 (5 min). Tente novamente.");
    }, maxWait * 1000);
  });
}

/**
 * Monitor periodico de expiracao do MSAL token.
 * Verifica a cada 5 min. Quando faltam <10 min para expirar,
 * avisa o usuario e atualiza o status. Quando expira, limpa o token
 * e marca M365 como requiresConfig.
 */
let msalExpiryWatcher = null;
function startMsalExpiryWatcher() {
  if (msalExpiryWatcher) clearInterval(msalExpiryWatcher);
  msalExpiryWatcher = setInterval(() => {
    if (!msalToken) return;
    try {
      const parts = msalToken.split(".");
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      const remaining = Math.floor((payload.exp - Date.now() / 1000) / 60);

      if (remaining <= 0) {
        // Token expirou
        msalToken = null;
        updateMsalStatus(false);
        refreshMcpConfigStatus();
        addSystemMsg("Token M365 expirou. Clique em M365 para re-autenticar.", "mcp-config-warn");
      } else if (remaining <= 10) {
        // Aviso: expirando em breve
        updateMsalStatus(true); // atualiza countdown no Settings
        addSystemMsg("Token M365 expira em ~" + remaining + " min. Re-autentique em breve.", "mcp-config-warn");
      } else {
        // Apenas atualiza o countdown no Settings
        updateMsalStatus(true);
      }
    } catch (e) { /* ignora */ }
  }, 5 * 60 * 1000); // a cada 5 minutos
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

function toggleGuidePanel() {
  const isOpen = guidePanel.classList.toggle("open");
  btnGuide.classList.toggle("active", isOpen);
  if (isOpen) {
    settingsPanel.classList.remove("open");
    devToolsPanel.classList.remove("open");
    btnDevTools.classList.remove("active");
    historyPanel.classList.remove("open");
    btnHistory.classList.remove("active");
    if (!guideContent.innerHTML) {
      guideContent.innerHTML = buildGuideHTML();
    }
  }
}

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
      addSystemMsg("Pagina interna do navegador — nao permite captura. Navegue para um site.");
    } else if (errMsg.includes("No tab with id")) {
      addSystemMsg("Aba foi fechada durante a captura. Tente novamente.");
    } else {
      addSystemMsg("Nao foi possivel capturar a pagina: " + errMsg);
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

    // Tenta chrome.debugger primeiro (captura erros reais do DevTools, incluindo SW, CSP, etc.)
    let debuggerLogs = null;
    try {
      debuggerLogs = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: "CAPTURE_CONSOLE", tabId: tab.id }, (resp) => {
          if (resp && resp.logs && resp.logs.length > 0) resolve(resp.logs);
          else if (resp && resp.error) reject(new Error(resp.error));
          else resolve(null);
        });
      });
    } catch (e) {
      // Debugger falhou (ex: pagina protegida) — continua com fallback
      console.warn("[IA Browser] Debugger falhou, usando fallback:", e.message);
    }

    // Fallback: content script (captura logs futuros via override de console.*)
    let scriptLogs = [];
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["devtools-capture.js"]
      });
      if (results && results[0] && results[0].result) {
        scriptLogs = results[0].result;
      }
    } catch (e) {
      // Content script falhou — ok se debugger funcionou
    }

    // Combina: debugger (erros do browser) + content script (logs JS da pagina)
    const combined = [];
    const seen = new Set();

    for (const log of (debuggerLogs || [])) {
      const key = log.type + "|" + log.message.substring(0, 80);
      if (!seen.has(key)) { seen.add(key); combined.push(log); }
    }
    for (const log of scriptLogs) {
      const key = log.type + "|" + log.message.substring(0, 80);
      if (!seen.has(key)) { seen.add(key); combined.push(log); }
    }

    if (combined.length > 0) {
      consoleLogs = combined;
      btnConsole.classList.add("active");
      updateCaptureInfo();
      const sources = [];
      if (debuggerLogs && debuggerLogs.length > 0) sources.push(debuggerLogs.length + " via DevTools");
      if (scriptLogs.length > 0) sources.push(scriptLogs.length + " via script");
      addSystemMsg("Console capturado: " + combined.length + " logs (" + sources.join(" + ") + ")");
      checkForErrors();
    } else if (debuggerLogs !== null || scriptLogs.length > 0) {
      consoleLogs = [];
      btnConsole.classList.add("active");
      addSystemMsg("Console limpo — nenhum log encontrado nesta pagina.");
    } else {
      consoleLogs = [];
      btnConsole.classList.add("active");
      addSystemMsg("Console listener ativado. Interaja com a pagina e capture novamente para ver os logs.");
    }
  } catch (err) {
    const msg = err.message || "";
    if (msg.includes("Cannot access") || msg.includes("chrome://") || msg.includes("edge://")) {
      addSystemMsg("Esta pagina nao permite captura de console (pagina interna do navegador). Navegue para um site e tente novamente.");
    } else if (msg.includes("No tab with id") || msg.includes("Missing host permission")) {
      addSystemMsg("Nao foi possivel acessar esta pagina. Verifique se a aba esta carregada.");
    } else {
      addSystemMsg("Nao foi possivel capturar console: " + msg);
    }
  } finally {
    btnConsole.disabled = false;
    btnConsole.textContent = "Console";
  }
}

// --- Network Capture ---

async function captureNetwork(forceReload) {
  btnNetwork.disabled = true;
  btnNetwork.textContent = "...";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("Nenhuma aba ativa");

    // Se forceReload === true, limpa logs antigos, recarrega a pagina e espera
    if (forceReload === true) {
      btnNetwork.textContent = "Reload...";
      await new Promise((r) =>
        chrome.runtime.sendMessage({ type: "CLEAR_NETWORK_LOGS", tabId: tab.id }, r)
      );
      await chrome.tabs.reload(tab.id);
      // Espera a pagina carregar e as requests serem capturadas
      await new Promise((resolve) => {
        let waited = 0;
        const interval = setInterval(() => {
          waited += 500;
          btnNetwork.textContent = "Capturando... " + (waited / 1000).toFixed(1) + "s";
          if (waited >= 4000) { clearInterval(interval); resolve(); }
        }, 500);
      });
    }

    const resp = await new Promise((r) =>
      chrome.runtime.sendMessage({ type: "GET_NETWORK_LOGS", tabId: tab.id }, r)
    );
    if (resp && resp.logs) {
      networkLogs = resp.logs;

      // Se nao ha logs e nao foi forceReload, oferece recarregar
      if (networkLogs.length === 0 && forceReload !== true) {
        btnNetwork.disabled = false;
        btnNetwork.textContent = "Rede";
        addSystemMsg(
          "Nenhuma request capturada. A extensao so registra requests feitas enquanto esta ativa. " +
          "Clique no botao abaixo para recarregar a pagina e capturar automaticamente.",
          "network-reload"
        );
        return;
      }

      btnNetwork.classList.add("active");
      updateCaptureInfo();
      addSystemMsg("Network capturado: " + networkLogs.length + " requests da aba ativa" +
        (forceReload ? " (apos reload)" : ""));
      if (devToolsPanel.classList.contains("open")) updateDevToolsNetwork();
      checkForErrors();
    }
  } catch (err) {
    addSystemMsg("Erro ao capturar network: " + err.message);
  } finally {
    btnNetwork.disabled = false;
    btnNetwork.textContent = "Rede";
  }
}

// --- WebSocket Capture ---

async function captureWebSocket() {
  btnWebSocket.disabled = true;
  btnWebSocket.textContent = "...";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("Nenhuma aba ativa");

    addSystemMsg("Capturando WebSocket frames por 8 segundos... Envie uma mensagem na pagina agora!");
    btnWebSocket.textContent = "Capturando...";

    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage({
        type: "CAPTURE_WEBSOCKET",
        tabId: tab.id,
        duration: 8000
      }, resolve);
    });

    if (resp && resp.error) {
      addSystemMsg("Erro WebSocket: " + resp.error);
      return;
    }

    if (resp && resp.frames) {
      wsFrames = resp.frames;
      const sent = wsFrames.filter(f => f.dir === "sent").length;
      const recv = wsFrames.filter(f => f.dir === "recv").length;
      const info = wsFrames.filter(f => f.dir === "info").length;

      btnWebSocket.classList.add("active");
      updateCaptureInfo();

      if (wsFrames.length === 0) {
        addSystemMsg("Nenhum frame WebSocket capturado. Certifique-se de que ha uma conexao WS ativa na pagina e envie uma mensagem durante a captura.");
      } else {
        addSystemMsg("WebSocket capturado: " + wsFrames.length + " frames (" + sent + " enviados, " + recv + " recebidos" + (info > 0 ? ", " + info + " info" : "") + ")");
      }
      updateContextSuggestions();
    }
  } catch (err) {
    addSystemMsg("Erro ao capturar WebSocket: " + err.message);
  } finally {
    btnWebSocket.disabled = false;
    btnWebSocket.textContent = "WS";
  }
}

// --- MCP Agent Diagnostico (teste isolado via WebSocket) ---

function testMcpAgent(workflowId, agentName) {
  if (!token) { addSystemMsg("Faca login Open Arena primeiro."); return; }

  const logEl = document.getElementById("dtMcpTestLog");
  logEl.textContent = "";
  const startTime = Date.now();

  function log(type, msg) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    const prefix = { info: "INFO", sent: "SENT", recv: "RECV", error: "ERR!", answer: "ANS " }[type] || "    ";
    logEl.textContent += "[" + elapsed + "s] " + prefix + " " + msg + "\n";
    logEl.scrollTop = logEl.scrollHeight;
  }

  const agentConfig = MCP_AGENTS[workflowId];
  if (!agentConfig) { log("error", "Agent nao encontrado: " + workflowId); return; }

  log("info", "=== Teste: " + agentName + " ===");
  log("info", "Workflow: " + workflowId);
  log("info", "OA Token: " + token.substring(0, 20) + "... (" + token.length + " chars)");

  // Verificar MSAL token para M365
  if (workflowId === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e") {
    if (msalToken) {
      try {
        const parts = msalToken.split(".");
        const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
        const rem = Math.floor((payload.exp - Date.now() / 1000) / 60);
        log("info", "MSAL Token: " + msalToken.substring(0, 20) + "... (" + msalToken.length + " chars)");
        log("info", "MSAL Expira: " + new Date(payload.exp * 1000).toISOString() + " (" + rem + " min restantes)");
        log("info", "MSAL Issuer: " + (payload.iss || "?"));
        if (rem <= 0) log("error", "MSAL TOKEN EXPIRADO!");
      } catch (e) { log("error", "MSAL decode falhou: " + e.message); }
    } else {
      log("error", "MSAL Token: AUSENTE — M365 pode falhar");
    }
  }

  // Construir modelparams — para M365 usa o parametro selecionado no dropdown
  let modelparams;
  const paramSelect = document.getElementById("selectTokenParam");
  const selectedParam = paramSelect ? paramSelect.value : "access_token";

  if (workflowId === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e" && msalToken && selectedParam !== "none") {
    log("info", "Parametro MSAL selecionado: " + selectedParam);
    const tokenObj = { [selectedParam]: msalToken };
    modelparams = {
      "tool_91fe1116110a4": {
        enable_tool_usage: "true",
        tool_permissions: { current_time_enhanced: { is_enabled: true, approval: "allow" } }
      },
      "tool_45392affeaf34": { enable_tool_usage: "true", ...tokenObj },
      "tool_becd4110d6e24": { enable_tool_usage: "true" },
      "tool_4bd7bd1063644": { enable_tool_usage: "true", ...tokenObj },
      "tool_18703305f7ab4": { enable_tool_usage: "true", ...tokenObj }
    };
  } else {
    if (workflowId === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e") {
      log("info", "Parametro: " + selectedParam + (selectedParam === "none" ? " (sem token)" : " (MSAL ausente)"));
    }
    modelparams = agentConfig.modelparams(githubPat);
  }

  const payload = {
    action: "SendMessageV3",
    workflow_id: workflowId,
    query: "Que horas sao agora?",
    is_persistence_allowed: true,
    modelparams: modelparams
  };

  log("sent", "Payload:");
  log("sent", JSON.stringify(payload, null, 2));

  // Conectar WebSocket
  const wsUrl = WS_URL + "?Authorization=" + token;
  log("info", "Conectando WebSocket...");

  let ws;
  try { ws = new WebSocket(wsUrl); } catch (e) {
    log("error", "WebSocket falhou: " + e.message);
    return;
  }

  let fullAnswer = "";

  ws.onopen = () => {
    log("info", "WebSocket CONECTADO — enviando mensagem");
    ws.send(JSON.stringify(payload));
  };

  ws.onmessage = (event) => {
    const raw = event.data;
    try {
      const data = JSON.parse(raw);

      if (data.action === "heartbeat") {
        log("info", "Heartbeat → pong");
        ws.send(JSON.stringify({ message: "pong" }));
        return;
      }
      if (data.system_status === "stream_started") {
        log("recv", "stream_started — conv_id: " + (data.conversation_id || "N/A"));
        return;
      }
      if (data.system_status === "stream_complete") {
        log("recv", "stream_complete");
        log("answer", "RESPOSTA COMPLETA: " + (fullAnswer || "(vazio)"));
        try { ws.close(); } catch (_) {}
        return;
      }
      if (data.error || data.system_status === "error") {
        log("error", "ERRO DO SERVER: " + JSON.stringify(data));
        try { ws.close(); } catch (_) {}
        return;
      }

      // Parse answer chunks e tool calls
      for (const key in data) {
        if (!data.hasOwnProperty(key)) continue;
        const node = data[key];
        if (node.answer) {
          fullAnswer += node.answer;
          log("recv", "[" + key + "] chunk: " + node.answer.substring(0, 150));
        }
        if (node.tool_use_request) {
          log("recv", "[" + key + "] TOOL CALL: " + node.tool_use_request.tool_name + " input: " + JSON.stringify(node.tool_use_request.tool_input).substring(0, 200));
        }
        if (node.tool_use_response) {
          log("recv", "[" + key + "] TOOL RESULT: " + JSON.stringify(node.tool_use_response).substring(0, 300));
        }
      }
    } catch (e) {
      log("recv", "Frame nao-JSON: " + raw.substring(0, 100));
    }
  };

  ws.onerror = () => { log("error", "WebSocket ERRO DE CONEXAO"); };

  ws.onclose = (event) => {
    log("info", "WebSocket FECHOU — code: " + event.code + " reason: " + (event.reason || "(vazio)"));
    if (!fullAnswer) log("error", "NENHUMA RESPOSTA RECEBIDA");
    log("info", "=== FIM DO TESTE (" + ((Date.now() - startTime) / 1000).toFixed(1) + "s) ===");
  };

  // Timeout
  setTimeout(() => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      log("error", "TIMEOUT 60s — fechando");
      try { ws.close(); } catch (_) {}
    }
  }, 60000);
}

// --- MCP Probe (via chat — botao na action bar) ---

async function runMcpProbeInChat() {
  if (!token) { addSystemMsg("Faca login Open Arena primeiro."); return; }

  // Determina qual agent probar: o selecionado no MCP selector, ou todos
  var targetWfId = pendingTargetWorkflow || null;
  var targetAgent = targetWfId ? MCP_AGENTS[targetWfId] : null;
  var agentName = targetAgent ? targetAgent.name : "Todos os Agents";

  addSystemMsg("MCP Probe: **" + agentName + "**...");
  var lines = [];

  // Lista de workflows a probar
  var workflowIds = targetWfId
    ? [[targetWfId, agentName]]
    : Object.entries(MCP_AGENTS).map(function(e) { return [e[0], e[1].name]; });

  var serverUrlsAll = new Set();

  for (var w = 0; w < workflowIds.length; w++) {
    var wfId = workflowIds[w][0];
    var wfName = workflowIds[w][1];
    lines.push("");
    lines.push("---");
    lines.push("## " + wfName + " (`" + wfId.substring(0, 8) + "...`)");

    // 1. Buscar config do workflow via API
    try {
      var wfResp = await fetch("https://aiopenarena.thomsonreuters.com/v2/workflow/" + wfId, {
        headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
      });
      if (wfResp.ok) {
        var wfData = await wfResp.json();
        var wfStr = JSON.stringify(wfData);
        lines.push("Workflow obtido (" + wfStr.length + " chars)");

        // Extrair TODOS os tool nodes (tool_*)
        var toolNodeRegex = /"(tool_[a-f0-9]+)"/g;
        var toolNodes = new Set();
        var tmatch;
        while ((tmatch = toolNodeRegex.exec(wfStr)) !== null) {
          toolNodes.add(tmatch[1]);
        }
        // Helper: encontra tool_id dentro da secao "components" (config real, nao layout visual)
        function findToolInComponents(str, tid) {
          // Prioridade 1: "components" section (tem model_params, tool_config, auth)
          var componentsIdx = str.indexOf('"components"');
          if (componentsIdx >= 0) {
            var inComponents = str.indexOf('"' + tid + '"', componentsIdx);
            if (inComponents >= 0) return inComponents;
          }
          // Prioridade 2: "template"."component_items" (estrutura alternativa)
          var templateIdx = str.indexOf('"component_items"');
          if (templateIdx >= 0) {
            var inTemplate = str.indexOf('"' + tid + '"', templateIdx);
            if (inTemplate >= 0) return inTemplate;
          }
          // Fallback: "id":"tool_xxx" (definicao visual do node)
          var nodePattern = '"id":"' + tid + '"';
          var altPattern = '"id": "' + tid + '"';
          var idx = str.indexOf(nodePattern);
          if (idx < 0) idx = str.indexOf(altPattern);
          if (idx >= 0) return idx;
          return str.indexOf(tid);
        }

        if (toolNodes.size > 0) {
          lines.push("**Tool nodes encontrados (" + toolNodes.size + "):**");
          toolNodes.forEach(function(tid) {
            var tidx = findToolInComponents(wfStr, tid);
            // Pega bloco amplo ao redor da config do componente
            var snippet = wfStr.substring(Math.max(0, tidx - 50), Math.min(wfStr.length, tidx + 2000));
            // Tentar extrair nome/label do tool
            var nameMatch = snippet.match(/"(?:name|label|title)"\s*:\s*"([^"]+)"/);
            var toolLabel = nameMatch ? nameMatch[1] : "?";
            // Extrair auth source
            var authMatch = snippet.match(/"auth"\s*:\s*\{[^}]*\}/);
            var authInfo = authMatch ? authMatch[0] : "";
            // Extrair tool_input_defaults
            var defaultsMatch = snippet.match(/"tool_input_defaults"\s*:\s*\[[^\]]*\]/);
            var defaultsInfo = defaultsMatch ? defaultsMatch[0] : "";
            // Extrair deployment URL (MCP server)
            var urlMatch = snippet.match(/https:\/\/aideployment-prod[^\s"]+/);
            var urlInfo = urlMatch ? urlMatch[0] : "";
            lines.push("- `" + tid + "` — " + toolLabel);
            if (authInfo) lines.push("  Auth: `" + authInfo + "`");
            if (urlInfo) lines.push("  URL: `" + urlInfo + "`");
            if (defaultsInfo) lines.push("  Defaults: `" + defaultsInfo + "`");
          });
        }

        // Extrair tool_config (endpoint + auth) de cada tool node
        if (toolNodes.size > 0) {
          lines.push("**tool_config (endpoint + auth) por tool:**");
          toolNodes.forEach(function(tid) {
            // Procurar tool_config proximo ao tool_id na secao components
            var tidx = findToolInComponents(wfStr, tid);
            var searchBlock = wfStr.substring(tidx, Math.min(wfStr.length, tidx + 4000));
            // Extrair bloco tool_config:{config:{...}}
            var tcIdx = searchBlock.indexOf('"tool_config"');
            if (tcIdx >= 0) {
              // Pega do tool_config ate 500 chars (captura endpoint, auth, tool_input_overrides)
              var tcBlock = searchBlock.substring(tcIdx, Math.min(searchBlock.length, tcIdx + 500));
              lines.push("- `" + tid + "`: `" + tcBlock.substring(0, 400) + "`");
            } else {
              lines.push("- `" + tid + "`: *sem tool_config (built-in)*");
            }
          });
        }

        // Config detalhada completa (apenas tool principal com tool_config)
        if (toolNodes.size > 0 && toolNodes.size <= 5) {
          lines.push("**Config detalhada dos tool nodes:**");
          toolNodes.forEach(function(tid) {
            var tidx = findToolInComponents(wfStr, tid);
            // Pega bloco amplo — 100 chars antes e 3500 depois para capturar tool_config completa
            var block = wfStr.substring(Math.max(0, tidx - 100), Math.min(wfStr.length, tidx + 3500));
            lines.push("```\n" + tid + ":\n" + block + "\n```");
          });
        }

        // Extrair TODAS as configs de auth (modelParam.<nome>)
        var authMatches = [];
        var authRegex = /"auth"\s*:\s*\{[^}]*"source"\s*:\s*"modelParam\.([^"]+)"/g;
        var match;
        while ((match = authRegex.exec(wfStr)) !== null) {
          var ctx = wfStr.substring(Math.max(0, match.index - 100), Math.min(wfStr.length, match.index + match[0].length + 80));
          authMatches.push({ param: match[1], context: ctx });
        }
        if (authMatches.length > 0) {
          lines.push("**Auth configs (modelParam):**");
          for (var am = 0; am < authMatches.length; am++) {
            lines.push("- **`" + authMatches[am].param + "`** => ..." + authMatches[am].context.substring(0, 200) + "...");
          }
        } else {
          lines.push("*Nenhuma auth modelParam encontrada*");
        }

        // Extrair auth secretsmanager (server-side managed)
        var smMatches = [];
        var smRegex = /"source"\s*:\s*"secretsmanager\.([^"]+)"/g;
        while ((match = smRegex.exec(wfStr)) !== null) {
          var smCtx = wfStr.substring(Math.max(0, match.index - 80), Math.min(wfStr.length, match.index + match[0].length + 80));
          smMatches.push({ secret: match[1], context: smCtx });
        }
        if (smMatches.length > 0) {
          lines.push("**Auth configs (secretsmanager — server-side):**");
          for (var sm = 0; sm < smMatches.length; sm++) {
            lines.push("- **`" + smMatches[sm].secret + "`** => ..." + smMatches[sm].context.substring(0, 200) + "...");
          }
          lines.push("*Nota: auth via secretsmanager e gerenciada pelo admin do AI Platform. Se o segredo nao esta configurado, o agent retorna erro NoneType.*");
        }

        // Extrair campos de input do usuario (modelparams com is_mandatory/title/description)
        var inputFieldRegex = /"title"\s*:\s*"([^"]+)"[^}]*"is_mandatory"\s*:\s*(true|false)/g;
        var inputFields = [];
        while ((match = inputFieldRegex.exec(wfStr)) !== null) {
          inputFields.push({ title: match[1], mandatory: match[2] === "true" });
        }
        // Tenta tambem ordem invertida
        var inputFieldRegex2 = /"is_mandatory"\s*:\s*(true|false)[^}]*"title"\s*:\s*"([^"]+)"/g;
        while ((match = inputFieldRegex2.exec(wfStr)) !== null) {
          inputFields.push({ title: match[2], mandatory: match[1] === "true" });
        }
        if (inputFields.length > 0) {
          lines.push("**Campos de input:**");
          for (var fi = 0; fi < inputFields.length; fi++) {
            lines.push("- " + (inputFields[fi].mandatory ? "**[OBRIGATORIO]** " : "[opcional] ") + inputFields[fi].title);
          }
        }

        // Extrair MCP server URLs (deployment URLs)
        var urlRegex = /https:\/\/aideployment-prod\.plexus\.gcs\.int\.thomsonreuters\.com\/[^\s"]+/g;
        var serverUrls = new Set();
        while ((match = urlRegex.exec(wfStr)) !== null) {
          serverUrls.add(match[0]);
        }
        if (serverUrls.size > 0) {
          lines.push("**MCP Server URLs:**");
          serverUrls.forEach(function(url) { lines.push("- `" + url + "`"); serverUrlsAll.add(url); });
        }

        // Procurar termos de auth/token
        var authTerms = ["access_token", "bearer", "pat", "api_key", "api-key", "org_name", "org-name", "password", "secret"];
        var termFound = [];
        for (var a = 0; a < authTerms.length; a++) {
          var searchLower = wfStr.toLowerCase();
          var termIdx = searchLower.indexOf(authTerms[a]);
          if (termIdx >= 0) {
            var termSnippet = wfStr.substring(Math.max(0, termIdx - 30), Math.min(wfStr.length, termIdx + 80));
            termFound.push("`" + authTerms[a] + "` => ..." + termSnippet + "...");
          }
        }
        if (termFound.length > 0) {
          lines.push("**Termos de auth encontrados:**");
          for (var tf = 0; tf < termFound.length; tf++) lines.push("- " + termFound[tf]);
        }

      } else {
        var errText = await wfResp.text().catch(function() { return ""; });
        lines.push("API retornou " + wfResp.status + ": " + errText.substring(0, 200));
      }
    } catch (e) {
      lines.push("Erro ao buscar workflow: " + e.message);
    }
  }

  // Probe direto nos MCP servers encontrados (HTTP)
  if (serverUrlsAll && serverUrlsAll.size > 0) {
    lines.push("");
    lines.push("---");
    lines.push("## Probe direto MCP Servers (HTTP)");
    var mcpInit = JSON.stringify({ jsonrpc: "2.0", method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "IA_Browser", version: "1.0" } }, id: 1 });
    var probeHeaders = [
      { label: "OA Bearer", h: { "Authorization": "Bearer " + token, "Content-Type": "application/json", "Accept": "text/event-stream, application/json" } },
      { label: "Sem auth", h: { "Content-Type": "application/json", "Accept": "text/event-stream, application/json" } }
    ];
    if (msalToken) probeHeaders.unshift({ label: "MSAL Bearer", h: { "Authorization": "Bearer " + msalToken, "Content-Type": "application/json", "Accept": "text/event-stream, application/json" } });

    for (var sUrl of serverUrlsAll) {
      for (var ph = 0; ph < probeHeaders.length; ph++) {
        try {
          var pResp = await fetch(sUrl, { method: "POST", headers: probeHeaders[ph].h, body: mcpInit });
          var pBody = await pResp.text().catch(function() { return ""; });
          var pIcon = pResp.status < 300 ? "OK" : "FAIL";
          lines.push("[" + pIcon + "] `" + sUrl.split("/").slice(-2).join("/") + "` + " + probeHeaders[ph].label + " => HTTP " + pResp.status + " " + pBody.substring(0, 200));
        } catch (e) {
          lines.push("[ERR] `" + sUrl.split("/").slice(-2).join("/") + "` + " + probeHeaders[ph].label + " => " + e.message);
        }
      }
    }
  }

  // Teste rapido de envio (so se um agent especifico estiver selecionado)
  if (targetWfId) {
    lines.push("");
    lines.push("---");
    lines.push("## Teste rapido de envio");
    addSystemMsg("Testando envio para " + agentName + "...");
    // Teste A: com modelparams (como nossa extensao envia)
    try {
      var testA = await testMcpAgentQuick(targetWfId, true);
      lines.push("**Teste A (com modelparams):** " + (testA.success ? "[OK] " + testA.answer.substring(0, 200) : "[FAIL] " + testA.error));
    } catch (e) {
      lines.push("**Teste A (com modelparams):** [ERR] " + e.message);
    }

    // Teste B: sem modelparams (como o Open Arena web provavelmente envia)
    try {
      var testB = await testMcpAgentQuick(targetWfId, false);
      lines.push("**Teste B (sem modelparams):** " + (testB.success ? "[OK] " + testB.answer.substring(0, 200) : "[FAIL] " + testB.error));
    } catch (e) {
      lines.push("**Teste B (sem modelparams):** [ERR] " + e.message);
    }

    // Diagnostico
    if (testA && !testA.success && testB && testB.success) {
      lines.push("");
      lines.push("**Diagnostico:** Funciona SEM modelparams! O problema e nos modelparams que enviamos.");
    } else if (testA && !testA.success && testB && !testB.success) {
      if ((testA.error || "").includes("NoneType") || (testB.error || "").includes("NoneType")) {
        lines.push("");
        lines.push("**Diagnostico:** Falha em ambos os modos. O erro NoneType indica problema server-side (Secrets Manager).");
        lines.push("Verifique se funciona pelo Open Arena web: `https://aiplatform.thomsonreuters.com/ai-platform/ai-experiences/use/" + targetWfId + "?chain_builder=true`");
      }
    }
  }

  addSystemMsg(lines.join("\n"));
}

// Teste rapido: envia "Que horas sao?" e verifica se recebe resposta
// useModelparams: true = envia modelparams completos, false = sem modelparams (simula Open Arena web)
function testMcpAgentQuick(wfId, useModelparams) {
  var agentConfig = MCP_AGENTS[wfId];
  // Se nao temos config, envia sem modelparams
  if (!agentConfig && useModelparams) return Promise.resolve({ success: false, error: "Agent nao configurado" });

  return new Promise(function(resolve) {
    var wsUrl = WS_URL + "?Authorization=" + token;
    var ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { resolve({ success: false, error: e.message }); return; }

    var answer = "";
    var resolved = false;
    var timeout = setTimeout(function() {
      if (!resolved) { resolved = true; try { ws.close(); } catch (_) {} resolve({ success: false, error: "Timeout 30s" + (answer ? " (parcial: " + answer.substring(0, 100) + ")" : "") }); }
    }, 30000);

    ws.onopen = function() {
      var payload = { action: "SendMessageV3", workflow_id: wfId, query: "Que horas sao agora?", is_persistence_allowed: false };
      if (useModelparams !== false && agentConfig) {
        payload.modelparams = agentConfig.modelparams(githubPat);
      }
      ws.send(JSON.stringify(payload));
    };

    ws.onmessage = function(event) {
      try {
        var data = JSON.parse(event.data);
        if (data.action === "heartbeat") { ws.send(JSON.stringify({ message: "pong" })); return; }
        if (data.system_status === "stream_complete") {
          resolved = true; clearTimeout(timeout); try { ws.close(); } catch (_) {}
          if (data.error && !answer) {
            resolve({ success: false, error: "Server: " + (typeof data.error === "string" ? data.error : JSON.stringify(data.error)).substring(0, 300) });
          } else {
            resolve({ success: answer ? true : false, answer: answer || "(sem resposta)", error: answer ? "" : "Nenhum texto recebido" });
          }
          return;
        }
        // Acumula texto de qualquer node de resposta (generic matching)
        var skipKeys = { system_status: 1, action: 1, conversation_id: 1, file_parse: 1, message: 1 };
        var nodeKey = Object.keys(data).find(function(k) {
          if (skipKeys[k]) return false;
          var val = data[k];
          if (!val || typeof val !== "object") return false;
          return val.answer !== undefined || val.message !== undefined || val.errorMessage ||
                 val.tool_use_request || val.tool_use_response ||
                 val.text !== undefined || val.content !== undefined;
        });
        if (nodeKey && data[nodeKey]) {
          if (data[nodeKey].errorMessage) {
            resolved = true; clearTimeout(timeout); try { ws.close(); } catch (_) {}
            resolve({ success: false, error: data[nodeKey].errorMessage.substring(0, 300) });
            return;
          }
          var chunk = data[nodeKey].answer !== undefined ? data[nodeKey].answer
                    : data[nodeKey].message !== undefined ? data[nodeKey].message
                    : data[nodeKey].text !== undefined ? data[nodeKey].text
                    : data[nodeKey].content !== undefined ? data[nodeKey].content : null;
          if (chunk) answer += chunk;
        }
        // stream_complete com error
        if (data.error && !answer) {
          resolved = true; clearTimeout(timeout); try { ws.close(); } catch (_) {}
          resolve({ success: false, error: "Server error: " + (typeof data.error === "string" ? data.error : JSON.stringify(data.error)).substring(0, 300) });
          return;
        }
      } catch (_) {}
    };

    ws.onerror = function() {
      if (!resolved) { resolved = true; clearTimeout(timeout); resolve({ success: false, error: "WebSocket error" }); }
    };
  });
}

// --- Probe direto MCP Server (testa auth HTTP sem passar pelo orchestrator) ---

async function probeMcpServerDirect() {
  addSystemMsg("[DEBUG] probeMcpServerDirect() chamada!");
  const logEl = document.getElementById("dtMcpTestLog");
  if (!logEl) return;
  logEl.textContent = "";
  const startTime = Date.now();

  function log(type, msg) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    const prefix = { info: "INFO", sent: "SENT", recv: "RECV", error: "ERR!", ok: " OK " }[type] || "    ";
    logEl.textContent += "[" + elapsed + "s] " + prefix + " " + msg + "\n";
    logEl.scrollTop = logEl.scrollHeight;
  }

  if (!token) { log("error", "Faca login Open Arena primeiro."); return; }

  const MCP_URLS = [
    { name: "Teams", url: "https://aideployment-prod.plexus.gcs.int.thomsonreuters.com/207870/teams-mcp-server/mcp/" },
    { name: "SharePoint", url: "https://aideployment-prod.plexus.gcs.int.thomsonreuters.com/207870/sharepoint-mcp-server/mcp/" },
    { name: "Outlook", url: "https://aideployment-prod.plexus.gcs.int.thomsonreuters.com/207870/outlook-mcp-server/mcp/" }
  ];

  const mcpInitMsg = {
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "IA_Browser_Probe", version: "1.0" }
    },
    id: 1
  };

  log("info", "=== Probe direto MCP Servers ===");
  log("info", "OA Token: " + token.substring(0, 20) + "...");
  log("info", "MSAL Token: " + (msalToken ? msalToken.substring(0, 20) + "..." : "AUSENTE"));

  // 1. Buscar config do workflow M365 via API (mostra parametros esperados)
  log("info", "--- Consultando config do workflow M365 ---");
  try {
    const wfResp = await fetch("https://aiopenarena.thomsonreuters.com/v2/workflow/65a0eef0-b2b9-4714-b46a-9bfd2ac6845e", {
      headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
    });
    if (wfResp.ok) {
      const wfData = await wfResp.json();
      log("ok", "Workflow config obtida! Analisando tool nodes...");
      // Procurar tool nodes e seus parametros
      const nodes = wfData.nodes || wfData.workflow_nodes || wfData.tools || [];
      const nodesObj = typeof nodes === "object" && !Array.isArray(nodes) ? nodes : {};
      const wfStr = JSON.stringify(wfData);
      // Procurar menções a token/auth nos campos
      const toolIds = ["tool_45392affeaf34", "tool_4bd7bd1063644", "tool_18703305f7ab4", "tool_91fe1116110a4", "tool_becd4110d6e24"];
      for (const tid of toolIds) {
        const idx = wfStr.indexOf(tid);
        if (idx >= 0) {
          const snippet = wfStr.substring(Math.max(0, idx - 50), Math.min(wfStr.length, idx + 400));
          log("info", tid + ": ..." + snippet + "...");
        }
      }
      // Procurar qualquer menção a access_token, msal, bearer, auth
      const authTerms = ["access_token", "msal", "bearer", "auth", "microsoft_token", "token_param", "credentials"];
      for (const term of authTerms) {
        const termIdx = wfStr.toLowerCase().indexOf(term);
        if (termIdx >= 0) {
          log("info", "Encontrado '" + term + "': ..." + wfStr.substring(Math.max(0, termIdx - 30), Math.min(wfStr.length, termIdx + 100)) + "...");
        }
      }
    } else {
      log("error", "Workflow API: " + wfResp.status + " " + (await wfResp.text()).substring(0, 200));
    }
  } catch (e) {
    log("error", "Workflow API falhou: " + e.message);
  }

  // 2. Testar cada combinacao: token x MCP server
  const authVariants = [
    { label: "MSAL Bearer", headers: { "Authorization": "Bearer " + (msalToken || ""), "Content-Type": "application/json" } },
    { label: "OA Bearer", headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" } },
    { label: "Sem auth", headers: { "Content-Type": "application/json" } }
  ];

  if (!msalToken) authVariants.splice(0, 1); // remove MSAL se ausente

  for (const server of MCP_URLS) {
    log("info", "--- " + server.name + " MCP Server ---");

    for (const auth of authVariants) {
      try {
        log("sent", server.name + " [" + auth.label + "] POST " + server.url);
        const resp = await fetch(server.url, {
          method: "POST",
          headers: auth.headers,
          body: JSON.stringify(mcpInitMsg)
        });
        const status = resp.status;
        const text = await resp.text().catch(() => "");
        const preview = text.substring(0, 200);
        if (status >= 200 && status < 300) {
          log("ok", server.name + " [" + auth.label + "] " + status + " OK — " + preview);
        } else {
          log("error", server.name + " [" + auth.label + "] " + status + " — " + preview);
        }
      } catch (e) {
        log("error", server.name + " [" + auth.label + "] FETCH ERROR: " + e.message);
      }
    }
  }

  // Tambem tenta SSE (GET com Accept: text/event-stream)
  log("info", "--- Tentando SSE (GET) no Teams server ---");
  for (const auth of authVariants) {
    try {
      const sseHeaders = { ...auth.headers, "Accept": "text/event-stream" };
      delete sseHeaders["Content-Type"];
      const resp = await fetch(MCP_URLS[0].url, { method: "GET", headers: sseHeaders });
      log(resp.ok ? "ok" : "error", "SSE [" + auth.label + "] " + resp.status);
    } catch (e) {
      log("error", "SSE [" + auth.label + "] " + e.message);
    }
  }

  log("info", "=== Probe completo ===");
}

// --- Batch test: descobre automaticamente o parametro MSAL correto ---

async function batchTestM365Params() {
  addSystemMsg("[DEBUG] batchTestM365Params() chamada!");
  const logEl = document.getElementById("dtMcpTestLog");
  if (!logEl) return;
  logEl.textContent = "";
  const startTime = Date.now();
  const btnBatch = document.getElementById("btnBatchTest");
  btnBatch.disabled = true;
  btnBatch.textContent = "Testando...";

  function log(type, msg) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    const prefix = { info: "INFO", sent: "SENT", recv: "RECV", error: "ERR!", ok: " OK ", result: ">>> " }[type] || "    ";
    logEl.textContent += "[" + elapsed + "s] " + prefix + " " + msg + "\n";
    logEl.scrollTop = logEl.scrollHeight;
  }

  if (!token) { log("error", "Faca login Open Arena primeiro."); btnBatch.disabled = false; btnBatch.textContent = "Auto-Descobrir Parametro"; return; }
  if (!msalToken) { log("error", "Faca login M365 primeiro."); btnBatch.disabled = false; btnBatch.textContent = "Auto-Descobrir Parametro"; return; }

  const PARAM_NAMES = ["access_token", "msal_access_token", "bearer_token", "Authorization", "microsoft_token", "token", "none"];
  const M365_WORKFLOW = "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e";
  const results = [];

  log("info", "=== Auto-Descoberta: testando " + PARAM_NAMES.length + " nomes de parametro ===");
  log("info", "MSAL Token: " + msalToken.substring(0, 20) + "... (" + msalToken.length + " chars)");
  log("info", "Cada teste conecta WebSocket, envia payload e espera resultado.");
  log("info", "Criterio: stream_started=OK, 401/error=FAIL");
  log("info", "");

  for (let i = 0; i < PARAM_NAMES.length; i++) {
    const paramName = PARAM_NAMES[i];
    btnBatch.textContent = (i + 1) + "/" + PARAM_NAMES.length;

    log("info", "--- Teste " + (i + 1) + "/" + PARAM_NAMES.length + ": parametro = '" + paramName + "' ---");

    const result = await testSingleParam(paramName, M365_WORKFLOW, log);
    results.push({ param: paramName, ...result });

    log(result.success ? "ok" : "error", "'" + paramName + "' => " + result.status);
    log("info", "");

    // Se encontrou sucesso, continua testando os outros para ter dados completos
  }

  // Resumo final
  log("info", "========================================");
  log("result", "RESULTADOS:");
  log("info", "========================================");
  const successParams = [];
  for (const r of results) {
    const icon = r.success ? "[OK]" : "[FAIL]";
    log("result", icon + " " + r.param.padEnd(20) + " => " + r.status);
    if (r.success) successParams.push(r.param);
  }
  log("info", "========================================");

  if (successParams.length > 0) {
    log("ok", "PARAMETRO(S) QUE FUNCIONAM: " + successParams.join(", "));
    log("info", "Recomendacao: usar '" + successParams[0] + "' nos modelparams de producao");

    // Auto-selecionar no dropdown
    const sel = document.getElementById("selectTokenParam");
    if (sel) sel.value = successParams[0];
  } else {
    log("error", "NENHUM parametro funcionou. Possiveis causas:");
    log("error", "  1. MSAL token expirado ou invalido");
    log("error", "  2. O orchestrator nao suporta passagem de MSAL via modelparams");
    log("error", "  3. Nome do parametro nao esta na lista testada");
  }

  btnBatch.disabled = false;
  btnBatch.textContent = "Auto-Descobrir Parametro";
}

function testSingleParam(paramName, workflowId, log) {
  return new Promise((resolve) => {
    const wsUrl = WS_URL + "?Authorization=" + token;
    let ws;
    try { ws = new WebSocket(wsUrl); } catch (e) {
      resolve({ success: false, status: "WS_CONNECT_FAIL: " + e.message });
      return;
    }

    let resolved = false;
    function done(result) {
      if (resolved) return;
      resolved = true;
      try { ws.close(); } catch (_) {}
      resolve(result);
    }

    // Build modelparams
    let modelparams;
    if (paramName === "none") {
      modelparams = {
        "tool_91fe1116110a4": { enable_tool_usage: "true", tool_permissions: { current_time_enhanced: { is_enabled: true, approval: "allow" } } },
        "tool_45392affeaf34": { enable_tool_usage: "true" },
        "tool_becd4110d6e24": { enable_tool_usage: "true" },
        "tool_4bd7bd1063644": { enable_tool_usage: "true" },
        "tool_18703305f7ab4": { enable_tool_usage: "true" }
      };
    } else {
      const tokenObj = { [paramName]: msalToken };
      modelparams = {
        "tool_91fe1116110a4": { enable_tool_usage: "true", tool_permissions: { current_time_enhanced: { is_enabled: true, approval: "allow" } } },
        "tool_45392affeaf34": { enable_tool_usage: "true", ...tokenObj },
        "tool_becd4110d6e24": { enable_tool_usage: "true" },
        "tool_4bd7bd1063644": { enable_tool_usage: "true", ...tokenObj },
        "tool_18703305f7ab4": { enable_tool_usage: "true", ...tokenObj }
      };
    }

    const payload = {
      action: "SendMessageV3",
      workflow_id: workflowId,
      query: "Que horas sao agora?",
      is_persistence_allowed: true,
      modelparams: modelparams
    };

    ws.onopen = () => {
      log("sent", "WS aberto — enviando com '" + paramName + "'");
      ws.send(JSON.stringify(payload));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        // Heartbeat
        if (data.action === "heartbeat") {
          ws.send(JSON.stringify({ message: "pong" }));
          return;
        }

        // Stream started = orchestrador aceitou, MAS nao garante que MCP conectou
        // Precisa esperar answer/tool_call/error real
        if (data.system_status === "stream_started") {
          log("recv", "stream_started (aguardando resposta real...)");
          return; // NAO resolve aqui — espera answer ou error
        }

        // Stream complete sem erros = sucesso real
        if (data.system_status === "stream_complete") {
          done({ success: true, status: "stream_complete (OK!)" });
          return;
        }

        // Erro
        if (data.error || data.system_status === "error") {
          const errStr = JSON.stringify(data).substring(0, 300);
          const is401 = errStr.includes("401") || errStr.includes("Unauthorized");
          log("error", "Server: " + errStr.substring(0, 200));
          done({ success: false, status: is401 ? "401 Unauthorized" : "error: " + errStr.substring(0, 100) });
          return;
        }

        // Resposta do agent com erro
        for (const key in data) {
          if (!data.hasOwnProperty(key)) continue;
          const node = data[key];
          if (node && node.errorMessage) {
            const errMsg = node.errorMessage;
            const is401 = errMsg.includes("401") || errMsg.includes("Unauthorized");
            log("error", "Agent error: " + errMsg.substring(0, 200));
            done({ success: false, status: is401 ? "401 Unauthorized" : "agent_error: " + errMsg.substring(0, 100) });
            return;
          }
          // Se recebeu answer chunk = sucesso
          if (node && node.answer !== undefined) {
            log("recv", "Answer chunk recebido!");
            done({ success: true, status: "answer_received (OK!)" });
            return;
          }
          // Tool call = sucesso (agent esta funcionando)
          if (node && node.tool_use_request) {
            log("recv", "Tool call: " + node.tool_use_request.tool_name);
            done({ success: true, status: "tool_call (MCP funcionando!)" });
            return;
          }
        }
      } catch (e) {
        // Frame nao-JSON — ignora
      }
    };

    ws.onerror = () => {
      done({ success: false, status: "WS_ERROR" });
    };

    ws.onclose = (event) => {
      done({ success: false, status: "WS_CLOSED code=" + event.code });
    };

    // Timeout de 45s por teste (401 geralmente volta em ~15-30s)
    setTimeout(() => {
      done({ success: false, status: "TIMEOUT_45s" });
    }, 45000);
  });
}

// --- API Probe (descobre endpoints da plataforma) ---

let apiProbeResults = null;

async function probeApiEndpoints() {
  if (!token) await checkToken();
  if (!token) {
    addSystemMsg("Faca login antes de explorar a API.");
    return;
  }

  const AGENTS_BASE = "https://aiopenarena-agents.thomsonreuters.com";
  const MAIN_BASE = "https://aiopenarena.thomsonreuters.com";
  const endpoints = [
    { label: "MCP Servers", url: AGENTS_BASE + "/v1/marketplace/mcp-servers" },
    { label: "Workflows (experiences)", url: MAIN_BASE + "/v2/workflow_trimmed?is_experience=true" },
    { label: "GitHub Agent (detalhe)", url: MAIN_BASE + "/v2/workflow/d9881f0c-da13-48a6-98e9-377b4a71ed2a" }
  ];

  addSystemMsg("Testando " + endpoints.length + " endpoints...");
  const results = [];

  for (const ep of endpoints) {
    try {
      const resp = await new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: "API_REQUEST",
          url: ep.url,
          method: "GET",
          headers: {
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json"
          }
        }, resolve);
      });

      if (resp && resp.data) {
        const json = JSON.stringify(resp.data);
        const preview = json.length > 500 ? json.substring(0, 500) + "..." : json;
        const count = Array.isArray(resp.data) ? resp.data.length + " itens" :
                      (resp.data.items ? resp.data.items.length + " itens" :
                      (resp.data.results ? resp.data.results.length + " itens" : "objeto"));
        results.push({ label: ep.label, status: resp.status || 200, count: count, data: resp.data, preview: preview });
      } else {
        const errMsg = resp ? (resp.error || "HTTP " + resp.status) : "Sem resposta";
        results.push({ label: ep.label, status: resp ? resp.status : 0, error: errMsg });
      }
    } catch (err) {
      results.push({ label: ep.label, status: 0, error: err.message });
    }
  }

  apiProbeResults = results;

  // Mostra resumo no chat
  let summary = "Resultado da exploracao de API:\n\n";
  for (const r of results) {
    if (r.error) {
      summary += "- " + r.label + ": " + r.error + "\n";
    } else {
      summary += "- " + r.label + ": HTTP " + r.status + " (" + r.count + ")\n";
    }
  }

  const aiMsg = addAiMsgStart();
  setAiMsgContent(aiMsg, summary + "\nDados completos anexados ao contexto. Pergunte a IA para analisar.");

  // Atualiza contexto suggestions
  updateContextSuggestions();
}

// --- Busca de Workflows (descobre agents disponiveis na plataforma) ---

async function searchWorkflows(searchTerm) {
  if (!token) await checkToken();
  if (!token) { addSystemMsg("Faca login antes de buscar workflows."); return; }

  searchTerm = (searchTerm || "").trim().toLowerCase();
  if (!searchTerm) {
    addSystemMsg("**Busca de Workflows**\n\nUse: `/buscar <termo>`\n\nExemplos:\n- `/buscar servicenow`\n- `/buscar datadog`\n- `/buscar github`\n- `/buscar agent`\n- `/buscar *` (lista todos)");
    return;
  }

  var showAll = searchTerm === "*" || searchTerm === "todos" || searchTerm === "all";
  addSystemMsg("Buscando " + (showAll ? "todos os workflows" : "\"" + searchTerm + "\"") + "...");

  try {
    // 1. Buscar lista de workflows + MCP Marketplace em paralelo
    const [wfResp, mcpResp] = await Promise.all([
      new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: "API_REQUEST",
          url: "https://aiopenarena.thomsonreuters.com/v2/workflow_trimmed?is_experience=true",
          method: "GET",
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
        }, resolve);
      }),
      new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: "API_REQUEST",
          url: "https://aiopenarena-agents.thomsonreuters.com/v1/marketplace/mcp-servers",
          method: "GET",
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
        }, resolve);
      })
    ]);

    // Processar workflows
    const workflows = [];
    if (wfResp && wfResp.data) {
      const wfList = Array.isArray(wfResp.data) ? wfResp.data : (wfResp.data.items || wfResp.data.results || []);
      wfList.forEach(w => { w._source = "workflow"; workflows.push(w); });
    }

    // Processar MCP Marketplace
    const mcpServers = [];
    if (mcpResp && mcpResp.data) {
      const mcpList = Array.isArray(mcpResp.data) ? mcpResp.data : (mcpResp.data.items || mcpResp.data.results || []);
      mcpList.forEach(m => { m._source = "mcp_marketplace"; mcpServers.push(m); });
    }

    if (workflows.length === 0 && mcpServers.length === 0) {
      addSystemMsg("Nenhum dado encontrado na plataforma.");
      return;
    }

    // 2. Filtrar por termo de busca
    const matches = workflows.filter(wf => {
      if (showAll) return true;
      const searchFields = [
        wf.title || wf.name || "",
        wf.description || "",
        wf.workflow_id || "",
        (wf.tags || []).join(" ")
      ].join(" ").toLowerCase();
      return searchFields.includes(searchTerm);
    });

    // Filtrar MCP Marketplace
    const mcpMatches = mcpServers.filter(m => {
      if (showAll) return true;
      const searchFields = [
        m.name || m.title || "",
        m.description || "",
        m.id || "",
        (m.tags || []).join(" "),
        m.provider || ""
      ].join(" ").toLowerCase();
      return searchFields.includes(searchTerm);
    });

    if (matches.length === 0 && mcpMatches.length === 0) {
      addSystemMsg("Nenhum resultado para \"" + searchTerm + "\" (buscou em " + workflows.length + " workflows + " + mcpServers.length + " MCP servers).\n\nCategorias disponiveis: " + getWorkflowCategories(workflows));
      return;
    }

    // 3. Mostrar resultados
    var lines = [];
    var totalResults = matches.length + mcpMatches.length;
    lines.push("**" + totalResults + " resultado(s) para \"" + searchTerm + "\":**\n");

    // MCP Marketplace primeiro (se houver)
    if (mcpMatches.length > 0) {
      lines.push("### MCP Marketplace (" + mcpMatches.length + ")");
      for (var mi = 0; mi < Math.min(mcpMatches.length, 10); mi++) {
        var m = mcpMatches[mi];
        lines.push("- **" + (m.name || m.title || "?") + "** — " + (m.description || "").substring(0, 120));
        if (m.id) lines.push("  ID: `" + m.id + "`");
        if (m.provider) lines.push("  Provider: " + m.provider);
        if (m.endpoint) lines.push("  Endpoint: `" + m.endpoint + "`");
      }
      lines.push("");
    }

    if (matches.length > 0) {
      lines.push("### Workflows (" + matches.length + ")");

    for (var i = 0; i < Math.min(matches.length, 15); i++) {
      var wf = matches[i];
      var wfId = wf.workflow_id || wf.id || "?";
      var title = wf.title || wf.name || "(sem nome)";
      var desc = (wf.description || "").substring(0, 150);
      var status = wf.workflow_status || wf.status || "?";
      var tags = (wf.tags || []).join(", ");
      var isKnown = MCP_AGENTS[wfId] ? " **(configurado na extensao)**" : "";

      lines.push("**" + (i + 1) + ". " + title + "**" + isKnown);
      lines.push("   ID: `" + wfId + "`");
      lines.push("   Status: " + status);
      if (desc) lines.push("   " + desc);
      if (tags) lines.push("   Tags: " + tags);

      // 4. Buscar detalhe do workflow para extrair tool_config e auth
      try {
        var detResp = await fetch("https://aiopenarena.thomsonreuters.com/v2/workflow/" + wfId, {
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
        });
        if (detResp.ok) {
          var detData = await detResp.json();
          var detStr = JSON.stringify(detData);

          // Extrair tools
          var toolRegex = /"(tool_[a-f0-9]+)"/g;
          var tools = new Set();
          var tm;
          while ((tm = toolRegex.exec(detStr)) !== null) tools.add(tm[1]);

          // Extrair labels dos tools na secao components
          var toolLabels = [];
          tools.forEach(function(tid) {
            var compIdx = detStr.indexOf('"components"');
            var searchFrom = compIdx >= 0 ? compIdx : 0;
            var tidIdx = detStr.indexOf('"' + tid + '"', searchFrom);
            if (tidIdx >= 0) {
              var snippet = detStr.substring(tidIdx, Math.min(detStr.length, tidIdx + 500));
              var titleMatch = snippet.match(/"title"\s*:\s*"([^"]+)"/);
              var label = titleMatch ? titleMatch[1] : tid;
              // Extrair auth type
              var authSnippet = detStr.substring(tidIdx, Math.min(detStr.length, tidIdx + 2000));
              var authMatch = authSnippet.match(/"auth"\s*:\s*\{[^}]*"source"\s*:\s*"([^"]+)"/);
              var authType = authMatch ? authMatch[1] : "";
              var authLabel = "";
              if (authType.startsWith("modelParam.")) authLabel = " (user param: " + authType.replace("modelParam.", "") + ")";
              else if (authType.startsWith("secretsmanager.")) authLabel = " (server-side)";
              toolLabels.push(label + authLabel);
            }
          });
          if (toolLabels.length > 0) {
            lines.push("   Tools: " + toolLabels.join(", "));
          }

          // Extrair modelparams disponiveis (apenas nomes dos campos)
          var paramNames = new Set();
          var paramRegex = /"modelParam"\s*:\s*\{([^}]*"title"\s*:\s*"[^"]*"[^}]*)\}/g;
          var pm;
          while ((pm = paramRegex.exec(detStr)) !== null) {
            var titleMatch2 = pm[1].match(/"title"\s*:\s*"([^"]+)"/g);
            if (titleMatch2) {
              titleMatch2.forEach(function(t) {
                var name = t.match(/"title"\s*:\s*"([^"]+)"/);
                if (name && name[1] !== "Enable Tool Usage" && name[1] !== "Tool Permissions") {
                  paramNames.add(name[1]);
                }
              });
            }
          }
          if (paramNames.size > 0) {
            lines.push("   Params usuario: " + Array.from(paramNames).join(", "));
          }
        }
      } catch (_) {
        // Detalhe nao disponivel — ok
      }
      lines.push("");
    }

    if (matches.length > 15) {
      lines.push("...e mais " + (matches.length - 15) + " workflows.");
    }
    } // fecha if (matches.length > 0)

    lines.push("---");
    lines.push("Plataforma: **" + workflows.length + "** workflows + **" + mcpServers.length + "** MCP servers");

    addSystemMsg(lines.join("\n"));

  } catch (err) {
    addSystemMsg("Erro na busca: " + err.message);
  }
}

function getWorkflowCategories(workflows) {
  var cats = {};
  workflows.forEach(function(wf) {
    (wf.tags || []).forEach(function(t) { cats[t] = (cats[t] || 0) + 1; });
  });
  return Object.entries(cats).sort(function(a, b) { return b[1] - a[1]; }).slice(0, 8).map(function(e) { return e[0] + " (" + e[1] + ")"; }).join(", ");
}

// --- Error Detection & Analysis ---

function checkForErrors() {
  const consoleErrors = (consoleLogs || []).filter(l => l.type === "ERROR" || l.type === "REJECTION");
  const networkErrors = (networkLogs || []).filter(l => l.status && l.status >= 400);

  const totalErrors = consoleErrors.length + networkErrors.length;
  if (totalErrors === 0) {
    errorAlert.classList.remove("visible");
    return;
  }

  let countText = "";
  const parts = [];
  if (consoleErrors.length > 0) parts.push(consoleErrors.length + " erro(s) JS");
  if (networkErrors.length > 0) parts.push(networkErrors.length + " request(s) falharam");
  countText = parts.join(" + ");

  // Preview do primeiro erro
  let preview = "";
  if (consoleErrors.length > 0) {
    preview = consoleErrors[0].message.substring(0, 120);
  } else if (networkErrors.length > 0) {
    const ne = networkErrors[0];
    preview = ne.method + " " + ne.status + " " + ne.url.substring(0, 80);
  }

  errorAlert.innerHTML =
    '<span class="error-alert-icon">&#9888;</span>' +
    '<div class="error-alert-text">' +
      '<div><span class="error-alert-count">' + countText + '</span> detectados</div>' +
      '<div class="error-alert-preview">' + escapeHtml(preview) + '</div>' +
    '</div>' +
    '<button class="error-alert-btn" id="btnAnalyzeErrors">Analisar</button>';

  errorAlert.classList.add("visible");

  document.getElementById("btnAnalyzeErrors").addEventListener("click", analyzeErrors);
}

function analyzeErrors() {
  if (isProcessing) return;

  const consoleErrors = (consoleLogs || []).filter(l => l.type === "ERROR" || l.type === "REJECTION");
  const networkErrors = (networkLogs || []).filter(l => l.status && l.status >= 400);

  if (consoleErrors.length === 0 && networkErrors.length === 0) return;

  let errorContext = "";

  if (consoleErrors.length > 0) {
    errorContext += "## Erros JavaScript (" + consoleErrors.length + ")\n";
    for (const e of consoleErrors) {
      errorContext += "[" + e.time + " " + e.type + "] " + e.message + "\n";
    }
    errorContext += "\n";
  }

  if (networkErrors.length > 0) {
    errorContext += "## Requests com erro (" + networkErrors.length + ")\n";
    for (const r of networkErrors) {
      let line = "[" + r.time + "] " + r.method + " " + r.status + " " + r.url;
      if (r.error) line += " — " + r.error;
      errorContext += line + "\n";
    }
  }

  const prompt = "Analise os seguintes erros capturados do navegador do usuario.\n" +
    "Para cada erro:\n" +
    "1. Identifique a causa raiz provavel\n" +
    "2. Explique o que esta acontecendo\n" +
    "3. Sugira como corrigir (com codigo se possivel)\n" +
    "4. Indique a severidade (critico/medio/baixo)\n\n" +
    errorContext;

  // Coloca no input e envia automaticamente
  inputField.value = prompt;
  errorAlert.classList.remove("visible");
  sendMessage();
}

// --- Export Conversation ---

function exportConversation() {
  const messages = extractMessagesFromDOM();
  // Filtra mensagens vazias e system msgs triviais
  const meaningful = messages.filter(m => m.type === "user" || m.type === "ai");
  if (meaningful.length === 0) {
    addSystemMsg("Nenhuma mensagem para exportar.");
    return;
  }

  const date = new Date().toLocaleString("pt-BR");
  const chainId = currentWorkflowId === DEFAULT_WORKFLOW_ID
    ? "Ask Claude 4.6 Sonnet"
    : currentWorkflowId.substring(0, 12) + "...";

  let md = "# IA Browser Agent — Conversa\n\n";
  md += "**Data:** " + date + "\n";
  md += "**Chain:** " + chainId + "\n";
  if (pageContext) md += "**Pagina:** " + pageContext.title + " (" + pageContext.url + ")\n";
  md += "\n---\n\n";

  for (const msg of messages) {
    if (msg.type === "user") {
      md += "## Usuario\n\n" + msg.text + "\n\n---\n\n";
    } else if (msg.type === "ai") {
      md += "## IA Browser Agent\n\n" + htmlToPlainMarkdown(msg.html) + "\n\n---\n\n";
    } else if (msg.type === "system") {
      md += "> _Sistema: " + msg.text + "_\n\n";
    }
  }

  const safeName = "conversa-" + new Date().toISOString().substring(0, 16).replace(/[T:]/g, "-") + ".md";
  downloadMarkdown(md, safeName);
  addSystemMsg("Conversa exportada: " + safeName);
}

function htmlToPlainMarkdown(html) {
  if (!html) return "";

  // Cria um elemento temporario para parsear o HTML
  const div = document.createElement("div");
  div.innerHTML = html;

  let md = "";

  function processNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const tag = node.tagName.toLowerCase();
    const children = Array.from(node.childNodes).map(processNode).join("");

    switch (tag) {
      case "h1": return "# " + children.trim() + "\n\n";
      case "h2": return "## " + children.trim() + "\n\n";
      case "h3": return "### " + children.trim() + "\n\n";
      case "h4": return "#### " + children.trim() + "\n\n";
      case "p": return children.trim() + "\n\n";
      case "br": return "\n";
      case "strong":
      case "b": return "**" + children + "**";
      case "em":
      case "i": return "*" + children + "*";
      case "code":
        // Inline code (nao dentro de pre)
        if (node.parentElement && node.parentElement.tagName.toLowerCase() === "pre") {
          return children;
        }
        return "`" + children + "`";
      case "pre": {
        // Code block — extrai linguagem do class
        const codeEl = node.querySelector("code");
        const lang = codeEl ? (codeEl.className.match(/language-(\w+)/) || [])[1] || "" : "";
        const code = codeEl ? codeEl.textContent : node.textContent;
        return "```" + lang + "\n" + code.trim() + "\n```\n\n";
      }
      case "ul": {
        let items = "";
        node.querySelectorAll(":scope > li").forEach(li => {
          items += "- " + processNode(li).trim() + "\n";
        });
        return items + "\n";
      }
      case "ol": {
        let items = "";
        let idx = 1;
        node.querySelectorAll(":scope > li").forEach(li => {
          items += idx + ". " + processNode(li).trim() + "\n";
          idx++;
        });
        return items + "\n";
      }
      case "li": return children;
      case "a": {
        const href = node.getAttribute("href") || "";
        return "[" + children + "](" + href + ")";
      }
      case "blockquote": return "> " + children.trim().replace(/\n/g, "\n> ") + "\n\n";
      case "table": {
        let table = "";
        const rows = node.querySelectorAll("tr");
        rows.forEach((row, ri) => {
          const cells = row.querySelectorAll("th, td");
          const rowText = Array.from(cells).map(c => c.textContent.trim()).join(" | ");
          table += "| " + rowText + " |\n";
          if (ri === 0) {
            table += "| " + Array.from(cells).map(() => "---").join(" | ") + " |\n";
          }
        });
        return table + "\n";
      }
      case "hr": return "---\n\n";
      case "div": return children;
      default: return children;
    }
  }

  md = processNode(div);
  // Limpa multiplas linhas em branco
  return md.replace(/\n{3,}/g, "\n\n").trim();
}

function downloadMarkdown(content, filename) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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
  if (wsFrames && wsFrames.length > 0) parts.push("WS:" + wsFrames.length);
  if (uploadedFiles.length > 0) parts.push("Arq:" + uploadedFiles.length);
  captureInfo.textContent = parts.length > 0 ? parts.join(" | ") : "Nenhuma captura";
}

// --- Chat (API identica ao IAutomator OpenArenaChatClient.java) ---

async function sendMessage() {
  const text = inputField.value.trim();
  if (!text || isProcessing) return;

  // Comandos locais (nao envia para IA)
  const cmdMatch = text.match(/^\/buscar\s+(.+)/i) || text.match(/^buscar\s+workflow[s]?\s+(.+)/i);
  if (cmdMatch) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await searchWorkflows(cmdMatch[1].trim());
    return;
  }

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

  if (wsFrames && wsFrames.length > 0) {
    const wsStr = wsFrames.map(f => {
      if (f.dir === "info") return "[INFO] " + f.data;
      const arrow = f.dir === "sent" ? ">>>" : "<<<";
      let data = f.data || "";
      // Trunca frames muito grandes mas mostra o inicio
      if (data.length > 2000) data = data.substring(0, 2000) + "... [truncado, " + f.data.length + " chars total]";
      return "[" + f.time + "] " + arrow + " " + data;
    }).join("\n");
    contextParts.push("## WebSocket frames (" + wsFrames.length + " frames)\n" + wsStr);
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

  // --- Resolve workflow efetivo ANTES do upload (necessario para S3 presigned URL) ---
  const effectiveWorkflowId = pendingTargetWorkflow || currentWorkflowId;
  const isMcpMessage = isMcpAgent(effectiveWorkflowId);

  // Imagens: tenta upload para S3 (visao nativa via WebSocket), fallback para OCR texto
  const uploadResults = []; // {fileKey, presignedUrl} — para sendWithImages()
  const imagesWithOCR = imageFiles.filter(f => f.ocrStatus === "done" && f.ocrText);

  if (imageFiles.length > 0) {
    // Tenta upload para S3 para visao nativa da IA (usa workflow efetivo, inclusive MCP agents)
    for (const f of imageFiles) {
      try {
        const result = await uploadImageForAI(f, effectiveWorkflowId);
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

  // API Probe results (dados descobertos via explorar endpoints)
  if (apiProbeResults && apiProbeResults.length > 0) {
    let probeStr = "## API Probe — Endpoints descobertos\n";
    for (const r of apiProbeResults) {
      if (r.error) {
        probeStr += "### " + r.label + " — ERRO: " + r.error + "\n";
      } else {
        probeStr += "### " + r.label + " (HTTP " + r.status + ", " + r.count + ")\n";
        probeStr += "```json\n" + JSON.stringify(r.data, null, 2).substring(0, 3000) + "\n```\n";
      }
    }
    contextParts.push(probeStr);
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

  // --- Skill Routing: convId efetivo por mensagem ---
  const effectiveConvId = isMcpMessage
    ? (mcpConversationIds[effectiveWorkflowId] || null)
    : conversationId;

  // M365: verificar MSAL token obrigatorio antes de enviar
  if (effectiveWorkflowId === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e") {
    if (!msalToken || isMsalTokenExpired()) {
      addSystemMsg("Token M365 expirado ou ausente. Iniciando re-autenticacao...");
      startMsalLogin();
      return;
    }
  }

  const agentLabel = isMcpMessage ? (MCP_AGENTS[effectiveWorkflowId]?.name || "MCP Agent") : null;
  const aiMsgEl = addAiMsgStart(agentLabel);
  const totalChars = query.length;

  // === BRANCH: MCP Agent (WebSocket) vs Imagens (WebSocket) vs REST (texto) ===

  if (isMcpMessage) {
    // --- Caminho MCP Agent: WebSocket com SendMessageV3 + modelparams (+ imagens se houver) ---
    try {
      const wsResult = await sendViaMcpAgent(query, effectiveConvId, aiMsgEl, effectiveWorkflowId, uploadResults.length > 0 ? uploadResults : null);
      const answer = wsResult.answer || "";
      if (wsResult.conversationId) mcpConversationIds[effectiveWorkflowId] = wsResult.conversationId;
      // conversationId da chain principal NAO e tocado
      setAiMsgContent(aiMsgEl, answer || "Sem resposta do agent.", effectiveWorkflowId);
      if (pendingAutoDownload && answer) triggerAutoDownload(aiMsgEl);
    } catch (err) {
      const msg = err.message || "Erro desconhecido no WebSocket MCP";
      setAiMsgContent(aiMsgEl, formatErrorMessage({ code: "MCP_ERROR", message: msg }), effectiveWorkflowId);
    }
  } else if (uploadResults.length > 0) {
    // --- Caminho WebSocket: imagens uploadadas no S3 precisam de ParseFile + SendMessageV3 ---
    try {
      const wsResult = await sendWithImages(query, uploadResults, conversationId, aiMsgEl);
      const answer = wsResult.answer || "";
      if (wsResult.conversationId) conversationId = wsResult.conversationId;
      setAiMsgContent(aiMsgEl, answer || "Sem resposta.");
      if (pendingAutoDownload && answer) triggerAutoDownload(aiMsgEl);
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
        if (pendingAutoDownload && answer) triggerAutoDownload(aiMsgEl);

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

  pendingAutoDownload = false;
  isProcessing = false;
  inputField.disabled = false;
  btnSend.disabled = false;
  inputField.focus();
}

function triggerAutoDownload(aiMsgEl) {
  const contentEl = aiMsgEl.querySelector(".md-content");
  if (!contentEl) return;

  // Injeta botao de download fixo no final da mensagem
  const bar = document.createElement("div");
  bar.className = "report-download-bar";
  bar.innerHTML = '<button type="button" class="btn-download-report">&#128190; Baixar relatorio (.md)</button>';
  contentEl.appendChild(bar);

  // Dispara download imediato tambem
  downloadReportFromContent(contentEl);
  saveChatHistory();
}

function downloadReportFromContent(contentEl) {
  // Clona para nao incluir o botao de download no markdown
  const clone = contentEl.cloneNode(true);
  const bar = clone.querySelector(".report-download-bar");
  if (bar) bar.remove();

  const md = htmlToPlainMarkdown(clone.innerHTML);
  if (!md.trim()) return;

  const date = new Date().toLocaleString("pt-BR");
  let header = "# Relatorio — IA Browser Agent\n";
  header += "**Data:** " + date + "\n";
  if (pageContext) header += "**Pagina:** " + pageContext.title + " (" + pageContext.url + ")\n";
  header += "\n---\n\n";

  const safeName = "relatorio-" + date.replace(/[/:, ]/g, "-") + ".md";
  downloadMarkdown(header + md, safeName);
}

function copyAiMessage(btn, aiMsg) {
  const contentEl = aiMsg.querySelector(".md-content");
  if (!contentEl) return;
  const clone = contentEl.cloneNode(true);
  // Remove botoes embutidos (download bar, etc.)
  clone.querySelectorAll(".report-download-bar").forEach(el => el.remove());
  const md = htmlToPlainMarkdown(clone.innerHTML);
  if (!md.trim()) return;
  navigator.clipboard.writeText(md).then(() => {
    const orig = btn.innerHTML;
    btn.innerHTML = "&#10003; Copiado!";
    btn.classList.add("copied");
    setTimeout(() => { btn.innerHTML = orig; btn.classList.remove("copied"); }, 2000);
  }).catch(() => {
    btn.textContent = "Erro ao copiar";
    setTimeout(() => { btn.innerHTML = "&#128203; Copiar"; }, 2000);
  });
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

async function uploadImageForAI(imageFile, workflowId) {
  // 1. Obtem presigned URL (usa workflow do agent se fornecido)
  const wfId = workflowId || currentWorkflowId;
  const presignedData = await requestPresignedUrl(imageFile.name, wfId);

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
            // Captura erro do server se nao teve resposta
            if (data.error && !fullAnswer) {
              fullAnswer = "**Erro do servidor:** " + (typeof data.error === "string" ? data.error : JSON.stringify(data.error));
            }
            done({ answer: fullAnswer, conversationId: newConvId });
          }
          return;
        }

        // Heartbeat
        if (data.action === "heartbeat") {
          ws.send(JSON.stringify({ message: "pong" }));
          return;
        }

        // Streaming answer chunks (generic node key matching)
        const mcpSkipKeys = new Set(["system_status", "action", "conversation_id", "file_parse", "message"]);
        const nodeKey = Object.keys(data).find(k => {
          if (mcpSkipKeys.has(k)) return false;
          const val = data[k];
          if (!val || typeof val !== "object") return false;
          return val.answer !== undefined || val.message !== undefined || val.errorMessage ||
                 val.tool_use_request || val.tool_use_response ||
                 val.text !== undefined || val.content !== undefined;
        });
        if (nodeKey && data[nodeKey]) {
          if (data[nodeKey].errorMessage) {
            fullAnswer += "\n**Erro:** " + data[nodeKey].errorMessage;
            if (aiMsgEl) setAiMsgContent(aiMsgEl, fullAnswer);
            return;
          }
          const textChunk = data[nodeKey].answer !== undefined ? data[nodeKey].answer
                          : data[nodeKey].message !== undefined ? data[nodeKey].message
                          : data[nodeKey].text !== undefined ? data[nodeKey].text
                          : data[nodeKey].content !== undefined ? data[nodeKey].content
                          : null;
          if (textChunk) {
            fullAnswer += textChunk;
            if (aiMsgEl) setAiMsgContent(aiMsgEl, fullAnswer);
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

// --- MCP Agent via WebSocket ---

const MCP_AGENTS = {
  "d9881f0c-da13-48a6-98e9-377b4a71ed2a": {
    name: "GitHub Agent",
    icon: "\u{1F4BB}",
    modelparams: (pat) => ({
      "tool_39360dd506e14": {
        enable_tool_usage: "true",
        ...(pat ? { github_token: pat } : {})
      },
      "tool_ba2c9c30adab4": {
        enable_tool_usage: "true",
        tool_permissions: { current_time: { is_enabled: true, approval: "allow" } }
      }
    })
  },
  "3b988423-8cae-4e21-aea2-7ebacb6ce09c": {
    name: "ServiceNow Agent",
    icon: "\u{1F3AB}",
    requiresConfig: false,
    skipModelparams: true,
    modelparams: () => null
  },
  "c2e646f1-c904-4fdf-9515-e454ff5daf9e": {
    name: "Datadog Agent",
    icon: "\u{1F4CA}",
    requiresConfig: true,
    configHint: "Preencha Datadog API Key e Application Key nas configuracoes",
    modelparams: () => ({
      "tool_745e18cc187d4": {
        enable_tool_usage: "true",
        ...(ddApiKey ? { datadog_api_key: ddApiKey } : {}),
        ...(ddAppKey ? { datadog_application_key: ddAppKey } : {})
      },
      "tool_e3461a86d75d4": {
        enable_tool_usage: "true",
        tool_permissions: { current_time: { is_enabled: true, approval: "allow" } }
      }
    })
  },
  "689f22d1-0617-44cf-9845-57e2af81fb31": {
    name: "Azure DevOps Agent",
    icon: "\u{1F504}",
    requiresConfig: true,
    configHint: "Preencha Org Name e PAT do Azure DevOps nas configuracoes",
    modelparams: () => ({
      "tool_7d280b3c92744": {
        enable_tool_usage: "true",
        ...(adoOrgName ? { azure_devops_org_name: adoOrgName } : {}),
        ...(adoPat ? { azure_devops_token: adoPat } : {})
      }
    })
  },
  "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e": {
    name: "M365 Agent",
    icon: "\u{1F4E7}",
    requiresConfig: true,
    configHint: "Clique em M365 na barra de acoes para autenticar",
    modelparams: () => ({
      "tool_91fe1116110a4": {
        enable_tool_usage: "true",
        tool_permissions: { current_time_enhanced: { is_enabled: true, approval: "allow" } }
      },
      "tool_45392affeaf34": {
        enable_tool_usage: "true",
        ...(msalToken ? { teams_token: msalToken } : {})
      },
      "tool_becd4110d6e24": { enable_tool_usage: "true" },
      "tool_4bd7bd1063644": {
        enable_tool_usage: "true",
        ...(msalToken ? { sharepoint_token: msalToken } : {})
      },
      "tool_18703305f7ab4": {
        enable_tool_usage: "true",
        ...(msalToken ? { outlook_token: msalToken } : {})
      }
    })
  }
};

function isMcpAgent(workflowId) {
  return !!MCP_AGENTS[workflowId];
}

function renderMcpAgentsList() {
  const container = document.getElementById("mcpAgentsList");
  if (!container) return;
  container.innerHTML = "";
  for (const [wfId, agent] of Object.entries(MCP_AGENTS)) {
    const chip = document.createElement("div");
    chip.className = "mcp-agent-chip";
    chip.title = wfId;
    chip.textContent = (agent.icon || "") + " " + agent.name;
    container.appendChild(chip);
  }
}

function renderMcpSelector() {
  const container = document.getElementById("mcpSelector");
  if (!container) return;
  container.innerHTML = "";

  // Chip "Open Arena" (chain principal) — sempre primeiro
  const defBtn = document.createElement("button");
  defBtn.type = "button";
  defBtn.className = "mcp-sel-btn mcp-sel-default" + (!pendingTargetWorkflow ? " active" : "");
  defBtn.textContent = "\u{1F310} Open Arena";
  defBtn.title = "Chain principal (padrao)";
  defBtn.addEventListener("click", () => {
    pendingTargetWorkflow = null;
    renderMcpSelector();
    updateInputPlaceholder();
    inputField.focus();
  });
  container.appendChild(defBtn);

  for (const [wfId, agent] of Object.entries(MCP_AGENTS)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mcp-sel-btn" + (pendingTargetWorkflow === wfId ? " active" : "");
    btn.dataset.wfid = wfId;
    btn.textContent = (agent.icon || "") + " " + agent.name.replace(" Agent", "");
    btn.title = agent.name + (agent.requiresConfig ? " (requer config no AI Platform)" : "");
    if (agent.requiresConfig) btn.classList.add("mcp-sel-needs-config");
    btn.addEventListener("click", () => toggleMcpAgent(wfId));
    container.appendChild(btn);
  }
}

function toggleMcpAgent(wfId) {
  if (pendingTargetWorkflow === wfId) {
    pendingTargetWorkflow = null;
  } else {
    const agent = MCP_AGENTS[wfId];
    // M365: auto-trigger login se sem MSAL token
    if (wfId === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e" && (!msalToken || isMsalTokenExpired())) {
      addSystemMsg("M365 requer autenticacao Microsoft. Iniciando login...");
      startMsalLogin();
    // ADO: auto-trigger login se sem org ou PAT
    } else if (wfId === "689f22d1-0617-44cf-9845-57e2af81fb31" && (!adoOrgName || !adoPat)) {
      addSystemMsg("Azure DevOps requer autenticacao. Iniciando login...");
      startAdoLogin();
    } else if (agent && agent.requiresConfig) {
      addSystemMsg(agent.name + ": " + (agent.configHint || "Requer configuracao no AI Platform antes de usar."), "mcp-config-warn");
    }
    pendingTargetWorkflow = wfId;
  }
  renderMcpSelector();
  inputField.focus();
  updateInputPlaceholder();
}

function updateInputPlaceholder() {
  if (pendingTargetWorkflow && MCP_AGENTS[pendingTargetWorkflow]) {
    const agent = MCP_AGENTS[pendingTargetWorkflow];
    if (agent.requiresConfig) {
      inputField.placeholder = agent.name + " (requer config no AI Platform)";
    } else {
      inputField.placeholder = "Pergunte ao " + agent.name + "...";
    }
  } else {
    inputField.placeholder = "Digite sua pergunta...";
  }
}

function clearMcpSelection() {
  if (pendingTargetWorkflow) {
    pendingTargetWorkflow = null;
    renderMcpSelector();
    updateInputPlaceholder();
  }
}

function sendViaMcpAgent(query, convId, aiMsgEl, workflowId, imageUploadResults) {
  const wfId = workflowId || currentWorkflowId;
  const agentConfig = MCP_AGENTS[wfId];
  if (!agentConfig) return Promise.reject(new Error("Agent MCP nao configurado: " + wfId));

  const hasImages = imageUploadResults && imageUploadResults.length > 0;

  return new Promise((resolve, reject) => {
    // WebSocket direto (mesmo padrao do sendWithImages que funciona)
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
    let resolved = false;
    let toolCalls = [];

    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        console.warn("[MCP] Timeout — fullAnswer so far:", fullAnswer.substring(0, 200));
        if (fullAnswer) {
          resolve({ answer: fullAnswer, conversationId: newConvId, toolCalls: toolCalls });
        } else {
          reject(new Error("WebSocket timeout (120s) — nenhuma resposta recebida"));
        }
        try { ws.close(); } catch (_) {}
      }
    }, 120000);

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

    // ParseFile + SendMessageV3 para imagens (mesmo padrao de sendWithImages)
    let parseIndex = 0;

    function parseNextFile() {
      if (!hasImages || parseIndex >= imageUploadResults.length) {
        sendMcpChatMessage();
        return;
      }
      const r = imageUploadResults[parseIndex];
      console.log("[MCP] ParseFile " + (parseIndex + 1) + "/" + imageUploadResults.length + ": " + r.fileKey);
      ws.send(JSON.stringify({
        workflow_id: wfId,
        presigned_url: r.presignedUrl,
        action: "ParseFile"
      }));
    }

    function sendMcpChatMessage() {
      console.log("[MCP] Conectado. Enviando payload" + (hasImages ? " com " + imageUploadResults.length + " imagem(ns)" : "") + ".");
      const payload = {
        action: "SendMessageV3",
        workflow_id: wfId,
        query: query,
        is_persistence_allowed: true
      };
      // Agents com auth server-side (secretsmanager) nao devem receber modelparams
      if (!agentConfig.skipModelparams) {
        const mp = agentConfig.modelparams(githubPat);
        if (mp) payload.modelparams = mp;
      }
      if (convId) payload.conversation_id = convId;
      // Inclui referencia aos arquivos uploadados para visao nativa
      if (hasImages) {
        payload.context = {
          input_type: "file_uuid",
          value: imageUploadResults.map(r => r.fileKey)
        };
      }
      ws.send(JSON.stringify(payload));
    }

    ws.onopen = () => {
      parseNextFile(); // Faz ParseFile das imagens primeiro, depois envia mensagem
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

        // System status frames
        if (data.system_status === "stream_started") {
          if (data.conversation_id) newConvId = data.conversation_id;
          return;
        }
        if (data.system_status === "stream_complete" || data.system_status === "conversation_stored") {
          if (data.system_status === "stream_complete") {
            // Verifica se stream_complete veio com erro do servidor
            if (data.error && !fullAnswer) {
              fullAnswer = "**Erro do servidor:** " + data.error;
              if (aiMsgEl) setAiMsgContent(aiMsgEl, fullAnswer, wfId);
            }
            done({ answer: fullAnswer, conversationId: newConvId, toolCalls: toolCalls });
          }
          return;
        }

        // Heartbeat
        if (data.action === "heartbeat") {
          ws.send(JSON.stringify({ message: "pong" }));
          return;
        }

        // Agent response node — matching generico (qualquer key que contenha dados uteis)
        const skipKeys = new Set(["system_status", "action", "conversation_id", "file_parse", "message"]);
        const nodeKey = Object.keys(data).find(k => {
          if (skipKeys.has(k)) return false;
          const val = data[k];
          if (!val || typeof val !== "object") return false;
          // Reconhece se tem campos de resposta de agent
          return val.answer !== undefined || val.message !== undefined || val.errorMessage ||
                 val.tool_use_request || val.tool_use_response ||
                 val.text !== undefined || val.content !== undefined;
        });

        if (!nodeKey) {
          // Debug: log frames nao reconhecidos para diagnostico
          const keys = Object.keys(data).filter(k => !skipKeys.has(k));
          if (keys.length > 0) {
            console.log("[MCP] Frame nao reconhecido, keys:", keys.join(", "), "=> ", JSON.stringify(data).substring(0, 300));
          }
          return;
        }
        const nodeData = data[nodeKey];
        if (!nodeData) return;

        // Error from MCP server
        if (nodeData.errorMessage) {
          const errMsg = nodeData.errorMessage;
          console.warn("[MCP] Server error:", errMsg.substring(0, 200));
          fullAnswer += "\n\n**Erro do MCP Agent:** " + errMsg;
          if (aiMsgEl) setAiMsgContent(aiMsgEl, fullAnswer, wfId);
          return;
        }

        // Text chunk — aceita answer, message ou text
        const textChunk = nodeData.answer !== undefined ? nodeData.answer
                        : nodeData.message !== undefined ? nodeData.message
                        : nodeData.text !== undefined ? nodeData.text
                        : nodeData.content !== undefined ? nodeData.content
                        : null;
        if (textChunk !== null) {
          fullAnswer += textChunk;
          if (aiMsgEl) setAiMsgContent(aiMsgEl, fullAnswer, wfId);
          return;
        }

        // Tool use request — show in chat as activity indicator
        if (nodeData.tool_use_request) {
          const t = nodeData.tool_use_request;
          toolCalls.push({ type: "request", tool: t.tool_name, input: t.tool_input });
          fullAnswer += "\n\n> **Tool:** `" + t.tool_name + "`\n\n";
          if (aiMsgEl) setAiMsgContent(aiMsgEl, fullAnswer, wfId);
          return;
        }

        // Tool use response
        if (nodeData.tool_use_response) {
          toolCalls.push({ type: "response", tool: nodeData.tool_use_response.tool_name || "" });
          return;
        }

        // Metadata frames (context, agent_traces, cost_track, agent_execution_stats) — ignore
      } catch (_) {}
    };

    ws.onerror = () => {
      fail(new Error("WebSocket erro de conexao"));
    };

    ws.onclose = (event) => {
      console.log("[MCP] WS fechou code=" + event.code + " answer=" + fullAnswer.length + "chars toolCalls=" + toolCalls.length);
      if (!resolved && fullAnswer) {
        done({ answer: fullAnswer, conversationId: newConvId, toolCalls: toolCalls });
      } else if (!resolved) {
        var errDetail = "WebSocket fechou sem resposta (code " + event.code + ")";
        if (event.reason) errDetail += ": " + event.reason;
        if (toolCalls.length > 0) errDetail += " | Tools chamadas: " + toolCalls.map(function(t) { return t.tool; }).join(", ");
        fail(new Error(errDetail));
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

function addSystemMsg(text, actionType) {
  const div = document.createElement("div");
  div.className = "system-msg";
  div.textContent = text;

  // Acoes embutidas na mensagem de sistema
  if (actionType === "github-setup") {
    const link = document.createElement("a");
    link.href = "https://aiplatform.thomsonreuters.com/ai-platform/ai-experiences/use/d9881f0c-da13-48a6-98e9-377b4a71ed2a?chain_builder=true";
    link.target = "_blank";
    link.textContent = "Abrir GitHub Agent";
    link.style.cssText = "color:#64c8ff;margin-left:6px;";
    div.appendChild(document.createElement("br"));
    div.appendChild(link);
  }

  if (actionType === "network-reload") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-inline-action";
    btn.textContent = "Recarregar e capturar";
    btn.addEventListener("click", () => {
      div.remove();
      captureNetwork(true);
    });
    div.appendChild(document.createElement("br"));
    div.appendChild(btn);
  }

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

function addAiMsgStart(agentLabel) {
  const div = document.createElement("div");
  div.className = "ai-msg";
  const label = document.createElement("div");
  label.className = "label" + (agentLabel ? " mcp-label" : "");
  label.textContent = agentLabel || "Open Arena";
  div.appendChild(label);
  const content = document.createElement("span");
  content.className = "loading-dots";
  content.textContent = "Processando";
  div.appendChild(content);
  chatArea.appendChild(div);
  chatArea.scrollTop = chatArea.scrollHeight;
  return div;
}

function setAiMsgContent(el, text, workflowId) {
  el.innerHTML = "";
  const label = document.createElement("div");
  const mcpAgent = workflowId && MCP_AGENTS[workflowId];
  label.className = "label" + (mcpAgent ? " mcp-label" : "");
  label.textContent = mcpAgent ? mcpAgent.name : "Open Arena";
  el.appendChild(label);
  const content = document.createElement("div");
  content.className = "md-content";
  content.innerHTML = renderMarkdown(text);
  el.appendChild(content);
  // Barra de acoes (copiar)
  const actions = document.createElement("div");
  actions.className = "ai-msg-actions";
  actions.innerHTML = '<button type="button" class="btn-copy-ai" title="Copiar resposta">&#128203; Copiar</button>';
  el.appendChild(actions);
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

// =====================================================================
// GUIA COMPLETO DA EXTENSAO — buildGuideHTML()
// =====================================================================
function buildGuideHTML() {
  return '<h1>&#128214; Guia Completo — IA Browser Agent v1.1.0</h1>' +
  '<p>Extensao Chrome (Manifest V3) para interacao com a plataforma <strong>Open Arena</strong> e <strong>MCP Agents</strong> da Thomson Reuters. ' +
  'Este guia documenta todas as funcionalidades, agentes, fluxos de autenticacao e configuracoes disponiveis.</p>' +

  // ---- TOC ----
  '<div class="guide-toc">' +
    '<div class="guide-toc-title">Indice</div>' +
    '<a data-section="sec-overview">1. Visao Geral e Arquitetura</a>' +
    '<a data-section="sec-auth">2. Autenticacao — Fluxos e Tokens</a>' +
    '<a data-section="sec-agents">3. MCP Agents — Configuracao Completa</a>' +
    '<a data-section="sec-creds">4. Resumo de Credenciais — Onde Obter Cada Uma</a>' +
    '<a data-section="sec-features">5. Funcionalidades da Extensao</a>' +
    '<a data-section="sec-files">6. Anexo de Arquivos</a>' +
    '<a data-section="sec-devtools">7. Dev Tools — Painel de Desenvolvimento</a>' +
    '<a data-section="sec-commands">8. Comandos Especiais</a>' +
    '<a data-section="sec-troubleshoot">9. Solucao de Problemas</a>' +
  '</div>' +

  // ==== SECTION 1: VISAO GERAL ====
  '<details id="sec-overview"><summary>1. Visao Geral e Arquitetura</summary><div class="guide-section-body">' +
    '<h3>O que e</h3>' +
    '<p>O <strong>IA Browser Agent</strong> e uma extensao Chrome/Edge que funciona como side panel. ' +
    'Permite conversar com modelos de IA da plataforma Open Arena, interagir com MCP Agents (GitHub, ServiceNow, Datadog, Azure DevOps, Microsoft 365), ' +
    'capturar conteudo de paginas, anexar arquivos (com OCR para imagens e parsing de PDFs), e realizar diagnosticos tecnicos avancados.</p>' +

    '<h3>Arquitetura</h3>' +
    '<table>' +
      '<tr><th>Componente</th><th>Arquivo</th><th>Funcao</th></tr>' +
      '<tr><td>Side Panel (UI)</td><td><code>sidepanel.html/js/css</code></td><td>Interface principal, chat, configuracoes, agentes</td></tr>' +
      '<tr><td>Service Worker</td><td><code>background.js</code></td><td>Proxy de API (CORS bypass), gerenciamento de tokens, WebSocket MCP, network capture</td></tr>' +
      '<tr><td>Token Extractor</td><td><code>token-extractor.js</code></td><td>Captura JWT do Open Arena em <code>aiplatform.thomsonreuters.com</code></td></tr>' +
      '<tr><td>SSO Auto-fill</td><td><code>sso-autofill.js</code></td><td>Preenche credenciais automaticamente em <code>sso.thomsonreuters.com</code> e PingIdentity</td></tr>' +
      '<tr><td>MSAL Extractor</td><td><code>msal-token-extractor.js</code></td><td>Captura token Microsoft Graph da pagina MSAL Token Generator</td></tr>' +
      '<tr><td>ADO Extractor</td><td><code>ado-token-extractor.js</code></td><td>Detecta org name e captura PAT no <code>dev.azure.com</code></td></tr>' +
    '</table>' +

    '<h3>Endpoints Principais</h3>' +
    '<table>' +
      '<tr><th>Servico</th><th>URL</th></tr>' +
      '<tr><td>API Inference</td><td><code>https://aiopenarena.gcs.int.thomsonreuters.com/v1/inference</code></td></tr>' +
      '<tr><td>WebSocket MCP</td><td><code>wss://wymocw0zke.execute-api.us-east-1.amazonaws.com/prod</code></td></tr>' +
      '<tr><td>File Upload</td><td><code>https://aiopenarena.thomsonreuters.com/v3/document/file_upload</code></td></tr>' +
      '<tr><td>Workflow API</td><td><code>https://aiopenarena.thomsonreuters.com/v2/workflow/{id}</code></td></tr>' +
      '<tr><td>MCP Marketplace</td><td><code>https://aiopenarena-agents.thomsonreuters.com/v1/marketplace/mcp-servers</code></td></tr>' +
    '</table>' +

    '<h3>Configuracoes Gerais</h3>' +
    '<ul>' +
      '<li><strong>Chain padrao:</strong> Ask Claude 4.6 Sonnet (<code>04d8d46e-0806-4653-b8ba-e718d919c567</code>)</li>' +
      '<li><strong>Limite de contexto:</strong> 120.000 caracteres (~30K tokens)</li>' +
      '<li><strong>Persistencia:</strong> Conversas salvas em <code>chrome.storage.local</code> (ate 50 conversas)</li>' +
      '<li><strong>Permissoes:</strong> activeTab, storage, scripting, tabs, sidePanel, webRequest, debugger, downloads</li>' +
    '</ul>' +
  '</div></details>' +

  // ==== SECTION 2: AUTENTICACAO ====
  '<details id="sec-auth"><summary>2. Autenticacao — Fluxos e Tokens</summary><div class="guide-section-body">' +

    '<h3>2.1 Login Open Arena (Token JWT Principal)</h3>' +
    '<p>Este e o token <strong>obrigatorio</strong> para qualquer interacao. Sem ele, nenhum agent ou chain funciona.</p>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Tipo</td><td>JWT assinado pela plataforma Open Arena</td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-auto">AUTOMATICA</span> via <code>token-extractor.js</code></td></tr>' +
      '<tr><td>Validade</td><td>Sessao do navegador (expira com inatividade)</td></tr>' +
      '<tr><td>Armazenamento</td><td><code>chrome.storage.local</code> chave <code>oaToken</code></td></tr>' +
    '</table>' +
    '<h4>Fluxo completo:</h4>' +
    '<ol>' +
      '<li>Preencha <strong>ID</strong> e <strong>Senha</strong> no painel de credenciais (ou em Settings)</li>' +
      '<li>Clique <strong>Login</strong> — a extensao abre uma aba para <code>aiplatform.thomsonreuters.com</code></li>' +
      '<li>O <code>sso-autofill.js</code> detecta a pagina SSO e preenche automaticamente usuario e senha</li>' +
      '<li>O SSO redireciona para <strong>PingID</strong> — voce precisa aprovar manualmente (push no celular ou codigo)</li>' +
      '<li>Apos aprovacao do PingID, o browser redireciona para o Open Arena</li>' +
      '<li>O <code>token-extractor.js</code> detecta o JWT no <code>localStorage</code> da pagina e envia para a extensao</li>' +
      '<li>A aba fecha automaticamente e o indicador muda para <strong>verde</strong> ("Online")</li>' +
    '</ol>' +
    '<blockquote>O countdown de 10 minutos aparece no botao Login. Se o PingID demorar ou falhar, tente novamente.</blockquote>' +

    '<hr>' +

    '<h3>2.2 Login Microsoft 365 (Token MSAL)</h3>' +
    '<p>Necessario <strong>apenas</strong> para o <strong>M365 Agent</strong> (Teams, SharePoint, Outlook). Nao afeta outros agents.</p>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Tipo</td><td>JWT MSAL do <code>sts.windows.net</code> com scopes Microsoft Graph</td></tr>' +
      '<tr><td>Scopes</td><td>Calendars, Teams, Mail, Files, SharePoint, Chat</td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-auto">AUTOMATICA</span> via <code>msal-token-extractor.js</code></td></tr>' +
      '<tr><td>Validade</td><td>~73 minutos (extensao monitora e alerta antes de expirar)</td></tr>' +
      '<tr><td>Armazenamento</td><td><code>chrome.storage.local</code> chaves <code>msalToken</code> + <code>msalTokenExp</code></td></tr>' +
    '</table>' +
    '<h4>Fluxo completo:</h4>' +
    '<ol>' +
      '<li>Clique o botao <strong>M365</strong> na barra de acoes (ou em Settings > "Login M365")</li>' +
      '<li>A extensao abre <code>aideployment-prod.plexus.gcs.int.thomsonreuters.com/207870/msal-auth/</code></li>' +
      '<li>Se voce ja fez login SSO (Login Open Arena), a pagina gera o token automaticamente</li>' +
      '<li>O <code>msal-token-extractor.js</code> detecta o JWT na pagina e envia para a extensao</li>' +
      '<li>A aba fecha automaticamente e o botao M365 fica <strong>verde</strong></li>' +
      '<li>Se nao estiver autenticado no SSO, sera redirecionado para login Microsoft — mesmo fluxo SSO + PingID</li>' +
    '</ol>' +
    '<blockquote>O token MSAL expira em ~73 minutos. A extensao monitora a validade e avisa quando restam menos de 10 minutos. ' +
    'Ao expirar, clique M365 novamente para re-autenticar.</blockquote>' +

    '<hr>' +

    '<h3>2.3 Login Azure DevOps (Org + PAT)</h3>' +
    '<p>Necessario <strong>apenas</strong> para o <strong>Azure DevOps Agent</strong>.</p>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Tipo</td><td>Personal Access Token (PAT) + Organization Name</td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-auto">AUTOMATICA</span> via <code>ado-token-extractor.js</code></td></tr>' +
      '<tr><td>Validade</td><td>Configuravel na criacao (30, 60, 90 dias, custom, ou 1 ano)</td></tr>' +
      '<tr><td>Armazenamento</td><td><code>chrome.storage.local</code> chaves <code>adoOrgName</code>, <code>adoPat</code>, <code>adoProject</code>, <code>adoTeam</code></td></tr>' +
    '</table>' +
    '<h4>Fluxo completo:</h4>' +
    '<ol>' +
      '<li>Clique o botao <strong>ADO</strong> na barra de acoes</li>' +
      '<li><strong>Se org nao configurada:</strong> abre <code>dev.azure.com</code> — o extractor detecta o org name da URL automaticamente</li>' +
      '<li><strong>Se org ja configurada:</strong> abre diretamente a pagina de tokens <code>dev.azure.com/{org}/_usersSettings/tokens</code></li>' +
      '<li>Crie um novo PAT com as permissoes necessarias (Work Items: Read/Write, Code: Read, etc.)</li>' +
      '<li>O <code>ado-token-extractor.js</code> detecta o PAT quando copiado/criado e envia para a extensao</li>' +
      '<li>Org e PAT aparecem automaticamente nos campos do Settings</li>' +
    '</ol>' +
    '<blockquote>Voce tambem pode preencher Org, PAT, Project e Team manualmente no painel Settings e clicar "Salvar ADO".</blockquote>' +

  '</div></details>' +

  // ==== SECTION 3: MCP AGENTS ====
  '<details id="sec-agents"><summary>3. MCP Agents — Configuracao Completa</summary><div class="guide-section-body">' +
    '<p>A extensao suporta 5 MCP Agents que se comunicam via <strong>WebSocket</strong> com o protocolo <code>SendMessageV3</code> do Open Arena. ' +
    'Cada agent e um workflow no Open Arena com tool nodes (ferramentas MCP) que podem requerer autenticacao propria.</p>' +

    '<h3>Tipos de Autenticacao</h3>' +
    '<table>' +
      '<tr><th>Tipo</th><th>Descricao</th><th>Acao do Usuario</th></tr>' +
      '<tr><td><code>modelParam</code></td><td>Credenciais fornecidas pelo usuario via <code>modelparams</code> no WebSocket payload</td><td>Preencher no Settings ou via Login automatico</td></tr>' +
      '<tr><td><code>secretsmanager</code></td><td>Credenciais gerenciadas pelo admin do AI Platform no servidor</td><td><strong>Nenhuma</strong> — funciona automaticamente</td></tr>' +
    '</table>' +

    '<hr>' +

    // --- GitHub Agent ---
    '<h3>3.1 GitHub Agent <span class="guide-badge guide-badge-manual">MANUAL</span></h3>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Nome</td><td>GitHub Agent</td></tr>' +
      '<tr><td>Workflow ID</td><td><code>d9881f0c-da13-48a6-98e9-377b4a71ed2a</code></td></tr>' +
      '<tr><td>Tipo de Auth</td><td><code>modelParam.github_token</code> (opcional — funciona sem PAT para repos publicos)</td></tr>' +
      '<tr><td>Tool Nodes</td><td><code>tool_39360dd506e14</code> (GitHub MCP Server) + <code>tool_ba2c9c30adab4</code> (Current Time)</td></tr>' +
      '<tr><td>Parametro modelparams</td><td><code>github_token</code></td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-manual">NAO</span> — entrada manual no Settings</td></tr>' +
      '<tr><td>Endpoint MCP</td><td>GitHub MCP Server (via Open Arena proxy)</td></tr>' +
      '<tr><td>skipModelparams</td><td><code>false</code></td></tr>' +
    '</table>' +

    '<h4>Capacidades:</h4>' +
    '<ul>' +
      '<li>Buscar repositorios, issues, pull requests, code search</li>' +
      '<li>Criar e editar issues</li>' +
      '<li>Revisar pull requests</li>' +
      '<li>Sem PAT: acesso a repos publicos apenas</li>' +
      '<li>Com PAT: acesso completo a repos privados e organizacoes</li>' +
    '</ul>' +

    '<h4>Como obter o GitHub PAT:</h4>' +
    '<ol>' +
      '<li>Acesse <code>github.com</code> e faca login</li>' +
      '<li>Va em <strong>Settings</strong> (icone do perfil > Settings)</li>' +
      '<li>No menu lateral, clique em <strong>Developer settings</strong></li>' +
      '<li>Clique em <strong>Personal access tokens</strong> > <strong>Fine-grained tokens</strong></li>' +
      '<li>Clique <strong>Generate new token</strong></li>' +
      '<li>De um nome (ex: "IA Browser Agent"), defina a expiracao</li>' +
      '<li>Selecione os repositorios e permissoes necessarios:<ul>' +
        '<li><strong>Repository access:</strong> All repositories (ou selecione especificos)</li>' +
        '<li><strong>Permissions:</strong> Contents (Read), Issues (Read and Write), Pull requests (Read and Write), Metadata (Read)</li>' +
      '</ul></li>' +
      '<li>Clique <strong>Generate token</strong> e copie o token (<code>ghp_...</code> ou <code>github_pat_...</code>)</li>' +
      '<li>Cole no campo <strong>"GitHub Personal Access Token"</strong> em Settings da extensao e clique Salvar</li>' +
    '</ol>' +

    '<hr>' +

    // --- ServiceNow Agent ---
    '<h3>3.2 ServiceNow Agent <span class="guide-badge guide-badge-none">SEM CONFIG</span></h3>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Nome</td><td>ServiceNow Agent</td></tr>' +
      '<tr><td>Workflow ID</td><td><code>3b988423-8cae-4e21-aea2-7ebacb6ce09c</code></td></tr>' +
      '<tr><td>Tipo de Auth</td><td><code>secretsmanager</code> (gerenciado pelo servidor — admin do AI Platform)</td></tr>' +
      '<tr><td>Tool Nodes</td><td>calculator, current_time, get_incident_by_number (todos server-managed)</td></tr>' +
      '<tr><td>Parametro modelparams</td><td><strong>Nenhum</strong> — <code>skipModelparams: true</code></td></tr>' +
      '<tr><td>Captura automatica</td><td>N/A — nao requer credenciais do usuario</td></tr>' +
      '<tr><td>skipModelparams</td><td><code>true</code> (enviar modelparams causa erro <code>NoneType</code>)</td></tr>' +
    '</table>' +

    '<h4>Capacidades:</h4>' +
    '<ul>' +
      '<li>Consultar incidentes por numero (ex: "busque o incidente INC0012345")</li>' +
      '<li>Calculos e hora atual (ferramentas auxiliares)</li>' +
    '</ul>' +

    '<blockquote><strong>Nota tecnica:</strong> Este agent usa autenticacao <code>secretsmanager</code> — as credenciais do ServiceNow sao gerenciadas pelo admin no servidor. ' +
    'Enviar <code>modelparams</code> no payload WebSocket causa o erro <em>"NoneType object is not subscriptable"</em>, ' +
    'por isso a extensao usa <code>skipModelparams: true</code> para nao enviar nenhum parametro.</blockquote>' +

    '<h4>Requisitos:</h4>' +
    '<ul>' +
      '<li>Apenas o <strong>Login Open Arena</strong> (token JWT principal)</li>' +
      '<li>Nenhuma configuracao adicional necessaria</li>' +
    '</ul>' +

    '<hr>' +

    // --- Datadog Agent ---
    '<h3>3.3 Datadog Agent <span class="guide-badge guide-badge-required">REQUER SOLICITACAO</span></h3>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Nome</td><td>Datadog Agent</td></tr>' +
      '<tr><td>Workflow ID</td><td><code>c2e646f1-c904-4fdf-9515-e454ff5daf9e</code></td></tr>' +
      '<tr><td>Tipo de Auth</td><td><code>modelParam.datadog_api_key</code> + <code>modelParam.datadog_application_key</code></td></tr>' +
      '<tr><td>Tool Nodes</td><td><code>tool_745e18cc187d4</code> (Datadog MCP Server) + <code>tool_e3461a86d75d4</code> (Current Time)</td></tr>' +
      '<tr><td>Parametros modelparams</td><td><code>datadog_api_key</code>, <code>datadog_application_key</code></td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-manual">NAO</span> — entrada manual no Settings</td></tr>' +
      '<tr><td>Endpoint MCP</td><td><code>https://mcp.datadoghq.com/api/unstable/mcp-server/mcp</code></td></tr>' +
      '<tr><td>skipModelparams</td><td><code>false</code></td></tr>' +
    '</table>' +

    '<h4>Capacidades:</h4>' +
    '<ul>' +
      '<li>Consultar metricas, logs e alertas do Datadog via linguagem natural</li>' +
      '<li>Listar monitors ativos, dashboards, hosts</li>' +
      '<li>Correlacionar erros capturados na pagina com logs do Datadog</li>' +
      '<li>Sugerir criacao de monitors/alertas</li>' +
    '</ul>' +

    '<h4>Como obter as chaves Datadog (processo em 2 etapas):</h4>' +
    '<p><strong>Etapa 1 — Solicitar acesso ao MCP Server:</strong></p>' +
    '<ol>' +
      '<li>Envie email para: <strong><code>ENTERPRISE-CLOUD-CONTINUOUSOPS@thomsonreuters.com</code></strong></li>' +
      '<li>No email, justifique seu caso de uso (ex: "Preciso acessar o Datadog Agent no Open Arena para consultar metricas e logs de servicos da minha equipe via linguagem natural")</li>' +
      '<li>Aguarde a equipe habilitar o MCP Server na sua conta Datadog</li>' +
    '</ol>' +
    '<p><strong>Etapa 2 — Gerar as chaves:</strong></p>' +
    '<ol>' +
      '<li>Acesse <code>https://app.datadoghq.com</code> (login via SSO corporativo)</li>' +
      '<li>Va em <strong>Organization Settings</strong> (menu lateral inferior)</li>' +
      '<li><strong>API Key:</strong> Organization Settings > <strong>API Keys</strong> > "New Key" > copie a chave</li>' +
      '<li><strong>Application Key:</strong> Organization Settings > <strong>Application Keys</strong> > "New Key" > de um nome (ex: "IA Browser") > copie a chave</li>' +
      '<li>Cole as chaves nos campos <strong>"Datadog API Key"</strong> e <strong>"Datadog Application Key"</strong> em Settings da extensao</li>' +
    '</ol>' +
    '<blockquote><strong>Sobre custos:</strong> As chaves de leitura (consultar monitors, dashboards, logs) normalmente nao geram custo adicional. ' +
    'O custo do Datadog e pela infraestrutura monitorada, nao por queries via API. ' +
    'Consulte a equipe de ContinuousOps se tiver duvidas sobre billing.</blockquote>' +
    '<blockquote><strong>Documentacao oficial:</strong> <code>https://docs.datadoghq.com/bits_ai/mcp_server/</code></blockquote>' +

    '<hr>' +

    // --- Azure DevOps Agent ---
    '<h3>3.4 Azure DevOps Agent <span class="guide-badge guide-badge-auto">CAPTURA AUTOMATICA</span></h3>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Nome</td><td>Azure DevOps Agent</td></tr>' +
      '<tr><td>Workflow ID</td><td><code>689f22d1-0617-44cf-9845-57e2af81fb31</code></td></tr>' +
      '<tr><td>Tipo de Auth</td><td><code>modelParam.azure_devops_org_name</code> + <code>modelParam.azure_devops_token</code></td></tr>' +
      '<tr><td>Tool Nodes</td><td><code>tool_7d280b3c92744</code> (Azure DevOps MCP Server)</td></tr>' +
      '<tr><td>Parametros modelparams</td><td><code>azure_devops_org_name</code>, <code>azure_devops_token</code></td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-auto">SIM</span> — botao ADO + <code>ado-token-extractor.js</code></td></tr>' +
      '<tr><td>Campos opcionais</td><td><code>adoProject</code>, <code>adoTeam</code> (preenchidos manualmente no Settings)</td></tr>' +
      '<tr><td>skipModelparams</td><td><code>false</code></td></tr>' +
    '</table>' +

    '<h4>Capacidades:</h4>' +
    '<ul>' +
      '<li>Consultar work items, boards, sprints</li>' +
      '<li>Criar e editar work items</li>' +
      '<li>Consultar pull requests e pipelines</li>' +
      '<li>Listar projetos e equipes da organizacao</li>' +
    '</ul>' +

    '<h4>Como obter (metodo automatico — recomendado):</h4>' +
    '<ol>' +
      '<li>Clique o botao <strong>ADO</strong> na barra de acoes da extensao</li>' +
      '<li>A extensao abre <code>dev.azure.com</code> — o <strong>org name</strong> e detectado automaticamente da URL</li>' +
      '<li>Na pagina de tokens, crie um novo PAT:</li>' +
      '<li>Clique <strong>"New Token"</strong>, defina nome, expiracao e permissoes:<ul>' +
        '<li><strong>Work Items:</strong> Read &amp; Write</li>' +
        '<li><strong>Code:</strong> Read</li>' +
        '<li><strong>Build:</strong> Read (para pipelines)</li>' +
        '<li><strong>Project and Team:</strong> Read</li>' +
      '</ul></li>' +
      '<li>O PAT e detectado automaticamente pelo <code>ado-token-extractor.js</code></li>' +
      '<li>Org e PAT aparecem nos campos do Settings automaticamente</li>' +
    '</ol>' +
    '<h4>Metodo manual (fallback):</h4>' +
    '<ol>' +
      '<li>Acesse <code>dev.azure.com/{suaOrg}/_usersSettings/tokens</code></li>' +
      '<li>Crie o PAT e copie manualmente</li>' +
      '<li>Preencha os campos <strong>Org Name</strong>, <strong>PAT</strong>, e opcionalmente <strong>Project</strong> e <strong>Team</strong> no painel Settings</li>' +
      '<li>Clique <strong>"Salvar ADO"</strong></li>' +
    '</ol>' +

    '<hr>' +

    // --- M365 Agent ---
    '<h3>3.5 M365 Agent (Teams, SharePoint, Outlook) <span class="guide-badge guide-badge-auto">CAPTURA AUTOMATICA</span></h3>' +
    '<table>' +
      '<tr><th>Campo</th><th>Detalhe</th></tr>' +
      '<tr><td>Nome</td><td>M365 Agent</td></tr>' +
      '<tr><td>Workflow ID</td><td><code>65a0eef0-b2b9-4714-b46a-9bfd2ac6845e</code></td></tr>' +
      '<tr><td>Tipo de Auth</td><td>Bearer MSAL token (JWT do <code>sts.windows.net</code>)</td></tr>' +
      '<tr><td>Tool Nodes</td><td>5 tools (tabela abaixo)</td></tr>' +
      '<tr><td>Captura automatica</td><td><span class="guide-badge guide-badge-auto">SIM</span> — botao M365 + <code>msal-token-extractor.js</code></td></tr>' +
      '<tr><td>Validade do token</td><td>~73 minutos (monitorado pela extensao)</td></tr>' +
      '<tr><td>skipModelparams</td><td><code>false</code></td></tr>' +
    '</table>' +

    '<h4>Tool Nodes detalhados:</h4>' +
    '<table>' +
      '<tr><th>Tool Node ID</th><th>MCP Server</th><th>Parametro</th><th>Funcao</th></tr>' +
      '<tr><td><code>tool_45392affeaf34</code></td><td>Teams MCP</td><td><code>teams_token</code></td><td>Mensagens, canais, chats do Teams</td></tr>' +
      '<tr><td><code>tool_4bd7bd1063644</code></td><td>SharePoint MCP</td><td><code>sharepoint_token</code></td><td>Documentos, sites, listas do SharePoint</td></tr>' +
      '<tr><td><code>tool_18703305f7ab4</code></td><td>Outlook MCP</td><td><code>outlook_token</code></td><td>Emails, calendario, contatos do Outlook</td></tr>' +
      '<tr><td><code>tool_91fe1116110a4</code></td><td>Current Time Enhanced</td><td>—</td><td>Hora atual (nao requer token)</td></tr>' +
      '<tr><td><code>tool_becd4110d6e24</code></td><td>Calculator</td><td>—</td><td>Calculos (nao requer token)</td></tr>' +
    '</table>' +
    '<p>Os tres MCP servers Microsoft (Teams, SharePoint, Outlook) recebem o <strong>mesmo token MSAL</strong>, mas com nomes de parametro distintos.</p>' +

    '<h4>Como autenticar:</h4>' +
    '<ol>' +
      '<li>Clique o botao <strong>M365</strong> na barra de acoes (ou em Settings > "Login M365")</li>' +
      '<li>A pagina MSAL Token Generator abre automaticamente</li>' +
      '<li>Se o SSO corporativo ja estiver ativo, o token e capturado em segundos</li>' +
      '<li>Se nao, faca login Microsoft (mesmo SSO + PingID)</li>' +
      '<li>O botao M365 fica <strong>verde</strong> quando autenticado</li>' +
      '<li>Status visivel em Settings > "Microsoft 365 Token"</li>' +
    '</ol>' +
    '<blockquote><strong>Re-autenticacao:</strong> Ao expirar (~73 min), a extensao avisa. Clique M365 novamente. ' +
    'Se voce tentar enviar uma mensagem para o M365 Agent com token expirado, a extensao inicia re-autenticacao automaticamente.</blockquote>' +

  '</div></details>' +

  // ==== SECTION 4: RESUMO DE CREDENCIAIS ====
  '<details id="sec-creds"><summary>4. Resumo de Credenciais — Onde Obter Cada Uma</summary><div class="guide-section-body">' +
    '<table>' +
      '<tr><th>Credencial</th><th>Agent(s)</th><th>Onde Obter</th><th>Captura Automatica</th><th>Validade</th></tr>' +
      '<tr><td>Open Arena JWT</td><td>Todos</td><td>Login SSO (botao Login)</td><td><span class="guide-badge guide-badge-auto">SIM</span> <code>token-extractor.js</code></td><td>Sessao</td></tr>' +
      '<tr><td>GitHub PAT</td><td>GitHub</td><td><code>github.com/settings/tokens</code></td><td><span class="guide-badge guide-badge-manual">NAO</span></td><td>Configuravel</td></tr>' +
      '<tr><td>Datadog API Key</td><td>Datadog</td><td>Solicitar via email + Datadog UI</td><td><span class="guide-badge guide-badge-manual">NAO</span></td><td>Configuravel</td></tr>' +
      '<tr><td>Datadog App Key</td><td>Datadog</td><td>Solicitar via email + Datadog UI</td><td><span class="guide-badge guide-badge-manual">NAO</span></td><td>Configuravel</td></tr>' +
      '<tr><td>ADO Org Name</td><td>Azure DevOps</td><td><code>dev.azure.com</code></td><td><span class="guide-badge guide-badge-auto">SIM</span> <code>ado-token-extractor.js</code></td><td>Permanente</td></tr>' +
      '<tr><td>ADO PAT</td><td>Azure DevOps</td><td><code>dev.azure.com/_usersSettings/tokens</code></td><td><span class="guide-badge guide-badge-auto">SIM</span> <code>ado-token-extractor.js</code></td><td>Configuravel</td></tr>' +
      '<tr><td>MSAL Token</td><td>M365</td><td>Botao M365 (auto)</td><td><span class="guide-badge guide-badge-auto">SIM</span> <code>msal-token-extractor.js</code></td><td>~73 min</td></tr>' +
    '</table>' +

    '<h3>Contatos para Solicitacao</h3>' +
    '<table>' +
      '<tr><th>Recurso</th><th>Contato / URL</th></tr>' +
      '<tr><td>Datadog MCP Access</td><td><code>ENTERPRISE-CLOUD-CONTINUOUSOPS@thomsonreuters.com</code></td></tr>' +
      '<tr><td>GitHub PAT</td><td>Self-service: <code>github.com/settings/tokens</code></td></tr>' +
      '<tr><td>Azure DevOps PAT</td><td>Self-service: <code>dev.azure.com/{org}/_usersSettings/tokens</code></td></tr>' +
      '<tr><td>M365 Token</td><td>Automatico via botao M365 (requer SSO corporativo ativo)</td></tr>' +
      '<tr><td>Open Arena (suporte geral)</td><td>Documentacao: <code>helix.thomsonreuters.com</code> (AI Platform Users Guide)</td></tr>' +
    '</table>' +
  '</div></details>' +

  // ==== SECTION 5: FUNCIONALIDADES ====
  '<details id="sec-features"><summary>5. Funcionalidades da Extensao</summary><div class="guide-section-body">' +

    '<h3>5.1 Chat com IA</h3>' +
    '<p>O chat principal usa a chain configurada (padrao: Claude 4.6 Sonnet). Quando um MCP Agent esta selecionado no seletor abaixo da area de input, ' +
    'a mensagem e enviada via <strong>WebSocket</strong> com protocolo <code>SendMessageV3</code> diretamente para o workflow do agent.</p>' +
    '<ul>' +
      '<li><strong>Chain padrao:</strong> API REST via <code>/v1/inference</code></li>' +
      '<li><strong>MCP Agents:</strong> WebSocket via <code>wss://</code> com <code>SendMessageV3</code></li>' +
      '<li><strong>Streaming:</strong> Respostas em tempo real (chunked) com rendering Markdown</li>' +
      '<li><strong>Historico:</strong> Ate 50 conversas persistidas em <code>chrome.storage.local</code></li>' +
    '</ul>' +

    '<h3>5.2 Ler Pagina (Captura de Conteudo)</h3>' +
    '<p>O botao <strong>"Ler Pagina"</strong> captura o conteudo textual da pagina ativa usando <code>chrome.scripting.executeScript</code>.</p>' +
    '<ul>' +
      '<li>Captura titulo, URL, e texto visivel da pagina</li>' +
      '<li>Resultado armazenado como <code>pageContext</code></li>' +
      '<li>Limite de contexto: 120.000 caracteres (truncado automaticamente)</li>' +
      '<li>Informacao de captura visivel abaixo da barra de acoes (ex: "1.234 palavras capturadas")</li>' +
    '</ul>' +

    '<h3>5.3 Console (Captura de Logs)</h3>' +
    '<p>O botao <strong>"Console"</strong> usa a API <code>chrome.debugger</code> para capturar logs do console JavaScript da pagina ativa.</p>' +
    '<ul>' +
      '<li>Captura: <code>console.log</code>, <code>console.warn</code>, <code>console.error</code>, excecoes JS</li>' +
      '<li>Eventos monitorados: <code>Runtime.consoleAPICalled</code>, <code>Runtime.exceptionThrown</code>, <code>Log.entryAdded</code></li>' +
      '<li>Limite: 300 entradas</li>' +
      '<li>Resultado inclui timestamp, tipo (log/warn/error), e mensagem</li>' +
    '</ul>' +

    '<h3>5.4 Rede (Network Capture)</h3>' +
    '<p>O botao <strong>"Rede"</strong> captura requisicoes HTTP da pagina ativa via <code>chrome.webRequest</code>.</p>' +
    '<ul>' +
      '<li>Captura: method, URL, status, headers, content-type, tamanho, timing</li>' +
      '<li>Limite: 500 entradas por aba</li>' +
      '<li>Hooks: <code>onBeforeRequest</code>, <code>onBeforeSendHeaders</code>, <code>onCompleted</code>, <code>onErrorOccurred</code></li>' +
    '</ul>' +

    '<h3>5.5 WebSocket (WS Frames)</h3>' +
    '<p>O botao <strong>"WS"</strong> captura frames WebSocket da pagina por 8 segundos usando a API <code>chrome.debugger</code> (Network domain).</p>' +
    '<ul>' +
      '<li>Captura: frames enviados e recebidos</li>' +
      '<li>Duracao: 8 segundos (automatico)</li>' +
      '<li>Limite: 200 frames</li>' +
    '</ul>' +

    '<h3>5.6 Exportar Conversa</h3>' +
    '<p>O botao <strong>&#128190;</strong> (disquete) no header exporta a conversa atual como arquivo Markdown (<code>.md</code>).</p>' +
    '<ul>' +
      '<li>Converte respostas HTML da IA de volta para Markdown</li>' +
      '<li>Inclui metadados: data, chain ID, URL da pagina capturada</li>' +
      '<li>Filename: <code>conversa-YYYY-MM-DDTHHmm.md</code></li>' +
      '<li>Suporta: headings, code blocks, tabelas, listas, blockquotes, links</li>' +
    '</ul>' +

    '<h3>5.7 Historico de Conversas</h3>' +
    '<p>O botao <strong>&#128337;</strong> (relogio) no header abre o painel de historico.</p>' +
    '<ul>' +
      '<li>Ate 50 conversas salvas</li>' +
      '<li>Exibe titulo, data relativa, contagem de mensagens</li>' +
      '<li>Clique para restaurar conversa anterior</li>' +
      '<li>Botao "Limpar todo historico" remove todas as conversas</li>' +
    '</ul>' +

    '<h3>5.8 Nova Conversa</h3>' +
    '<p>O botao <strong>+</strong> no header inicia uma conversa nova, salvando a atual no historico.</p>' +

  '</div></details>' +

  // ==== SECTION 6: ANEXO DE ARQUIVOS ====
  '<details id="sec-files"><summary>6. Anexo de Arquivos</summary><div class="guide-section-body">' +

    '<h3>Tipos Suportados</h3>' +
    '<table>' +
      '<tr><th>Categoria</th><th>Extensoes</th></tr>' +
      '<tr><td>Texto/Dados</td><td><code>txt, csv, json, xml, html, htm, md, log</code></td></tr>' +
      '<tr><td>Codigo</td><td><code>js, ts, jsx, tsx, py, java, c, cpp, h, hpp, cs, go, rs, rb, php, swift, kt, scala, css, scss, less, sql, yml, yaml, ini, cfg, conf, properties, toml, sh, bat, ps1, dockerfile</code></td></tr>' +
      '<tr><td>Documentos</td><td><code>pdf</code> (via pdf.js)</td></tr>' +
      '<tr><td>Imagens</td><td><code>png, jpg, jpeg, gif, webp, bmp, svg</code> (OCR via Tesseract.js)</td></tr>' +
    '</table>' +

    '<h3>Limites</h3>' +
    '<table>' +
      '<tr><th>Parametro</th><th>Valor</th></tr>' +
      '<tr><td>Tamanho por arquivo</td><td>5 MB</td></tr>' +
      '<tr><td>Tamanho total</td><td>10 MB</td></tr>' +
      '<tr><td>Numero maximo de arquivos</td><td>5</td></tr>' +
      '<tr><td>Conteudo maximo por arquivo</td><td>80.000 caracteres (truncado)</td></tr>' +
    '</table>' +

    '<h3>Processamento por Tipo</h3>' +
    '<ul>' +
      '<li><strong>PDF:</strong> Processado via <code>pdf.js</code> (Mozilla). Extrai texto de todas as paginas. Reconstroi linhas por coordenada Y.</li>' +
      '<li><strong>Imagens:</strong> OCR via <code>Tesseract.js</code> (eng). Para MCP Agents, imagens tambem sao enviadas ao S3 via <code>file_upload</code> API para visao nativa do modelo.</li>' +
      '<li><strong>Texto/Codigo:</strong> Leitura direta via <code>FileReader.readAsText()</code>. Detecta conteudo binario (&gt;10% caracteres nao imprimiveis = rejeita).</li>' +
    '</ul>' +

    '<h3>Seguranca</h3>' +
    '<ul>' +
      '<li>Verificacao de <strong>magic bytes</strong> bloqueia executaveis (MZ/ELF/Mach-O), arquivos compactados (ZIP/RAR/7z/GZIP), e midia (MP3/MP4)</li>' +
      '<li>Path traversal removido (<code>../</code>, <code>.\\</code>)</li>' +
      '<li>Caracteres especiais no nome sanitizados</li>' +
      '<li>Arquivos duplicados (mesmo nome + tamanho) detectados e rejeitados</li>' +
    '</ul>' +
  '</div></details>' +

  // ==== SECTION 7: DEV TOOLS ====
  '<details id="sec-devtools"><summary>7. Dev Tools — Painel de Desenvolvimento</summary><div class="guide-section-body">' +
    '<p>Acesse clicando o botao <strong>Dev</strong> (roxo) na barra de acoes. Ferramentas avancadas para diagnostico e debug.</p>' +

    '<h3>7.1 Token JWT</h3>' +
    '<ul>' +
      '<li>Exibe informacoes do token ativo (tamanho, data de expiracao)</li>' +
      '<li><strong>Copiar Bearer:</strong> Copia o token completo para o clipboard (formato <code>Bearer eyJ...</code>)</li>' +
      '<li><strong>Decodificar:</strong> Mostra payload JWT completo (claims, scopes, expiracao)</li>' +
    '</ul>' +

    '<h3>7.2 Network Requests</h3>' +
    '<ul>' +
      '<li>Inspector de requisicoes HTTP interceptadas pela extensao</li>' +
      '<li>Mostra method, status, URL, timing</li>' +
    '</ul>' +

    '<h3>7.3 API Explorer</h3>' +
    '<ul>' +
      '<li>Botao <strong>"Explorar endpoints da plataforma"</strong> faz probe nos endpoints Open Arena</li>' +
      '<li>Descobre APIs disponiveis, status, schemas</li>' +
    '</ul>' +

    '<h3>7.4 MCP Agent Diagnostico</h3>' +
    '<p>Ferramentas avancadas para diagnosticar problemas de configuracao dos MCP Agents:</p>' +
    '<ul>' +
      '<li><strong>Testar M365:</strong> Envia mensagem de teste ao M365 Agent com parametro de token selecionado</li>' +
      '<li><strong>Testar GitHub:</strong> Envia mensagem de teste ao GitHub Agent</li>' +
      '<li><strong>Probe MCP:</strong> Testa conexao direta ao MCP server com token MSAL</li>' +
      '<li><strong>Auto-Descobrir Parametro:</strong> Testa TODOS os nomes de parametro automaticamente para descobrir o correto</li>' +
      '<li><strong>Seletor de parametro:</strong> Dropdown para escolher o nome do parametro MSAL (<code>access_token</code>, <code>msal_access_token</code>, <code>bearer_token</code>, etc.)</li>' +
    '</ul>' +

    '<h3>7.5 MCP Probe (botao MCP na barra de acoes)</h3>' +
    '<p>O botao <strong>MCP&#128269;</strong> na barra de acoes executa um diagnostico completo do agent selecionado (ou todos):</p>' +
    '<ul>' +
      '<li>Busca a configuracao do workflow via API (<code>GET /v2/workflow/{id}</code>)</li>' +
      '<li>Extrai todos os tool nodes, labels, auth sources, endpoints</li>' +
      '<li>Identifica tipo de auth: <code>modelParam</code> vs <code>secretsmanager</code></li>' +
      '<li>Extrai campos de input obrigatorios e opcionais</li>' +
      '<li>Executa <strong>teste A/B:</strong><ul>' +
        '<li><strong>Teste A:</strong> Envia com modelparams (como a extensao envia)</li>' +
        '<li><strong>Teste B:</strong> Envia sem modelparams (como o Open Arena web)</li>' +
        '<li>Se A falha e B funciona: problema esta nos modelparams</li>' +
        '<li>Se ambos falham: problema e server-side (secretsmanager ou config do admin)</li>' +
      '</ul></li>' +
      '<li>Faz probe HTTP direto nos MCP servers encontrados (testa com Bearer token, MSAL token, e sem auth)</li>' +
    '</ul>' +

  '</div></details>' +

  // ==== SECTION 8: COMANDOS ====
  '<details id="sec-commands"><summary>8. Comandos Especiais</summary><div class="guide-section-body">' +
    '<h3><code>/buscar &lt;termo&gt;</code></h3>' +
    '<p>Busca workflows e MCP servers na plataforma Open Arena.</p>' +
    '<ul>' +
      '<li>Pesquisa em duas APIs simultaneamente:<ul>' +
        '<li>Workflows: <code>/v2/workflow_trimmed?is_experience=true</code></li>' +
        '<li>MCP Marketplace: <code>/v1/marketplace/mcp-servers</code></li>' +
      '</ul></li>' +
      '<li>Filtra por nome, descricao, tags, ID</li>' +
      '<li>Marca agents ja configurados na extensao</li>' +
      '<li>Mostra tool nodes, tipo de auth, parametros do usuario</li>' +
    '</ul>' +

    '<h4>Exemplos:</h4>' +
    '<table>' +
      '<tr><th>Comando</th><th>Resultado</th></tr>' +
      '<tr><td><code>/buscar servicenow</code></td><td>Lista agents relacionados ao ServiceNow</td></tr>' +
      '<tr><td><code>/buscar datadog</code></td><td>Lista agents relacionados ao Datadog</td></tr>' +
      '<tr><td><code>/buscar github</code></td><td>Lista agents relacionados ao GitHub</td></tr>' +
      '<tr><td><code>/buscar *</code></td><td>Lista <strong>todos</strong> os workflows disponiveis</td></tr>' +
      '<tr><td><code>/buscar agent</code></td><td>Lista todos com "agent" no nome/descricao</td></tr>' +
    '</table>' +
    '<blockquote>Alternativas aceitas: <code>buscar workflow servicenow</code>, <code>buscar workflows datadog</code></blockquote>' +
  '</div></details>' +

  // ==== SECTION 9: TROUBLESHOOTING ====
  '<details id="sec-troubleshoot"><summary>9. Solucao de Problemas</summary><div class="guide-section-body">' +

    '<h3>Token expirado / Indicador vermelho ("Offline")</h3>' +
    '<ul>' +
      '<li>Clique <strong>Login</strong> para re-autenticar</li>' +
      '<li>Verifique se as credenciais estao corretas em Settings</li>' +
      '<li>Use o Dev Tools > Token JWT > Decodificar para ver a data de expiracao</li>' +
    '</ul>' +

    '<h3>401 Unauthorized no MCP Agent</h3>' +
    '<ul>' +
      '<li>Verifique se o agent requer configuracao (icone com cadeado no seletor MCP)</li>' +
      '<li><strong>M365:</strong> Token MSAL expira em ~73 min — clique M365 para re-autenticar</li>' +
      '<li><strong>Datadog:</strong> Verifique API Key e Application Key no Settings</li>' +
      '<li><strong>ADO:</strong> Verifique Org Name e PAT no Settings. O PAT pode ter expirado.</li>' +
      '<li><strong>GitHub:</strong> Se acessando repos privados, verifique se o PAT tem permissoes suficientes</li>' +
    '</ul>' +

    '<h3>Erro "NoneType object is not subscriptable"</h3>' +
    '<ul>' +
      '<li>Este erro ocorre quando <code>modelparams</code> sao enviados a um agent que usa <code>secretsmanager</code></li>' +
      '<li>O ServiceNow Agent ja esta configurado com <code>skipModelparams: true</code></li>' +
      '<li>Se aparecer em outro agent, use o <strong>MCP Probe</strong> para diagnosticar:<ul>' +
        '<li>Selecione o agent no seletor MCP</li>' +
        '<li>Clique no botao MCP&#128269;</li>' +
        '<li>O teste A/B revelara se o problema e nos modelparams</li>' +
      '</ul></li>' +
    '</ul>' +

    '<h3>MSAL token nao capturado</h3>' +
    '<ul>' +
      '<li>Verifique se esta na rede corporativa TR (ou VPN)</li>' +
      '<li>Limpe o cache do browser para <code>aideployment-prod.plexus.gcs.int.thomsonreuters.com</code></li>' +
      '<li>Verifique se o PingID foi aprovado</li>' +
      '<li>Tente em uma aba anonima para descartar extensoes conflitantes</li>' +
    '</ul>' +

    '<h3>ADO org/PAT nao detectado automaticamente</h3>' +
    '<ul>' +
      '<li>O extractor precisa da URL no formato <code>dev.azure.com/{orgName}</code></li>' +
      '<li>O PAT deve ser criado via dialog (o extractor monitora o DOM da pagina)</li>' +
      '<li><strong>Fallback:</strong> Preencha manualmente no Settings e clique "Salvar ADO"</li>' +
    '</ul>' +

    '<h3>Arquivo rejeitado</h3>' +
    '<ul>' +
      '<li>Verifique se a extensao do arquivo esta na lista suportada (secao 6)</li>' +
      '<li>Verifique os limites: 5 MB por arquivo, 10 MB total, 5 arquivos maximo</li>' +
      '<li>Executaveis (.exe, .dll) e arquivos compactados (.zip, .rar) sao bloqueados por seguranca</li>' +
    '</ul>' +

    '<h3>Resposta truncada ou incompleta</h3>' +
    '<ul>' +
      '<li>Limite de contexto: 120.000 caracteres</li>' +
      '<li>Paginas grandes + multiplos arquivos podem exceder o limite</li>' +
      '<li>Reduza o numero de arquivos ou use capturas mais curtas</li>' +
    '</ul>' +

    '<h3>PingID nao aparece durante login</h3>' +
    '<ul>' +
      '<li>O <code>sso-autofill.js</code> preenche credenciais automaticamente</li>' +
      '<li>Se o PingID nao chega, verifique se o app PingID esta funcionando no celular</li>' +
      '<li>Tente Login novamente — o timeout e de 10 minutos</li>' +
    '</ul>' +

    '<h3>Extensao nao funciona apos atualizacao</h3>' +
    '<ul>' +
      '<li>Acesse <code>chrome://extensions</code> (ou <code>edge://extensions</code>)</li>' +
      '<li>Desabilite e reabilite a extensao</li>' +
      '<li>Ou clique no icone de refresh para recarregar</li>' +
      '<li>Verifique se nao ha erros no console do service worker (clique "Inspecionar visualizacoes" > "service worker")</li>' +
    '</ul>' +

  '</div></details>' +

  '<hr>' +
  '<p style="text-align:center; color:#666; font-size:10px;">IA Browser Agent v1.1.0 — Thomson Reuters AI Platform</p>';
}
