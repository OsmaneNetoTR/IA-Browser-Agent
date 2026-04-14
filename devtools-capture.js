// Content script para captura de DevTools (Console + Errors)
// Injeta um script na pagina que intercepta console.* e erros JS
(function () {
  // Evita injecao dupla
  if (window.__iaBrowserDevTools) {
    return window.__iaBrowserDevTools.getLogs();
  }

  window.__iaBrowserDevTools = {
    logs: [],
    maxLogs: 200,

    addLog: function (type, args) {
      if (this.logs.length >= this.maxLogs) this.logs.shift();
      this.logs.push({
        type: type,
        time: new Date().toISOString().substring(11, 19),
        message: Array.from(args).map(function (a) {
          try {
            if (typeof a === "string") return a;
            if (a instanceof Error) return a.stack || a.message;
            return JSON.stringify(a, null, 0);
          } catch (e) {
            return String(a);
          }
        }).join(" ")
      });
    },

    getLogs: function () {
      return this.logs.slice();
    }
  };

  // Override console methods
  var dt = window.__iaBrowserDevTools;
  var origLog = console.log;
  var origError = console.error;
  var origWarn = console.warn;
  var origInfo = console.info;

  console.log = function () {
    dt.addLog("LOG", arguments);
    origLog.apply(console, arguments);
  };
  console.error = function () {
    dt.addLog("ERROR", arguments);
    origError.apply(console, arguments);
  };
  console.warn = function () {
    dt.addLog("WARN", arguments);
    origWarn.apply(console, arguments);
  };
  console.info = function () {
    dt.addLog("INFO", arguments);
    origInfo.apply(console, arguments);
  };

  // Captura erros nao tratados
  window.addEventListener("error", function (e) {
    dt.addLog("ERROR", [e.message + " at " + e.filename + ":" + e.lineno + ":" + e.colno]);
  });

  window.addEventListener("unhandledrejection", function (e) {
    var reason = e.reason;
    var msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
    dt.addLog("REJECTION", [msg]);
  });

  return dt.getLogs();
})();
