(function (root) {
  "use strict";

  var csInterface = typeof root.CSInterface === "function" ? new root.CSInterface() : null;
  var hostReady = false;
  var EVAL_ERROR = "EvalScript error.";
  var HOST_SIGNATURE = "RHYMX_HOST_OK|1.4.3";

  function cep() {
    return root.__adobe_cep__ || null;
  }

  function evalRaw(script, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!csInterface || !cep()) {
        reject(new Error("Adobe CSInterface is unavailable. Confirm js/vendor/CSInterface.js was copied with the extension."));
        return;
      }
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error("Premiere did not answer the ExtendScript request within " + Math.round((timeoutMs || 8000) / 1000) + " seconds."));
      }, timeoutMs || 8000);
      try {
        csInterface.evalScript(script, function (result) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(String(result == null ? "" : result));
        });
      } catch (error) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  function requireEvalResult(result, stage) {
    if (result === EVAL_ERROR) {
      throw new Error("Premiere rejected ExtendScript during " + stage + ". Restart Premiere after replacing the complete extension folder. If it persists, enable CEP LogLevel 6 and inspect CEP11-PPRO.log.");
    }
    return result;
  }

  function extensionFilePath(relativePath) {
    var extensionPath = getSystemPath("extension");
    return extensionPath.replace(/[\\/]$/, "") + "/" + String(relativePath || "").replace(/^[\\/]/, "");
  }

  async function ensureBootstrap() {
    var result = requireEvalResult(
      await evalRaw('(typeof $._rhymxBootstrap !== "undefined" && typeof $._rhymxBootstrap.ping === "function") ? $._rhymxBootstrap.ping() : "RHYMX_NO_BOOTSTRAP"'),
      "bootstrap probe"
    );
    if (result === "RHYMX_BOOTSTRAP_OK") return true;

    var bootstrapPath = extensionFilePath("jsx/bootstrap.jsx");
    var encoded = encodeURIComponent(bootstrapPath).replace(/'/g, "%27");
    result = requireEvalResult(
      await evalRaw('(function(){try{$.evalFile(new File(decodeURIComponent("' + encoded + '")));return (typeof $._rhymxBootstrap !== "undefined") ? $._rhymxBootstrap.ping() : "RHYMX_BOOTSTRAP_NOT_REGISTERED";}catch(e){return "RHYMX_BOOTSTRAP_LOAD_ERROR|" + e.toString() + "|line=" + (e.line || 0);}})()'),
      "bootstrap recovery"
    );
    if (result !== "RHYMX_BOOTSTRAP_OK") throw new Error(result);
    return true;
  }

  async function ensureHost(force) {
    if (hostReady && !force) return true;

    var transport = requireEvalResult(await evalRaw('"RHYMX_EVAL_TRANSPORT_OK"'), "basic transport probe");
    if (transport !== "RHYMX_EVAL_TRANSPORT_OK") throw new Error("Unexpected Premiere transport response: " + transport);

    await ensureBootstrap();
    var contextProbe = requireEvalResult(await evalRaw('$._rhymxBootstrap.transport()'), "Premiere project probe");
    if (contextProbe.indexOf("RHYMX_TRANSPORT_OK|") !== 0) throw new Error(contextProbe);

    var current = requireEvalResult(
      await evalRaw('(typeof $._rhymx !== "undefined" && typeof $._rhymx.ping === "function") ? $._rhymx.ping() : "RHYMX_NO_HOST"'),
      "host probe"
    );
    if (current !== HOST_SIGNATURE) {
      var encodedHostPath = encodeURIComponent(extensionFilePath("jsx/host.jsx")).replace(/'/g, "%27");
      current = requireEvalResult(await evalRaw('$._rhymxBootstrap.loadHost("' + encodedHostPath + '")', 15000), "host module load");
    }
    if (current !== HOST_SIGNATURE) throw new Error(current);
    hostReady = true;
    return true;
  }

  async function callHost(method, payload) {
    await ensureHost(false);
    var encoded = encodeURIComponent(JSON.stringify(payload || {})).replace(/'/g, "%27");
    var script = '$._rhymx.dispatch("' + String(method).replace(/"/g, "") + '","' + encoded + '")';
    var raw = await evalRaw(script, 30000);
    if (raw === EVAL_ERROR) {
      hostReady = false;
      await ensureHost(true);
      raw = await evalRaw(script, 30000);
    }
    raw = requireEvalResult(raw, method);
    try {
      var result = JSON.parse(raw);
      if (!result.ok) throw new Error(result.error || "Premiere host operation failed.");
      return result.data;
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error("Premiere returned an invalid response for " + method + ": " + raw.slice(0, 300));
      throw error;
    }
  }

  async function diagnostics() {
    var output = {
      hasCep: Boolean(cep()),
      hasCSInterface: Boolean(csInterface),
      extensionPath: "",
      hostEnvironment: null,
      transport: "",
      bootstrap: "",
      host: ""
    };
    try { output.extensionPath = getSystemPath("extension"); } catch (error) { output.extensionPath = error.message; }
    try { output.hostEnvironment = csInterface ? csInterface.getHostEnvironment() : null; } catch (error) { output.hostEnvironment = { error: error.message }; }
    try { output.transport = await evalRaw('"RHYMX_DIAGNOSTIC_TRANSPORT_OK"'); } catch (error) { output.transport = error.message; }
    try { await ensureBootstrap(); output.bootstrap = await evalRaw('$._rhymxBootstrap.transport()'); } catch (error) { output.bootstrap = error.message; }
    try { await ensureHost(true); output.host = await evalRaw('$._rhymx.ping()'); } catch (error) { output.host = error.message; }
    return output;
  }

  function getSystemPath(name) {
    if (!csInterface) return "";
    var values = {
      extension: root.SystemPath ? root.SystemPath.EXTENSION : "extension",
      userData: root.SystemPath ? root.SystemPath.USER_DATA : "userData",
      myDocuments: root.SystemPath ? root.SystemPath.MY_DOCUMENTS : "myDocuments"
    };
    return csInterface.getSystemPath(values[name] || name);
  }

  function normalizeDialogResult(result) {
    if (!result) return [];
    if (Array.isArray(result.data)) return result.data;
    if (typeof result.data === "string" && result.data) return [result.data];
    return [];
  }

  function showOpenDialog(options) {
    options = options || {};
    return new Promise(function (resolve, reject) {
      var cepFs = root.cep && root.cep.fs;
      if (!cepFs || typeof cepFs.showOpenDialogEx !== "function") {
        reject(new Error("The CEP file picker is unavailable."));
        return;
      }
      try {
        resolve(normalizeDialogResult(cepFs.showOpenDialogEx(
          Boolean(options.multiple),
          Boolean(options.directory),
          options.title || "Choose a file",
          options.initialPath || "",
          options.extensions || []
        )));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  function openUrl(url) {
    if (root.cep && root.cep.util && typeof root.cep.util.openURLInDefaultBrowser === "function") {
      root.cep.util.openURLInDefaultBrowser(String(url || ""));
    }
  }

  root.RhymxBridge = {
    callHost: callHost,
    ensureHost: ensureHost,
    diagnostics: diagnostics,
    getSystemPath: getSystemPath,
    showOpenDialog: showOpenDialog,
    openUrl: openUrl
  };
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
