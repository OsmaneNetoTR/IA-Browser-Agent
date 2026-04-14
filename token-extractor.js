/**
 * Content script injetado em aiplatform.thomsonreuters.com
 * Extrai o token Auth0 do localStorage e envia para a extensao.
 *
 * Padroes copiados do IAutomator BrowserManager.java:
 *   AUTH0_KEY_PATTERN = "@@auth0spajs@@"
 *   EXPECTED_AUDIENCE = "49d70a58"
 *   localStorage key: @@auth0spajs@@::<clientId>::<audience>::<scopes>
 *   Valor: JSON com body.access_token
 */
(function () {
  const AUTH0_KEY = "@@auth0spajs@@";
  const AUDIENCE = "49d70a58";

  function extractToken() {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.indexOf(AUTH0_KEY) !== -1 && key.indexOf(AUDIENCE) !== -1) {
        try {
          const data = JSON.parse(localStorage.getItem(key));
          if (data && data.body && data.body.access_token) {
            return data.body.access_token;
          }
        } catch (e) {
          // ignora parse error
        }
      }
    }
    return null;
  }

  const token = extractToken();
  if (token) {
    chrome.runtime.sendMessage({ type: "TOKEN_CAPTURED", token: token });
  }

  // Observa mudancas no localStorage (caso login aconteca apos page load)
  let lastToken = token;
  const observer = setInterval(() => {
    const current = extractToken();
    if (current && current !== lastToken) {
      lastToken = current;
      chrome.runtime.sendMessage({ type: "TOKEN_CAPTURED", token: current });
    }
  }, 2000);

  // Para observer apos 5 minutos (login ja deve ter acontecido)
  setTimeout(() => clearInterval(observer), 5 * 60 * 1000);
})();
