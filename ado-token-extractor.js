/**
 * Content script para Azure DevOps — captura org name e PAT.
 * Injetado em dev.azure.com/*
 *
 * Fluxo:
 *   1. Detecta org name na URL (dev.azure.com/{orgName}/...)
 *   2. Se estiver na pagina de tokens, monitora criacao de PAT
 *   3. Envia dados capturados para a extensao
 */
(function () {
  // 1. Extrair org name da URL
  var path = window.location.pathname; // ex: /tr-corp-pslatam/ ou /tr-corp-pslatam/_usersSettings/tokens
  var orgMatch = path.match(/^\/([^\/]+)/);
  if (orgMatch && orgMatch[1] && orgMatch[1] !== "_signin" && orgMatch[1] !== "_signout") {
    var orgName = orgMatch[1];
    console.log("[ADO Extractor] Org detectada: " + orgName);
    chrome.runtime.sendMessage({ type: "ADO_ORG_CAPTURED", org: orgName });
  }

  // 2. Se estiver na pagina de tokens, monitorar criacao de PAT
  var isTokensPage = path.indexOf("_usersSettings/tokens") !== -1;
  if (!isTokensPage) return;

  console.log("[ADO Extractor] Pagina de tokens detectada — monitorando criacao de PAT...");

  /**
   * Procura o PAT recem-criado no DOM.
   * Azure DevOps mostra o token num campo de texto dentro de um dialog/panel
   * apos o usuario clicar "Create".
   */
  function findNewPat() {
    // Estrategia 1: input/textarea com valor que parece PAT (32+ chars alfanumericos)
    var inputs = document.querySelectorAll("input[type=text], input[type=password], textarea, .bolt-textfield input");
    for (var i = 0; i < inputs.length; i++) {
      var val = inputs[i].value || "";
      // PATs do Azure DevOps: ~52 chars alfanumericos (base64-like)
      if (val.length >= 40 && /^[A-Za-z0-9+/=_-]+$/.test(val)) {
        // Verificar que nao e um campo de input normal (nome, descricao)
        var label = inputs[i].getAttribute("aria-label") || inputs[i].getAttribute("placeholder") || "";
        if (label.toLowerCase().indexOf("name") === -1 && label.toLowerCase().indexOf("description") === -1) {
          return val;
        }
      }
    }

    // Estrategia 2: texto selecionavel em dialog de sucesso
    var selectors = [".bolt-dialog .body-m", ".bolt-dialog pre", ".bolt-dialog code",
                     ".token-generated", ".pat-token", "[class*=token]",
                     ".bolt-dialog .bolt-textfield", ".bolt-panel .bolt-textfield"];
    for (var j = 0; j < selectors.length; j++) {
      var els = document.querySelectorAll(selectors[j]);
      for (var k = 0; k < els.length; k++) {
        var text = els[k].textContent || els[k].value || "";
        // PAT: 52 chars alfanumericos sem espacos
        var patMatch = text.match(/[A-Za-z0-9]{40,80}/);
        if (patMatch) return patMatch[0];
      }
    }

    // Estrategia 3: qualquer elemento com texto longo alfanumerico dentro de dialog
    var dialogs = document.querySelectorAll(".bolt-dialog, .bolt-panel, [role=dialog]");
    for (var d = 0; d < dialogs.length; d++) {
      var allText = dialogs[d].innerText || "";
      var lines = allText.split("\n");
      for (var l = 0; l < lines.length; l++) {
        var line = lines[l].trim();
        if (line.length >= 40 && line.length <= 100 && /^[A-Za-z0-9+/=_-]+$/.test(line)) {
          return line;
        }
      }
    }

    return null;
  }

  // Monitorar DOM para PAT (dialog de criacao aparece dinamicamente)
  var lastPat = null;
  var observer = setInterval(function () {
    var pat = findNewPat();
    if (pat && pat !== lastPat) {
      lastPat = pat;
      console.log("[ADO Extractor] PAT capturado! (" + pat.length + " chars)");
      chrome.runtime.sendMessage({ type: "ADO_PAT_CAPTURED", pat: pat });
    }
  }, 1500);

  // Para apos 10 minutos (usuario pode demorar para criar o token)
  setTimeout(function () { clearInterval(observer); }, 10 * 60 * 1000);
})();
