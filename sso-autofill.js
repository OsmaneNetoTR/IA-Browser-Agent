/**
 * Content script injetado em sso.thomsonreuters.com para auto-fill do login.
 * Copiado do IAutomator BrowserManager.java injectSsoAutoFill() (linhas 720-789)
 *
 * Recebe credenciais via chrome.storage.local e preenche:
 *   - pf.username (ou #username)
 *   - pf.pass (ou input[type=password])
 *   - Clica em "Sign On" (a.ping-button ou botao com texto "Sign On")
 *
 * PingID: usuario faz manualmente.
 */
(function () {
  // So faz auto-fill na pagina SSO (nao no PingID)
  // PingID roda em authenticator.pingone.com - o manifest injeta este script la tambem,
  // mas o formulario nao tera pf.username, entao tryFill() simplesmente nao faz nada.
  chrome.storage.local.get(["username", "password"], (creds) => {
    if (!creds.username || !creds.password) {
      console.log("[IA Browser] Sem credenciais salvas, auto-fill desabilitado.");
      return;
    }

    const user = creds.username;
    const pass = creds.password;

    // Funcao fillField identica ao BrowserManager.java
    function fillField(el, val) {
      if (!el) return false;
      el.focus();
      el.click();
      el.value = "";
      el.value = val;
      el.setAttribute("value", val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      console.log("[IA Browser] Campo " + el.name + " valor=" + el.value.length + " chars");
      return el.value.length > 0;
    }

    function tryFill() {
      var u = document.getElementById("username") || document.querySelector('input[name="pf.username"]');
      var p = document.getElementById("password") || document.querySelector('input[type="password"]');
      console.log("[IA Browser] username:", u ? u.name : "NULL", "password:", p ? p.name : "NULL");

      if (!u || !p) return false;

      fillField(u, user);
      fillField(p, pass);

      if (u.value && p.value) {
        console.log("[IA Browser] OK! Submetendo em 1s...");
        setTimeout(function () {
          var btn = document.querySelector("a.ping-button");
          if (!btn) {
            var els = document.querySelectorAll('a, button, input[type="submit"]');
            for (var i = 0; i < els.length; i++) {
              if ((els[i].textContent || "").indexOf("Sign On") >= 0) {
                btn = els[i];
                break;
              }
            }
          }
          if (btn) {
            console.log("[IA Browser] Click: " + btn.textContent);
            btn.click();
          } else {
            var f = u.closest("form");
            if (f) f.submit();
          }
        }, 1000);
        return true;
      }
      return false;
    }

    // Tenta preencher, com retry (mesmo padrao do IAutomator)
    if (!tryFill()) {
      var n = 0;
      var iv = setInterval(function () {
        n++;
        if (tryFill() || n > 10) clearInterval(iv);
      }, 1500);
    }
  });
})();
