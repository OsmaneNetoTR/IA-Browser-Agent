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
  },
  // --- Custom Support (Tech-CM Atendimento) ---
  {
    id: "custom-radar-escalacoes",
    category: "custom",
    title: "Radar de Escalacoes",
    targetWorkflow: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    prompt: "Voce e um analista de suporte do time Custom (Tech-CM Atendimento) da Thomson Reuters. Preciso de um RADAR COMPLETO DE ESCALACOES.\n\nExecute as seguintes acoes usando as ferramentas disponiveis:\n\n1. Use list_joined_teams para listar meus times\n2. Para cada time relacionado a suporte (Tech-CM, Custom, DoItAuto), use list_team_channels e get_channel_messages para ler as mensagens dos ultimos 7 dias\n3. Identifique TODAS as escalacoes (CC, referral, tickets GSI/ADO, pedidos de TechCM)\n\nCom os dados, gere um DASHBOARD em formato tabela:\n\n| # | Cliente | Problema | Status | Responsavel | Dias aberto | Prioridade |\n\nDepois adicione:\n- **Resumo executivo**: quantas escalacoes abertas, media de dias, top 3 clientes\n- **Alertas criticos**: escalacoes com mais de 3 dias sem resposta\n- **Padroes detectados**: tipos de erro mais comuns, clientes recorrentes\n- **Recomendacao de priorizacao**: ordene por urgencia (PROD > QA, muitos usuarios > poucos)\n\nSeja concreto — use nomes reais, datas reais, dados reais das mensagens.",
    requires: "none",
    directSend: true
  },
  {
    id: "custom-base-conhecimento",
    category: "custom",
    title: "Base de Conhecimento",
    targetWorkflow: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    prompt: "Voce e um engenheiro de conhecimento do time Custom (Tech-CM Atendimento) da Thomson Reuters. Preciso que voce construa uma BASE DE CONHECIMENTO a partir das conversas do Teams.\n\nExecute:\n1. Use list_joined_teams e list_team_channels para encontrar os canais de suporte\n2. Use get_channel_messages para ler mensagens dos ultimos 7-14 dias\n3. Identifique TODOS os problemas que foram RESOLVIDOS\n\nPara cada problema resolvido, crie uma entrada estruturada:\n\n### [Cliente] — [Titulo do Problema]\n- **Data:** quando ocorreu\n- **Reportado por:** quem abriu\n- **Resolvido por:** quem resolveu\n- **Sintoma:** o que o cliente via\n- **Causa raiz:** o que realmente estava errado\n- **Solucao:** passo a passo do que foi feito\n- **Tempo de resolucao:** quanto demorou\n- **Palavras-chave:** tags para busca futura\n\nNo final, adicione:\n- **Top 5 problemas mais frequentes** com solucao padrao\n- **Sugestao de automacao**: quais problemas poderiam ser resolvidos com scripts/bots\n- **Gaps de documentacao**: problemas que nao tem solucao documentada\n\nUse dados reais das mensagens. Isto sera usado como referencia pelo time.",
    requires: "none",
    directSend: true
  },
  {
    id: "custom-relatorio-semanal",
    category: "custom",
    title: "Relatorio Semanal",
    targetWorkflow: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    prompt: "Voce e o assistente de gestao do time Custom (Tech-CM Atendimento) da Thomson Reuters. Gere um RELATORIO SEMANAL EXECUTIVO para apresentar a lideranca.\n\nExecute:\n1. Use list_joined_teams e list_team_channels para mapear os canais relevantes\n2. Use get_channel_messages para ler mensagens dos ultimos 7 dias de TODOS os canais de suporte\n3. Se possivel, use search_emails para buscar emails com assunto contendo 'escalacao', 'CC', 'urgente', 'critical' da ultima semana\n4. Use search_calendar_events para listar reunioes de alinhamento/escalacao\n\nGere o relatorio no seguinte formato:\n\n# Relatorio Semanal — Custom Support\n**Periodo:** [data inicio] a [data fim]\n\n## KPIs da Semana\n| Metrica | Valor | Tendencia |\n|---------|-------|-----------|\n| Escalacoes abertas | X | seta |\n| Escalacoes resolvidas | X | seta |\n| Tempo medio de resolucao | Xh | seta |\n| Clientes atendidos | X | |\n| SLA cumprido | X% | |\n\n## Top 5 Escalacoes Criticas\n(detalhes de cada uma)\n\n## Clientes com Maior Volume\n(tabela com ranking)\n\n## Padroes e Tendencias\n(analise de tipos de problema recorrentes)\n\n## Riscos e Alertas\n(problemas que podem escalar na proxima semana)\n\n## Acoes Recomendadas\n(priorizadas por impacto)\n\nUse APENAS dados reais extraidos das mensagens e emails. Nao invente numeros.",
    requires: "none",
    directSend: true
  },
  {
    id: "custom-analise-cliente",
    category: "custom",
    title: "Analise de Cliente",
    targetWorkflow: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    prompt: "Voce e um analista de suporte do time Custom (Tech-CM Atendimento). Preciso de uma ANALISE COMPLETA de um cliente especifico.\n\nCliente: [nome do cliente — ex: Volvo, Siemens, Cargill, Dell]\n\nExecute:\n1. Use get_channel_messages nos canais de suporte para buscar TODAS as mencoes deste cliente nos ultimos 30 dias\n2. Se possivel, use search_emails para buscar emails relacionados a este cliente\n3. Compile TODOS os incidentes, escalacoes e interacoes\n\nGere:\n\n# Analise de Cliente — [Nome]\n\n## Historico de Incidentes (ultimos 30 dias)\n| Data | Problema | Severidade | Status | Resolvido por | Tempo |\n\n## Metricas\n- Total de incidentes: X\n- Abertos: X | Resolvidos: X\n- Tempo medio de resolucao: Xh\n- Tipo mais comum: [categoria]\n- Tendencia: melhorando/piorando/estavel\n\n## Padroes Identificados\n- Problemas recorrentes (mesmo tipo)\n- Horarios de pico (quando mais reportam)\n- Pessoas-chave do lado do cliente\n- Pessoas-chave do nosso lado que resolvem\n\n## Risco\n- Score de risco: Alto/Medio/Baixo\n- Justificativa\n\n## Recomendacoes\n- Acoes preventivas\n- Sugestoes de automacao\n- Melhorias de processo\n\nUse dados reais.",
    requires: "none",
    directSend: false,
    placeholder: "[nome do cliente — ex: Volvo, Siemens, Cargill, Dell]"
  },
  {
    id: "custom-email-status",
    category: "custom",
    title: "Email de Status",
    targetWorkflow: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    prompt: "Voce e um assistente de comunicacao do time Custom (Tech-CM Atendimento). Preciso enviar um email de status/update sobre escalacoes.\n\nDestinatario: [email do destinatario]\nContexto: [descreva — ex: update semanal para o gerente, status de escalacao para o cliente, etc]\n\nExecute:\n1. Primeiro, leia as mensagens recentes do Teams (get_channel_messages) para coletar os dados reais\n2. Com base nos dados, redija um email profissional, claro e objetivo\n3. Use send_email para enviar\n\nO email deve ter:\n- Assunto claro e descritivo\n- Saudacao profissional\n- Resumo executivo (2-3 linhas)\n- Detalhes organizados (tabela ou bullets)\n- Proximos passos / acoes pendentes\n- Encerramento cordial\n\nTom: profissional, objetivo, proativo. Idioma: Portugues do Brasil.",
    requires: "none",
    directSend: false,
    placeholder: "[email do destinatario] e [contexto — ex: update semanal para o gerente]"
  }
];

// --- Multi-Agent Orchestration Actions (cross-platform: ADO + M365) ---
const MULTI_AGENT_ACTIONS = [
  {
    id: "cross-relatorio",
    category: "cross",
    title: "Relatorio Cross-Platform",
    desc: "ADO work items + Teams = relatorio consolidado",
    directSend: true,
    requires: "none",
    steps: [
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Lendo Azure DevOps...",
        prompt: "Liste TODOS os work items dos ultimos 7 dias. Para cada item inclua: ID, titulo, tipo (Bug/Task/User Story/Feature), estado atual, atribuido a quem, data de criacao, e iteracao/sprint. Se houver projeto configurado, filtre por ele. Formate como tabela Markdown ordenada por estado (Active > New > Resolved > Closed)."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Lendo Microsoft Teams...",
        prompt: "Use list_joined_teams para listar meus times, depois list_team_channels para encontrar canais de suporte/atendimento/custom. Use get_channel_messages para ler mensagens dos ultimos 7 dias. Identifique: escalacoes abertas, problemas reportados, status updates, e mencionamentos de tickets/work items."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Gerando relatorio consolidado...",
        prompt: "Com base nos dados coletados do Azure DevOps e do Microsoft Teams abaixo, gere um RELATORIO SEMANAL CONSOLIDADO CROSS-PLATFORM para o time Tech-CM Custom Support:\n\n{previousResults}\n\n## Formato do relatorio:\n1. **Resumo Executivo** (3-5 linhas)\n2. **KPIs da Semana** (tabela: Work Items criados/resolvidos/pendentes, Escalacoes Teams, Tempo medio)\n3. **Cruzamento ADO x Teams** — itens do ADO mencionados no Teams, e discussoes do Teams sem ticket ADO\n4. **Top 5 Escalacoes Criticas** (prioridade, dias aberto, responsavel)\n5. **Tendencias e Padroes** (clientes recorrentes, tipos de problema frequentes)\n6. **Riscos para Proxima Semana**\n7. **Acoes Recomendadas** (bullets objetivos)\n\nIdioma: Portugues do Brasil. Tom: executivo, objetivo, data-driven."
      }
    ]
  },
  {
    id: "cross-sync-check",
    category: "cross",
    title: "Sync ADO-Teams",
    desc: "Encontra gaps entre tickets e discussoes",
    directSend: true,
    requires: "none",
    steps: [
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Lendo work items ADO...",
        prompt: "Liste TODOS os work items ativos (estados: New, Active, Resolved que nao estejam Closed). Para cada um inclua: ID, titulo, descricao resumida (primeiras 100 chars), tipo, estado, tags, e atribuido a. Formate como tabela Markdown."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Lendo discussoes Teams...",
        prompt: "Use list_joined_teams, list_team_channels e get_channel_messages para ler mensagens dos canais de suporte dos ultimos 7 dias. Para cada mensagem relevante, identifique: autor, data, resumo do problema/pedido, se menciona um ticket/ID, e o status aparente (aberto, resolvido, aguardando)."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Analisando gaps e inconsistencias...",
        prompt: "Compare os dados do Azure DevOps com as discussoes do Microsoft Teams coletados abaixo:\n\n{previousResults}\n\n## Analise de Sincronizacao:\n\n1. **Discussoes no Teams SEM ticket no ADO** — problemas/escalacoes mencionados no Teams que nao tem work item correspondente. Liste cada um com: resumo, autor, data, e RECOMENDACAO (criar Bug? Task? User Story?).\n\n2. **Tickets no ADO SEM discussao no Teams** — work items ativos que nao foram mencionados em nenhum canal. Pode indicar trabalho invisivel ou falta de comunicacao.\n\n3. **Inconsistencias de Status** — work items marcados como Resolved no ADO mas com discussao aberta no Teams (ou vice-versa).\n\n4. **Score de Sincronizacao** — percentual de alinhamento ADO/Teams (quantos itens estao em ambos vs total).\n\n5. **Acoes Recomendadas** — bullets objetivos para corrigir os gaps encontrados.\n\nIdioma: Portugues do Brasil."
      }
    ]
  },
  {
    id: "cross-email-status",
    category: "cross",
    title: "Status Email Cross-Platform",
    desc: "Coleta ADO + Teams e envia email",
    directSend: false,
    requires: "none",
    placeholder: "[email do destinatario]",
    steps: [
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Coletando dados Azure DevOps...",
        prompt: "Liste work items dos ultimos 7 dias com: ID, titulo, tipo, estado, atribuido a. Inclua contagem por estado (New, Active, Resolved, Closed) e por tipo (Bug, Task, User Story)."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Lendo Teams, consolidando e enviando email...",
        prompt: "Execute em sequencia:\n\n1. Leia mensagens dos canais de suporte do Teams (ultimos 7 dias) usando list_joined_teams + list_team_channels + get_channel_messages\n\n2. Com base nos dados do ADO e do Teams abaixo, redija um email de status profissional:\n\n{previousResults}\n\n3. Use send_email para enviar para: {emailTo}\n\nAssunto: Status Report Semanal - Tech-CM Custom Support\n\nFormato do email:\n- Saudacao profissional\n- Resumo executivo (2-3 linhas)\n- KPIs: work items criados/resolvidos, escalacoes ativas, tempo medio\n- Top escalacoes criticas (tabela)\n- Cruzamento ADO x Teams (pontos de atencao)\n- Proximos passos e riscos\n- Encerramento cordial\n\nTom: profissional, objetivo, proativo. Idioma: Portugues do Brasil."
      }
    ]
  },
  {
    id: "cross-client-health",
    category: "cross",
    title: "Client Health Check",
    desc: "ServiceNow + ADO + M365 — saude completa do cliente",
    directSend: false,
    requires: "none",
    placeholder: "[nome do cliente — ex: Volvo, Siemens, Cargill]",
    steps: [
      {
        agent: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
        label: "Buscando tickets ServiceNow...",
        prompt: "Busque todos os incidentes e tickets relacionados ao cliente {clientName}. Para cada um inclua: numero do ticket, descricao resumida, prioridade (P1-P5), estado atual (New/In Progress/Resolved/Closed), atribuido a quem, data de abertura, e status do SLA (dentro/violado). Ordene por prioridade (P1 primeiro). Se nao encontrar pelo nome exato, tente variantes ou empresa-pai."
      },
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Buscando work items ADO...",
        prompt: "Busque work items que mencionem o cliente {clientName} no titulo, descricao ou tags. Inclua: ID, titulo, tipo (Bug/Task/User Story), estado (New/Active/Resolved/Closed), atribuido a, sprint atual. Busque tambem por variantes do nome. Formate como tabela Markdown."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Gerando relatorio de saude do cliente...",
        prompt: "Com base nos dados coletados do ServiceNow e Azure DevOps abaixo, gere um RELATORIO DE SAUDE DO CLIENTE para o time Tech-CM Custom Support:\n\n{previousResults}\n\n## Formato do relatorio:\n1. **Resumo Executivo** (3-5 linhas — visao geral da saude do cliente)\n2. **Dashboard ServiceNow** (tabela: tickets abertos por prioridade, SLA status, tempo medio aberto)\n3. **Dashboard ADO** (tabela: work items por tipo e estado, sprint coverage)\n4. **Cruzamento SNOW x ADO** — tickets ServiceNow com/sem work item ADO correspondente, work items sem ticket associado\n5. **Score de Saude** — nota de 1-10 com justificativa (baseado em: volume de tickets, SLAs, cobertura ADO, tendencia)\n6. **Riscos Identificados** (bullets com impacto e probabilidade)\n7. **Acoes Recomendadas** (priorizadas: urgente, importante, melhoria)\n\nIdioma: Portugues do Brasil. Tom: executivo, data-driven."
      }
    ]
  },
  {
    id: "cross-escalation-gap",
    category: "cross",
    title: "Escalation Gap Detector",
    desc: "Encontra escalacoes ServiceNow sem cobertura no ADO",
    directSend: true,
    requires: "none",
    steps: [
      {
        agent: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
        label: "Buscando escalacoes ServiceNow...",
        prompt: "Liste todos os incidentes escalados (prioridade P1 e P2) dos ultimos 7 dias. Para cada um inclua: numero do incidente, descricao resumida, prioridade, estado atual, atribuido a, data de abertura, cliente/empresa afetado, e grupo de atribuicao. Ordene por prioridade e depois por data (mais antigo primeiro). Se possivel, inclua tambem incidentes com flag de escalation ativo."
      },
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Buscando work items ativos ADO...",
        prompt: "Liste TODOS os work items com estado Active ou New. Para cada um inclua: ID, titulo, tipo (Bug/Task/User Story/Feature), estado, tags, atribuido a, sprint. Formate como tabela Markdown ordenada por tipo."
      },
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Cruzando escalacoes com work items...",
        prompt: "Compare os dados do ServiceNow (escalacoes P1/P2) com os work items do Azure DevOps coletados abaixo:\n\n{previousResults}\n\n## Analise de Cobertura de Escalacoes:\n\n1. **Escalacoes SEM work item ADO** — Para cada escalacao ServiceNow, verifique se existe um work item no ADO que enderece o problema (por titulo, descricao ou tags similares). Liste as orfas com: numero SNOW, descricao, prioridade, dias aberto, e RECOMENDACAO (criar Bug? Task? urgencia?).\n\n2. **Work items SEM escalacao** — Work items ativos que parecem relacionados a incidentes mas nao tem escalacao SNOW associada. Pode indicar trabalho proativo.\n\n3. **Score de Cobertura** — percentual de escalacoes com work item ADO correspondente.\n\n4. **Matriz de Risco** — Escalacoes P1 sem cobertura ADO sao risco critico. P2 sem cobertura sao risco alto.\n\n5. **Acoes Imediatas** — Top 5 acoes priorizadas para fechar os gaps.\n\nIdioma: Portugues do Brasil. Tom: objetivo, acionavel."
      }
    ]
  },
  {
    id: "cross-kb-gap",
    category: "cross",
    title: "KB Gap Finder",
    desc: "Identifica temas com tickets mas sem documentacao",
    directSend: true,
    requires: "none",
    steps: [
      {
        agent: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
        label: "Analisando categorias de incidentes...",
        prompt: "Analise os incidentes dos ultimos 30 dias e agrupe por categoria e subcategoria. Para cada grupo, forneca: nome da categoria, subcategoria, quantidade de incidentes, prioridade media, e exemplos de descricoes (2-3 por grupo). Liste as top 15 categorias por volume. Inclua tambem a tendencia (crescendo, estavel, diminuindo) se possivel."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Buscando knowledge base no SharePoint...",
        prompt: "Use search_sharepoint para buscar artigos de knowledge base, wikis, documentacao tecnica, e guias do time. Busque por termos como: 'knowledge base', 'KB', 'troubleshooting', 'guia', 'procedimento', 'how to', 'solucao'. Liste os resultados encontrados com: titulo, URL, data de modificacao, e um resumo do conteudo (1-2 linhas)."
      },
      {
        agent: "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
        label: "Identificando gaps de documentacao...",
        prompt: "Compare as categorias de incidentes do ServiceNow com os artigos de knowledge base encontrados no SharePoint:\n\n{previousResults}\n\n## Analise de Gaps de Knowledge Base:\n\n1. **Temas SEM documentacao** — Categorias de incidentes frequentes que nao tem artigo KB correspondente. Para cada gap: tema, volume de tickets, impacto estimado (quantos tickets poderiam ser evitados), e esforco para criar doc (baixo/medio/alto).\n\n2. **Documentacao possivelmente desatualizada** — Temas onde ha artigos mas tickets continuam crescendo. O artigo pode estar incompleto ou desatualizado.\n\n3. **Score de Cobertura KB** — percentual de categorias com documentacao vs total.\n\n4. **ROI estimado** — Para cada artigo recomendado, estime quantos tickets/mes poderia evitar.\n\n5. **Plano de Acao Priorizado** — Top 5 artigos a criar/atualizar, ordenados por impacto.\n\nIdioma: Portugues do Brasil. Tom: analitico, orientado a resultados."
      }
    ]
  },
  {
    id: "cross-visual-dashboard",
    category: "cross",
    title: "Dashboard Visual",
    desc: "ServiceNow + ADO + graficos DataWrapper",
    directSend: true,
    requires: "none",
    steps: [
      {
        agent: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
        label: "Coletando metricas ServiceNow...",
        prompt: "Gere um resumo NUMERICO dos incidentes dos ultimos 7 dias. Inclua: total de incidentes, contagem por prioridade (P1, P2, P3, P4, P5), contagem por estado (New, In Progress, Resolved, Closed), taxa de SLA cumprido vs violado, MTTR medio (Mean Time to Resolve em horas), e top 5 categorias por volume com contagem. Formate os numeros de forma clara — serao usados para gerar graficos."
      },
      {
        agent: "689f22d1-0617-44cf-9845-57e2af81fb31",
        label: "Coletando metricas ADO...",
        prompt: "Gere um resumo NUMERICO dos work items dos ultimos 7 dias. Inclua: total de work items, contagem por tipo (Bug, Task, User Story, Feature), contagem por estado (New, Active, Resolved, Closed), velocity do sprint (itens concluidos vs planejados), bugs criados vs resolvidos na semana, e contagem por atribuido (top 5). Formate os numeros de forma clara — serao usados para gerar graficos."
      },
      {
        agent: DEFAULT_WORKFLOW_ID,
        label: "Gerando especificacoes de graficos...",
        prompt: "Com base nos dados numericos coletados do ServiceNow e ADO abaixo, gere especificacoes de graficos em formato JSON.\n\n{previousResults}\n\nGere EXATAMENTE este formato JSON (sem texto antes/depois, APENAS o JSON):\n\n```json\n[\n  {\n    \"title\": \"Incidentes por Prioridade\",\n    \"type\": \"d3-bars\",\n    \"data\": [[\"Prioridade\", \"Quantidade\"], [\"P1\", 5], [\"P2\", 12]]\n  },\n  {\n    \"title\": \"Work Items por Estado\",\n    \"type\": \"d3-bars\",\n    \"data\": [[\"Estado\", \"Quantidade\"], [\"New\", 3], [\"Active\", 8]]\n  }\n]\n```\n\nGere 4-6 graficos cobrindo: incidentes por prioridade (d3-bars), incidentes por estado (d3-bars), work items por tipo (d3-bars), bugs criados vs resolvidos (d3-bars), SLA compliance (d3-bars). Use os NUMEROS REAIS dos dados. Tipos validos: d3-bars, d3-lines, d3-pies, column-chart."
      },
      {
        directMcp: "datawrapper",
        label: "Criando graficos no DataWrapper..."
      }
    ]
  }
];

let currentWorkflowId = DEFAULT_WORKFLOW_ID;
let token = null;
let pageContext = null;
let conversationId = null;
let mcpConversationIds = {};      // per-agent conversation IDs (nao interfere na chain principal)
let pendingTargetWorkflow = null; // sticky: set por MCP selector ou Quick Action, persiste ate o usuario trocar
let pendingMultiAgentAction = null; // set quando multi-agent non-directSend preenche input
let lastUserQueryText = "";          // armazena ultima pergunta para re-envio via MCP recommendation
let isProcessing = false;
let _stopRequested = false;
let _activeWs = null;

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

// CDP Advanced Capture state
let cdpResponseBodies = null;
let cdpPerformance = null;
let cdpStorage = null;
let cdpDom = null;
let cdpCoverage = null;
let cdpMemory = null;
let cdpAutoCapturing = false;

// Context dedup: track what was already sent in this conversation to avoid bloating history
var _sentCtx = { static: false, pageUrl: null, consoleCnt: 0, networkCnt: 0, wsCnt: 0, cdp: {} };

// Skills panel DOM
const btnSkills = document.getElementById("btnSkills");
const skillsPanel = document.getElementById("skillsPanel");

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

  // CDP Advanced buttons
  var cdpBar = document.getElementById("cdpBar");
  btnDevTools.addEventListener("click", function() {
    cdpBar.style.display = cdpBar.style.display === "none" ? "flex" : "none";
  });
  document.getElementById("btnCdpBodies").addEventListener("click", captureCdpBodies);
  document.getElementById("btnCdpPerf").addEventListener("click", captureCdpPerformance);
  document.getElementById("btnCdpStorage").addEventListener("click", captureCdpStorage);
  document.getElementById("btnCdpDom").addEventListener("click", captureCdpDom);
  document.getElementById("btnCdpCoverage").addEventListener("click", captureCdpCoverage);
  document.getElementById("btnCdpMemory").addEventListener("click", captureCdpMemory);
  document.getElementById("btnCdpDeepScan").addEventListener("click", captureCdpDeepScan);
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
  var dtNetToggle = document.getElementById("dtNetToggle");
  if (dtNetToggle) {
    dtNetToggle.addEventListener("click", function() {
      var list = document.getElementById("dtNetworkList");
      var arrow = dtNetToggle.querySelector(".dt-toggle-arrow");
      if (list) {
        var show = list.style.display === "none";
        list.style.display = show ? "" : "none";
        if (arrow) arrow.textContent = show ? "\u25BC" : "\u25B6";
      }
    });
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
    // Botao de baixar resposta da IA como Markdown
    const dlAiBtn = e.target.closest(".btn-download-ai");
    if (dlAiBtn) {
      const aiMsg = dlAiBtn.closest(".ai-msg");
      if (aiMsg) downloadAiMessage(dlAiBtn, aiMsg);
    }
  });

  // Skills panel
  btnSkills.addEventListener("click", toggleSkillsPanel);
  skillsPanel.addEventListener("click", function(e) {
    var card = e.target.closest(".sk-card");
    if (card && card.dataset.action) {
      skillsPanel.classList.remove("open");
      btnSkills.classList.remove("active");
      executeQuickAction(card.dataset.action);
    }
  });
  document.addEventListener("click", function(e) {
    if (skillsPanel.classList.contains("open") && !skillsPanel.contains(e.target) && e.target !== btnSkills) {
      skillsPanel.classList.remove("open");
      btnSkills.classList.remove("active");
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
      actions.innerHTML = '<button type="button" class="btn-copy-ai" title="Copiar resposta">&#128203; Copiar</button><button type="button" class="btn-download-ai" title="Baixar como Markdown">&#128229; Baixar</button>';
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
  cdpAutoCapturing = false;
  cdpResponseBodies = null; cdpPerformance = null; cdpStorage = null;
  cdpDom = null; cdpCoverage = null; cdpMemory = null;
  _sentCtx = { static: false, pageUrl: null, consoleCnt: 0, networkCnt: 0, wsCnt: 0, cdp: {} };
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
  _sentCtx = { static: false, pageUrl: null, consoleCnt: 0, networkCnt: 0, wsCnt: 0, cdp: {} };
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
  // DataWrapper — formulario direto (sem IA intermediaria)
  if (actionId === "dw-criar-grafico") {
    showDataWrapperForm();
    return;
  }

  // Multi-agent actions (cross-platform) — delega para orquestrador separado
  var multiAction = MULTI_AGENT_ACTIONS.find(function(a) { return a.id === actionId; });
  if (multiAction) {
    if (multiAction.directSend) {
      executeMultiAgentAction(actionId);
    } else {
      inputField.value = multiAction.placeholder || "";
      inputField.disabled = false;
      btnSend.disabled = false;
      inputField.focus();
      if (inputField.value) inputField.select();
      pendingMultiAgentAction = actionId;
    }
    return;
  }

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
        '<button type="button" class="qa-card qa-card-github" data-action="github-geral"><span class="qa-title">GitHub</span><span class="qa-desc">Repos, issues, PRs, code search</span></button>' +
        '<button type="button" class="qa-card qa-card-servicenow" data-action="servicenow-geral"><span class="qa-title">ServiceNow</span><span class="qa-desc">Incidentes, tickets, status</span></button>' +
        '<button type="button" class="qa-card qa-card-datadog" data-action="datadog-geral"><span class="qa-title">Datadog</span><span class="qa-desc">Metricas, logs, alertas</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#127919;</span> Custom Support</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card qa-card-custom" data-action="custom-radar-escalacoes"><span class="qa-title">Radar de Escalacoes</span><span class="qa-desc">Dashboard de todas as escalacoes abertas</span></button>' +
        '<button type="button" class="qa-card qa-card-custom" data-action="custom-base-conhecimento"><span class="qa-title">Base de Conhecimento</span><span class="qa-desc">Extrai solucoes resolvidas do Teams</span></button>' +
        '<button type="button" class="qa-card qa-card-custom" data-action="custom-relatorio-semanal"><span class="qa-title">Relatorio Semanal</span><span class="qa-desc">KPIs, tendencias e acoes</span></button>' +
        '<button type="button" class="qa-card qa-card-custom" data-action="custom-analise-cliente"><span class="qa-title">Analise de Cliente</span><span class="qa-desc">Historico completo de um cliente</span></button>' +
        '<button type="button" class="qa-card qa-card-custom" data-action="custom-email-status"><span class="qa-title">Email de Status</span><span class="qa-desc">Redige e envia update profissional</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="qa-category">' +
      '<div class="qa-category-title"><span class="qa-cat-icon">&#128640;</span> Cross-Platform</div>' +
      '<div class="qa-cards">' +
        '<button type="button" class="qa-card qa-card-cross" data-action="cross-relatorio"><span class="qa-title">Relatorio Cross-Platform</span><span class="qa-desc">ADO + Teams = relatorio consolidado</span></button>' +
        '<button type="button" class="qa-card qa-card-cross" data-action="cross-sync-check"><span class="qa-title">Sync ADO-Teams</span><span class="qa-desc">Gaps entre tickets e discussoes</span></button>' +
        '<button type="button" class="qa-card qa-card-cross" data-action="cross-email-status"><span class="qa-title">Status Email</span><span class="qa-desc">Coleta ADO + Teams e envia email</span></button>' +
        '<button type="button" class="qa-card qa-card-cross" data-action="cross-client-health"><span class="qa-title">Client Health Check</span><span class="qa-desc">ServiceNow + ADO + M365 por cliente</span></button>' +
        '<button type="button" class="qa-card qa-card-cross" data-action="cross-escalation-gap"><span class="qa-title">Escalation Gap</span><span class="qa-desc">Escalacoes SNOW sem cobertura ADO</span></button>' +
        '<button type="button" class="qa-card qa-card-cross" data-action="cross-kb-gap"><span class="qa-title">KB Gap Finder</span><span class="qa-desc">Tickets sem artigo de conhecimento</span></button>' +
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
  contextSuggestions.classList.remove("visible");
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
  _sentCtx = { static: false, pageUrl: null, consoleCnt: 0, networkCnt: 0, wsCnt: 0, cdp: {} };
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

// Awaitable MSAL token — resolve quando token valido, ou dispara re-auth e aguarda
function ensureMsalToken(timeoutMs) {
  if (!timeoutMs) timeoutMs = 300000;
  return new Promise(function(resolve, reject) {
    if (msalToken && !isMsalTokenExpired()) {
      resolve(msalToken);
      return;
    }
    addSystemMsg("Token M365 expirado ou ausente. Iniciando re-autenticacao...", "mcp-config-warn");
    startMsalLogin();
    var elapsed = 0;
    var interval = setInterval(function() {
      elapsed += 2000;
      if (msalToken && !isMsalTokenExpired()) {
        clearInterval(interval);
        resolve(msalToken);
      } else if (elapsed >= timeoutMs) {
        clearInterval(interval);
        reject(new Error("Timeout aguardando token M365 (" + Math.round(timeoutMs / 1000) + "s)"));
      }
    }, 2000);
  });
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

function toggleSkillsPanel() {
  var isOpen = skillsPanel.classList.toggle("open");
  btnSkills.classList.toggle("active", isOpen);
  if (isOpen) {
    skillsPanel.innerHTML = buildSkillsHTML();
  }
}

function buildSkillsHTML() {
  var cats = [
    {
      icon: "&#128196;", title: "Resumos",
      items: [
        { id: "resumir-pagina", t: "Resumir pagina", d: "Pontos principais" },
        { id: "extrair-tarefas", t: "Extrair tarefas", d: "Next steps e prazos" },
        { id: "resumir-documento", t: "Resumir documento", d: "Objetivo e conclusoes" }
      ]
    },
    {
      icon: "&#9997;", title: "Redacao",
      items: [
        { id: "redigir-email", t: "Redigir email", d: "Profissional e cordial" },
        { id: "criar-apresentacao", t: "Criar apresentacao", d: "Roteiro slide a slide" },
        { id: "melhorar-texto", t: "Melhorar texto", d: "Revisao e sugestoes" }
      ]
    },
    {
      icon: "&#128202;", title: "Analise",
      items: [
        { id: "analisar-dados", t: "Analisar dados", d: "Padroes e insights" },
        { id: "gerar-relatorio", t: "Gerar relatorio", d: "Relatorio executivo" },
        { id: "comparar-info", t: "Comparar info", d: "Diferencas e semelhancas" }
      ]
    },
    {
      icon: "&#128736;", title: "Dev Tools",
      items: [
        { id: "buscar-workflow", t: "Buscar Workflow", d: "Agents na plataforma" },
        { id: "explorar-api", t: "Explorar API", d: "Endpoints e schemas" },
        { id: "debug-avancado", t: "Debug avancado", d: "Analise profunda" }
      ]
    },
    {
      icon: "&#128279;", title: "MCP Skills",
      items: [
        { id: "github-geral", t: "GitHub", d: "Repos, issues, PRs", cls: "github" },
        { id: "servicenow-geral", t: "ServiceNow", d: "Incidentes, tickets", cls: "servicenow" },
        { id: "datadog-geral", t: "Datadog", d: "Metricas, logs", cls: "datadog" }
      ]
    },
    {
      icon: "&#127919;", title: "Custom Support",
      items: [
        { id: "custom-radar-escalacoes", t: "Radar Escalacoes", d: "Dashboard escalacoes", cls: "custom" },
        { id: "custom-base-conhecimento", t: "Base Conhecimento", d: "Solucoes do Teams", cls: "custom" },
        { id: "custom-relatorio-semanal", t: "Relatorio Semanal", d: "KPIs e tendencias", cls: "custom" },
        { id: "custom-analise-cliente", t: "Analise Cliente", d: "Historico completo", cls: "custom" },
        { id: "custom-email-status", t: "Email Status", d: "Envia update", cls: "custom" }
      ]
    },
    {
      icon: "&#128640;", title: "Cross-Platform",
      items: [
        { id: "cross-relatorio", t: "Relatorio Cross", d: "ADO + Teams consolidado", cls: "cross" },
        { id: "cross-sync-check", t: "Sync ADO-Teams", d: "Gaps tickets vs chat", cls: "cross" },
        { id: "cross-email-status", t: "Status Email", d: "Coleta tudo e envia", cls: "cross" },
        { id: "cross-client-health", t: "Client Health", d: "SNOW + ADO + M365 por cliente", cls: "cross" },
        { id: "cross-escalation-gap", t: "Escalation Gap", d: "SNOW sem cobertura ADO", cls: "cross" },
        { id: "cross-kb-gap", t: "KB Gap Finder", d: "Tickets sem doc", cls: "cross" }
      ]
    },
    {
      icon: "&#128202;", title: "Data Viz",
      items: [
        { id: "dw-criar-grafico", t: "Criar Grafico", d: "Gera grafico de dados", cls: "datawrapper" },
        { id: "cross-visual-dashboard", t: "Dashboard Visual", d: "SNOW + ADO + graficos", cls: "datawrapper" }
      ]
    }
  ];

  var html = '<div class="sk-header">Acoes Rapidas</div>';
  for (var c = 0; c < cats.length; c++) {
    var cat = cats[c];
    html += '<div class="sk-category">';
    html += '<div class="sk-cat-title"><span class="sk-cat-icon">' + cat.icon + '</span> ' + cat.title + '</div>';
    html += '<div class="sk-items">';
    for (var i = 0; i < cat.items.length; i++) {
      var item = cat.items[i];
      var cls = item.cls ? " sk-card-" + item.cls : "";
      html += '<button type="button" class="sk-card' + cls + '" data-action="' + item.id + '">';
      html += '<span class="sk-title">' + item.t + '</span>';
      html += '<span class="sk-desc">' + item.d + '</span>';
      html += '</button>';
    }
    html += '</div></div>';
  }
  return html;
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

// --- CDP Advanced Capture Functions ---

function cdpSendCapture(opts) {
  return new Promise(function(resolve) {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      if (!tabs[0]) { resolve({ error: "Nenhuma aba ativa" }); return; }
      chrome.runtime.sendMessage(Object.assign({ type: "CAPTURE_CDP", tabId: tabs[0].id }, opts), function(res) {
        resolve(res || { error: "Sem resposta do service worker" });
      });
    });
  });
}

function cdpShowResult(label, data) {
  var section = document.getElementById("dtCdpSection");
  var results = document.getElementById("dtCdpResults");
  var count = document.getElementById("dtCdpCount");
  if (section) section.style.display = "";
  if (count) count.textContent = "(" + label + ")";
  if (results) {
    results.textContent = typeof data === "string" ? data : JSON.stringify(data, null, 2);
    results.scrollTop = 0;
  }
}

function cdpSetBtn(id, text, disabled) {
  var btn = document.getElementById(id);
  if (btn) { btn.textContent = text; btn.disabled = disabled; }
}

async function captureCdpBodies() {
  cdpSetBtn("btnCdpBodies", "...", true);
  try {
    var res = await cdpSendCapture({
      enableDomains: ["Network"],
      listenEvents: ["Network.responseReceived"],
      commands: [],
      duration: 5000,
      maxEvents: 100
    });
    if (res.error) { addSystemMsg("Erro Bodies: " + res.error); return; }
    // Para cada responseReceived, buscar body individualmente
    var bodies = [];
    if (res.events && res.events.length > 0) {
      // Fazer segunda passada para obter bodies
      var bodyRes = await cdpSendCapture({
        enableDomains: ["Network"],
        listenEvents: ["Network.responseReceived", "Network.loadingFinished"],
        commands: [],
        duration: 3000,
        maxEvents: 200
      });
      var requestIds = [];
      if (bodyRes.events) {
        for (var i = 0; i < bodyRes.events.length; i++) {
          var ev = bodyRes.events[i];
          if (ev.method === "Network.responseReceived" && ev.params && ev.params.requestId) {
            var r = ev.params.response || {};
            var mime = r.mimeType || "";
            if (mime.indexOf("json") !== -1 || mime.indexOf("text") !== -1 || mime.indexOf("html") !== -1 || mime.indexOf("xml") !== -1 || mime.indexOf("javascript") !== -1) {
              requestIds.push({ id: ev.params.requestId, url: r.url || ev.params.requestId, status: r.status || 0, mime: mime });
            }
          }
        }
      }
      // Get bodies via separate CDP calls
      for (var j = 0; j < Math.min(requestIds.length, 20); j++) {
        try {
          var bRes = await cdpSendCapture({
            enableDomains: ["Network"],
            commands: [{ method: "Network.getResponseBody", params: { requestId: requestIds[j].id } }],
            duration: 0
          });
          var body = "";
          if (bRes.commands && bRes.commands[0] && bRes.commands[0].result) {
            body = bRes.commands[0].result.body || "";
            if (bRes.commands[0].result.base64Encoded) body = "[base64, " + body.length + " chars]";
          }
          bodies.push({ url: requestIds[j].url, status: requestIds[j].status, mime: requestIds[j].mime, body: body.substring(0, 10000) });
        } catch (e) { /* skip failed body fetches */ }
      }
    }
    cdpResponseBodies = bodies.length > 0 ? bodies : null;
    var summary = bodies.length + " response bodies captured";
    cdpShowResult("Bodies: " + bodies.length, summary + "\n\n" + bodies.map(function(b) {
      return "[" + b.status + "] " + b.url + " (" + b.mime + ")\n" + b.body.substring(0, 500) + (b.body.length > 500 ? "..." : "");
    }).join("\n\n---\n\n"));
    updateCaptureInfo();
    addSystemMsg("Response Bodies: " + bodies.length + " capturados");
  } catch (e) {
    addSystemMsg("Erro Bodies: " + e.message);
  } finally {
    cdpSetBtn("btnCdpBodies", "Bodies", false);
  }
}

async function captureCdpPerformance() {
  cdpSetBtn("btnCdpPerf", "...", true);
  try {
    var res = await cdpSendCapture({
      enableDomains: ["Performance", "Runtime"],
      commands: [
        { method: "Performance.getMetrics", params: {} },
        { method: "Runtime.evaluate", params: { expression: "JSON.stringify(performance.getEntriesByType('navigation')[0])", returnByValue: true } },
        { method: "Runtime.evaluate", params: { expression: "JSON.stringify(performance.getEntriesByType('resource').slice(0,30).map(r=>({name:r.name.split('/').pop()||r.name,dur:Math.round(r.duration),size:r.transferSize||0,type:r.initiatorType})))", returnByValue: true } }
      ],
      duration: 0
    });
    if (res.error) { addSystemMsg("Erro Perf: " + res.error); return; }
    var metrics = {};
    if (res.commands[0] && res.commands[0].result && res.commands[0].result.metrics) {
      res.commands[0].result.metrics.forEach(function(m) { metrics[m.name] = m.value; });
    }
    var navTiming = null;
    if (res.commands[1] && res.commands[1].result && res.commands[1].result.result) {
      try { navTiming = JSON.parse(res.commands[1].result.result.value); } catch(e) {}
    }
    var resources = [];
    if (res.commands[2] && res.commands[2].result && res.commands[2].result.result) {
      try { resources = JSON.parse(res.commands[2].result.result.value); } catch(e) {}
    }
    cdpPerformance = { metrics: metrics, navTiming: navTiming, resources: resources };
    var lines = ["Performance Metrics:"];
    var important = ["JSHeapUsedSize","JSHeapTotalSize","Nodes","LayoutCount","RecalcStyleCount","ScriptDuration","LayoutDuration","TaskDuration","JSEventListeners","Documents","Frames"];
    important.forEach(function(k) {
      if (metrics[k] !== undefined) {
        var val = metrics[k];
        if (k.indexOf("Size") !== -1) val = (val / 1048576).toFixed(1) + " MB";
        else if (k.indexOf("Duration") !== -1) val = (val * 1000).toFixed(0) + " ms";
        lines.push("  " + k + ": " + val);
      }
    });
    if (navTiming) {
      lines.push("\nNavigation Timing:");
      lines.push("  DOM Content Loaded: " + Math.round(navTiming.domContentLoadedEventEnd - navTiming.startTime) + " ms");
      lines.push("  Load Complete: " + Math.round(navTiming.loadEventEnd - navTiming.startTime) + " ms");
      lines.push("  TTFB: " + Math.round(navTiming.responseStart - navTiming.requestStart) + " ms");
    }
    if (resources.length > 0) {
      lines.push("\nTop Resources by Duration:");
      resources.sort(function(a,b) { return b.dur - a.dur; }).slice(0,10).forEach(function(r) {
        lines.push("  " + r.dur + "ms " + (r.size > 0 ? Math.round(r.size/1024) + "KB " : "") + r.type + " " + r.name);
      });
    }
    cdpShowResult("Perf", lines.join("\n"));
    updateCaptureInfo();
    addSystemMsg("Performance: " + Object.keys(metrics).length + " metricas, " + resources.length + " resources");
  } catch (e) {
    addSystemMsg("Erro Perf: " + e.message);
  } finally {
    cdpSetBtn("btnCdpPerf", "Perf", false);
  }
}

async function captureCdpStorage() {
  cdpSetBtn("btnCdpStorage", "...", true);
  try {
    var tabUrl = "";
    var tabs = await new Promise(function(r) { chrome.tabs.query({ active: true, currentWindow: true }, r); });
    if (tabs[0]) tabUrl = tabs[0].url;
    var res = await cdpSendCapture({
      enableDomains: ["Network", "Runtime"],
      commands: [
        { method: "Network.getCookies", params: { urls: [tabUrl] } },
        { method: "Runtime.evaluate", params: { expression: "JSON.stringify(Object.keys(localStorage).map(k=>({key:k,value:localStorage.getItem(k).substring(0,500),size:localStorage.getItem(k).length})))", returnByValue: true } },
        { method: "Runtime.evaluate", params: { expression: "JSON.stringify(Object.keys(sessionStorage).map(k=>({key:k,value:sessionStorage.getItem(k).substring(0,500),size:sessionStorage.getItem(k).length})))", returnByValue: true } }
      ],
      duration: 0
    });
    if (res.error) { addSystemMsg("Erro Storage: " + res.error); return; }
    var cookies = [];
    if (res.commands[0] && res.commands[0].result && res.commands[0].result.cookies) {
      cookies = res.commands[0].result.cookies;
    }
    var local = [];
    if (res.commands[1] && res.commands[1].result && res.commands[1].result.result) {
      try { local = JSON.parse(res.commands[1].result.result.value); } catch(e) {}
    }
    var session = [];
    if (res.commands[2] && res.commands[2].result && res.commands[2].result.result) {
      try { session = JSON.parse(res.commands[2].result.result.value); } catch(e) {}
    }
    cdpStorage = { cookies: cookies, localStorage: local, sessionStorage: session };
    var lines = ["Cookies (" + cookies.length + "):"];
    cookies.slice(0, 30).forEach(function(c) {
      var flags = [];
      if (c.secure) flags.push("Secure");
      if (c.httpOnly) flags.push("HttpOnly");
      if (c.sameSite) flags.push("SameSite=" + c.sameSite);
      lines.push("  " + c.name + " = " + (c.value || "").substring(0, 60) + (c.value && c.value.length > 60 ? "..." : "") + " [" + (c.domain || "") + "] " + flags.join(" "));
    });
    lines.push("\nLocalStorage (" + local.length + " items):");
    local.slice(0, 20).forEach(function(i) { lines.push("  " + i.key + " (" + i.size + " chars)"); });
    lines.push("\nSessionStorage (" + session.length + " items):");
    session.slice(0, 20).forEach(function(i) { lines.push("  " + i.key + " (" + i.size + " chars)"); });
    cdpShowResult("Storage", lines.join("\n"));
    updateCaptureInfo();
    addSystemMsg("Storage: " + cookies.length + " cookies, " + local.length + " localStorage, " + session.length + " sessionStorage");
  } catch (e) {
    addSystemMsg("Erro Storage: " + e.message);
  } finally {
    cdpSetBtn("btnCdpStorage", "Storage", false);
  }
}

async function captureCdpDom() {
  cdpSetBtn("btnCdpDom", "...", true);
  try {
    var res = await cdpSendCapture({
      enableDomains: ["DOM", "Accessibility", "Runtime"],
      commands: [
        { method: "DOM.getDocument", params: { depth: 0 } },
        { method: "Runtime.evaluate", params: { expression: "JSON.stringify({totalNodes:document.querySelectorAll('*').length,forms:document.forms.length,iframes:document.querySelectorAll('iframe').length,images:document.images.length,imagesNoAlt:document.querySelectorAll('img:not([alt])').length,links:document.links.length,scripts:document.scripts.length,inputs:document.querySelectorAll('input,select,textarea').length,inputsNoLabel:document.querySelectorAll('input:not([aria-label]):not([id])').length,buttonsNoText:[...document.querySelectorAll('button')].filter(b=>!b.textContent.trim()&&!b.getAttribute('aria-label')).length,headings:[...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h=>h.tagName+':'+h.textContent.trim().substring(0,50)),title:document.title,lang:document.documentElement.lang||'none',maxDepth:(function(){var d=0;var el=document.body;function walk(n,l){if(l>d)d=l;for(var i=0;i<n.children.length&&i<100;i++)walk(n.children[i],l+1);}if(el)walk(el,0);return d;})()})", returnByValue: true } },
        { method: "Accessibility.getFullAXTree", params: { max_depth: 4 } }
      ],
      duration: 0
    });
    if (res.error) { addSystemMsg("Erro DOM: " + res.error); return; }
    var domStats = {};
    if (res.commands[1] && res.commands[1].result && res.commands[1].result.result) {
      try { domStats = JSON.parse(res.commands[1].result.result.value); } catch(e) {}
    }
    var axTree = null;
    if (res.commands[2] && res.commands[2].result && res.commands[2].result.nodes) {
      axTree = res.commands[2].result.nodes;
    }
    var axIssues = [];
    if (axTree) {
      var noName = axTree.filter(function(n) { return n.role && n.role.value && ["button","link","img","input"].indexOf(n.role.value) !== -1 && (!n.name || !n.name.value); });
      axIssues = noName.slice(0, 20).map(function(n) { return (n.role ? n.role.value : "?") + " sem nome acessivel"; });
    }
    cdpDom = { stats: domStats, axIssues: axIssues, axNodeCount: axTree ? axTree.length : 0 };
    var lines = ["DOM Summary:"];
    lines.push("  Total nodes: " + (domStats.totalNodes || "?"));
    lines.push("  Max depth: " + (domStats.maxDepth || "?"));
    lines.push("  Language: " + (domStats.lang || "?"));
    lines.push("  Forms: " + (domStats.forms || 0) + "  |  Inputs: " + (domStats.inputs || 0));
    lines.push("  Images: " + (domStats.images || 0) + "  |  Iframes: " + (domStats.iframes || 0));
    lines.push("  Links: " + (domStats.links || 0) + "  |  Scripts: " + (domStats.scripts || 0));
    lines.push("\nAccessibility:");
    lines.push("  AX Tree nodes: " + (axTree ? axTree.length : "N/A"));
    lines.push("  Images without alt: " + (domStats.imagesNoAlt || 0));
    lines.push("  Buttons without text: " + (domStats.buttonsNoText || 0));
    lines.push("  Inputs without label: " + (domStats.inputsNoLabel || 0));
    if (axIssues.length > 0) {
      lines.push("\nAX Issues (" + axIssues.length + "):");
      axIssues.forEach(function(i) { lines.push("  - " + i); });
    }
    if (domStats.headings && domStats.headings.length > 0) {
      lines.push("\nHeading Structure:");
      domStats.headings.forEach(function(h) { lines.push("  " + h); });
    }
    cdpShowResult("DOM", lines.join("\n"));
    updateCaptureInfo();
    addSystemMsg("DOM: " + (domStats.totalNodes || "?") + " nodes, " + axIssues.length + " a11y issues");
  } catch (e) {
    addSystemMsg("Erro DOM: " + e.message);
  } finally {
    cdpSetBtn("btnCdpDom", "DOM", false);
  }
}

async function captureCdpCoverage() {
  cdpSetBtn("btnCdpCoverage", "...", true);
  try {
    var res = await cdpSendCapture({
      enableDomains: ["Profiler", "CSS"],
      commands: [
        { method: "Profiler.startPreciseCoverage", params: { callCount: true, detailed: false } },
        { method: "CSS.startRuleUsageTracking", params: {} }
      ],
      duration: 2000
    });
    if (res.error) { addSystemMsg("Erro Coverage start: " + res.error); return; }
    // Collect results
    var res2 = await cdpSendCapture({
      enableDomains: ["Profiler", "CSS"],
      commands: [
        { method: "Profiler.takePreciseCoverage", params: {} },
        { method: "CSS.stopRuleUsageTracking", params: {} }
      ],
      duration: 0
    });
    var jsFiles = [];
    if (res2.commands && res2.commands[0] && res2.commands[0].result && res2.commands[0].result.result) {
      res2.commands[0].result.result.forEach(function(script) {
        if (!script.url || script.url.indexOf("extension") !== -1) return;
        var total = 0, used = 0;
        (script.functions || []).forEach(function(fn) {
          (fn.ranges || []).forEach(function(range) {
            var size = range.endOffset - range.startOffset;
            total += size;
            if (range.count > 0) used += size;
          });
        });
        if (total > 0) {
          var name = script.url.split("/").pop() || script.url;
          jsFiles.push({ name: name, total: total, used: used, unused: total - used, pct: Math.round((1 - used / total) * 100) });
        }
      });
    }
    var cssRules = [];
    if (res2.commands && res2.commands[1] && res2.commands[1].result && res2.commands[1].result.ruleUsage) {
      var ruleMap = {};
      res2.commands[1].result.ruleUsage.forEach(function(rule) {
        var key = rule.styleSheetId || "inline";
        if (!ruleMap[key]) ruleMap[key] = { total: 0, used: 0 };
        ruleMap[key].total++;
        if (rule.used) ruleMap[key].used++;
      });
      for (var k in ruleMap) {
        cssRules.push({ id: k, total: ruleMap[k].total, used: ruleMap[k].used, pct: Math.round((1 - ruleMap[k].used / ruleMap[k].total) * 100) });
      }
    }
    jsFiles.sort(function(a, b) { return b.unused - a.unused; });
    cdpCoverage = { js: jsFiles, css: cssRules };
    var totalJs = jsFiles.reduce(function(s, f) { return s + f.total; }, 0);
    var unusedJs = jsFiles.reduce(function(s, f) { return s + f.unused; }, 0);
    var lines = ["Code Coverage:"];
    lines.push("  JS Total: " + (totalJs / 1024).toFixed(0) + " KB, Unused: " + (unusedJs / 1024).toFixed(0) + " KB (" + (totalJs > 0 ? Math.round(unusedJs / totalJs * 100) : 0) + "%)");
    lines.push("  CSS Stylesheets: " + cssRules.length);
    if (jsFiles.length > 0) {
      lines.push("\nTop JS Files by Unused Code:");
      jsFiles.slice(0, 15).forEach(function(f) { lines.push("  " + f.pct + "% unused  " + (f.total / 1024).toFixed(0) + "KB  " + f.name); });
    }
    if (cssRules.length > 0) {
      lines.push("\nCSS Rule Usage:");
      cssRules.forEach(function(r) { lines.push("  " + r.pct + "% unused (" + r.used + "/" + r.total + " rules) " + r.id); });
    }
    cdpShowResult("Coverage", lines.join("\n"));
    updateCaptureInfo();
    addSystemMsg("Coverage: " + jsFiles.length + " JS files, " + cssRules.length + " CSS sheets");
  } catch (e) {
    addSystemMsg("Erro Coverage: " + e.message);
  } finally {
    cdpSetBtn("btnCdpCoverage", "Coverage", false);
  }
}

async function captureCdpMemory() {
  cdpSetBtn("btnCdpMemory", "...", true);
  try {
    var res = await cdpSendCapture({
      enableDomains: ["HeapProfiler", "Runtime"],
      commands: [
        { method: "HeapProfiler.collectGarbage", params: {} },
        { method: "Runtime.getHeapUsage", params: {} },
        { method: "Runtime.evaluate", params: { expression: "JSON.stringify({heapLimit:performance.memory?performance.memory.jsHeapSizeLimit:0,heapTotal:performance.memory?performance.memory.totalJSHeapSize:0,heapUsed:performance.memory?performance.memory.usedJSHeapSize:0,domNodes:document.querySelectorAll('*').length,listeners:(function(){var c=0;document.querySelectorAll('*').forEach(function(el){var a=el.attributes;for(var i=0;i<a.length;i++)if(a[i].name.indexOf('on')===0)c++;});return c;})(),detachedNodes:0})", returnByValue: true } },
        { method: "HeapProfiler.getSamplingProfile", params: {} }
      ],
      duration: 0
    });
    if (res.error) { addSystemMsg("Erro Memory: " + res.error); return; }
    var heapUsage = {};
    if (res.commands[1] && res.commands[1].result) heapUsage = res.commands[1].result;
    var memStats = {};
    if (res.commands[2] && res.commands[2].result && res.commands[2].result.result) {
      try { memStats = JSON.parse(res.commands[2].result.result.value); } catch(e) {}
    }
    var samplingProfile = null;
    if (res.commands[3] && res.commands[3].result && res.commands[3].result.profile) {
      samplingProfile = res.commands[3].result.profile;
    }
    cdpMemory = { heapUsage: heapUsage, stats: memStats, hasSampling: !!samplingProfile };
    var usedMB = ((heapUsage.usedSize || memStats.heapUsed || 0) / 1048576).toFixed(1);
    var totalMB = ((heapUsage.totalSize || memStats.heapTotal || 0) / 1048576).toFixed(1);
    var limitMB = memStats.heapLimit ? (memStats.heapLimit / 1048576).toFixed(0) : "?";
    var lines = ["Memory Profile (after GC):"];
    lines.push("  Heap Used: " + usedMB + " MB");
    lines.push("  Heap Total: " + totalMB + " MB");
    lines.push("  Heap Limit: " + limitMB + " MB");
    lines.push("  Usage: " + (totalMB > 0 ? Math.round(usedMB / totalMB * 100) : 0) + "%");
    lines.push("  DOM Nodes: " + (memStats.domNodes || "?"));
    lines.push("  Inline Event Listeners: " + (memStats.listeners || "?"));
    if (samplingProfile && samplingProfile.samples) {
      lines.push("\nSampling Profile: " + samplingProfile.samples.length + " samples");
      var topAllocs = {};
      samplingProfile.samples.forEach(function(s) {
        var name = s.stack && s.stack[0] ? (s.stack[0].functionName || "anonymous") : "unknown";
        topAllocs[name] = (topAllocs[name] || 0) + s.size;
      });
      var sorted = Object.entries(topAllocs).sort(function(a, b) { return b[1] - a[1]; });
      lines.push("Top Allocators:");
      sorted.slice(0, 10).forEach(function(e) { lines.push("  " + (e[1] / 1024).toFixed(0) + " KB — " + e[0]); });
    }
    cdpShowResult("Memory", lines.join("\n"));
    updateCaptureInfo();
    addSystemMsg("Memory: " + usedMB + "MB / " + totalMB + "MB, " + (memStats.domNodes || "?") + " DOM nodes");
  } catch (e) {
    addSystemMsg("Erro Memory: " + e.message);
  } finally {
    cdpSetBtn("btnCdpMemory", "Memory", false);
  }
}

async function captureCdpDeepScan() {
  cdpSetBtn("btnCdpDeepScan", "...", true);
  addSystemMsg("Deep Scan iniciando — capturando Performance, Storage, DOM, Coverage, Memory...");
  try {
    await captureCdpPerformance();
    await captureCdpStorage();
    await captureCdpDom();
    await captureCdpCoverage();
    await captureCdpMemory();
    // Monta summary consolidado
    var summary = ["=== DEEP SCAN COMPLETO ==="];
    if (cdpPerformance) summary.push("Perf: " + Object.keys(cdpPerformance.metrics).length + " metricas");
    if (cdpStorage) summary.push("Storage: " + cdpStorage.cookies.length + " cookies, " + cdpStorage.localStorage.length + " local, " + cdpStorage.sessionStorage.length + " session");
    if (cdpDom) summary.push("DOM: " + (cdpDom.stats.totalNodes || "?") + " nodes, " + cdpDom.axIssues.length + " a11y issues");
    if (cdpCoverage) summary.push("Coverage: " + cdpCoverage.js.length + " JS files, " + cdpCoverage.css.length + " CSS sheets");
    if (cdpMemory) summary.push("Memory: " + ((cdpMemory.heapUsage.usedSize || 0) / 1048576).toFixed(1) + "MB heap");
    addSystemMsg(summary.join("\n"));
  } catch (e) {
    addSystemMsg("Erro Deep Scan: " + e.message);
  } finally {
    cdpSetBtn("btnCdpDeepScan", "Deep Scan", false);
  }
}

const CDP_CAPTURE_MAP = {
  bodies:   { fn: captureCdpBodies,      label: "Response Bodies",  state: function() { return cdpResponseBodies; } },
  perf:     { fn: captureCdpPerformance,  label: "Performance",      state: function() { return cdpPerformance; } },
  storage:  { fn: captureCdpStorage,      label: "Storage",          state: function() { return cdpStorage; } },
  dom:      { fn: captureCdpDom,          label: "DOM",              state: function() { return cdpDom; } },
  coverage: { fn: captureCdpCoverage,     label: "Coverage",         state: function() { return cdpCoverage; } },
  memory:   { fn: captureCdpMemory,       label: "Memory",           state: function() { return cdpMemory; } }
};

var _cdpAutoRetries = 0;
var _cdpAborted = false;
async function executeCdpFromAi(captureStr, msgEl) {
  if (_stopRequested || _cdpAutoRetries >= 1) {
    _cdpAutoRetries = 0;
    return;
  }
  var ids = captureStr.toLowerCase().split(",").map(function(s) { return s.trim(); });
  if (ids.indexOf("all") !== -1) ids = Object.keys(CDP_CAPTURE_MAP);
  var toRun = ids.filter(function(id) {
    var entry = CDP_CAPTURE_MAP[id];
    return entry && !entry.state();
  });
  if (toRun.length === 0) {
    return;
  }
  var labels = toRun.map(function(id) { return CDP_CAPTURE_MAP[id].label; });
  var indicator = document.createElement("div");
  indicator.className = "cdp-auto-indicator";
  indicator.textContent = "Capturando " + labels.join(", ") + "...";
  if (msgEl) msgEl.appendChild(indicator);
  cdpAutoCapturing = true;
  _cdpAborted = false;
  try {
    for (var i = 0; i < toRun.length; i++) {
      if (_cdpAborted || _stopRequested) { indicator.textContent = "Captura CDP cancelada."; cdpAutoCapturing = false; return; }
      if (indicator) indicator.textContent = "Capturando " + CDP_CAPTURE_MAP[toRun[i]].label + " (" + (i + 1) + "/" + toRun.length + ")...";
      await CDP_CAPTURE_MAP[toRun[i]].fn();
    }
    if (_stopRequested) { cdpAutoCapturing = false; return; }
    var captured = toRun.filter(function(id) { return !!CDP_CAPTURE_MAP[id].state(); });
    if (captured.length === 0) {
      cdpAutoCapturing = false;
      if (indicator) indicator.textContent = "Nenhum dado CDP capturado (pagina nao suporta ou chrome:// URL). Use uma aba web.";
      return;
    }
    _cdpAutoRetries++;
    if (indicator) indicator.textContent = "Dados capturados (" + captured.length + "/" + toRun.length + "). Analisando...";
    inputField.value = lastUserQueryText;
    sendMessage();
  } catch (e) {
    cdpAutoCapturing = false;
    if (indicator) indicator.textContent = "Erro na captura CDP: " + e.message;
  }
}

// CDP Formatters for AI context
function formatCdpBodies(bodies) {
  return bodies.map(function(b) {
    return "### " + (b.status || "?") + " " + b.url + " (" + b.mime + ")\n```\n" + b.body.substring(0, 3000) + (b.body.length > 3000 ? "\n...[truncado]" : "") + "\n```";
  }).join("\n\n");
}

function formatCdpPerformance(perf) {
  var lines = [];
  var important = ["JSHeapUsedSize","JSHeapTotalSize","Nodes","LayoutCount","RecalcStyleCount","ScriptDuration","LayoutDuration","TaskDuration","JSEventListeners"];
  important.forEach(function(k) {
    if (perf.metrics[k] !== undefined) {
      var val = perf.metrics[k];
      if (k.indexOf("Size") !== -1) val = (val / 1048576).toFixed(1) + " MB";
      else if (k.indexOf("Duration") !== -1) val = (val * 1000).toFixed(0) + " ms";
      lines.push("| " + k + " | " + val + " |");
    }
  });
  var out = "| Metrica | Valor |\n|---------|-------|\n" + lines.join("\n");
  if (perf.navTiming) {
    out += "\n\nNavigation: DOM loaded " + Math.round(perf.navTiming.domContentLoadedEventEnd - perf.navTiming.startTime) + "ms, Full load " + Math.round(perf.navTiming.loadEventEnd - perf.navTiming.startTime) + "ms, TTFB " + Math.round(perf.navTiming.responseStart - perf.navTiming.requestStart) + "ms";
  }
  if (perf.resources && perf.resources.length > 0) {
    out += "\n\nTop resources: " + perf.resources.sort(function(a,b){return b.dur-a.dur;}).slice(0,5).map(function(r){return r.name + " " + r.dur + "ms";}).join(", ");
  }
  return out;
}

function formatCdpStorage(storage) {
  var out = "### Cookies (" + storage.cookies.length + ")\n";
  out += storage.cookies.slice(0,15).map(function(c) {
    var val = (c.value || "").substring(0, 40);
    if (c.name.toLowerCase().indexOf("token") !== -1 || c.name.toLowerCase().indexOf("session") !== -1 || c.name.toLowerCase().indexOf("auth") !== -1) val = "[MASCARADO]";
    return "| " + c.name + " | " + val + " | " + (c.domain || "") + " | " + (c.secure ? "Secure" : "") + " " + (c.httpOnly ? "HttpOnly" : "") + " |";
  }).join("\n");
  out += "\n\n### LocalStorage (" + storage.localStorage.length + " items)\n";
  out += storage.localStorage.slice(0,10).map(function(i) { return "- " + i.key + " (" + i.size + " chars)"; }).join("\n");
  out += "\n\n### SessionStorage (" + storage.sessionStorage.length + " items)\n";
  out += storage.sessionStorage.slice(0,10).map(function(i) { return "- " + i.key + " (" + i.size + " chars)"; }).join("\n");
  return out;
}

function formatCdpDom(dom) {
  var out = "- Total nodes: " + (dom.stats.totalNodes || "?") + "\n";
  out += "- Max depth: " + (dom.stats.maxDepth || "?") + "\n";
  out += "- Language: " + (dom.stats.lang || "?") + "\n";
  out += "- Forms: " + (dom.stats.forms || 0) + ", Inputs: " + (dom.stats.inputs || 0) + ", Images: " + (dom.stats.images || 0) + ", Iframes: " + (dom.stats.iframes || 0) + "\n";
  out += "\nAccessibility Issues:\n";
  out += "- Images without alt: " + (dom.stats.imagesNoAlt || 0) + "\n";
  out += "- Buttons without text: " + (dom.stats.buttonsNoText || 0) + "\n";
  out += "- Inputs without label: " + (dom.stats.inputsNoLabel || 0) + "\n";
  if (dom.axIssues.length > 0) out += dom.axIssues.map(function(i) { return "- " + i; }).join("\n");
  if (dom.stats.headings) out += "\n\nHeading Structure:\n" + dom.stats.headings.map(function(h) { return "- " + h; }).join("\n");
  return out;
}

function formatCdpCoverage(cov) {
  var totalJs = cov.js.reduce(function(s,f){return s+f.total;},0);
  var unusedJs = cov.js.reduce(function(s,f){return s+f.unused;},0);
  var out = "JS: " + (totalJs/1024).toFixed(0) + "KB total, " + (unusedJs/1024).toFixed(0) + "KB unused (" + (totalJs>0?Math.round(unusedJs/totalJs*100):0) + "%)\n";
  out += "CSS Sheets: " + cov.css.length + "\n\n";
  if (cov.js.length > 0) {
    out += "| File | Size | Unused % |\n|------|------|----------|\n";
    out += cov.js.slice(0,10).map(function(f){return "| " + f.name + " | " + (f.total/1024).toFixed(0) + "KB | " + f.pct + "% |";}).join("\n");
  }
  return out;
}

function formatCdpMemory(mem) {
  var usedMB = ((mem.heapUsage.usedSize || mem.stats.heapUsed || 0) / 1048576).toFixed(1);
  var totalMB = ((mem.heapUsage.totalSize || mem.stats.heapTotal || 0) / 1048576).toFixed(1);
  return "Heap: " + usedMB + "MB / " + totalMB + "MB (" + (totalMB>0?Math.round(usedMB/totalMB*100):0) + "%)\nDOM Nodes: " + (mem.stats.domNodes || "?") + "\nInline Listeners: " + (mem.stats.listeners || "?");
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

// --- Deep Probe (discovery completo de MCP Agent) ---

async function probeWorkflow(searchTerm) {
  if (!token) await checkToken();
  if (!token) { addSystemMsg("Faca login antes de usar /probe."); return; }

  searchTerm = (searchTerm || "").trim().toLowerCase();
  if (!searchTerm) {
    addSystemMsg("**Probe de MCP Agent**\n\nUse: `/probe <nome>`\n\nExemplos:\n- `/probe dovetail`\n- `/probe datawrapper`\n- `/probe servicenow`\n\nBusca em Workflows + MCP Marketplace. Extrai config completa: workflow ID, tool IDs, auth types, parametros.");
    return;
  }

  addSystemMsg("Probe profundo de \"" + searchTerm + "\" (workflows + marketplace)...");

  try {
    // 1. Buscar workflows + MCP Marketplace em paralelo
    var responses = await Promise.all([
      new Promise(function(resolve) {
        chrome.runtime.sendMessage({
          type: "API_REQUEST",
          url: "https://aiopenarena.thomsonreuters.com/v2/workflow_trimmed?is_experience=true",
          method: "GET",
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
        }, resolve);
      }),
      new Promise(function(resolve) {
        chrome.runtime.sendMessage({
          type: "API_REQUEST",
          url: "https://aiopenarena-agents.thomsonreuters.com/v1/marketplace/mcp-servers",
          method: "GET",
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
        }, resolve);
      })
    ]);

    var wfResp = responses[0];
    var mcpResp = responses[1];

    // Filtrar workflows
    var workflows = [];
    if (wfResp && wfResp.data) {
      var wfList = Array.isArray(wfResp.data) ? wfResp.data : (wfResp.data.items || wfResp.data.results || []);
      workflows = wfList.filter(function(wf) {
        var fields = [wf.title || wf.name || "", wf.description || "", wf.workflow_id || "", (wf.tags || []).join(" ")].join(" ").toLowerCase();
        return fields.includes(searchTerm);
      });
    }

    // Filtrar MCP Marketplace
    var mcpServers = [];
    if (mcpResp && mcpResp.data) {
      var mcpList = Array.isArray(mcpResp.data) ? mcpResp.data : (mcpResp.data.items || mcpResp.data.results || []);
      mcpServers = mcpList.filter(function(m) {
        var fields = [m.name || m.title || "", m.description || "", m.id || "", (m.tags || []).join(" "), m.provider || ""].join(" ").toLowerCase();
        return fields.includes(searchTerm);
      });
    }

    if (workflows.length === 0 && mcpServers.length === 0) {
      addSystemMsg("Nenhum resultado para \"" + searchTerm + "\" em workflows (" + (wfResp && wfResp.data ? "OK" : "erro") + ") nem marketplace (" + (mcpResp && mcpResp.data ? "OK" : "erro") + ").\n\nTente: `/probe *` para listar todos, ou variantes do nome.");
      return;
    }

    var lines = [];
    lines.push("## Probe: " + searchTerm.charAt(0).toUpperCase() + searchTerm.slice(1));

    // ===== SECAO 1: MCP MARKETPLACE =====
    if (mcpServers.length > 0) {
      lines.push("\n### MCP Marketplace (" + mcpServers.length + " resultado(s))");
      for (var mi = 0; mi < Math.min(mcpServers.length, 5); mi++) {
        var m = mcpServers[mi];
        lines.push("\n---");
        lines.push("**" + (m.name || m.title || "?") + "**");
        lines.push("| Campo | Valor |");
        lines.push("|-------|-------|");
        if (m.id) lines.push("| **MCP Server ID** | `" + m.id + "` |");
        if (m.name || m.title) lines.push("| **Nome** | " + (m.name || m.title) + " |");
        if (m.provider) lines.push("| **Provider** | " + m.provider + " |");
        if (m.endpoint) lines.push("| **Endpoint** | `" + m.endpoint + "` |");
        if (m.transport) lines.push("| **Transport** | " + m.transport + " |");
        if (m.status || m.maturity) lines.push("| **Status** | " + (m.status || m.maturity || "?") + " |");
        if (m.hosting_source) lines.push("| **Hosting** | " + m.hosting_source + " |");
        if (m.development_source) lines.push("| **Development** | " + m.development_source + " |");
        if (m.description) lines.push("| **Descricao** | " + (m.description || "").substring(0, 300) + " |");

        // Dump todos os campos extras para discovery
        var knownKeys = new Set(["name", "title", "id", "description", "provider", "endpoint", "transport", "status", "maturity", "hosting_source", "development_source", "tags", "_source"]);
        var extraFields = Object.keys(m).filter(function(k) { return !knownKeys.has(k) && m[k] !== null && m[k] !== undefined && m[k] !== ""; });
        if (extraFields.length > 0) {
          lines.push("\n**Campos extras descobertos:**");
          for (var ef = 0; ef < extraFields.length; ef++) {
            var val = m[extraFields[ef]];
            var valStr = typeof val === "object" ? JSON.stringify(val).substring(0, 500) : String(val).substring(0, 300);
            lines.push("- `" + extraFields[ef] + "`: " + valStr);
          }
        }

        // Tags
        if (m.tags && m.tags.length > 0) {
          lines.push("\n**Tags:** " + m.tags.join(", "));
        }
      }
    }

    // ===== SECAO 2: WORKFLOWS =====
    if (workflows.length > 0) {
      lines.push("\n### Workflows (" + workflows.length + " resultado(s))");

      for (var w = 0; w < Math.min(workflows.length, 3); w++) {
        var wf = workflows[w];
        var wfId = wf.workflow_id || wf.id || "?";
        var title = wf.title || wf.name || "(sem nome)";
        var desc = (wf.description || "").substring(0, 200);

        lines.push("\n---");
        lines.push("**" + title + "**" + (MCP_AGENTS[wfId] ? " ✅ (ja configurado)" : " 🔍 (novo)"));
        lines.push("| Campo | Valor |");
        lines.push("|-------|-------|");
        lines.push("| **Workflow ID** | `" + wfId + "` |");
        lines.push("| **Status** | " + (wf.workflow_status || wf.status || "?") + " |");
        if (desc) lines.push("| **Descricao** | " + desc + " |");

        // Deep probe do workflow
        try {
          var detResp = await fetch("https://aiopenarena.thomsonreuters.com/v2/workflow/" + wfId, {
            headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
          });
          if (detResp.ok) {
            var detData = await detResp.json();
            var detStr = JSON.stringify(detData);

            // MCP endpoint e transport
            var endpointMatch = detStr.match(/"endpoint"\s*:\s*"(https?:\/\/[^"]+)"/);
            if (endpointMatch) lines.push("| **MCP Endpoint** | `" + endpointMatch[1] + "` |");
            var transportMatch = detStr.match(/"transport"\s*:\s*"([^"]+)"/);
            if (transportMatch) lines.push("| **Transport** | " + transportMatch[1] + " |");

            // Extrair tool IDs
            var toolRegex = /"(tool_[a-f0-9]+)"/g;
            var toolIds = new Set();
            var tm;
            while ((tm = toolRegex.exec(detStr)) !== null) toolIds.add(tm[1]);

            var hasServerAuth = false;
            var hasModelParam = false;
            var toolDetails = [];
            var allParams = [];

            toolIds.forEach(function(tid) {
              var toolInfo = { id: tid, label: tid, authType: "none", params: [] };
              var compIdx = detStr.indexOf('"components"');
              var searchFrom = compIdx >= 0 ? compIdx : 0;
              var tidIdx = detStr.indexOf('"' + tid + '"', searchFrom);
              if (tidIdx >= 0) {
                var snippet = detStr.substring(tidIdx, Math.min(detStr.length, tidIdx + 3000));
                var titleMatch = snippet.match(/"title"\s*:\s*"([^"]+)"/);
                if (titleMatch) toolInfo.label = titleMatch[1];
                var authMatch = snippet.match(/"auth"\s*:\s*\{[^}]*"source"\s*:\s*"([^"]+)"/);
                if (authMatch) {
                  toolInfo.authType = authMatch[1];
                  if (authMatch[1].startsWith("secretsmanager")) hasServerAuth = true;
                  if (authMatch[1].startsWith("modelParam")) hasModelParam = true;
                }
                var paramBlock = snippet.match(/"modelParam"\s*:\s*\{([^}]+)\}/g);
                if (paramBlock) {
                  paramBlock.forEach(function(block) {
                    var keyMatch = block.match(/"key"\s*:\s*"([^"]+)"/);
                    var titleMatch2 = block.match(/"title"\s*:\s*"([^"]+)"/);
                    if (keyMatch && titleMatch2 && keyMatch[1] !== "enable_tool_usage" && keyMatch[1] !== "tool_permissions") {
                      toolInfo.params.push({ key: keyMatch[1], title: titleMatch2[1] });
                      allParams.push({ key: keyMatch[1], title: titleMatch2[1] });
                    }
                  });
                }
              }
              toolDetails.push(toolInfo);
            });

            // Auth type geral
            var authType = hasServerAuth && !hasModelParam ? "secretsmanager (server-side)" : hasModelParam ? "modelParam (usuario)" : "nenhum detectado";
            var skipMp = hasServerAuth && !hasModelParam;
            lines.push("| **Auth** | " + authType + " |");
            lines.push("| **skipModelparams** | `" + skipMp + "` |");

            // Tools
            lines.push("\n**Tools (" + toolDetails.length + "):**");
            for (var t = 0; t < toolDetails.length; t++) {
              var tool = toolDetails[t];
              var paramStr = tool.params.length > 0 ? " — params: " + tool.params.map(function(pp) { return "`" + pp.key + "`"; }).join(", ") : "";
              lines.push("- `" + tool.id + "` → **" + tool.label + "** [" + tool.authType + "]" + paramStr);
            }

            // Params
            if (allParams.length > 0) {
              lines.push("\n**Parametros do usuario:**");
              for (var up = 0; up < allParams.length; up++) {
                lines.push("- `" + allParams[up].key + "` — " + allParams[up].title);
              }
            }

            // Config block
            lines.push("\n**Config MCP_AGENTS:**");
            lines.push("```javascript");
            lines.push('"' + wfId + '": {');
            lines.push('  name: "' + title.replace(/ Agent$/, "") + '",');
            lines.push('  icon: "🔌",');
            lines.push('  theme: "' + searchTerm.replace(/[^a-z0-9]/g, "") + '",');
            if (skipMp) {
              lines.push('  requiresConfig: false,');
              lines.push('  skipModelparams: true,');
              lines.push('  modelparams: () => null');
            } else {
              lines.push('  requiresConfig: ' + (allParams.length > 0) + ',');
              lines.push('  modelparams: () => ({');
              for (var ti = 0; ti < toolDetails.length; ti++) {
                var tt = toolDetails[ti];
                var paramEntries = ['enable_tool_usage: "true"'];
                tt.params.forEach(function(pp) { paramEntries.push("// " + pp.title + ": " + pp.key); });
                lines.push('    "' + tt.id + '": { ' + paramEntries.join(", ") + ' }' + (ti < toolDetails.length - 1 ? ',' : ''));
              }
              lines.push('  })');
            }
            lines.push('}');
            lines.push("```");
          }
        } catch (_) {
          lines.push("\n_(erro ao buscar detalhe do workflow)_");
        }
      }
    }

    // Resumo
    lines.push("\n---");
    lines.push("**Resumo:** " + mcpServers.length + " MCP server(s) + " + workflows.length + " workflow(s) encontrado(s) para \"" + searchTerm + "\"");

    addSystemMsg(lines.join("\n"));

  } catch (err) {
    addSystemMsg("Erro no probe: " + err.message);
  }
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
  // CDP advanced capture counts
  const cdpCount = (cdpResponseBodies ? 1 : 0) + (cdpPerformance ? 1 : 0) + (cdpStorage ? 1 : 0)
    + (cdpDom ? 1 : 0) + (cdpCoverage ? 1 : 0) + (cdpMemory ? 1 : 0);
  if (cdpCount > 0) parts.push("CDP:" + cdpCount + "/6");
  captureInfo.textContent = parts.length > 0 ? parts.join(" | ") : "Nenhuma captura";
}

// --- Chat (API identica ao IAutomator OpenArenaChatClient.java) ---

function resetSendBtn() {
  btnSend.textContent = "\u25B6";
  btnSend.classList.remove("btn-stop");
  btnSend.disabled = false;
  btnSend.onclick = null;
}

function stopProcessing() {
  _stopRequested = true;
  _cdpAborted = true;
  cdpAutoCapturing = false;
  if (_activeWs && _activeWs.readyState <= 1) {
    try { _activeWs.close(); } catch (e) { /* ignore */ }
  }
  _activeWs = null;
  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
  addSystemMsg("Processamento interrompido.");
}

async function sendMessage() {
  const text = inputField.value.trim();
  if (!text || isProcessing) return;

  // Multi-agent orchestration (usuario preencheu input de acao non-directSend)
  if (pendingMultiAgentAction) {
    var _maId = pendingMultiAgentAction;
    pendingMultiAgentAction = null;
    inputField.value = "";
    inputField.style.height = "auto";
    executeMultiAgentAction(_maId, text);
    return;
  }

  // Comandos locais (nao envia para IA)
  const cmdMatch = text.match(/^\/buscar\s+(.+)/i) || text.match(/^buscar\s+workflow[s]?\s+(.+)/i);
  if (cmdMatch) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await searchWorkflows(cmdMatch[1].trim());
    return;
  }

  const probeMatch = text.match(/^\/probe\s+(.+)/i);
  if (probeMatch) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await probeWorkflow(probeMatch[1].trim());
    return;
  }

  const probeDirectMatch = text.match(/^\/probe-direct\s+(.+)/i);
  if (probeDirectMatch) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await probeDirectMcp(probeDirectMatch[1].trim().toLowerCase());
    return;
  }

  const testFetchMatch = text.match(/^\/test-fetch\s+(\S+)\s*(.*)/i);
  if (testFetchMatch) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await testMcpFetch(testFetchMatch[1].trim().toLowerCase(), testFetchMatch[2] ? testFetchMatch[2].trim() : "");
    return;
  }

  if (text.match(/^\/test-dw$/i)) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await testDataWrapperPipeline();
    return;
  }

  if (text.match(/^\/test-schema$/i)) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await testChartSchema();
    return;
  }

  if (text.match(/^\/test-full\s+/i)) {
    var tfArgs = text.replace(/^\/test-full\s+/i, "").trim().toLowerCase();
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    await testFullPipeline(tfArgs);
    return;
  }

  if (text.match(/^\/deep-scan$/i)) {
    inputField.value = "";
    inputField.style.height = "auto";
    addUserMsg(text);
    addSystemMsg("Iniciando Deep Scan (Performance + Storage + DOM + Coverage + Memory + Bodies)...");
    await captureCdpDeepScan();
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
  _stopRequested = false;
  if (!cdpAutoCapturing) _cdpAutoRetries = 0;
  inputField.value = "";
  inputField.style.height = "auto";
  inputField.disabled = true;
  btnSend.textContent = "\u25A0";
  btnSend.classList.add("btn-stop");
  btnSend.disabled = false;
  btnSend.removeEventListener("click", sendMessage);
  btnSend.onclick = stopProcessing;

  // Mostra nomes dos arquivos no balao do usuario para que fique claro que foram enviados
  // Suprime mensagem duplicada durante re-sends automaticos (CDP auto-capture)
  if (!cdpAutoCapturing) {
    const fileNames = uploadedFiles.map(f => f.name);
    if (fileNames.length > 0) {
      addUserMsg(text + "\n[Anexos: " + fileNames.join(", ") + "]");
    } else {
      addUserMsg(text);
    }
  }

  lastUserQueryText = text;
  let query = text;
  const contextParts = [];

  // IA Consciente dos MCPs + CDP Tools: injeta contexto apenas para Open Arena (chain principal)
  // DEDUP: envia contexto estatico apenas na 1a msg da conversa para nao poluir o historico.
  // Em follow-ups a IA ja tem essas instrucoes no historico da conversa.
  const _isFollowUp = !!conversationId && _sentCtx.static;
  if (!pendingTargetWorkflow || pendingTargetWorkflow === DEFAULT_WORKFLOW_ID) {
    if (!_isFollowUp) {
      var mcpCtx = buildMcpSystemContext();
      if (mcpCtx) contextParts.push(mcpCtx);
      var guideCtx = buildGuideContext(text);
      if (guideCtx) contextParts.push(guideCtx);
      _sentCtx.static = true;
    }
    if (!cdpAutoCapturing) {
      var cdpToolCtx = buildCdpToolContext();
      if (cdpToolCtx) contextParts.push(cdpToolCtx);
    }
  }

  // Pagina: conteudo completo apenas quando URL muda; referencia breve no follow-up
  if (pageContext) {
    if (!_isFollowUp || pageContext.url !== _sentCtx.pageUrl) {
      contextParts.push("## Pagina capturada\nTitulo: " + pageContext.title +
        "\nURL: " + pageContext.url +
        "\nFormato: " + (pageContext.format || "texto") +
        "\nTamanho: " + pageContext.text.length + " chars" +
        "\n\n" + pageContext.text);
      _sentCtx.pageUrl = pageContext.url;
    } else {
      contextParts.push("## Pagina capturada (ja enviada antes — use o historico da conversa)\nTitulo: " + pageContext.title + "\nURL: " + pageContext.url);
    }
  }

  // Console: apenas logs novos desde ultimo envio
  if (consoleLogs && consoleLogs.length > 0) {
    const newLogs = consoleLogs.slice(_sentCtx.consoleCnt);
    if (newLogs.length > 0) {
      const logStr = newLogs.map(l => "[" + l.time + " " + l.type + "] " + l.message).join("\n");
      contextParts.push("## Console do navegador (" + newLogs.length + " novos logs, " + consoleLogs.length + " total)\n" + logStr);
      _sentCtx.consoleCnt = consoleLogs.length;
    }
  }

  // Network: apenas requests novos desde ultimo envio
  if (networkLogs && networkLogs.length > 0) {
    const newNet = networkLogs.slice(_sentCtx.networkCnt);
    if (newNet.length > 0) {
      const netStr = newNet.map(l => {
        let line = "[" + l.time + "] " + l.method + " " + (l.status || "...") + " " + l.type + " " + l.url;
        if (l.contentType) line += " (" + l.contentType + ")";
        if (l.size) line += " " + Math.round(l.size / 1024) + "KB";
        if (l.error) line += " ERROR: " + l.error;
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
      contextParts.push("## Network requests (" + newNet.length + " novos, " + networkLogs.length + " total)\n" + netStr);
      _sentCtx.networkCnt = networkLogs.length;
    }
  }

  if (wsFrames && wsFrames.length > 0) {
    const newWs = wsFrames.slice(_sentCtx.wsCnt);
    if (newWs.length > 0) {
      const wsStr = newWs.map(f => {
        if (f.dir === "info") return "[INFO] " + f.data;
        const arrow = f.dir === "sent" ? ">>>" : "<<<";
        let data = f.data || "";
        if (data.length > 2000) data = data.substring(0, 2000) + "... [truncado, " + f.data.length + " chars total]";
        return "[" + f.time + "] " + arrow + " " + data;
      }).join("\n");
      contextParts.push("## WebSocket frames (" + newWs.length + " novos, " + wsFrames.length + " total)\n" + wsStr);
      _sentCtx.wsCnt = wsFrames.length;
    }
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

  // CDP Advanced Capture data — somente dados NOVOS (nao reenviados)
  if (cdpResponseBodies && cdpResponseBodies.length > 0 && !_sentCtx.cdp.bodies) {
    contextParts.push("## CDP — Response Bodies (" + cdpResponseBodies.length + " requests)\n" + formatCdpBodies(cdpResponseBodies));
    _sentCtx.cdp.bodies = true;
  }
  if (cdpPerformance && !_sentCtx.cdp.perf) {
    contextParts.push("## CDP — Performance Metrics\n" + formatCdpPerformance(cdpPerformance));
    _sentCtx.cdp.perf = true;
  }
  if (cdpStorage && !_sentCtx.cdp.storage) {
    contextParts.push("## CDP — Storage (Cookies + LocalStorage + SessionStorage)\n" + formatCdpStorage(cdpStorage));
    _sentCtx.cdp.storage = true;
  }
  if (cdpDom && !_sentCtx.cdp.dom) {
    contextParts.push("## CDP — DOM Snapshot + Acessibilidade\n" + formatCdpDom(cdpDom));
    _sentCtx.cdp.dom = true;
  }
  if (cdpCoverage && !_sentCtx.cdp.coverage) {
    contextParts.push("## CDP — Code Coverage (JS + CSS)\n" + formatCdpCoverage(cdpCoverage));
    _sentCtx.cdp.coverage = true;
  }
  if (cdpMemory && !_sentCtx.cdp.memory) {
    contextParts.push("## CDP — Memory Profile\n" + formatCdpMemory(cdpMemory));
    _sentCtx.cdp.memory = true;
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
  cdpAutoCapturing = false;
  _stopRequested = false;
  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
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

function downloadAiMessage(btn, aiMsg) {
  var contentEl = aiMsg.querySelector(".md-content");
  if (!contentEl) return;
  var clone = contentEl.cloneNode(true);
  clone.querySelectorAll(".report-download-bar").forEach(function(el) { el.remove(); });
  var md = htmlToPlainMarkdown(clone.innerHTML);
  if (!md.trim()) return;
  var now = new Date();
  var ts = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0") + "-" + String(now.getHours()).padStart(2, "0") + "-" + String(now.getMinutes()).padStart(2, "0");
  var label = aiMsg.querySelector(".label");
  var prefix = label && label.textContent ? label.textContent.replace(/\s+/g, "-").toLowerCase() : "resposta";
  downloadMarkdown(md, prefix + "-" + ts + ".md");
  var orig = btn.innerHTML;
  btn.innerHTML = "&#10003; Baixado!";
  btn.classList.add("copied");
  setTimeout(function() { btn.innerHTML = orig; btn.classList.remove("copied"); }, 2000);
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
      _activeWs = ws;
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

// --- MCP Direct Client (streamable HTTP, JSON-RPC 2.0) ---

const MCP_DIRECT_SERVERS = {
  datawrapper: {
    name: "DataWrapper",
    icon: "\u{1F4CA}",
    theme: "datawrapper",
    serverUrl: "https://aideployment-prod.plexus.gcs.int.thomsonreuters.com/208585/datawrapper-mcp/mcp",
    healthUrl: "https://aideployment-prod.plexus.gcs.int.thomsonreuters.com/208585/datawrapper-mcp/healthz",
    sessionId: null,
    initialized: false,
    tools: null
  }
};

var directMcpIdCounter = 1;

function buildJsonRpc(method, params, isNotification) {
  var msg = { jsonrpc: "2.0", method: method };
  if (params) msg.params = params;
  if (!isNotification) msg.id = directMcpIdCounter++;
  return msg;
}

function parseSseData(raw) {
  if (typeof raw !== "string") return raw;
  var lines = raw.split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line.startsWith("data: ")) {
      try { return JSON.parse(line.substring(6)); } catch (_) {}
    }
  }
  try { return JSON.parse(raw); } catch (_) {}
  return raw;
}

async function sendDirectMcpRequest(serverUrl, jsonRpcMsg, extraHeaders, serverKey) {
  var headers = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream"
  };
  if (extraHeaders) {
    for (var k in extraHeaders) headers[k] = extraHeaders[k];
  }
  if (token) headers["Authorization"] = "Bearer " + token;

  if (serverKey && MCP_DIRECT_SERVERS[serverKey] && MCP_DIRECT_SERVERS[serverKey].sessionId) {
    headers["Mcp-Session-Id"] = MCP_DIRECT_SERVERS[serverKey].sessionId;
  }

  return new Promise(function(resolve, reject) {
    chrome.runtime.sendMessage({
      type: "API_REQUEST",
      url: serverUrl,
      method: "POST",
      headers: headers,
      body: jsonRpcMsg
    }, function(resp) {
      if (!resp) { reject(new Error("Sem resposta do background")); return; }
      if (resp.error) { reject(new Error(resp.error)); return; }

      if (resp.respHeaders && resp.respHeaders["mcp-session-id"] && serverKey && MCP_DIRECT_SERVERS[serverKey]) {
        MCP_DIRECT_SERVERS[serverKey].sessionId = resp.respHeaders["mcp-session-id"];
      }

      var data = resp.data;
      if (typeof data === "string") data = parseSseData(data);

      if (data && data.error) {
        reject(new Error(data.error.message || JSON.stringify(data.error)));
      } else if (data) {
        resolve(data);
      } else {
        reject(new Error("Resposta vazia do MCP server"));
      }
    });
  });
}

async function initDirectMcpSession(serverKey) {
  var server = MCP_DIRECT_SERVERS[serverKey];
  if (!server) throw new Error("Servidor MCP desconhecido: " + serverKey);

  var initMsg = buildJsonRpc("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: { roots: { listChanged: true } },
    clientInfo: { name: "IA Browser", version: "1.2.0" }
  });

  var result = await sendDirectMcpRequest(server.serverUrl, initMsg, null, serverKey);
  if (result && result.result) {
    server.initialized = true;
    server.capabilities = result.result.capabilities || {};
    server.serverInfo = result.result.serverInfo || {};
  }

  var notifMsg = buildJsonRpc("notifications/initialized", {}, true);
  try { await sendDirectMcpRequest(server.serverUrl, notifMsg, null, serverKey); } catch (_) {}

  return result ? result.result : null;
}

async function listDirectMcpTools(serverKey) {
  var server = MCP_DIRECT_SERVERS[serverKey];
  if (!server) throw new Error("Servidor MCP desconhecido: " + serverKey);
  if (!server.initialized) await initDirectMcpSession(serverKey);

  var msg = buildJsonRpc("tools/list", {});
  var result = await sendDirectMcpRequest(server.serverUrl, msg, null, serverKey);
  var tools = (result && result.result && result.result.tools) ? result.result.tools : [];
  server.tools = tools;
  return tools;
}

async function callDirectMcpTool(serverKey, toolName, args, timeoutMs) {
  var server = MCP_DIRECT_SERVERS[serverKey];
  if (!server) throw new Error("Servidor MCP desconhecido: " + serverKey);
  if (!server.initialized) await initDirectMcpSession(serverKey);

  var msg = buildJsonRpc("tools/call", { name: toolName, arguments: args || {} });
  var effectiveTimeout = timeoutMs || 30000;

  var result = await Promise.race([
    sendDirectMcpRequest(server.serverUrl, msg, null, serverKey),
    new Promise(function(_, reject) {
      setTimeout(function() { reject(new Error("Timeout (" + (effectiveTimeout / 1000) + "s) chamando " + toolName)); }, effectiveTimeout);
    })
  ]).catch(async function(err) {
    if (err.message && (err.message.indexOf("session") !== -1 || err.message.indexOf("Session") !== -1 || err.message.indexOf("Timeout") !== -1)) {
      console.log("[MCP-Direct] Re-inicializando sessao " + serverKey + " apos erro: " + err.message);
      server.initialized = false;
      server.sessionId = null;
      await initDirectMcpSession(serverKey);
      return await sendDirectMcpRequest(server.serverUrl, msg, null, serverKey);
    }
    throw err;
  });

  if (result && result.result) {
    var content = result.result.content || [];
    if (content.length === 1 && content[0].type === "text") return content[0].text;
    if (content.length === 1 && content[0].type === "image") return content[0];
    return content;
  }
  return result;
}

async function checkDirectMcpHealth(serverKey) {
  var server = MCP_DIRECT_SERVERS[serverKey];
  if (!server || !server.healthUrl) return false;
  try {
    var resp = await new Promise(function(resolve) {
      chrome.runtime.sendMessage({
        type: "API_REQUEST",
        url: server.healthUrl,
        method: "GET",
        headers: token ? { "Authorization": "Bearer " + token } : {}
      }, resolve);
    });
    return resp && !resp.error && resp.status >= 200 && resp.status < 300;
  } catch (_) {
    return false;
  }
}

function dwBuildAdoContext() {
  var ctx = "";
  if (adoOrgName) ctx += " Organizacao Azure DevOps: " + adoOrgName + ".";
  if (adoProject) ctx += " Projeto: " + adoProject + ".";
  if (adoTeam) ctx += " Team: " + adoTeam + ".";
  return ctx;
}

var DW_METRIC_OPTIONS = {
  "3b988423-8cae-4e21-aea2-7ebacb6ce09c": [
    { id: "sn-inc-priority", label: "Incidentes por Prioridade", getPrompt: function() { return "Liste a contagem de incidentes dos ultimos 30 dias agrupados por prioridade. Responda SOMENTE com JSON puro, sem markdown, sem texto extra, neste formato exato: [{\"label\":\"P1\",\"value\":12},{\"label\":\"P2\",\"value\":34}]. Inclua todas as prioridades que existirem (P1, P2, P3, P4, P5)."; } },
    { id: "sn-inc-state", label: "Incidentes por Estado", getPrompt: function() { return "Liste a contagem de incidentes dos ultimos 30 dias agrupados por estado (New, In Progress, On Hold, Resolved, Closed). Responda SOMENTE com JSON puro, sem markdown, sem texto extra, neste formato exato: [{\"label\":\"New\",\"value\":5},{\"label\":\"In Progress\",\"value\":10}]."; } },
    { id: "sn-inc-category", label: "Incidentes por Categoria (Top 10)", getPrompt: function() { return "Liste as 10 categorias de incidentes com mais ocorrencias nos ultimos 30 dias. Responda SOMENTE com JSON puro, sem markdown, sem texto extra, neste formato exato: [{\"label\":\"Network\",\"value\":45},{\"label\":\"Software\",\"value\":32}]."; } },
    { id: "sn-sla", label: "SLA Cumprido vs Violado", getPrompt: function() { return "Conte quantos incidentes dos ultimos 30 dias tiveram SLA cumprido e quantos tiveram SLA violado. Responda SOMENTE com JSON puro, sem markdown, sem texto extra: [{\"label\":\"SLA Cumprido\",\"value\":80},{\"label\":\"SLA Violado\",\"value\":15}]."; } }
  ],
  "689f22d1-0617-44cf-9845-57e2af81fb31": [
    { id: "ado-board-state", label: "Board — Cards por Coluna", chartTitle: "Cards por Coluna do Board", getPrompt: function() { return "Busque TODOS os work items do board do projeto." + dwBuildAdoContext() + " Agrupe por estado/coluna do board (ex: New, Active, Development, Testing, QA, UAT, Resolved, Closed, Done). Conte quantos cards estao em cada coluna. Responda SOMENTE com JSON puro: [{\"label\":\"New\",\"value\":5},{\"label\":\"Active\",\"value\":12},{\"label\":\"Development\",\"value\":8}]. Inclua TODAS as colunas que tiverem cards. SOMENTE o JSON array, sem texto."; } },
    { id: "ado-sprint-progress", label: "Sprint Atual — Progresso", chartTitle: "Sprint Atual — Planejado vs Concluido", getPrompt: function() { return "Busque os work items da sprint/iteracao atual (mais recente) do projeto." + dwBuildAdoContext() + " Conte: quantos estao planejados (total de items na sprint), quantos estao concluidos (Closed/Done/Resolved), quantos estao em andamento (Active/Development/Testing), e quantos estao pendentes (New). Responda SOMENTE com JSON: [{\"label\":\"Concluidos\",\"value\":15},{\"label\":\"Em Andamento\",\"value\":8},{\"label\":\"Pendentes\",\"value\":3}]. SOMENTE o JSON array."; } },
    { id: "ado-wi-type", label: "Work Items por Tipo", chartTitle: "Work Items por Tipo", getPrompt: function() { return "Busque work items do projeto e liste a contagem agrupada por tipo (Bug, Task, User Story, Feature, Epic, Activity, Change Request, Service Request e qualquer outro tipo que existir)." + dwBuildAdoContext() + " Responda SOMENTE com JSON: [{\"label\":\"Bug\",\"value\":12},{\"label\":\"Feature\",\"value\":34}]. SOMENTE o JSON array."; } },
    { id: "ado-assignee", label: "Carga por Responsavel", chartTitle: "Work Items Ativos por Responsavel", getPrompt: function() { return "Busque work items ativos (estados New, Active, Development, Testing, In Progress) do projeto." + dwBuildAdoContext() + " Agrupe por pessoa atribuida (Assigned To) e conte quantos items cada pessoa tem. Liste os 12 com mais items. Responda SOMENTE com JSON: [{\"label\":\"Nome Pessoa\",\"value\":8},{\"label\":\"Outro Nome\",\"value\":6}]. SOMENTE o JSON array."; } },
    { id: "ado-bugs", label: "Bugs — Abertos vs Resolvidos", chartTitle: "Bugs — Status", getPrompt: function() { return "Busque TODOS os bugs do projeto." + dwBuildAdoContext() + " Conte quantos estao abertos (New ou Active) e quantos estao resolvidos (Resolved ou Closed). Responda SOMENTE com JSON: [{\"label\":\"Abertos\",\"value\":18},{\"label\":\"Resolvidos\",\"value\":12}]. SOMENTE o JSON array."; } },
    { id: "ado-aging", label: "Cards Envelhecidos (Aging)", chartTitle: "Cards por Tempo sem Atualização", getPrompt: function() { return "Busque work items ativos (New ou Active) do projeto." + dwBuildAdoContext() + " Para cada item verifique ha quanto tempo foi atualizado. Agrupe em faixas: Menos de 7 dias, 7-14 dias, 15-30 dias, Mais de 30 dias. Conte quantos items estao em cada faixa. Responda SOMENTE com JSON: [{\"label\":\"< 7 dias\",\"value\":10},{\"label\":\"7-14 dias\",\"value\":5},{\"label\":\"15-30 dias\",\"value\":3},{\"label\":\"> 30 dias\",\"value\":2}]. SOMENTE o JSON array."; } },
    { id: "ado-sprint-velocity", label: "Velocity (Ultimas Sprints)", chartTitle: "Velocity — Items Concluidos por Sprint", getPrompt: function() { return "Busque as iteracoes/sprints mais recentes do projeto (ultimas 4 a 6 sprints)." + dwBuildAdoContext() + " Para cada sprint, conte quantos work items foram concluidos (Closed/Done/Resolved). Responda SOMENTE com JSON: [{\"label\":\"Sprint 1 nome\",\"value\":15},{\"label\":\"Sprint 2 nome\",\"value\":12}]. Ordene da sprint mais antiga para a mais recente. SOMENTE o JSON array."; } },
    { id: "ado-priority", label: "Work Items por Prioridade", chartTitle: "Work Items por Prioridade", getPrompt: function() { return "Busque work items ativos do projeto (estados New, Active)." + dwBuildAdoContext() + " Agrupe por prioridade (Priority field: 1=Critical, 2=High, 3=Medium, 4=Low ou os nomes que existirem). Conte quantos items em cada prioridade. Responda SOMENTE com JSON: [{\"label\":\"Critical\",\"value\":2},{\"label\":\"High\",\"value\":8},{\"label\":\"Medium\",\"value\":15},{\"label\":\"Low\",\"value\":5}]. SOMENTE o JSON array."; } }
  ]
};

function showDataWrapperForm() {
  ensureActiveConversation();
  removeOnboardingIfNeeded();

  var sourceOptions = '';
  sourceOptions += '<option value="">— Selecione —</option>';
  sourceOptions += '<option value="3b988423-8cae-4e21-aea2-7ebacb6ce09c">ServiceNow</option>';
  sourceOptions += '<option value="689f22d1-0617-44cf-9845-57e2af81fb31">Azure DevOps</option>';

  var formHtml =
    '<div class="dw-form">' +
      '<div class="dw-form-title">Criar Grafico — DataWrapper</div>' +
      '<label class="dw-label">Fonte de dados</label>' +
      '<select class="dw-select" id="dwSource">' + sourceOptions + '</select>' +
      '<label class="dw-label">Metrica</label>' +
      '<select class="dw-select" id="dwMetric" disabled><option value="">— Selecione a fonte primeiro —</option></select>' +
      '<div class="dw-fetch-area">' +
        '<button type="button" class="dw-btn-fetch" id="dwFetch" disabled>Buscar Dados</button>' +
        '<span class="dw-fetch-status" id="dwFetchStatus"></span>' +
      '</div>' +
      '<div id="dwDataCheckboxes" class="dw-checkboxes-area" style="display:none;">' +
        '<label class="dw-label"><strong>Selecione os dados para o grafico:</strong></label>' +
        '<div class="dw-check-actions">' +
          '<button type="button" class="dw-btn-check-all" id="dwCheckAll">Marcar todos</button>' +
          '<button type="button" class="dw-btn-check-all" id="dwUncheckAll">Desmarcar todos</button>' +
        '</div>' +
        '<div id="dwCheckboxList"></div>' +
      '</div>' +
      '<div id="dwManualSection" style="display:none;">' +
        '<label class="dw-label">Ou adicione dados manualmente:</label>' +
        '<div id="dwDataRows"></div>' +
        '<button type="button" class="dw-btn-add-row" id="dwAddRow">+ Adicionar linha</button>' +
      '</div>' +
      '<label class="dw-label">Titulo do grafico</label>' +
      '<input type="text" class="dw-input" id="dwTitle" placeholder="Preenchido automaticamente apos buscar dados" />' +
      '<label class="dw-label">Tipo de grafico</label>' +
      '<select class="dw-select" id="dwType">' +
        '<option value="bar">Barras horizontais</option>' +
        '<option value="column">Colunas verticais</option>' +
        '<option value="line">Linhas / Tendencia</option>' +
        '<option value="donut">Pizza / Donut</option>' +
        '<option value="area">Area</option>' +
        '<option value="scatter">Dispersao (scatter)</option>' +
        '<option value="stacked_bar">Barras empilhadas</option>' +
        '<option value="multiple_column">Colunas agrupadas</option>' +
      '</select>' +
      '<div class="dw-form-actions">' +
        '<button type="button" class="dw-btn-submit" id="dwSubmit" disabled>Gerar Grafico</button>' +
        '<button type="button" class="dw-btn-cancel" id="dwCancel">Cancelar</button>' +
      '</div>' +
    '</div>';

  var msgEl = document.createElement("div");
  msgEl.className = "msg ai";
  var label = document.createElement("div");
  label.className = "label";
  label.textContent = "DataWrapper";
  label.style.color = "#e74c3c";
  msgEl.appendChild(label);
  var content = document.createElement("div");
  content.className = "md-content";
  content.innerHTML = formHtml;
  msgEl.appendChild(content);
  chatArea.appendChild(msgEl);
  chatArea.scrollTop = chatArea.scrollHeight;

  var selSource = document.getElementById("dwSource");
  var selMetric = document.getElementById("dwMetric");
  var btnFetch = document.getElementById("dwFetch");
  var fetchStatus = document.getElementById("dwFetchStatus");
  var checkboxArea = document.getElementById("dwDataCheckboxes");
  var checkboxList = document.getElementById("dwCheckboxList");
  var manualSection = document.getElementById("dwManualSection");
  var titleInput = document.getElementById("dwTitle");
  var btnSubmit = document.getElementById("dwSubmit");
  var btnCancel = document.getElementById("dwCancel");

  selSource.addEventListener("change", function() {
    var wfId = selSource.value;
    selMetric.innerHTML = "";
    checkboxArea.style.display = "none";
    checkboxList.innerHTML = "";
    btnSubmit.disabled = true;
    if (!wfId) {
      selMetric.innerHTML = '<option value="">— Selecione a fonte primeiro —</option>';
      selMetric.disabled = true;
      btnFetch.disabled = true;
      return;
    }
    var metrics = DW_METRIC_OPTIONS[wfId] || [];
    selMetric.innerHTML = '<option value="">— Selecione a metrica —</option>';
    for (var i = 0; i < metrics.length; i++) {
      selMetric.innerHTML += '<option value="' + metrics[i].id + '">' + metrics[i].label + '</option>';
    }
    selMetric.disabled = false;
    btnFetch.disabled = true;
  });

  selMetric.addEventListener("change", function() {
    btnFetch.disabled = !selMetric.value;
  });

  btnFetch.addEventListener("click", function() {
    var wfId = selSource.value;
    var metricId = selMetric.value;
    if (!wfId || !metricId) return;
    var metrics = DW_METRIC_OPTIONS[wfId] || [];
    var metric = metrics.find(function(m) { return m.id === metricId; });
    if (!metric) return;

    btnFetch.disabled = true;
    fetchStatus.textContent = "Buscando dados...";
    fetchStatus.className = "dw-fetch-status dw-loading";
    checkboxArea.style.display = "none";
    checkboxList.innerHTML = "";
    btnSubmit.disabled = true;

    var fetchPrompt = metric.getPrompt();
    console.log("[DW-Fetch] Prompt:", fetchPrompt);
    sendViaMcpAgent(fetchPrompt, null, null, wfId, null, 120000).then(function(result) {
      var answer = result.answer || "";
      console.log("[DW-Fetch] Agent response length:", answer.length, "preview:", answer.substring(0, 300));
      var parsed = dwParseJsonFromAnswer(answer);
      if (parsed.length === 0) {
        fetchStatus.textContent = "Nao foi possivel extrair dados estruturados.";
        fetchStatus.className = "dw-fetch-status dw-error";
        var rawPreview = answer.length > 600 ? answer.substring(0, 600) + "..." : answer;
        var rawDiv = document.createElement("div");
        rawDiv.className = "dw-raw-response";
        rawDiv.innerHTML = '<label class="dw-label">Resposta do agente (sem dados estruturados):</label>' +
          '<div class="dw-raw-text">' + escapeHtml(rawPreview) + '</div>';
        checkboxArea.style.display = "none";
        var existingRaw = content.querySelector(".dw-raw-response");
        if (existingRaw) existingRaw.remove();
        content.querySelector(".dw-form").appendChild(rawDiv);
        manualSection.style.display = "block";
        dwSetupManualRows(manualSection);
        btnSubmit.disabled = false;
        btnFetch.disabled = false;
        return;
      }
      fetchStatus.textContent = parsed.length + " itens encontrados";
      fetchStatus.className = "dw-fetch-status dw-success";
      checkboxArea.style.display = "block";
      manualSection.style.display = "none";
      checkboxList.innerHTML = "";
      for (var i = 0; i < parsed.length; i++) {
        var item = parsed[i];
        var row = document.createElement("label");
        row.className = "dw-check-row";
        row.innerHTML =
          '<input type="checkbox" checked class="dw-check" data-label="' + escapeHtml(item.label) + '" data-value="' + item.value + '" />' +
          '<span class="dw-check-label">' + escapeHtml(item.label) + '</span>' +
          '<span class="dw-check-value">' + item.value + '</span>';
        checkboxList.appendChild(row);
      }
      titleInput.value = metric.chartTitle || metric.label;
      btnSubmit.disabled = false;
      btnFetch.disabled = false;
    }).catch(function(err) {
      fetchStatus.textContent = "Erro: " + (err.message || "falha na consulta");
      fetchStatus.className = "dw-fetch-status dw-error";
      manualSection.style.display = "block";
      dwSetupManualRows(manualSection);
      btnSubmit.disabled = false;
      btnFetch.disabled = false;
    });
  });

  var btnCheckAll = document.getElementById("dwCheckAll");
  var btnUncheckAll = document.getElementById("dwUncheckAll");
  btnCheckAll.addEventListener("click", function() {
    checkboxList.querySelectorAll(".dw-check").forEach(function(cb) { cb.checked = true; });
  });
  btnUncheckAll.addEventListener("click", function() {
    checkboxList.querySelectorAll(".dw-check").forEach(function(cb) { cb.checked = false; });
  });

  if (btnSubmit) btnSubmit.addEventListener("click", function() { submitDataWrapperChart(msgEl); });
  if (btnCancel) btnCancel.addEventListener("click", function() { msgEl.remove(); });
}

function dwParseJsonFromAnswer(answer) {
  console.log("[DW-Parse] Raw answer length:", answer.length, "preview:", answer.substring(0, 500));

  // Strategy 1: find JSON array in ```json ``` code block
  var codeBlockMatch = answer.match(/```(?:json)?\s*(\[[\s\S]*?\])\s*```/);
  if (codeBlockMatch) {
    var parsed1 = dwTryParseArray(codeBlockMatch[1]);
    if (parsed1.length > 0) return parsed1;
  }

  // Strategy 2: find raw JSON array (greedy to catch nested objects)
  var rawMatch = answer.match(/\[[\s\S]*\]/);
  if (rawMatch) {
    var parsed2 = dwTryParseArray(rawMatch[0]);
    if (parsed2.length > 0) return parsed2;
  }

  // Strategy 3: extract label:value pairs from markdown table rows (| Label | 123 |)
  var tableRows = answer.match(/\|[^|\n]+\|[^|\n]*\d+[^|\n]*\|/g);
  if (tableRows && tableRows.length > 0) {
    var tableData = [];
    for (var t = 0; t < tableRows.length; t++) {
      var cells = tableRows[t].split("|").map(function(c) { return c.trim(); }).filter(Boolean);
      if (cells.length >= 2) {
        var lbl = cells[0].replace(/\*\*/g, "").replace(/^[-:]+$/, "").trim();
        var nums = cells[cells.length - 1].match(/(\d+)/);
        if (lbl && nums && !/^[-:]+$/.test(lbl)) {
          tableData.push({ label: lbl, value: parseInt(nums[1], 10) });
        }
      }
    }
    if (tableData.length > 0) {
      console.log("[DW-Parse] Extracted from table:", tableData.length, "items");
      return tableData;
    }
  }

  // Strategy 4: extract "Label: 123" or "Label - 123" patterns from plain text
  var linePattern = /^[*\-•]?\s*(.+?)[\s:–—-]+(\d+)\s*$/gm;
  var lineData = [];
  var lm;
  while ((lm = linePattern.exec(answer)) !== null) {
    var cleanLabel = lm[1].replace(/\*\*/g, "").replace(/^#+\s*/, "").trim();
    if (cleanLabel && cleanLabel.length < 80) {
      lineData.push({ label: cleanLabel, value: parseInt(lm[2], 10) });
    }
  }
  if (lineData.length >= 2) {
    console.log("[DW-Parse] Extracted from text lines:", lineData.length, "items");
    return lineData;
  }

  console.log("[DW-Parse] Could not extract structured data");
  return [];
}

function dwTryParseArray(jsonStr) {
  try {
    var arr = JSON.parse(jsonStr);
    if (!Array.isArray(arr)) return [];
    return arr.filter(function(item) {
      if (!item || typeof item !== "object") return false;
      var hasLabel = typeof item.label === "string" || typeof item.name === "string" || typeof item.category === "string";
      var hasValue = typeof item.value === "number" || typeof item.count === "number" || typeof item.total === "number";
      return hasLabel && hasValue;
    }).map(function(item) {
      var label = item.label || item.name || item.category || "?";
      var value = typeof item.value === "number" ? item.value : (typeof item.count === "number" ? item.count : item.total);
      return { label: String(label).trim(), value: Number(value) };
    });
  } catch (_) {
    return [];
  }
}

function dwSetupManualRows(section) {
  var container = section.querySelector("#dwDataRows");
  if (!container || container.children.length > 0) return;
  for (var i = 0; i < 3; i++) dwAddManualRow(container, "", "");
  var btnAdd = section.querySelector("#dwAddRow");
  if (btnAdd && !btnAdd._bound) {
    btnAdd._bound = true;
    btnAdd.addEventListener("click", function() { dwAddManualRow(container, "", ""); });
  }
}

function dwAddManualRow(container, lbl, val) {
  var row = document.createElement("div");
  row.className = "dw-data-row";
  row.innerHTML =
    '<input type="text" class="dw-input dw-lbl" placeholder="Rotulo (ex: P1)" value="' + (lbl || "") + '" />' +
    '<input type="number" class="dw-input dw-val" placeholder="Valor" value="' + (val || "") + '" step="any" />' +
    '<button type="button" class="dw-btn-rm" title="Remover">&times;</button>';
  row.querySelector(".dw-btn-rm").addEventListener("click", function() { row.remove(); });
  container.appendChild(row);
}

async function submitDataWrapperChart(formMsgEl) {
  var titleEl = document.getElementById("dwTitle");
  var typeEl = document.getElementById("dwType");
  if (!titleEl || !typeEl) return;

  var title = titleEl.value.trim() || "Grafico";
  var chartType = typeEl.value;

  var records = [];
  var checkboxes = document.querySelectorAll("#dwCheckboxList .dw-check:checked");
  if (checkboxes.length > 0) {
    checkboxes.forEach(function(cb) {
      var lbl = cb.getAttribute("data-label");
      var val = parseFloat(cb.getAttribute("data-value"));
      if (lbl && !isNaN(val)) records.push({ label: lbl, value: val });
    });
  } else {
    var rows = document.querySelectorAll("#dwDataRows .dw-data-row");
    for (var i = 0; i < rows.length; i++) {
      var lblInput = rows[i].querySelector(".dw-lbl");
      var valInput = rows[i].querySelector(".dw-val");
      if (lblInput && valInput) {
        var lbl = lblInput.value.trim();
        var val = parseFloat(valInput.value);
        if (lbl && !isNaN(val)) records.push({ label: lbl, value: val });
      }
    }
  }

  if (records.length === 0) {
    addSystemMsg("Preencha ao menos uma linha com rotulo e valor.");
    return;
  }

  formMsgEl.remove();

  var sourceLabel = "";
  var srcEl = document.getElementById("dwSource");
  if (srcEl && srcEl.value === "689f22d1-0617-44cf-9845-57e2af81fb31") sourceLabel = "Azure DevOps";
  else if (srcEl && srcEl.value === "3b988423-8cae-4e21-aea2-7ebacb6ce09c") sourceLabel = "ServiceNow";

  var built = dwBuildChartConfig(title, records, chartType, sourceLabel || "IA Browser");

  addUserMsg("Criar Grafico: " + title + " (" + built.chartType + ", " + built.records.length + " dados)");
  var aiMsgEl = addAiMsgStart("DataWrapper");
  var progressMd = "## Criando grafico: " + title + "\n\n";
  progressMd += "> Tipo: **" + built.chartType + "** | Dados: **" + built.records.length + " itens**\n\n";

  try {
    progressMd += "> Inicializando sessao DataWrapper...\n";
    setAiMsgContent(aiMsgEl, progressMd);
    var dwServer = MCP_DIRECT_SERVERS["datawrapper"];
    if (dwServer) { dwServer.initialized = false; dwServer.sessionId = null; }
    await initDirectMcpSession("datawrapper");

    progressMd += "> Enviando para DataWrapper...\n";
    setAiMsgContent(aiMsgEl, progressMd);

    var createResult = await callDirectMcpTool("datawrapper", "create_chart", {
      data: built.records,
      chart_type: built.chartType,
      chart_config: built.config
    }, 30000);
    console.log("[DataWrapper] create_chart result:", createResult);

    var chartId = dwExtractChartId(createResult);

    if (!chartId) {
      progressMd += "\n**Criado mas sem chart_id retornado.**\n" + JSON.stringify(createResult).substring(0, 300);
      setAiMsgContent(aiMsgEl, progressMd);
      return;
    }

    progressMd += "> Grafico criado (id: " + chartId + "). Publicando...\n";
    setAiMsgContent(aiMsgEl, progressMd);

    var pubResult = await callDirectMcpTool("datawrapper", "publish_chart", { chart_id: chartId }, 30000);
    console.log("[DataWrapper] publish result:", pubResult);

    var publicUrl = "";
    if (typeof pubResult === "string") {
      try { publicUrl = JSON.parse(pubResult).public_url || ""; } catch (_) {}
      if (!publicUrl) {
        var urlMatch = pubResult.match(/https:\/\/datawrapper\.dwcdn\.net\/[^\s"]+/);
        if (urlMatch) publicUrl = urlMatch[0];
      }
    }

    progressMd += "> Publicado! Exportando imagem...\n";
    setAiMsgContent(aiMsgEl, progressMd);

    var pngResult = await callDirectMcpTool("datawrapper", "export_chart_png", { chart_id: chartId, width: 700, zoom: 2, transparent: true }, 30000);

    progressMd = "## " + title + "\n\n";
    if (pngResult && pngResult.data) {
      progressMd += "![" + title + "](data:image/png;base64," + pngResult.data + ")\n\n";
    }
    if (publicUrl) {
      progressMd += "[Abrir no DataWrapper](" + publicUrl + ")\n\n";
    }
    progressMd += "> chart_id: `" + chartId + "` | Tipo: " + built.chartType + " | " + built.records.length + " dados\n";
    setAiMsgContent(aiMsgEl, progressMd);
  } catch (err) {
    console.error("[DataWrapper] Erro:", err);
    progressMd += "\n**ERRO:** " + (err.message || "Erro desconhecido") + "\n";
    setAiMsgContent(aiMsgEl, progressMd);
  }

  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
}

async function testMcpFetch(source, customPrompt) {
  if (!token) await checkToken();
  if (!token) { addSystemMsg("Faca login antes de usar /test-fetch."); return; }

  var sourceMap = {
    ado: "689f22d1-0617-44cf-9845-57e2af81fb31",
    servicenow: "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
    sn: "3b988423-8cae-4e21-aea2-7ebacb6ce09c"
  };
  var wfId = sourceMap[source];
  if (!wfId) {
    addSystemMsg("Fonte invalida: \"" + source + "\"\n\nUse: `/test-fetch ado` ou `/test-fetch servicenow`\n\nOpcional: `/test-fetch ado minha query customizada`");
    return;
  }

  var agentConfig = MCP_AGENTS[wfId];
  if (!agentConfig) { addSystemMsg("Agent nao encontrado para " + source); return; }

  if (wfId === "689f22d1-0617-44cf-9845-57e2af81fb31" && (!adoOrgName || !adoPat)) {
    addSystemMsg("ADO requer Org Name e PAT configurados. Vá em Configurações e preencha.");
    return;
  }

  var adoContext = "";
  if (wfId === "689f22d1-0617-44cf-9845-57e2af81fb31") {
    if (adoOrgName) adoContext += " Organizacao: " + adoOrgName + ".";
    if (adoProject) adoContext += " Projeto: " + adoProject + ".";
    if (adoTeam) adoContext += " Team: " + adoTeam + ".";
  }
  var testPrompt = customPrompt || ('Voce DEVE usar a ferramenta search_work_items para buscar work items no Azure DevOps.' + adoContext + ' Busque work items criados nos ultimos 30 dias. Depois de obter os resultados, conte quantos existem de cada tipo (Bug, Task, User Story, Feature, Epic, Activity, Change Request, Service Request, etc). Responda SOMENTE com o JSON no formato: [{"label":"Bug","value":12},{"label":"Task","value":34}]. Nao inclua markdown, explicacoes ou texto adicional. SOMENTE o JSON array.');

  var aiMsgEl = addAiMsgStart(agentConfig.name);
  var md = "## Test Fetch: " + source.toUpperCase() + "\n\n";
  md += "**Workflow:** `" + wfId + "`\n";
  md += "**Prompt:** " + testPrompt.substring(0, 200) + "\n\n";
  md += "> Conectando ao WebSocket...\n";
  setAiMsgContent(aiMsgEl, md);

  var startTime = Date.now();
  try {
    var result = await sendViaMcpAgent(testPrompt, null, aiMsgEl, wfId, null, 120000);
    var elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    var answer = result.answer || "(vazio)";
    var toolCalls = result.toolCalls || [];

    md = "## Test Fetch: " + source.toUpperCase() + " (" + elapsed + "s)\n\n";
    md += "**Workflow:** `" + wfId + "`\n\n";

    if (toolCalls.length > 0) {
      md += "### Tool Calls (" + toolCalls.length + ")\n";
      for (var t = 0; t < toolCalls.length; t++) {
        md += "- `" + (toolCalls[t].tool || toolCalls[t].type) + "`\n";
      }
      md += "\n";
    }

    md += "### Resposta Raw (" + answer.length + " chars)\n\n";
    md += "```\n" + answer.substring(0, 2000) + (answer.length > 2000 ? "\n...(truncado)" : "") + "\n```\n\n";

    var parsed = dwParseJsonFromAnswer(answer);
    md += "### Parser Result\n\n";
    if (parsed.length > 0) {
      md += "**Extraidos " + parsed.length + " itens:**\n\n";
      md += "| Label | Value |\n|-------|-------|\n";
      for (var p = 0; p < parsed.length; p++) {
        md += "| " + parsed[p].label + " | " + parsed[p].value + " |\n";
      }
    } else {
      md += "**Nenhum dado estruturado extraido.** O parser tentou 4 estrategias (JSON code block, JSON raw, tabela Markdown, linhas texto) e nenhuma funcionou.\n";
    }

    setAiMsgContent(aiMsgEl, md);
  } catch (err) {
    var elapsed2 = ((Date.now() - startTime) / 1000).toFixed(1);
    md = "## Test Fetch: " + source.toUpperCase() + " — ERRO (" + elapsed2 + "s)\n\n";
    md += "**Erro:** " + (err.message || "desconhecido") + "\n";
    setAiMsgContent(aiMsgEl, md);
  }

  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
}

async function testChartSchema() {
  var aiMsgEl = addAiMsgStart("DataWrapper");
  var md = "## DataWrapper — Schema Discovery\n\n";

  try {
    md += "> Inicializando sessao...\n";
    setAiMsgContent(aiMsgEl, md);
    var dwServer = MCP_DIRECT_SERVERS["datawrapper"];
    if (dwServer) { dwServer.initialized = false; dwServer.sessionId = null; }
    await initDirectMcpSession("datawrapper");

    md += "> Listando tools...\n";
    setAiMsgContent(aiMsgEl, md);
    var tools = await listDirectMcpTools("datawrapper");
    md += "\n### Tools Disponiveis (" + tools.length + ")\n\n";
    for (var t = 0; t < tools.length; t++) {
      var tool = tools[t];
      md += "**" + tool.name + "**";
      if (tool.description) md += " — " + tool.description.substring(0, 120);
      md += "\n";
      if (tool.inputSchema && tool.inputSchema.properties) {
        var props = tool.inputSchema.properties;
        var required = tool.inputSchema.required || [];
        var propKeys = Object.keys(props);
        for (var p = 0; p < propKeys.length; p++) {
          var pk = propKeys[p];
          var prop = props[pk];
          var req = required.indexOf(pk) >= 0 ? " **(required)**" : "";
          md += "- `" + pk + "` (" + (prop.type || "object") + ")" + req;
          if (prop.description) md += " — " + prop.description.substring(0, 150);
          if (prop.enum) md += " — enum: " + JSON.stringify(prop.enum);
          md += "\n";
          if (prop.properties) {
            var subKeys = Object.keys(prop.properties);
            for (var s = 0; s < subKeys.length; s++) {
              var sk = subKeys[s];
              var sp = prop.properties[sk];
              md += "  - `" + sk + "` (" + (sp.type || "object") + ")";
              if (sp.description) md += " — " + sp.description.substring(0, 120);
              if (sp.enum) md += " — enum: " + JSON.stringify(sp.enum);
              md += "\n";
              if (sp.properties) {
                var deepKeys = Object.keys(sp.properties);
                for (var d = 0; d < deepKeys.length; d++) {
                  var dk = deepKeys[d];
                  var dp = sp.properties[dk];
                  md += "    - `" + dk + "` (" + (dp.type || "?") + ")";
                  if (dp.description) md += " — " + dp.description.substring(0, 100);
                  md += "\n";
                }
              }
            }
          }
        }
      }
      md += "\n";
    }

    md += "### list_chart_types\n\n";
    setAiMsgContent(aiMsgEl, md);
    try {
      var typesResult = await callDirectMcpTool("datawrapper", "list_chart_types", {}, 15000);
      md += "```\n" + (typeof typesResult === "string" ? typesResult.substring(0, 2000) : JSON.stringify(typesResult, null, 2).substring(0, 2000)) + "\n```\n\n";
    } catch (e) {
      md += "> list_chart_types erro: " + e.message + "\n\n";
    }

    md += "### get_chart_schema (column)\n\n";
    setAiMsgContent(aiMsgEl, md);
    try {
      var schemaResult = await callDirectMcpTool("datawrapper", "get_chart_schema", { chart_type: "column" }, 15000);
      md += "```\n" + (typeof schemaResult === "string" ? schemaResult.substring(0, 3000) : JSON.stringify(schemaResult, null, 2).substring(0, 3000)) + "\n```\n\n";
    } catch (e) {
      md += "> get_chart_schema erro: " + e.message + "\n\n";
    }

    md += "### get_chart_schema (d3-bars)\n\n";
    setAiMsgContent(aiMsgEl, md);
    try {
      var schemaResult2 = await callDirectMcpTool("datawrapper", "get_chart_schema", { chart_type: "d3-bars" }, 15000);
      md += "```\n" + (typeof schemaResult2 === "string" ? schemaResult2.substring(0, 3000) : JSON.stringify(schemaResult2, null, 2).substring(0, 3000)) + "\n```\n\n";
    } catch (e) {
      md += "> get_chart_schema d3-bars erro: " + e.message + "\n\n";
    }

    setAiMsgContent(aiMsgEl, md);
  } catch (err) {
    md += "\n**ERRO:** " + (err.message || "desconhecido") + "\n";
    setAiMsgContent(aiMsgEl, md);
  }

  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
}

var DW_COLORS = ["#1B365D", "#00857C", "#E87722", "#4A90D9", "#2E7D32", "#8E44AD", "#B8860B", "#5B6770", "#1E88E5", "#C0392B", "#16A085", "#6A5ACD"];

function dwBuildChartConfig(title, records, chartType, sourceName) {
  records.sort(function(a, b) { return b.value - a.value; });

  var colors = {};
  for (var i = 0; i < records.length; i++) {
    colors[records[i].label] = DW_COLORS[i % DW_COLORS.length];
  }

  var autoType = chartType;
  if (!autoType || autoType === "auto") {
    autoType = records.length > 6 ? "bar" : "column";
  }

  var source = sourceName || "IA Browser";
  var now = new Date();
  var months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  var dateStr = months[now.getMonth()] + " " + now.getFullYear();
  var intro = source + " — " + dateStr;
  if (adoProject) intro = source + " — " + adoProject + " — " + dateStr;

  var showKey = autoType === "bar" || autoType === "stacked_bar" || records.length > 8;
  var valueLabels = (autoType === "bar" || autoType === "stacked_bar") ? true : "always";

  return {
    config: {
      title: title,
      intro: intro,
      source_name: "IA Browser",
      source_url: "",
      notes: "",
      color_category: colors,
      show_value_labels: valueLabels,
      show_color_key: showKey,
      bar_padding: 35,
      plot_height_fixed: autoType === "bar" ? Math.max(300, records.length * 45) : 350,
      y_grid: true,
      x_grid: "off",
      y_grid_labels: "outside",
      y_grid_label_align: "left",
      auto_dark_mode: true,
      dark_mode_invert: false
    },
    chartType: autoType,
    records: records
  };
}

async function testDataWrapperPipeline() {
  var aiMsgEl = addAiMsgStart("DataWrapper");
  var md = "## Test DataWrapper — Design Experiment\n\n";

  var testRecords = [
    { label: "Feature", value: 17 },
    { label: "Bug", value: 14 },
    { label: "Story", value: 10 },
    { label: "Change Request", value: 8 },
    { label: "Service Request", value: 20 },
    { label: "Activity", value: 25 },
    { label: "Task", value: 4 }
  ];

  var startTime = Date.now();

  try {
    md += "> **Step 1:** Inicializando sessao...\n";
    setAiMsgContent(aiMsgEl, md);
    var dwServer = MCP_DIRECT_SERVERS["datawrapper"];
    if (dwServer) { dwServer.initialized = false; dwServer.sessionId = null; }
    await initDirectMcpSession("datawrapper");

    md += "> **Step 2:** Criando chart com config profissional...\n";
    setAiMsgContent(aiMsgEl, md);
    var built = dwBuildChartConfig("Work Items por Tipo", testRecords, "auto", "Azure DevOps");
    console.log("[test-dw] Built config:", JSON.stringify(built.config));

    var createResult = await callDirectMcpTool("datawrapper", "create_chart", {
      data: built.records,
      chart_type: built.chartType,
      chart_config: built.config
    }, 30000);
    console.log("[test-dw] create_chart raw:", createResult);

    var chartId = dwExtractChartId(createResult);
    if (!chartId) {
      md += "\n**FALHA create_chart:**\n```\n" + JSON.stringify(createResult).substring(0, 500) + "\n```\n";
      setAiMsgContent(aiMsgEl, md);
      return;
    }
    md += "> chart_id: `" + chartId + "`\n\n";

    md += "> **Step 3:** get_chart — inspecionando metadata...\n";
    setAiMsgContent(aiMsgEl, md);
    var chartInfo = await callDirectMcpTool("datawrapper", "get_chart", { chart_id: chartId }, 15000);
    console.log("[test-dw] get_chart raw:", chartInfo);
    md += "**get_chart response:**\n```\n" + (typeof chartInfo === "string" ? chartInfo.substring(0, 2000) : JSON.stringify(chartInfo, null, 2).substring(0, 2000)) + "\n```\n\n";

    md += "> **Step 4:** update_chart — refinando estilo...\n";
    setAiMsgContent(aiMsgEl, md);
    try {
      var updateResult = await callDirectMcpTool("datawrapper", "update_chart", {
        chart_id: chartId,
        chart_config: built.config
      }, 15000);
      console.log("[test-dw] update_chart raw:", updateResult);
      md += "**update_chart:** OK\n\n";
    } catch (ue) {
      console.error("[test-dw] update_chart error:", ue);
      md += "> update_chart erro: " + ue.message + "\n\n";
    }

    md += "> **Step 5:** Publicando e exportando PNG...\n";
    setAiMsgContent(aiMsgEl, md);
    await callDirectMcpTool("datawrapper", "publish_chart", { chart_id: chartId }, 30000);
    var pngResult = await callDirectMcpTool("datawrapper", "export_chart_png", { chart_id: chartId, width: 700, zoom: 2, transparent: true }, 30000);

    var elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    md = "## Test DataWrapper — Design (" + elapsed + "s)\n\n";
    if (pngResult && pngResult.data) {
      md += "![Chart](data:image/png;base64," + pngResult.data + ")\n\n";
    }
    md += "> chart_id: `" + chartId + "` | " + testRecords.length + " itens\n\n";
    md += "**Config enviada:**\n```json\n" + JSON.stringify(built.config, null, 2) + "\n```\n";
    setAiMsgContent(aiMsgEl, md);
  } catch (err) {
    md += "\n**ERRO:** " + (err.message || "desconhecido") + "\n";
    setAiMsgContent(aiMsgEl, md);
  }

  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
}

function dwExtractChartId(result) {
  if (typeof result === "string") {
    try { var p = JSON.parse(result); if (p.chart_id) return p.chart_id; } catch (_) {}
    var m = result.match(/"chart_id"\s*:\s*"([^"]+)"/);
    if (m) return m[1];
  } else if (result && result.chart_id) {
    return result.chart_id;
  }
  return null;
}

async function testFullPipeline(source) {
  var sourceMap = { ado: "689f22d1-0617-44cf-9845-57e2af81fb31", servicenow: "3b988423-8cae-4e21-aea2-7ebacb6ce09c", sn: "3b988423-8cae-4e21-aea2-7ebacb6ce09c" };
  var wfId = sourceMap[source];
  if (!wfId) { addSystemMsg("Use: `/test-full ado` ou `/test-full servicenow`"); return; }
  if (wfId === "689f22d1-0617-44cf-9845-57e2af81fb31" && (!adoOrgName || !adoPat)) {
    addSystemMsg("ADO requer Org Name e PAT configurados."); return;
  }

  var aiMsgEl = addAiMsgStart("Test Full Pipeline");
  var md = "## Test Full Pipeline: " + source.toUpperCase() + " → DataWrapper\n\n";
  var startTime = Date.now();

  try {
    md += "> **Step 1/2:** Buscando dados reais do " + source.toUpperCase() + "...\n";
    setAiMsgContent(aiMsgEl, md);

    var adoCtx = "";
    if (adoOrgName) adoCtx += " Organizacao: " + adoOrgName + ".";
    if (adoProject) adoCtx += " Projeto: " + adoProject + ".";
    var fetchPrompt = "Voce DEVE usar a ferramenta search_work_items para buscar work items no Azure DevOps." + adoCtx + " Busque work items criados nos ultimos 30 dias. Depois de obter os resultados, conte quantos existem de cada tipo (Bug, Task, User Story, Feature, Epic, etc). Responda SOMENTE com o JSON no formato: [{\"label\":\"Bug\",\"value\":12},{\"label\":\"Task\",\"value\":34}]. Nao inclua markdown, explicacoes ou texto adicional. SOMENTE o JSON array.";

    var result = await sendViaMcpAgent(fetchPrompt, null, aiMsgEl, wfId, null, 120000);
    var answer = result.answer || "";
    var fetchElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    md = "## Test Full Pipeline: " + source.toUpperCase() + " → DataWrapper\n\n";
    md += "> **Step 1/2 completo** (" + fetchElapsed + "s)\n\n";
    md += "**Resposta raw (" + answer.length + " chars):**\n```\n" + answer.substring(0, 800) + "\n```\n\n";

    var parsed = dwParseJsonFromAnswer(answer);
    md += "**Parser:** " + parsed.length + " itens extraidos\n\n";

    if (parsed.length === 0) {
      md += "**FALHA:** Nenhum dado estruturado. Pipeline interrompido.\n";
      setAiMsgContent(aiMsgEl, md);
      isProcessing = false; inputField.disabled = false; resetSendBtn();
      return;
    }

    var allZero = parsed.every(function(p) { return p.value === 0; });
    if (allZero) {
      md += "**AVISO:** Todos os valores sao 0. Dados possivelmente incorretos.\n\n";
    }

    md += "| Label | Value |\n|-------|-------|\n";
    for (var i = 0; i < parsed.length; i++) md += "| " + parsed[i].label + " | " + parsed[i].value + " |\n";
    md += "\n";

    md += "> **Step 2/2:** Criando grafico no DataWrapper...\n";
    setAiMsgContent(aiMsgEl, md);

    var dwServer = MCP_DIRECT_SERVERS["datawrapper"];
    if (dwServer) { dwServer.initialized = false; dwServer.sessionId = null; }
    await initDirectMcpSession("datawrapper");

    var built = dwBuildChartConfig("Work Items por Tipo", parsed, "auto", "Azure DevOps");
    var createResult = await callDirectMcpTool("datawrapper", "create_chart", {
      data: built.records, chart_type: built.chartType, chart_config: built.config
    }, 30000);

    var chartId = dwExtractChartId(createResult);

    if (!chartId) {
      md += "\n**FALHA:** create_chart nao retornou chart_id.\n";
      setAiMsgContent(aiMsgEl, md);
      isProcessing = false; inputField.disabled = false; resetSendBtn();
      return;
    }

    await callDirectMcpTool("datawrapper", "publish_chart", { chart_id: chartId }, 30000);
    var pngResult = await callDirectMcpTool("datawrapper", "export_chart_png", { chart_id: chartId, width: 700, zoom: 2, transparent: true }, 30000);

    var totalElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    md = "## Full Pipeline: " + source.toUpperCase() + " → DataWrapper (" + totalElapsed + "s)\n\n";
    if (pngResult && pngResult.data) {
      md += "![Work Items](" + "data:image/png;base64," + pngResult.data + ")\n\n";
    }
    md += "> chart_id: `" + chartId + "` | " + parsed.length + " itens | Fetch: " + fetchElapsed + "s | Total: " + totalElapsed + "s\n";
    setAiMsgContent(aiMsgEl, md);
  } catch (err) {
    md += "\n**ERRO:** " + (err.message || "desconhecido") + "\n";
    setAiMsgContent(aiMsgEl, md);
  }

  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
}

async function probeDirectMcp(serverKey) {
  var server = MCP_DIRECT_SERVERS[serverKey];
  if (!server) {
    addSystemMsg("Servidor \"" + serverKey + "\" nao encontrado.\n\nDisponiveis: " + Object.keys(MCP_DIRECT_SERVERS).join(", "));
    return;
  }

  addSystemMsg("Probe direto de **" + server.name + "**...");
  var lines = [];
  lines.push("## " + server.icon + " " + server.name + " — Probe Direto\n");

  // Health check
  var healthy = await checkDirectMcpHealth(serverKey);
  lines.push("| Campo | Valor |");
  lines.push("|-------|-------|");
  lines.push("| **Health** | " + (healthy ? "✅ Online" : "❌ Offline/Inacessivel") + " |");
  lines.push("| **URL** | `" + server.serverUrl + "` |");

  if (!healthy) {
    lines.push("\n**Server inacessivel.** Verifique VPN e conexao corporativa.");
    addSystemMsg(lines.join("\n"));
    return;
  }

  // Initialize session
  try {
    var initResult = await initDirectMcpSession(serverKey);
    lines.push("| **Sessao** | ✅ Inicializada |");
    if (initResult) {
      if (initResult.serverInfo) {
        lines.push("| **Server Info** | " + (initResult.serverInfo.name || "?") + " v" + (initResult.serverInfo.version || "?") + " |");
      }
      if (initResult.capabilities) {
        lines.push("| **Capabilities** | " + Object.keys(initResult.capabilities).join(", ") + " |");
      }
    }
  } catch (err) {
    lines.push("| **Sessao** | ❌ Erro: " + err.message + " |");
    addSystemMsg(lines.join("\n"));
    return;
  }

  // List tools
  try {
    var tools = await listDirectMcpTools(serverKey);
    lines.push("\n**Tools (" + tools.length + "):**\n");
    for (var t = 0; t < tools.length; t++) {
      var tool = tools[t];
      var params = tool.inputSchema && tool.inputSchema.properties ? Object.keys(tool.inputSchema.properties) : [];
      var required = tool.inputSchema && tool.inputSchema.required ? tool.inputSchema.required : [];
      lines.push("**" + (t + 1) + ". `" + tool.name + "`**");
      if (tool.description) lines.push("   " + tool.description.substring(0, 200));
      if (params.length > 0) {
        lines.push("   Params: " + params.map(function(p) {
          return "`" + p + "`" + (required.indexOf(p) >= 0 ? " *" : "");
        }).join(", "));
      }
      lines.push("");
    }
    lines.push("_* = obrigatorio_");
  } catch (err) {
    lines.push("\n**Erro ao listar tools:** " + err.message);
  }

  addSystemMsg(lines.join("\n"));
}

// --- MCP Agent via WebSocket ---

const MCP_AGENTS = {
  "d9881f0c-da13-48a6-98e9-377b4a71ed2a": {
    name: "GitHub Agent",
    icon: "\u{1F4BB}",
    theme: "github",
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
    theme: "servicenow",
    requiresConfig: false,
    skipModelparams: true,
    modelparams: () => null
  },
  "c2e646f1-c904-4fdf-9515-e454ff5daf9e": {
    name: "Datadog Agent",
    icon: "\u{1F4CA}",
    theme: "datadog",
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
    theme: "ado",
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
    theme: "m365",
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
  for (const [key, srv] of Object.entries(MCP_DIRECT_SERVERS)) {
    const chip = document.createElement("div");
    chip.className = "mcp-agent-chip";
    chip.style.borderColor = "rgba(231,76,60,0.4)";
    chip.style.color = "#e74c3c";
    chip.title = srv.serverUrl + " (MCP direto)";
    chip.textContent = (srv.icon || "") + " " + srv.name;
    container.appendChild(chip);
  }
}

// --- IA Consciente dos MCPs: System Context ---

function resolveMcpRecommendId(rawId) {
  if (!rawId) return null;
  // Ja e um UUID valido de MCP_AGENTS
  if (MCP_AGENTS[rawId]) return rawId;
  // Ja e um cross-action ID ou dw-criar-grafico
  if (rawId === "dw-criar-grafico") return rawId;
  if (rawId.indexOf("cross-") === 0) {
    var cross = MULTI_AGENT_ACTIONS.find(function(a) { return a.id === rawId; });
    if (cross) return rawId;
  }
  // Normaliza: lowercase, remove espacos/underscores/hifens, strip "agent"
  var norm = rawId.toLowerCase().replace(/[\s_\-]+/g, "").replace(/agent$/, "");
  var slugMap = {
    "github": "d9881f0c-da13-48a6-98e9-377b4a71ed2a",
    "servicenow": "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
    "snow": "3b988423-8cae-4e21-aea2-7ebacb6ce09c",
    "datadog": "c2e646f1-c904-4fdf-9515-e454ff5daf9e",
    "ado": "689f22d1-0617-44cf-9845-57e2af81fb31",
    "azuredevops": "689f22d1-0617-44cf-9845-57e2af81fb31",
    "azure": "689f22d1-0617-44cf-9845-57e2af81fb31",
    "devops": "689f22d1-0617-44cf-9845-57e2af81fb31",
    "m365": "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    "microsoft365": "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    "microsoft": "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    "outlook": "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    "teams": "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    "sharepoint": "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e",
    "datawrapper": "dw-criar-grafico",
    "dw": "dw-criar-grafico",
    "dwcriargrafico": "dw-criar-grafico",
    "grafico": "dw-criar-grafico"
  };
  return slugMap[norm] || null;
}

function buildMcpSystemContext() {
  var agentInfo = {
    "GitHub Agent":     { slug: "github",     keywords: "PRs, commits, code reviews, repos, branches, pull requests, merge" },
    "ServiceNow Agent": { slug: "servicenow", keywords: "incidentes, tickets, SLA, CMDB, escalacoes, P1, P2, knowledge base" },
    "Datadog Agent":    { slug: "datadog",    keywords: "metricas, logs, APM, alertas, monitoramento, latencia, uptime" },
    "Azure DevOps Agent": { slug: "ado",      keywords: "bugs, work items, sprints, boards, backlog, velocity, tasks, user stories, features" },
    "M365 Agent":       { slug: "m365",       keywords: "Teams, SharePoint, Outlook, emails, canais, mensagens, reunioes" }
  };

  var lines = [];
  lines.push("## Status dos Agentes MCP (tempo real)");
  lines.push("");
  lines.push("| Agente | ID | Status | Quando usar |");
  lines.push("|--------|----|--------|-------------|");

  for (var wfId in MCP_AGENTS) {
    var agent = MCP_AGENTS[wfId];
    var active = !agent.requiresConfig;
    var statusIcon = active ? "\u2705" : "\u26A0\uFE0F";
    var info = agentInfo[agent.name] || { slug: wfId, keywords: agent.name };
    lines.push("| " + agent.name + " | `" + info.slug + "` | " + statusIcon + " | " + info.keywords + " |");
  }
  lines.push("| DataWrapper | `dw-criar-grafico` | \u2705 | graficos, charts, visualizacoes, dashboards visuais |");

  lines.push("");
  lines.push("### Cross-Platform:");
  var crossActions = MULTI_AGENT_ACTIONS.filter(function(a) { return a.category === "cross"; });
  for (var i = 0; i < crossActions.length; i++) {
    var ca = crossActions[i];
    lines.push("- `" + ca.id + "` — " + ca.title);
  }

  lines.push("");
  lines.push("IMPORTANTE: bugs, work items, sprints, boards = ADO (nao GitHub). PRs, commits, codigo = GitHub (nao ADO).");
  lines.push("Use [RECOMENDAR_MCP:id] na primeira linha. Faca 1-2 perguntas curtas de escopo antes. Seja breve (2-4 linhas max).");

  return lines.join("\n");
}

function buildCdpToolContext() {
  var lines = [];
  lines.push("## Ferramentas CDP (Chrome DevTools Protocol)");
  lines.push("Voce pode solicitar capturas de dados reais da pagina usando a tag [CDP:id1,id2]. A extensao executa automaticamente e reenvia sua pergunta com os dados.");
  lines.push("");
  lines.push("| ID | Captura | Quando usar |");
  lines.push("|---|---|---|");
  lines.push("| perf | Metricas de performance (FCP, DOM, heap, timing) | Pagina lenta, tempo de carregamento, performance, otimizacao |");
  lines.push("| memory | Heap usage, DOM nodes, event listeners | Memory leak, consumo de memoria, objetos retidos |");
  lines.push("| dom | Arvore DOM + acessibilidade (roles, labels) | Estrutura da pagina, acessibilidade, a11y, elementos ocultos |");
  lines.push("| storage | Cookies, localStorage, sessionStorage | Sessao, autenticacao, cookies, dados locais |");
  lines.push("| coverage | JS/CSS nao-utilizado por arquivo | Codigo morto, otimizacao de bundle, CSS nao-usado |");
  lines.push("| bodies | Response bodies das APIs (JSON, HTML, texto) | Conteudo das respostas, debug de API, payload |");
  lines.push("| all | Executa todos os 6 acima | Analise completa, diagnostico geral |");
  lines.push("");
  lines.push("**Formato**: [CDP:perf,memory] ou [CDP:all]. Coloque no FINAL da sua resposta.");
  lines.push("**Regras**:");
  lines.push("- Use APENAS quando a pergunta requer dados reais da pagina que voce nao tem");
  lines.push("- Diga brevemente ao usuario o que vai capturar antes da tag (ex: 'Vou analisar performance e memoria.')");
  lines.push("- Escolha SOMENTE as capturas necessarias (nao use 'all' se so precisa de perf)");
  lines.push("- Se os dados ja estao disponiveis, responda direto sem nova captura");
  lines.push("");
  var status = [];
  if (cdpPerformance) status.push("perf: JA CAPTURADO");
  if (cdpMemory) status.push("memory: JA CAPTURADO");
  if (cdpDom) status.push("dom: JA CAPTURADO");
  if (cdpStorage) status.push("storage: JA CAPTURADO");
  if (cdpCoverage) status.push("coverage: JA CAPTURADO");
  if (cdpResponseBodies) status.push("bodies: JA CAPTURADO");
  if (status.length > 0) {
    lines.push("**Dados ja disponiveis** (nao re-capture): " + status.join(", "));
  } else {
    lines.push("**Nenhum dado CDP capturado ainda.** Use [CDP:...] se necessario.");
  }
  return lines.join("\n");
}

function buildGuideContext(userText) {
  var lower = (userText || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  var keywords = ["como", "o que", "ajuda", "guia", "funciona", "extensao", "recurso", "feature", "como usar", "tutorial", "manual", "skill", "acao", "comando", "/probe", "/test", "mcp", "agent", "agente", "o que voce", "o que e isso", "o que faz"];
  var isHelpQuestion = keywords.some(function(kw) { return lower.indexOf(kw) !== -1; });
  if (!isHelpQuestion) return null;

  var guide = [];
  guide.push("## Guia da Extensao IA Browser");
  guide.push("IMPORTANTE: Se o usuario esta perguntando sobre esta extensao, sobre voce, ou sobre como usar recursos, USE as informacoes abaixo para responder. Voce E o assistente IA desta extensao chamada 'IA Browser'.");
  guide.push("");
  guide.push("Esta extensao e um assistente IA integrado ao navegador Chrome desenvolvido internamente na Thomson Reuters. Capacidades:");
  guide.push("- **Chat com IA**: Converse com Claude 4.6 Sonnet via Open Arena (a chain principal onde voce esta agora)");
  guide.push("- **Captura de pagina**: Botao que captura o conteudo HTML/texto da pagina atual e injeta como contexto na conversa");
  guide.push("- **Console e Rede**: Capture logs do console do DevTools e requisicoes de rede para analise/debug");
  guide.push("- **Anexar arquivos**: Arraste ou selecione arquivos (codigo, imagens, PDFs) para analise pela IA");
  guide.push("- **MCP Agents**: Agentes especializados conectados a sistemas reais — GitHub, ServiceNow, Azure DevOps, M365, Datadog. Selecione na barra de chips acima do input");
  guide.push("- **DataWrapper**: Crie graficos profissionais com dados reais dos agentes (acesse via Skills)");
  guide.push("- **Skills (botao raio)**: Acoes rapidas pre-configuradas — relatorios, health checks, dashboards, Tech-CM support");
  guide.push("- **Cross-Platform**: Acoes que combinam multiplos agentes automaticamente (ex: relatorio ADO + Teams, health check ServiceNow + ADO)");
  guide.push("");
  guide.push("**Como trocar de MCP**: Clique no chip do agente desejado na barra acima do input. O chip fica destacado. Clique 'Open Arena' para voltar ao chat principal.");
  guide.push("**Comandos especiais**: /probe (explorar APIs da pagina), /test-fetch (testar fetch de dados MCP), /test-dw (testar pipeline DataWrapper), /test-full (pipeline completo ADO→grafico), /deep-scan (captura CDP completa: Perf+Storage+DOM+Coverage+Memory+Bodies)");
  guide.push("**Credenciais**: GitHub (PAT), ADO (org+PAT), M365 (login Microsoft), ServiceNow (auto), Datadog (API+App keys)");

  return guide.join("\n");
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
    btn.className = "mcp-sel-btn" + (agent.theme ? " mcp-sel-" + agent.theme : "") + (pendingTargetWorkflow === wfId ? " active" : "");
    btn.dataset.wfid = wfId;
    btn.textContent = (agent.icon || "") + " " + agent.name.replace(" Agent", "");
    btn.title = agent.name + (agent.requiresConfig ? " (requer config no AI Platform)" : "");
    if (agent.requiresConfig) btn.classList.add("mcp-sel-needs-config");
    btn.addEventListener("click", () => toggleMcpAgent(wfId));
    container.appendChild(btn);
  }

  for (const [key, srv] of Object.entries(MCP_DIRECT_SERVERS)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mcp-sel-btn mcp-sel-" + (srv.theme || key);
    btn.textContent = (srv.icon || "") + " " + srv.name;
    btn.title = srv.name + " (MCP direto)";
    btn.addEventListener("click", () => {
      addSystemMsg("Use as acoes de Data Viz no painel de skills (\u26A1) ou no onboarding para interagir com o " + srv.name + ".");
      inputField.focus();
    });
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

function sendViaMcpAgent(query, convId, aiMsgEl, workflowId, imageUploadResults, timeoutMs) {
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
      _activeWs = ws;
    } catch (e) {
      reject(new Error("Falha ao conectar WebSocket: " + e.message));
      return;
    }

    let fullAnswer = "";
    let newConvId = convId;
    let resolved = false;
    let toolCalls = [];

    var effectiveTimeout = timeoutMs || 120000;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        console.warn("[MCP] Timeout — fullAnswer so far:", fullAnswer.substring(0, 200));
        if (fullAnswer) {
          resolve({ answer: fullAnswer, conversationId: newConvId, toolCalls: toolCalls });
        } else {
          reject(new Error("WebSocket timeout (" + Math.round(effectiveTimeout / 1000) + "s) — nenhuma resposta recebida"));
        }
        try { ws.close(); } catch (_) {}
      }
    }, effectiveTimeout);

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

// --- Multi-Agent Orchestrator (cross-platform: ADO + M365) ---

async function executeMultiAgentAction(actionId, userInput) {
  var action = MULTI_AGENT_ACTIONS.find(function(a) { return a.id === actionId; });
  if (!action) return;
  if (isProcessing) return;

  isProcessing = true;
  inputField.disabled = true;
  btnSend.disabled = true;

  ensureActiveConversation();
  removeOnboardingIfNeeded();
  addUserMsg(action.title + (userInput ? ": " + userInput : ""));

  // --- Pre-flight: validar todos os tokens necessarios ---
  var needsMsal = action.steps.some(function(s) {
    return s.agent === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e";
  });
  var needsAdo = action.steps.some(function(s) {
    return s.agent === "689f22d1-0617-44cf-9845-57e2af81fb31";
  });

  if (!token || isTokenExpired()) {
    addSystemMsg("Token Open Arena expirado. Faca login primeiro.");
    isProcessing = false; inputField.disabled = false; resetSendBtn();
    return;
  }
  if (needsAdo && (!adoOrgName || !adoPat)) {
    addSystemMsg("Azure DevOps nao configurado. Preencha Org e PAT nas configuracoes ou clique ADO.");
    isProcessing = false; inputField.disabled = false; resetSendBtn();
    return;
  }
  if (needsMsal) {
    try {
      await ensureMsalToken();
    } catch (e) {
      addSystemMsg("Nao foi possivel obter token M365. Operacao cancelada.");
      isProcessing = false; inputField.disabled = false; resetSendBtn();
      return;
    }
  }

  // --- Executar steps sequencialmente ---
  var aiMsgEl = addAiMsgStart("Cross-Platform");
  var progressMd = "";
  var stepResults = [];
  var totalSteps = action.steps.length;

  for (var i = 0; i < totalSteps; i++) {
    var step = action.steps[i];
    var stepNum = i + 1;

    // Progresso visual
    progressMd += "\n### Passo " + stepNum + "/" + totalSteps + ": " + step.label + "\n";
    setAiMsgContent(aiMsgEl, progressMd + "\n_Processando..._", step.agent);

    // Mid-orchestration MSAL check (entre passos, token pode ter expirado)
    if (step.agent === "65a0eef0-b2b9-4714-b46a-9bfd2ac6845e") {
      if (!msalToken || isMsalTokenExpired()) {
        progressMd += "\n> Token M365 expirado. Aguardando re-autenticacao...\n";
        setAiMsgContent(aiMsgEl, progressMd, step.agent);
        try {
          await ensureMsalToken();
          progressMd += "> Token renovado com sucesso!\n";
        } catch (e) {
          progressMd += "\n**ERRO:** Timeout aguardando token M365. Passos restantes cancelados.\n";
          setAiMsgContent(aiMsgEl, progressMd, step.agent);
          break;
        }
      }
    }

    // Montar query com substituicao de templates
    var query = step.prompt;
    if (query.indexOf("{previousResults}") !== -1) {
      var combined = stepResults.map(function(r, idx) {
        return "### Dados do Passo " + (idx + 1) + ":\n" + r;
      }).join("\n\n---\n\n");
      // Truncar se muito grande (>8000 chars) para caber no contexto
      if (combined.length > 8000) {
        combined = combined.substring(0, 8000) + "\n\n_(dados truncados — total: " + combined.length + " chars)_";
      }
      query = query.replace("{previousResults}", combined);
    }
    if (query.indexOf("{adoProject}") !== -1 && adoProject) {
      query = query.replace("{adoProject}", adoProject);
    }
    if (query.indexOf("{emailTo}") !== -1 && userInput) {
      query = query.replace("{emailTo}", userInput);
    }
    if (query.indexOf("{clientName}") !== -1 && userInput) {
      query = query.replace(/{clientName}/g, userInput);
    }
    if (query.indexOf("{userInput}") !== -1 && userInput) {
      query = query.replace(/{userInput}/g, userInput);
    }

    // Executar step (agent via WebSocket OU directMcp)
    if (step.directMcp) {
      // --- Direct MCP call (ex: DataWrapper) ---
      try {
        var serverKey = step.directMcp;
        var server = MCP_DIRECT_SERVERS[serverKey];
        if (!server) throw new Error("Servidor MCP direto nao encontrado: " + serverKey);

        // Parsear chart specs do resultado anterior
        var prevResult = stepResults.length > 0 ? stepResults[stepResults.length - 1] : "";
        console.log("[DataWrapper] prevResult tipo=" + typeof prevResult + " len=" + (prevResult || "").length);
        console.log("[DataWrapper] prevResult preview:", (prevResult || "").substring(0, 500));
        var jsonMatch = prevResult.match(/```json\s*([\s\S]*?)```/) || prevResult.match(/\[\s*\{[\s\S]*?\}\s*\]/);
        var chartSpecs = [];
        try {
          var jsonStr = jsonMatch ? (jsonMatch[1] || jsonMatch[0]) : prevResult;
          chartSpecs = JSON.parse(jsonStr.trim());
          if (!Array.isArray(chartSpecs)) chartSpecs = [chartSpecs];
        } catch (parseErr) {
          progressMd += "\n**ERRO:** Nao foi possivel parsear especificacoes de graficos.\n";
          progressMd += "> Resposta da IA (primeiros 300 chars):\n> " + (prevResult || "").substring(0, 300) + "\n";
          progressMd += "> Erro: " + parseErr.message + "\n";
          setAiMsgContent(aiMsgEl, progressMd);
          stepResults.push("(erro: JSON de charts invalido — " + parseErr.message + ")");
          continue;
        }

        progressMd += "\n> Criando " + chartSpecs.length + " grafico(s)...\n";
        setAiMsgContent(aiMsgEl, progressMd);

        var chartResults = [];
        for (var c = 0; c < chartSpecs.length; c++) {
          var spec = chartSpecs[c];
          var chartTitle = spec.title || "Grafico " + (c + 1);
          try {
            progressMd += "\n> " + (c + 1) + "/" + chartSpecs.length + ": **" + chartTitle + "** — criando...\n";
            setAiMsgContent(aiMsgEl, progressMd);

            var chartTypeMap = { "d3-bars": "bar", "d3-lines": "line", "d3-pies": "donut", "column-chart": "column" };
            var dwType = chartTypeMap[spec.type] || spec.type || "bar";

            var dwData = spec.data || [];
            if (Array.isArray(dwData) && dwData.length > 0 && Array.isArray(dwData[0])) {
              var hdrs = dwData[0];
              var records = [];
              for (var r = 1; r < dwData.length; r++) {
                var rec = {};
                for (var h = 0; h < hdrs.length; h++) rec[hdrs[h]] = dwData[r][h];
                records.push(rec);
              }
              dwData = records;
            }

            console.log("[DataWrapper] create_chart type=" + dwType + " data=", dwData);

            var createResult = await callDirectMcpTool(serverKey, "create_chart", {
              data: dwData,
              chart_type: dwType,
              chart_config: { title: chartTitle }
            });
            console.log("[DataWrapper] create_chart result:", createResult);

            var chartId = null;
            if (typeof createResult === "string") {
              try { var parsed = JSON.parse(createResult); chartId = parsed.chart_id; } catch (_) {}
              if (!chartId) {
                var idMatch = createResult.match(/"chart_id"\s*:\s*"([^"]+)"/);
                if (idMatch) chartId = idMatch[1];
              }
            } else if (createResult && createResult.chart_id) {
              chartId = createResult.chart_id;
            }

            if (!chartId) {
              chartResults.push("**" + chartTitle + ":** criado mas sem chart_id — " + JSON.stringify(createResult).substring(0, 200));
              continue;
            }

            progressMd += "> " + chartTitle + " — publicando (id: " + chartId + ")...\n";
            setAiMsgContent(aiMsgEl, progressMd);

            await callDirectMcpTool(serverKey, "publish_chart", { chart_id: chartId });

            progressMd += "> " + chartTitle + " — exportando PNG...\n";
            setAiMsgContent(aiMsgEl, progressMd);

            var pngResult = await callDirectMcpTool(serverKey, "export_chart_png", { chart_id: chartId, width: 600, zoom: 1 });
            console.log("[DataWrapper] export_chart_png result type:", typeof pngResult, pngResult ? (pngResult.data ? "has data" : "no data field") : "null");

            if (pngResult && pngResult.data) {
              chartResults.push("![" + chartTitle + "](data:image/png;base64," + pngResult.data + ")");
            } else if (typeof pngResult === "string" && pngResult.startsWith("http")) {
              chartResults.push("![" + chartTitle + "](" + pngResult + ")");
            } else {
              chartResults.push("**" + chartTitle + ":** publicado (chart_id=" + chartId + ") — PNG nao retornado");
            }
            progressMd += "> " + chartTitle + " — concluido!\n";
            setAiMsgContent(aiMsgEl, progressMd);
          } catch (chartErr) {
            console.error("[DataWrapper] Erro no chart " + chartTitle + ":", chartErr);
            chartResults.push("**" + chartTitle + ":** erro — " + chartErr.message);
          }
        }

        var chartMd = chartResults.join("\n\n");
        stepResults.push(chartMd);
        progressMd += chartMd + "\n";
        setAiMsgContent(aiMsgEl, progressMd);
      } catch (err) {
        progressMd += "\n**ERRO DataWrapper:** " + (err.message || "Erro desconhecido") + "\n";
        setAiMsgContent(aiMsgEl, progressMd);
        stepResults.push("(erro DataWrapper: " + (err.message || "desconhecido") + ")");
      }
    } else if (!isMcpAgent(step.agent)) {
      // --- Chain REST (DEFAULT_WORKFLOW_ID ou chain sem MCP wrapper) ---
      try {
        var restBody = {
          workflow_id: step.agent,
          query: query,
          is_persistence_allowed: true
        };
        if (conversationId) restBody.conversation_id = conversationId;

        var restResp = await new Promise(function(resolve) {
          chrome.runtime.sendMessage({
            type: "API_REQUEST",
            url: OPEN_ARENA_API,
            method: "POST",
            headers: {
              "Authorization": "Bearer " + token,
              "Content-Type": "application/json"
            },
            body: restBody
          }, resolve);
        });

        var answer = "(sem resposta)";
        if (restResp && restResp.data) {
          var rData = typeof restResp.data === "string" ? JSON.parse(restResp.data) : restResp.data;
          var rResult = rData.result || {};
          if (rResult.answer && typeof rResult.answer === "object") {
            var modelKey = Object.keys(rResult.answer)[0];
            if (modelKey) answer = rResult.answer[modelKey];
          } else {
            answer = rResult.answer || rResult.response || rData.answer || rData.response || "(sem resposta)";
          }
          if (rData.conversation_id) conversationId = rData.conversation_id;
          else if (rResult.conversation_id) conversationId = rResult.conversation_id;
        } else if (restResp && restResp.error) {
          throw new Error(restResp.error);
        }
        stepResults.push(answer);

        var preview = answer.length > 600 ? answer.substring(0, 600) + "..." : answer;
        progressMd += preview + "\n";
        setAiMsgContent(aiMsgEl, progressMd);
      } catch (err) {
        progressMd += "\n**ERRO no passo " + stepNum + ":** " + (err.message || "Erro desconhecido") + "\n";
        setAiMsgContent(aiMsgEl, progressMd);
        stepResults.push("(erro: " + (err.message || "desconhecido") + ")");
      }
    } else {
      // --- Agent via WebSocket (MCP Agents reais) ---
      var convId = mcpConversationIds[step.agent] || null;
      try {
        var result = await sendViaMcpAgent(query, convId, null, step.agent, null, 240000);
        var answer = result.answer || "(sem resposta do agente)";
        if (result.conversationId) {
          mcpConversationIds[step.agent] = result.conversationId;
        }
        stepResults.push(answer);

        var preview = answer.length > 600 ? answer.substring(0, 600) + "..." : answer;
        progressMd += preview + "\n";
        setAiMsgContent(aiMsgEl, progressMd, step.agent);
      } catch (err) {
        progressMd += "\n**ERRO no passo " + stepNum + ":** " + (err.message || "Erro desconhecido") + "\n";
        setAiMsgContent(aiMsgEl, progressMd, step.agent);
        stepResults.push("(erro: " + (err.message || "desconhecido") + ")");
      }
    }
  }

  // Resultado final — mostra a ultima resposta completa
  var lastAnswer = stepResults.length > 0 ? stepResults[stepResults.length - 1] : "";
  var finalMd = "## Relatorio Cross-Platform Concluido\n\n";
  finalMd += "**Passos executados:** " + stepResults.length + "/" + totalSteps + "\n\n---\n\n";
  finalMd += lastAnswer;
  var lastAgent = action.steps[Math.min(stepResults.length, totalSteps) - 1];
  setAiMsgContent(aiMsgEl, finalMd, lastAgent ? lastAgent.agent : null);

  isProcessing = false;
  inputField.disabled = false;
  resetSendBtn();
  inputField.focus();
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

  // Detecta recomendacao de MCP na resposta da IA
  var cleanText = text;
  var mcpRecMatch = text.match(/\[RECOMENDAR_MCP:([^\]]+)\]/);
  if (mcpRecMatch) {
    cleanText = cleanText.replace(/\[RECOMENDAR_MCP:[^\]]+\]/g, "").trim();
  }

  // Detecta acao CDP na resposta da IA
  var cdpActionMatch = cleanText.match(/\[CDP:([^\]]+)\]/i);
  if (cdpActionMatch) {
    cleanText = cleanText.replace(/\[CDP:[^\]]+\]/gi, "").trim();
  }

  const content = document.createElement("div");
  content.className = "md-content";
  content.innerHTML = renderMarkdown(cleanText);
  el.appendChild(content);

  // Se houve recomendacao MCP, resolve o ID e adiciona barra de acao
  if (mcpRecMatch) {
    var rawRecId = mcpRecMatch[1].trim();
    var resolvedId = resolveMcpRecommendId(rawRecId);
    if (resolvedId) {
      appendMcpRecommendation(el, resolvedId, lastUserQueryText);
    }
  }

  // Se houve acao CDP, executa automaticamente (sem botao de confirmacao)
  if (cdpActionMatch && !cdpAutoCapturing) {
    executeCdpFromAi(cdpActionMatch[1].trim(), el);
  }

  // Barra de acoes (copiar)
  const actions = document.createElement("div");
  actions.className = "ai-msg-actions";
  actions.innerHTML = '<button type="button" class="btn-copy-ai" title="Copiar resposta">&#128203; Copiar</button><button type="button" class="btn-download-ai" title="Baixar como Markdown">&#128229; Baixar</button>';
  el.appendChild(actions);
  chatArea.scrollTop = chatArea.scrollHeight;
  saveChatHistory();
}

function getRecentConversationContext(maxChars) {
  maxChars = maxChars || 2000;
  var msgs = [];
  var nodes = chatArea.querySelectorAll(".user-msg, .ai-msg");
  // Pega as ultimas mensagens (de tras pra frente ate atingir maxChars)
  var collected = [];
  for (var i = nodes.length - 1; i >= 0; i--) {
    var node = nodes[i];
    var role = node.classList.contains("user-msg") ? "Usuario" : "IA";
    var text = "";
    if (role === "IA") {
      var mdContent = node.querySelector(".md-content");
      text = mdContent ? mdContent.textContent.trim() : node.textContent.trim();
    } else {
      text = node.textContent.trim();
    }
    if (!text) continue;
    collected.unshift(role + ": " + text);
    var total = collected.join("\n").length;
    if (total > maxChars) break;
  }
  return collected.join("\n");
}

function appendMcpRecommendation(msgEl, recommendedId, originalQuery) {
  var bar = document.createElement("div");
  bar.className = "mcp-recommend-bar";

  // Resolve nome e acao
  var agentName = null;
  var isCross = recommendedId.indexOf("cross-") === 0;
  var isDw = recommendedId === "dw-criar-grafico";

  if (isCross) {
    var crossAction = MULTI_AGENT_ACTIONS.find(function(a) { return a.id === recommendedId; });
    agentName = crossAction ? crossAction.title : recommendedId;
  } else if (isDw) {
    agentName = "DataWrapper — Criar Grafico";
  } else {
    var agent = MCP_AGENTS[recommendedId];
    agentName = agent ? agent.name : recommendedId;
  }

  // Botao primario: usar o agente recomendado
  var btnUse = document.createElement("button");
  btnUse.type = "button";
  btnUse.className = "mcp-recommend-btn mcp-recommend-btn-primary";
  btnUse.textContent = "\uD83D\uDD04 Usar " + agentName;
  btnUse.addEventListener("click", function() {
    bar.remove();
    if (isDw) {
      showDataWrapperForm();
    } else if (isCross) {
      var crossContext = getRecentConversationContext(1500);
      executeMultiAgentAction(recommendedId, crossContext || originalQuery);
    } else {
      pendingTargetWorkflow = recommendedId;
      renderMcpSelector();
      updateInputPlaceholder();
      // Envia contexto enriquecido (conversa recente) para o agente
      var convContext = getRecentConversationContext(2000);
      var enrichedQuery = convContext
        ? convContext + "\n\nCom base na conversa acima, execute a tarefa solicitada pelo usuario."
        : originalQuery;
      inputField.value = enrichedQuery;
      sendMessage();
    }
  });
  bar.appendChild(btnUse);

  // Botao secundario: continuar no Open Arena
  var btnStay = document.createElement("button");
  btnStay.type = "button";
  btnStay.className = "mcp-recommend-btn mcp-recommend-btn-secondary";
  btnStay.textContent = "\u25B6 Continuar com Open Arena";
  btnStay.addEventListener("click", function() {
    bar.remove();
  });
  bar.appendChild(btnStay);

  msgEl.appendChild(bar);
  chatArea.scrollTop = chatArea.scrollHeight;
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

  // Imagens ![alt](url)
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" class="chat-chart-img" loading="lazy">');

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
  return '<h1>&#128214; Guia Completo — IA Browser Agent v1.2.0</h1>' +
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
    '<a data-section="sec-quickactions">8. Quick Actions & Menu de Skills</a>' +
    '<a data-section="sec-custom">9. Custom Support (Tech-CM)</a>' +
    '<a data-section="sec-crossplatform">10. Cross-Platform (Multi-Agent)</a>' +
    '<a data-section="sec-dataviz">11. Data Viz — DataWrapper (Graficos)</a>' +
    '<a data-section="sec-commands">12. Comandos Especiais</a>' +
    '<a data-section="sec-troubleshoot">13. Solucao de Problemas</a>' +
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
    '<p>O botao <strong>&#128190;</strong> (disquete) no header exporta a conversa <strong>inteira</strong> como arquivo Markdown (<code>.md</code>).</p>' +
    '<ul>' +
      '<li>Converte respostas HTML da IA de volta para Markdown</li>' +
      '<li>Inclui metadados: data, chain ID, URL da pagina capturada</li>' +
      '<li>Filename: <code>conversa-YYYY-MM-DDTHHmm.md</code></li>' +
      '<li>Suporta: headings, code blocks, tabelas, listas, blockquotes, links</li>' +
    '</ul>' +

    '<h3>5.7 Download Individual de Mensagem</h3>' +
    '<p>Cada resposta da IA tem dois botoes na barra de acoes:</p>' +
    '<ul>' +
      '<li><strong>Copiar:</strong> Copia o conteudo da mensagem para o clipboard em formato Markdown</li>' +
      '<li><strong>Baixar:</strong> Faz download da mensagem individual como arquivo <code>.md</code></li>' +
    '</ul>' +
    '<p>O arquivo gerado inclui o nome do agent no filename (ex: <code>cross-platform-2026-04-17-01-30.md</code>, <code>m365-agent-2026-04-17-01-30.md</code>).</p>' +
    '<blockquote>Ideal para salvar relatorios gerados pelas acoes Custom Support ou Cross-Platform sem exportar toda a conversa.</blockquote>' +

    '<h3>5.8 Historico de Conversas</h3>' +
    '<p>O botao <strong>&#128337;</strong> (relogio) no header abre o painel de historico.</p>' +
    '<ul>' +
      '<li>Ate 50 conversas salvas</li>' +
      '<li>Exibe titulo, data relativa, contagem de mensagens</li>' +
      '<li>Clique para restaurar conversa anterior</li>' +
      '<li>Botao "Limpar todo historico" remove todas as conversas</li>' +
    '</ul>' +

    '<h3>5.9 Nova Conversa</h3>' +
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

  // ==== SECTION 8: QUICK ACTIONS & MENU DE SKILLS ====
  '<details id="sec-quickactions"><summary>8. Quick Actions &amp; Menu de Skills</summary><div class="guide-section-body">' +

    '<h3>8.1 Tela de Onboarding (Quick Actions)</h3>' +
    '<p>Ao iniciar uma nova conversa, a extensao exibe cards de acoes rapidas organizados por categoria:</p>' +
    '<table>' +
      '<tr><th>Categoria</th><th>Cor</th><th>Descricao</th></tr>' +
      '<tr><td>Resumos</td><td>Padrao</td><td>Resumir paginas, documentos, extrair tarefas</td></tr>' +
      '<tr><td>Brainstorming &amp; Redacao</td><td>Padrao</td><td>Emails, apresentacoes, revisao de texto</td></tr>' +
      '<tr><td>Analise de Dados</td><td>Padrao</td><td>Dados, relatorios, comparacoes</td></tr>' +
      '<tr><td>Dev Tools</td><td>Padrao</td><td>Buscar workflows, explorar APIs, debug</td></tr>' +
      '<tr><td>GitHub</td><td><span style="color:#3fb950">Verde</span></td><td>Repos, issues, PRs, code search</td></tr>' +
      '<tr><td>ServiceNow</td><td><span style="color:#00bcd4">Ciano</span></td><td>Incidentes, tickets, status</td></tr>' +
      '<tr><td>Datadog</td><td><span style="color:#7c3aed">Violeta</span></td><td>Metricas, logs, alertas</td></tr>' +
      '<tr><td>Custom Support</td><td><span style="color:#f59e0b">Dourado</span></td><td>Acoes especializadas para Tech-CM Custom</td></tr>' +
      '<tr><td>Cross-Platform</td><td><span style="color:#a855f7">Roxo</span></td><td>Orquestracao multi-agente (ADO + M365 + SNOW)</td></tr>' +
    '</table>' +
    '<p>Os cards desaparecem apos a primeira mensagem. Para acessar as acoes depois, use o <strong>Menu de Skills</strong>.</p>' +

    '<h3>8.2 Menu de Skills (Botao Relampago &#9889;)</h3>' +
    '<p>O botao <strong>&#9889;</strong> (relampago) fica ao lado do botao de anexar arquivo, na area de input. Funciona a <strong>qualquer momento</strong> da conversa.</p>' +
    '<ul>' +
      '<li>Clique para abrir o painel flutuante com <strong>todas</strong> as categorias de acoes</li>' +
      '<li>Clique numa acao para executa-la imediatamente</li>' +
      '<li>O painel fecha automaticamente apos selecao ou clique fora</li>' +
      '<li>Inclui: Resumos, Redacao, Analise, Dev Tools, MCP Skills, Custom Support, Cross-Platform</li>' +
    '</ul>' +
    '<blockquote>O Menu de Skills e a maneira de acessar todas as acoes rapidas sem precisar criar um chat novo.</blockquote>' +

    '<h3>8.3 Acoes <code>directSend</code> vs <code>interativas</code></h3>' +
    '<table>' +
      '<tr><th>Tipo</th><th>Comportamento</th><th>Exemplo</th></tr>' +
      '<tr><td><code>directSend: true</code></td><td>1 clique = executa imediatamente</td><td>Radar de Escalacoes, Relatorio Cross-Platform</td></tr>' +
      '<tr><td><code>directSend: false</code></td><td>Preenche o input com placeholder para voce editar</td><td>Analise de Cliente (pede nome), Status Email (pede destinatario)</td></tr>' +
    '</table>' +

  '</div></details>' +

  // ==== SECTION 9: CUSTOM SUPPORT ====
  '<details id="sec-custom"><summary>9. Custom Support (Tech-CM)</summary><div class="guide-section-body">' +
    '<p>Acoes especializadas para o time <strong>Tech-CM Custom</strong> que usam o <strong>M365 Agent</strong> para ler Teams e Outlook e gerar analises automaticas.</p>' +
    '<p><strong>Pre-requisito:</strong> Login M365 ativo (token MSAL valido).</p>' +

    '<h3>9.1 Radar de Escalacoes</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>custom-radar-escalacoes</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>O que faz:</strong> Le mensagens dos canais de suporte (Teams) dos ultimos 7 dias. Gera tabela: Cliente | Problema | Status | Responsavel | Dias aberto | Prioridade. Destaca alertas criticos (&gt;3 dias sem resposta).</li>' +
    '</ul>' +

    '<h3>9.2 Base de Conhecimento</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>custom-base-conhecimento</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>O que faz:</strong> Extrai problemas resolvidos do Teams. Para cada um gera: Cliente, Sintoma, Causa raiz, Solucao passo a passo, Quem resolveu, Tempo. Top 5 problemas mais frequentes.</li>' +
    '</ul>' +

    '<h3>9.3 Relatorio Semanal</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>custom-relatorio-semanal</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>O que faz:</strong> Le Teams + Outlook da ultima semana. Gera relatorio executivo: KPIs, top escalacoes criticas, clientes com maior volume, tendencias, riscos, acoes recomendadas.</li>' +
    '</ul>' +

    '<h3>9.4 Analise de Cliente</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>custom-analise-cliente</code></li>' +
      '<li><strong>Tipo:</strong> Interativo (pede nome do cliente)</li>' +
      '<li><strong>O que faz:</strong> Recebe nome do cliente (ex: Volvo). Le mencoes nos ultimos 30 dias. Gera: historico, metricas, padroes, score de risco, recomendacoes.</li>' +
    '</ul>' +

    '<h3>9.5 Email de Status</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>custom-email-status</code></li>' +
      '<li><strong>Tipo:</strong> Interativo (pede destinatario e contexto)</li>' +
      '<li><strong>O que faz:</strong> Le dados do Teams, redige email profissional de status, e envia via Outlook (<code>send_email</code>).</li>' +
    '</ul>' +

  '</div></details>' +

  // ==== SECTION 10: CROSS-PLATFORM ====
  '<details id="sec-crossplatform"><summary>10. Cross-Platform (Multi-Agent)</summary><div class="guide-section-body">' +
    '<p>Acoes que <strong>orquestram multiplos agentes</strong> (Azure DevOps, Microsoft 365, ServiceNow) numa unica execucao. ' +
    'Os dados sao coletados sequencialmente e consolidados num resultado unico.</p>' +

    '<h3>Pre-requisitos</h3>' +
    '<table>' +
      '<tr><th>Token</th><th>Necessario</th><th>Validade</th></tr>' +
      '<tr><td>Open Arena JWT</td><td>Sim (sempre)</td><td>Sessao</td></tr>' +
      '<tr><td>ADO Org + PAT</td><td>Quando usa ADO</td><td>Longa duracao</td></tr>' +
      '<tr><td>MSAL Token (M365)</td><td>Quando usa M365</td><td>~73 min (re-auth automatica se expirado)</td></tr>' +
      '<tr><td>ServiceNow</td><td>Quando usa SNOW</td><td>Auth server-side (sem config necessaria)</td></tr>' +
    '</table>' +

    '<h3>Protecao de Token MSAL</h3>' +
    '<p>Como o token MSAL expira em ~73 minutos, a orquestracao implementa protecao em 3 niveis:</p>' +
    '<ol>' +
      '<li><strong>Pre-flight:</strong> Antes de iniciar, valida TODOS os tokens. Se MSAL expirado, abre login automaticamente e aguarda.</li>' +
      '<li><strong>Mid-orchestration:</strong> Antes de cada passo M365, re-verifica o token. Se expirou durante o passo ADO, pausa e re-autentica.</li>' +
      '<li><strong>Timeout:</strong> Se o usuario nao autentica em 5 minutos, cancela graciosamente.</li>' +
    '</ol>' +

    '<h3>10.1 Relatorio Cross-Platform</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>cross-relatorio</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>Passos:</strong><ol>' +
        '<li>Passo 1 (ADO): Lista work items dos ultimos 7 dias</li>' +
        '<li>Passo 2 (M365): Le canais de suporte do Teams</li>' +
        '<li>Passo 3 (M365): Consolida ADO + Teams num relatorio semanal com KPIs, cruzamento de dados, riscos e recomendacoes</li>' +
      '</ol></li>' +
    '</ul>' +

    '<h3>10.2 Sync ADO-Teams</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>cross-sync-check</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>Passos:</strong><ol>' +
        '<li>Passo 1 (ADO): Lista work items ativos</li>' +
        '<li>Passo 2 (M365): Le discussoes dos canais de suporte</li>' +
        '<li>Passo 3 (M365): Compara e identifica: itens no Teams sem ticket ADO, tickets ADO sem discussao, inconsistencias de status</li>' +
      '</ol></li>' +
    '</ul>' +

    '<h3>10.3 Status Email Cross-Platform</h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>cross-email-status</code></li>' +
      '<li><strong>Tipo:</strong> Interativo (pede email do destinatario)</li>' +
      '<li><strong>Passos:</strong><ol>' +
        '<li>Passo 1 (ADO): Coleta work items da semana</li>' +
        '<li>Passo 2 (M365): Le Teams, consolida com dados ADO, redige e envia email via Outlook</li>' +
      '</ol></li>' +
    '</ul>' +

    '<h3>10.4 Client Health Check <span class="guide-badge" style="background:#9333ea">SNOW+ADO+M365</span></h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>cross-client-health</code></li>' +
      '<li><strong>Tipo:</strong> Interativo (pede nome do cliente)</li>' +
      '<li><strong>Passos:</strong><ol>' +
        '<li>Passo 1 (ServiceNow): Busca tickets e incidentes do cliente por nome</li>' +
        '<li>Passo 2 (ADO): Busca work items relacionados ao cliente</li>' +
        '<li>Passo 3 (M365): Consolida SNOW + ADO, gera relatorio de saude com score 1-10, riscos e acoes</li>' +
      '</ol></li>' +
      '<li><strong>Valor:</strong> Visao 360° do cliente em 30 segundos — tickets, bugs, SLAs, tudo num relatorio so</li>' +
    '</ul>' +

    '<h3>10.5 Escalation Gap Detector <span class="guide-badge" style="background:#9333ea">SNOW+ADO</span></h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>cross-escalation-gap</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>Passos:</strong><ol>' +
        '<li>Passo 1 (ServiceNow): Lista escalacoes P1/P2 dos ultimos 7 dias</li>' +
        '<li>Passo 2 (ADO): Lista work items ativos (Active/New)</li>' +
        '<li>Passo 3 (ADO): Cruza dados — identifica escalacoes sem work item ADO, score de cobertura, matriz de risco</li>' +
      '</ol></li>' +
      '<li><strong>Valor:</strong> Garante que nenhuma escalacao critica fique sem cobertura de desenvolvimento</li>' +
    '</ul>' +

    '<h3>10.6 KB Gap Finder <span class="guide-badge" style="background:#9333ea">SNOW+M365</span></h3>' +
    '<ul>' +
      '<li><strong>ID:</strong> <code>cross-kb-gap</code></li>' +
      '<li><strong>Tipo:</strong> directSend (1 clique)</li>' +
      '<li><strong>Passos:</strong><ol>' +
        '<li>Passo 1 (ServiceNow): Analisa categorias de incidentes dos ultimos 30 dias (top 15)</li>' +
        '<li>Passo 2 (M365): Busca artigos de knowledge base no SharePoint</li>' +
        '<li>Passo 3 (M365): Cruza categorias com KB — identifica temas sem documentacao, ROI estimado, plano priorizado</li>' +
      '</ol></li>' +
      '<li><strong>Valor:</strong> Reduz tickets futuros atacando a causa raiz (falta de documentacao)</li>' +
    '</ul>' +

    '<h3>Progresso Visual</h3>' +
    '<p>Durante a execucao, o chat mostra progresso em tempo real:</p>' +
    '<ul>' +
      '<li>"Passo 1/3: Lendo Azure DevOps..." com preview parcial do resultado</li>' +
      '<li>"Passo 2/3: Lendo Microsoft Teams..." com preview parcial</li>' +
      '<li>"Passo 3/3: Gerando relatorio consolidado..." com resultado final completo</li>' +
    '</ul>' +
    '<blockquote>Use o botao <strong>Baixar</strong> na resposta final para salvar o relatorio como arquivo <code>.md</code>.</blockquote>' +

  '</div></details>' +

  // ==== SECTION 11: DATA VIZ ====
  '<details id="sec-dataviz"><summary>11. Data Viz — DataWrapper (Graficos)</summary><div class="guide-section-body">' +
    '<h3>O que e</h3>' +
    '<p>O <strong>DataWrapper</strong> e um MCP server de visualizacao de dados hospedado na infra TR (AI Platform). ' +
    'Permite criar, publicar e exportar graficos programaticamente, sem precisar de um workflow wrapper no Open Arena.</p>' +

    '<h3>Conexao Direta (MCP)</h3>' +
    '<table>' +
      '<tr><th>Campo</th><th>Valor</th></tr>' +
      '<tr><td>Servidor</td><td><code>aideployment-prod.plexus.gcs.int.thomsonreuters.com/208585/datawrapper-mcp/mcp</code></td></tr>' +
      '<tr><td>Protocolo</td><td>Streamable HTTP (JSON-RPC 2.0)</td></tr>' +
      '<tr><td>Auth</td><td>Token pre-configurado no servidor TR (sem credenciais adicionais)</td></tr>' +
      '<tr><td>Health Check</td><td><code>/probe-direct datawrapper</code></td></tr>' +
    '</table>' +

    '<h3>Acoes Disponiveis</h3>' +
    '<ul>' +
      '<li><strong>Criar Grafico</strong> — Descreva os dados e o tipo de grafico. A IA extrai os dados e o DataWrapper gera o grafico automaticamente.</li>' +
      '<li><strong>Dashboard Visual</strong> — Coleta metricas do ServiceNow e ADO, depois gera graficos comparativos automaticamente (4 passos).</li>' +
    '</ul>' +

    '<h3>Tipos de Graficos</h3>' +
    '<table>' +
      '<tr><th>Tipo</th><th>Uso Ideal</th></tr>' +
      '<tr><td><code>d3-bars</code></td><td>Comparacao de categorias (ex: tickets por prioridade)</td></tr>' +
      '<tr><td><code>d3-lines</code></td><td>Tendencias ao longo do tempo</td></tr>' +
      '<tr><td><code>d3-pies</code></td><td>Distribuicao proporcional</td></tr>' +
      '<tr><td><code>column-chart</code></td><td>Barras verticais comparativas</td></tr>' +
    '</table>' +

    '<h3>Tools MCP Disponiveis</h3>' +
    '<ul>' +
      '<li><code>create_chart</code> — Cria um grafico com titulo, tipo e dados CSV</li>' +
      '<li><code>publish_chart</code> — Publica o grafico para gerar URL acessivel</li>' +
      '<li><code>export_chart_png</code> — Exporta como imagem PNG</li>' +
      '<li><code>list_chart_types</code> — Lista todos os tipos suportados</li>' +
      '<li><code>get_chart</code> / <code>update_chart</code> / <code>delete_chart</code> — CRUD completo</li>' +
    '</ul>' +

    '<blockquote>Use <code>/probe-direct datawrapper</code> para testar a conexao e listar todas as tools disponiveis.</blockquote>' +
  '</div></details>' +

  // ==== SECTION 12: COMANDOS ====
  '<details id="sec-commands"><summary>12. Comandos Especiais</summary><div class="guide-section-body">' +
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

    '<h3><code>/probe &lt;termo&gt;</code></h3>' +
    '<p>Sonda detalhes de um MCP server ou workflow. Busca em Workflows e MCP Marketplace simultaneamente.</p>' +

    '<h3><code>/probe-direct &lt;server&gt;</code></h3>' +
    '<p>Testa conexao direta com um MCP server (sem workflow wrapper). Realiza:</p>' +
    '<ul>' +
      '<li>Health check (GET no endpoint /healthz)</li>' +
      '<li>Inicializacao de sessao MCP (JSON-RPC <code>initialize</code>)</li>' +
      '<li>Descoberta de tools (<code>tools/list</code>)</li>' +
    '</ul>' +
    '<table>' +
      '<tr><th>Comando</th><th>Resultado</th></tr>' +
      '<tr><td><code>/probe-direct datawrapper</code></td><td>Testa conexao com DataWrapper e lista tools disponiveis</td></tr>' +
    '</table>' +

    '<h3><code>/deep-scan</code></h3>' +
    '<p>Executa captura CDP completa (Deep Scan) — equivalente a clicar o botao "Deep Scan" na barra CDP.</p>' +
    '<ul>' +
      '<li>Captura sequencial: Performance → Storage → DOM + Acessibilidade → Coverage → Memory → Response Bodies</li>' +
      '<li>Todos os dados ficam disponiveis como contexto para a IA na proxima mensagem</li>' +
      '<li>Mostra resultado consolidado no painel DevTools</li>' +
    '</ul>' +
  '</div></details>' +

  // ==== SECTION 13: TROUBLESHOOTING ====
  '<details id="sec-troubleshoot"><summary>13. Solucao de Problemas</summary><div class="guide-section-body">' +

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
  '<p style="text-align:center; color:#666; font-size:10px;">IA Browser Agent v1.2.0 — Thomson Reuters AI Platform</p>';
}
