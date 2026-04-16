/**
 * Content script para captura do MSAL token (Microsoft Graph API).
 * Injetado em aideployment-prod.plexus.gcs.int.thomsonreuters.com
 *
 * Fluxo da pagina MSAL Token Generator:
 *   1. Pagina carrega com radio buttons (Microsoft 365 / Azure DevOps)
 *   2. Botao "Sign in with Microsoft" — usuario precisa clicar (ou auto-click)
 *   3. Microsoft SSO popup/redirect (pode ser automatico se ja autenticado)
 *   4. Token JWT aparece na pagina apos autenticacao
 *
 * Este script:
 *   - Auto-seleciona radio "Microsoft 365" se nao estiver marcado
 *   - Auto-clica "Sign in with Microsoft" para acelerar o fluxo
 *   - Monitora a pagina ate o token JWT aparecer
 *   - Envia o token para a extensao via MSAL_TOKEN_CAPTURED
 *
 * Token: JWT do sts.windows.net com scopes Microsoft Graph
 * Validade: ~73 minutos
 */
(function () {
  var CLICKED = false;

  /**
   * Auto-seleciona o radio "Microsoft 365" e clica "Sign in with Microsoft".
   * Chamado uma vez na carga e retry se o botao nao existir ainda.
   */
  function autoClickSignIn() {
    if (CLICKED) return true;

    // Selecionar radio Microsoft 365 (primeiro radio, ou o que contem "365")
    var radios = document.querySelectorAll('input[type="radio"]');
    for (var i = 0; i < radios.length; i++) {
      var label = radios[i].closest("label") || radios[i].parentElement;
      var text = label ? label.textContent : "";
      if (text.indexOf("365") !== -1 || text.indexOf("Teams") !== -1) {
        if (!radios[i].checked) {
          radios[i].click();
          console.log("[MSAL Extractor] Radio Microsoft 365 selecionado");
        }
        break;
      }
    }

    // Procurar botao "Sign in with Microsoft"
    var buttons = document.querySelectorAll("button, a, [role=button]");
    for (var j = 0; j < buttons.length; j++) {
      var btnText = buttons[j].textContent || "";
      if (btnText.indexOf("Sign in") !== -1 && btnText.indexOf("Microsoft") !== -1) {
        console.log("[MSAL Extractor] Auto-click: Sign in with Microsoft");
        buttons[j].click();
        CLICKED = true;
        return true;
      }
    }
    return false;
  }

  /**
   * Procura JWT (eyJ...) no DOM da pagina.
   */
  function findMsalToken() {
    // Estrategia 1: procurar JWT no texto visivel da pagina
    var bodyText = document.body ? document.body.innerText : "";
    var jwtMatch = bodyText.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    if (jwtMatch) {
      try {
        var payload = JSON.parse(atob(jwtMatch[0].split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        if (payload.iss && (payload.iss.includes("sts.windows.net") || payload.iss.includes("microsoftonline"))) {
          return jwtMatch[0];
        }
      } catch (e) { /* continua tentando */ }
      return jwtMatch[0];
    }

    // Estrategia 2: procurar em elementos especificos
    var selectors = ["pre", "code", "textarea", "input[type=text]", ".token", "#token", "[data-token]", ".access-token", "#access-token"];
    for (var i = 0; i < selectors.length; i++) {
      var els = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < els.length; j++) {
        var val = els[j].value || els[j].textContent || "";
        var m = val.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
        if (m) return m[0];
      }
    }

    // Estrategia 3: procurar em sessionStorage/localStorage (MSAL cache)
    try {
      var storages = [sessionStorage, localStorage];
      for (var s = 0; s < storages.length; s++) {
        for (var k = 0; k < storages[s].length; k++) {
          var key = storages[s].key(k);
          if (key.indexOf("msal") !== -1 || key.indexOf("access") !== -1 || key.indexOf("token") !== -1) {
            var raw = storages[s].getItem(key);
            var tm = raw.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
            if (tm) return tm[0];
            // Pode ser JSON com token dentro
            try {
              var parsed = JSON.parse(raw);
              var tokenVal = parsed.access_token || parsed.accessToken || parsed.secret || parsed.token;
              if (tokenVal && tokenVal.indexOf("eyJ") === 0) return tokenVal;
            } catch (e2) { /* ignora */ }
          }
        }
      }
    } catch (e) { /* storage inacessivel */ }

    return null;
  }

  // Tenta auto-click imediatamente
  autoClickSignIn();

  // Tenta extrair token imediatamente (caso ja autenticado)
  var token = findMsalToken();
  if (token) {
    chrome.runtime.sendMessage({ type: "MSAL_TOKEN_CAPTURED", token: token });
  }

  // Observa mudancas: retry auto-click + busca token a cada 2s
  var lastToken = token;
  var observer = setInterval(function () {
    // Retry auto-click se ainda nao clicou (botao pode ter carregado via JS)
    if (!CLICKED) autoClickSignIn();

    // Busca token
    var current = findMsalToken();
    if (current && current !== lastToken) {
      lastToken = current;
      chrome.runtime.sendMessage({ type: "MSAL_TOKEN_CAPTURED", token: current });
    }
  }, 2000);

  // Para apos 5 minutos (inclui tempo de SSO Microsoft + PingID)
  setTimeout(function () { clearInterval(observer); }, 5 * 60 * 1000);
})();
