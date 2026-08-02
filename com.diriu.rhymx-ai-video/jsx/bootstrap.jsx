/* Rhymx AI Video - minimal Premiere Pro CEP bootstrap. ES3 only. */
$._rhymxBootstrap = {
  ping: function () {
    return "RHYMX_BOOTSTRAP_OK";
  },

  transport: function () {
    var projectName = "";
    var sequenceName = "";
    try {
      if (app && app.project) {
        projectName = app.project.name || "";
        sequenceName = app.project.activeSequence ? app.project.activeSequence.name : "";
      }
      return "RHYMX_TRANSPORT_OK|" + projectName + "|" + sequenceName;
    } catch (error) {
      return "RHYMX_TRANSPORT_ERROR|" + error.toString();
    }
  },

  loadHost: function (encodedPath) {
    try {
      var hostPath = decodeURIComponent(String(encodedPath || ""));
      var hostFile = new File(hostPath);
      if (!hostFile.exists) return "RHYMX_HOST_MISSING|" + hostPath;
      $.evalFile(hostFile);
      if (typeof $._rhymx === "undefined" || typeof $._rhymx.ping !== "function") {
        return "RHYMX_HOST_NOT_REGISTERED|" + hostPath;
      }
      return $._rhymx.ping();
    } catch (error) {
      var message = error && error.toString ? error.toString() : String(error);
      if (error && error.line) message += "|line=" + error.line;
      return "RHYMX_HOST_LOAD_ERROR|" + message;
    }
  }
};
