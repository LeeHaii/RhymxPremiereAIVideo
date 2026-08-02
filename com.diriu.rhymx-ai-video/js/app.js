(function (root) {
  "use strict";

  var Core = root.RhymxCore;
  var Bridge = root.RhymxBridge;
  var Services = root.RhymxServices;
  var state = {
    settings: {
      groqKey: "",
      pexelsKey: "",
      youtubeKey: "",
      audioPresetPath: "",
      textMogrtPath: "",
      videoTrack: 1,
      textTrack: 2,
      voiceoverTrack: 1,
      transcriptionModel: "whisper-large-v3-turbo",
      languageHint: ""
    },
    context: null,
    sourcePath: "",
    sourceLabel: "",
    scenes: [],
    selectedSceneId: "",
    mediaProvider: "Pexels Videos",
    mediaResults: [],
    youtubePlayers: {},
    busy: false,
    saveTimer: null,
    contextTimer: null,
    connectionError: ""
  };

  function $(selector, parent) { return (parent || document).querySelector(selector); }
  function $all(selector, parent) { return Array.prototype.slice.call((parent || document).querySelectorAll(selector)); }
  function basename(filePath) { return String(filePath || "").split(/[\\/]/).pop() || filePath; }
  function extensionLabel(filePath) { var match = String(filePath || "").match(/\.([^.\\/]+)$/); return match ? match[1].slice(0, 4).toUpperCase() : "FILE"; }

  function toast(message, type, timeout) {
    var element = document.createElement("div");
    element.className = "toast " + (type || "");
    element.textContent = String(message || "");
    $("#toast-stack").appendChild(element);
    setTimeout(function () {
      element.style.opacity = "0";
      element.style.transform = "translateY(6px)";
      setTimeout(function () { if (element.parentNode) element.parentNode.removeChild(element); }, 220);
    }, timeout || (type === "error" ? 7000 : 3800));
  }

  function errorMessage(error) { return error && error.message ? error.message : String(error || "Unknown error"); }

  async function guarded(label, operation) {
    if (state.busy) { toast("Another Rhymx operation is still running.", "error"); return null; }
    state.busy = true;
    document.body.classList.add("busy");
    try { return await operation(); }
    catch (error) { console.error(label, error); toast(errorMessage(error), "error"); return null; }
    finally { state.busy = false; document.body.classList.remove("busy"); }
  }

  function requireConnected() {
    if (!state.context) {
      if (state.connectionError) throw new Error("Rhymx is not connected to Premiere Pro: " + state.connectionError);
      throw new Error("Rhymx is still connecting to Premiere Pro. Use the refresh button and try again.");
    }
  }

  function requireProject() {
    requireConnected();
    if (!state.context.projectOpen) throw new Error("Open a Premiere Pro project first.");
  }

  function requireActiveSequence() {
    requireProject();
    if (!state.context.activeSequenceId) throw new Error("Open or activate a Premiere sequence first.");
  }

  function requireSavedProject() {
    requireProject();
    if (!state.context.projectPath || !/\.prproj$/i.test(state.context.projectPath)) {
      throw new Error("Save the current Premiere project before downloading media. Rhymx stores downloads beside the .prproj file.");
    }
  }

  function setView(name) {
    $all(".nav-item").forEach(function (button) { button.classList.toggle("active", button.getAttribute("data-view") === name); });
    $all(".view").forEach(function (view) { view.classList.toggle("active", view.id === "view-" + name); });
  }

  function updateProjectPill() {
    var pill = $("#project-pill");
    var label = $("#project-context");
    if (state.context && state.context.projectOpen) {
      pill.classList.add("connected");
      label.textContent = state.context.projectName + (state.context.activeSequenceName ? "  /  " + state.context.activeSequenceName : "  /  No active sequence") + (state.context.projectPath ? "" : "  /  Save project to enable downloads");
    } else {
      pill.classList.remove("connected");
      label.textContent = "Open a Premiere project";
    }
  }

  function clearConnectionFailure() {
    state.connectionError = "";
    $("#connection-banner").classList.add("hidden");
  }

  function showConnectionFailure(error) {
    var message = errorMessage(error);
    state.context = null;
    state.connectionError = message;
    $("#project-pill").classList.remove("connected");
    $("#project-context").textContent = "Premiere bridge error";
    $("#connection-message").textContent = message;
    $("#connection-banner").classList.remove("hidden");
  }

  async function refreshContext(loadSavedWorkspace) {
    var previous = state.context;
    var next = await Bridge.callHost("getContext", {});
    var changed = !previous || previous.projectPath !== next.projectPath || previous.activeSequenceId !== next.activeSequenceId;
    var retainAfterFirstSave = Boolean(previous && !previous.projectPath && next.projectPath && previous.activeSequenceId === next.activeSequenceId && state.scenes.length);
    state.context = next;
    if (changed) state.selectedSceneId = "";
    clearConnectionFailure();
    updateProjectPill();
    if ((loadSavedWorkspace !== false || changed) && state.context.activeSequenceId && Services && !Services.unavailable && typeof Services.loadWorkspace === "function") {
      var saved = await Services.loadWorkspace(state.context.projectPath, state.context.activeSequenceId);
      if (saved) {
        state.scenes = Core.fillSceneGaps(saved.scenes || []);
        state.sourcePath = saved.sourcePath || "";
        state.sourceLabel = saved.sourceLabel || "";
      } else if (!retainAfterFirstSave) {
        state.scenes = [];
        state.sourcePath = "";
        state.sourceLabel = "";
      }
      renderSource();
      renderScenes();
      renderMediaReplaceBar();
      if (retainAfterFirstSave) await saveWorkspace();
    } else if (changed && !state.context.activeSequenceId) {
      state.scenes = [];
      state.sourcePath = "";
      state.sourceLabel = "";
      renderSource();
      renderScenes();
      renderMediaReplaceBar();
    }
    return state.context;
  }

  function renderSource() {
    var chip = $("#source-file-chip");
    var voiceoverButton = $("#place-voiceover");
    if (!state.sourcePath) {
      chip.classList.add("empty");
      chip.innerHTML = '<span class="file-type">WAV</span><div><strong>No source selected</strong><small>Choose a source above</small></div>';
      voiceoverButton.disabled = true;
      return;
    }
    voiceoverButton.disabled = false;
    voiceoverButton.textContent = "Place voiceover on A" + Math.max(1, Number(state.settings.voiceoverTrack) || 1);
    chip.classList.remove("empty");
    chip.innerHTML = '<span class="file-type">' + Core.escapeHtml(extensionLabel(state.sourcePath)) + '</span><div><strong title="' + Core.escapeHtml(state.sourcePath) + '">' + Core.escapeHtml(state.sourceLabel || basename(state.sourcePath)) + '</strong><small title="' + Core.escapeHtml(state.sourcePath) + '">' + Core.escapeHtml(state.sourcePath) + '</small></div>';
  }

  function setSource(filePath, label) {
    state.sourcePath = String(filePath || "");
    state.sourceLabel = label || basename(state.sourcePath);
    renderSource();
    scheduleWorkspaceSave();
  }

  function isTranscriptionMedia(filePath) {
    return /\.(wav|mp3|m4a|aac|flac|ogg|opus|wma|aiff?|mp4|mov|mkv|avi|mxf|webm)$/i.test(String(filePath || ""));
  }

  function droppedFilePath(file) {
    if (!file) return "";
    var filePath = file.path || "";
    if (!filePath && file.name && /^[A-Za-z]:[\\/]/.test(file.name)) filePath = file.name;
    return String(filePath || "");
  }

  function sceneVisual(scene) {
    if (!scene.media) return '<div class="visual-card"><div class="visual-empty">No visual matched</div></div>';
    return '<div class="visual-card">' +
      '<img src="' + Core.escapeHtml(scene.media.thumbnailUrl || "") + '" alt="" />' +
      '<div class="visual-meta"><strong title="' + Core.escapeHtml(scene.media.title) + '">' + Core.escapeHtml(scene.media.title) + '</strong>' +
      '<span>' + Core.escapeHtml(scene.media.localPath ? "Downloaded · " + basename(scene.media.localPath) : "Ready to download · " + (scene.media.provider || "media")) + '</span></div>' +
      '</div>';
  }

  function updateMatchButtonLabel() {
    var button = $("#auto-match");
    if (!button || button.disabled) return;
    var unmatched = state.scenes.filter(function (scene) { return !scene.media; }).length;
    button.textContent = unmatched && unmatched < state.scenes.length ? "Match remaining (" + unmatched + ")" : "Match Pexels";
  }

  function renderScenes() {
    var container = $("#scene-list");
    var summary = $("#scene-summary");
    if (!state.scenes.length) {
      summary.textContent = "No transcript loaded";
      container.className = "scene-list empty-state";
      container.innerHTML = '<div class="empty-illustration">✦</div><h3>Your AI scene plan appears here</h3><p>Transcribe a voiceover to create timed text and stock-footage scenes.</p>';
      updateMatchButtonLabel();
      return;
    }
    var duration = state.scenes.reduce(function (maximum, scene) { return Math.max(maximum, scene.endTimeSec); }, 0);
    var matched = state.scenes.filter(function (scene) { return scene.media; }).length;
    summary.textContent = state.scenes.length + " scenes · " + Core.formatTime(duration) + " · " + matched + " visuals matched";
    container.className = "scene-list";
    container.innerHTML = state.scenes.map(function (scene, index) {
      return '<article class="scene-row' + (state.selectedSceneId === scene.id ? " selected" : "") + '" data-scene-id="' + Core.escapeHtml(scene.id) + '">' +
        '<div><div class="scene-number">SCENE ' + String(index + 1).padStart(2, "0") + '</div><div class="time-fields">' +
        '<label>IN<input data-scene-field="start" type="number" min="0" step="0.01" value="' + scene.startTimeSec.toFixed(2) + '" /></label>' +
        '<label>OUT<input data-scene-field="end" type="number" min="0.03" step="0.01" value="' + scene.endTimeSec.toFixed(2) + '" /></label></div></div>' +
        '<div class="scene-text"><textarea data-scene-field="text">' + Core.escapeHtml(scene.transcriptText) + '</textarea>' +
        '<input class="keyword-input" data-scene-field="keywords" value="' + Core.escapeHtml((scene.keywords || []).join(" | ")) + '" placeholder="Pexels phrases separated by |" /></div>' +
        sceneVisual(scene) + '<div class="scene-actions"><button class="delete-scene" data-delete-scene title="Delete scene">×</button>' +
        '<button class="scene-replace" data-select-scene>' + (scene.media ? "Replace" : "Choose") + '</button></div></article>';
    }).join("");
    updateMatchButtonLabel();
  }

  function scheduleWorkspaceSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveWorkspace, 450);
  }

  async function saveWorkspace() {
    if (!state.context || !state.context.activeSequenceId || !Services || Services.unavailable) return;
    await Services.saveWorkspace(state.context.projectPath, state.context.activeSequenceId, {
      sourcePath: state.sourcePath,
      sourceLabel: state.sourceLabel,
      scenes: state.scenes
    });
  }

  function updateSceneFromInput(input) {
    var row = input.closest(".scene-row");
    if (!row) return;
    var scene = state.scenes.find(function (item) { return item.id === row.getAttribute("data-scene-id"); });
    if (!scene) return;
    var field = input.getAttribute("data-scene-field");
    if (field === "start") scene.startTimeSec = Math.max(0, Number(input.value) || 0);
    if (field === "end") scene.endTimeSec = Math.max(scene.startTimeSec + 1 / 30, Number(input.value) || scene.startTimeSec + 1);
    if (field === "text") scene.transcriptText = input.value.trim();
    if (field === "keywords") scene.keywords = input.value.split("|").map(function (value) { return value.trim(); }).filter(Boolean).slice(0, 3);
    scene.durationSec = scene.endTimeSec - scene.startTimeSec;
    scheduleWorkspaceSave();
    var duration = state.scenes.reduce(function (maximum, item) { return Math.max(maximum, item.endTimeSec); }, 0);
    $("#scene-summary").textContent = state.scenes.length + " scenes · " + Core.formatTime(duration) + " · " + state.scenes.filter(function (item) { return item.media; }).length + " visuals matched";
  }

  function transcriptionProgress(progress) {
    var block = $("#transcription-progress");
    block.classList.remove("hidden");
    var completed = Number(progress.completed) || 0;
    var total = Math.max(1, Number(progress.total) || 1);
    var percent = progress.stage === "complete" ? 100 : Math.max(2, Math.min(98, Math.round(completed / total * 100)));
    $("#progress-message").textContent = progress.message || "Working…";
    $("#progress-percent").textContent = percent + "%";
    $("#progress-bar").style.width = percent + "%";
  }

  async function chooseSourceFile() {
    var paths = await Bridge.showOpenDialog({ title: "Choose audio or video to transcribe", extensions: ["Audio and video:*.wav;*.mp3;*.m4a;*.aac;*.flac;*.mp4;*.mov;*.mkv;*.avi"] });
    if (!paths.length) return;
    setSource(paths[0]);
  }

  async function useProjectSelection() {
    requireProject();
    var selected = await Bridge.callHost("getSelectedProjectMedia", {});
    setSource(selected.path, selected.name);
    toast("Using selected Project item: " + selected.name, "success");
  }

  async function exportSequenceAudio() {
    requireActiveSequence();
    if (!state.settings.audioPresetPath) throw new Error("Choose an audio-only .epr preset in Settings first.");
    var format = await Bridge.callHost("getExportExtension", { presetPath: state.settings.audioPresetPath });
    var outputPath = await Services.temporaryExportPath(state.context.activeSequenceName, format.extension);
    toast("Premiere is exporting the active sequence audio. The panel will resume when export finishes.");
    await Bridge.callHost("exportActiveSequence", { presetPath: state.settings.audioPresetPath, outputPath: outputPath });
    setSource(outputPath, state.context.activeSequenceName + " (sequence export)");
    toast("Sequence audio is ready for Groq.", "success");
  }

  async function startTranscription() {
    requireProject();
    if (!state.sourcePath) throw new Error("Choose a transcription source first.");
    var button = $("#start-transcription");
    button.disabled = true;
    button.textContent = "Transcribing…";
    try {
      var result = await Services.transcribeAudio(state.sourcePath, {
        apiKey: state.settings.groqKey,
        model: $("#transcription-model").value,
        language: $("#language-hint").value.trim()
      }, transcriptionProgress);
      state.scenes = Core.fillSceneGaps(result.scenes, result.duration);
      renderScenes();
      await saveWorkspace();
      toast("Created " + state.scenes.length + " timed scenes from Groq Whisper.", "success");
    } finally {
      button.disabled = false;
      button.textContent = "Transcribe with Groq";
      setTimeout(function () { $("#transcription-progress").classList.add("hidden"); }, 1300);
    }
  }

  async function placeVoiceover() {
    requireActiveSequence();
    if (!state.sourcePath) throw new Error("Choose a transcription source first.");
    if (!Services || Services.unavailable || typeof Services.fileExists !== "function") throw new Error("Rhymx file services are unavailable.");
    if (!(await Services.fileExists(state.sourcePath))) throw new Error("The transcription source no longer exists: " + state.sourcePath);
    var track = Math.max(1, Number(state.settings.voiceoverTrack) || 1);
    var result = await Bridge.callHost("placeVoiceover", { path: state.sourcePath, trackIndex: track - 1, startTimeSec: 0 });
    toast("Voiceover placed on " + result.track + ".", "success");
  }

  function requireScenes() {
    requireActiveSequence();
    if (!state.scenes.length) throw new Error("Transcribe or load a scene plan first.");
  }

  async function createMarkers() {
    requireScenes();
    var result = await Bridge.callHost("addSceneMarkers", { scenes: state.scenes });
    toast("Created " + result.created + " sequence markers.", "success");
  }

  async function createCaptions() {
    requireScenes();
    requireSavedProject();
    var srtPath = await Services.writeSrt(state.scenes, state.context.projectPath, state.context.activeSequenceName);
    await Bridge.callHost("createCaptionTrack", { srtPath: srtPath });
    toast("Created a Premiere caption track and imported the SRT to Media/Transcripts.", "success");
  }

  async function createTextElements() {
    requireScenes();
    if (!state.settings.textMogrtPath) throw new Error("Choose a text MOGRT in Settings first.");
    var result = await Bridge.callHost("createTextElements", {
      scenes: state.scenes,
      mogrtPath: state.settings.textMogrtPath,
      trackIndex: Math.max(0, Number(state.settings.textTrack) - 1)
    });
    if (result.warnings && result.warnings.length) toast(result.created + " graphics created. " + result.warnings[0], "error", 8000);
    else toast("Created " + result.created + " timed text graphics.", "success");
  }

  async function autoMatch() {
    requireScenes();
    var button = $("#auto-match");
    button.disabled = true;
    try {
      var result = await Services.autoMatchPexels(state.scenes, state.settings.pexelsKey, function (progress) {
        button.textContent = "Matching " + progress.completed + "/" + progress.total + " · " + progress.matched + " found";
      });
      state.scenes = result.scenes;
      renderScenes();
      await saveWorkspace();
      var stats = result.stats;
      var summary = "Matched " + stats.matched + " of " + stats.total + " scenes with Pexels using " + stats.searches + " new searches.";
      if (stats.stoppedReason) toast(summary + " " + stats.stoppedReason, "error", 12000);
      else if (stats.errors.length) toast(summary + " Some searches failed: " + stats.errors[0], "error", 12000);
      else toast(summary, stats.matched ? "success" : "error");
    } finally {
      button.disabled = false;
      updateMatchButtonLabel();
    }
  }

  async function placeScenes() {
    requireScenes();
    requireSavedProject();
    var matched = state.scenes.filter(function (scene) { return scene.media; });
    if (!matched.length) throw new Error("Match Pexels visuals before placing scene media.");
    var button = $("#place-scenes");
    button.disabled = true;
    var placements = [];
    try {
      for (var index = 0; index < matched.length; index += 1) {
        var scene = matched[index];
        button.textContent = "Download " + (index + 1) + "/" + matched.length;
        var localMediaExists = scene.media.localPath && await Services.fileExists(scene.media.localPath);
        if (!localMediaExists) {
          scene.media.localPath = "";
          scene.media.localPath = await Services.downloadMedia(scene.media, state.context.projectPath);
        }
        placements.push({
          path: scene.media.localPath,
          category: scene.media.provider || "Pexels Videos",
          kind: scene.media.kind || "video",
          startTimeSec: scene.startTimeSec,
          durationSec: scene.durationSec,
          sourceStartSec: 0
        });
        renderScenes();
        await saveWorkspace();
      }
      button.textContent = "Placing in Premiere…";
      var result = await Bridge.callHost("placeSceneMedia", { items: placements, trackIndex: Math.max(0, Number(state.settings.videoTrack) - 1) });
      var message = "Placed " + result.placed + " scenes on V" + state.settings.videoTrack + ".";
      if (result.failures && result.failures.length) toast(message + " " + result.failures[0], "error", 9000);
      else toast(message, "success");
    } finally {
      button.disabled = false;
      button.textContent = "Download & place";
    }
  }

  function setMediaProvider(provider) {
    state.mediaProvider = provider;
    $all("#media-tabs button").forEach(function (button) { button.classList.toggle("active", button.getAttribute("data-provider") === provider); });
    $("#youtube-trim-controls").classList.toggle("hidden", provider !== "Youtube");
    state.mediaResults = [];
    renderMediaResults();
  }

  function selectedScene() {
    return state.scenes.find(function (scene) { return scene.id === state.selectedSceneId; }) || null;
  }

  function renderMediaReplaceBar() {
    var bar = $("#media-replace-bar");
    var scene = selectedScene();
    if (!scene) { bar.classList.add("hidden"); return; }
    var index = state.scenes.indexOf(scene) + 1;
    $("#media-replace-title").textContent = "Choose media for Scene " + index;
    $("#media-replace-text").textContent = scene.transcriptText;
    bar.classList.remove("hidden");
  }

  function startSceneReplacement(sceneId) {
    var scene = state.scenes.find(function (item) { return item.id === sceneId; });
    if (!scene) return;
    state.selectedSceneId = scene.id;
    var suggestedQuery = scene.keywords && scene.keywords[0] || Core.fallbackKeywords(scene.transcriptText)[0] || scene.transcriptText;
    $("#media-search-query").value = suggestedQuery;
    renderScenes();
    renderMediaReplaceBar();
    renderMediaResults();
    setView("media");
    $("#media-search-query").focus();
    toast("Search, preview, then choose Use & place.");
  }

  function cancelSceneReplacement() {
    state.selectedSceneId = "";
    renderMediaReplaceBar();
    renderMediaResults();
    renderScenes();
  }

  function mediaForScene(item, scene, youtubeStart) {
    var output = {
      id: item.id,
      sourceId: item.sourceId || "",
      title: item.title,
      creator: item.creator,
      creatorUrl: item.creatorUrl || item.channelUrl || "",
      providerUrl: item.providerUrl,
      thumbnailUrl: item.thumbnailUrl,
      downloadUrl: item.downloadUrl || "",
      provider: item.provider,
      kind: item.kind,
      sourceDurationSec: Number(item.duration) || scene.durationSec,
      viewCount: item.viewCount,
      subscriberCount: item.subscriberCount,
      subscriberHidden: Boolean(item.subscriberHidden),
      verificationStatus: item.verificationStatus || ""
    };
    if (item.provider === "Youtube") {
      output.startTime = Math.max(0, Number.isFinite(youtubeStart) ? youtubeStart : (Number($("#youtube-start").value) || 0));
      output.duration = Math.max(0.25, scene.durationSec);
    }
    return output;
  }

  async function useMediaForScene(index) {
    requireSavedProject();
    var scene = selectedScene();
    var item = state.mediaResults[Number(index)];
    if (!scene || !item) throw new Error("Choose a scene before selecting replacement media.");
    var previousPath = scene.media && scene.media.id === item.id ? scene.media.localPath : "";
    scene.media = mediaForScene(item, scene, youtubePreviewTime(index));
    if (previousPath) scene.media.localPath = previousPath;
    var sceneNumber = state.scenes.indexOf(scene) + 1;
    renderScenes();
    await saveWorkspace();
    var localMediaExists = scene.media.localPath && await Services.fileExists(scene.media.localPath);
    if (!localMediaExists) {
      toast("Downloading replacement for Scene " + sceneNumber + "…");
      scene.media.localPath = await Services.downloadMedia(scene.media, state.context.projectPath);
    }
    var placement = await Bridge.callHost("placeSceneMedia", {
      trackIndex: Math.max(0, Number(state.settings.videoTrack) - 1),
      items: [{
        path: scene.media.localPath,
        category: scene.media.provider || "Local",
        kind: scene.media.kind || "video",
        startTimeSec: scene.startTimeSec,
        durationSec: scene.durationSec,
        sourceStartSec: 0
      }]
    });
    if (!placement.placed) throw new Error(placement.failures && placement.failures[0] || "Premiere did not place the replacement clip.");
    await saveWorkspace();
    state.selectedSceneId = "";
    renderMediaReplaceBar();
    renderMediaResults();
    renderScenes();
    setView("transcript");
    toast("Scene " + sceneNumber + " replaced on " + placement.track + " with " + item.title + ".", "success");
  }

  function compactCount(value) {
    var count = Number(value);
    if (!Number.isFinite(count)) return "";
    if (count >= 1000000000) return (count / 1000000000).toFixed(count >= 10000000000 ? 0 : 1).replace(/\.0$/, "") + "B";
    if (count >= 1000000) return (count / 1000000).toFixed(count >= 10000000 ? 0 : 1).replace(/\.0$/, "") + "M";
    if (count >= 1000) return (count / 1000).toFixed(count >= 10000 ? 0 : 1).replace(/\.0$/, "") + "K";
    return String(Math.round(count));
  }

  function youtubeStartValue() {
    return Math.max(0, Number($("#youtube-start").value) || 0);
  }

  function youtubePreviewTime(index) {
    var player = state.youtubePlayers[String(index)];
    if (player) {
      try {
        var currentTime = Number(player.currentTime);
        if (!Number.isFinite(currentTime) && typeof player.getCurrentTime === "function") currentTime = Number(player.getCurrentTime());
        if (Number.isFinite(currentTime)) return Math.max(0, currentTime);
      } catch (error) { console.warn("Could not read YouTube preview time", error); }
    }
    return youtubeStartValue();
  }

  function destroyYoutubePlayers() {
    Object.keys(state.youtubePlayers).forEach(function (key) {
      var player = state.youtubePlayers[key];
      if (!player) return;
      try {
        if (typeof player.pause === "function") player.pause();
        if (typeof player.destroy === "function") player.destroy();
      } catch (error) { console.warn("Could not close YouTube preview", error); }
    });
    state.youtubePlayers = {};
  }

  async function previewYoutubeResult(index, trigger) {
    var item = state.mediaResults[Number(index)];
    var videoId = item && (item.sourceId || item.id);
    if (!item || item.provider !== "Youtube" || !videoId) throw new Error("This YouTube result has no playable video ID.");
    var previousPlayer = state.youtubePlayers[String(index)];
    if (previousPlayer) {
      try {
        if (typeof previousPlayer.pause === "function") previousPlayer.pause();
        if (typeof previousPlayer.destroy === "function") previousPlayer.destroy();
      } catch (error) { console.warn("Could not restart YouTube preview", error); }
      delete state.youtubePlayers[String(index)];
    }
    var card = trigger.closest(".media-card");
    var thumb = card && $(".media-thumb", card);
    if (!thumb) return;
    thumb.innerHTML = '<div class="youtube-preview-loading">Resolving YouTube preview…</div>';
    var source = await Services.getYouTubePreviewUrl(item.providerUrl);
    if (state.mediaResults[Number(index)] !== item || !card.parentNode) return;
    thumb.innerHTML = '<video src="' + Core.escapeHtml(source) + '" controls autoplay preload="metadata" title="' + Core.escapeHtml(item.title) + '"></video>';
    var video = $("video", thumb);
    if (!video) throw new Error("Rhymx could not create the YouTube preview player.");
    var previewStart = youtubeStartValue();
    var seekPreview = function () {
      try { video.currentTime = previewStart; } catch (error) { console.warn("Could not seek YouTube preview", error); }
    };
    video.addEventListener("loadedmetadata", seekPreview);
    seekPreview();
    state.youtubePlayers[String(index)] = video;
  }

  function youtubeStats(item) {
    if (item.provider !== "Youtube") return "";
    var details = [];
    if (item.viewCount != null) details.push(compactCount(item.viewCount) + " views");
    if (item.subscriberHidden) details.push("subscribers hidden");
    else if (item.subscriberCount != null) details.push(compactCount(item.subscriberCount) + " subscribers");
    details.push("verification unavailable via API");
    return '<div class="media-stats" title="YouTube Data API does not expose channel verification status">' + details.map(function (detail) { return "<span>" + Core.escapeHtml(detail) + "</span>"; }).join("") + '</div>';
  }

  function fallbackStats(item) {
    if (!item.fallbackProvider) return "";
    return '<div class="media-stats fallback-stats"><span>DuckDuckGo blocked the request · showing ' + Core.escapeHtml(item.fallbackProvider) + '</span></div>';
  }

  function mediaCard(item, index) {
    var duration = item.duration ? '<span class="duration-badge">' + Core.escapeHtml(Math.round(item.duration) + "s") + '</span>' : "";
    var label = item.provider === "Youtube" ? "Download @ preview time" : "Download & import";
    var preview = item.provider === "Youtube" ?
      '<button type="button" class="youtube-preview" data-preview-youtube="' + index + '" title="Play this result inside Rhymx"><img src="' + Core.escapeHtml(item.thumbnailUrl || "") + '" alt="" /><span>▶ Preview</span></button>' : item.provider === "Pexels Videos" && item.downloadUrl ?
      '<video src="' + Core.escapeHtml(item.downloadUrl) + '" poster="' + Core.escapeHtml(item.thumbnailUrl || "") + '" controls muted preload="none"></video>' :
      '<img src="' + Core.escapeHtml(item.thumbnailUrl || "") + '" alt="" />';
    return '<article class="media-card' + (state.selectedSceneId ? " selectable" : "") + '"' + (state.selectedSceneId ? ' data-use-media-card="' + index + '" title="Click the card or Use & place to replace the selected scene"' : "") + '><div class="media-thumb">' + preview + duration + '</div>' +
      '<div class="media-card-body"><h3 title="' + Core.escapeHtml(item.title) + '">' + Core.escapeHtml(item.title) + '</h3><p>' + Core.escapeHtml(item.creator || item.provider) + '</p>' + youtubeStats(item) + fallbackStats(item) +
      '<div class="media-actions' + (state.selectedSceneId ? " replacing" : "") + '"><button class="button secondary" data-open-media="' + index + '">Source</button><button class="button accent" data-download-media="' + index + '">' + label + '</button>' +
      (state.selectedSceneId ? '<button class="button primary" data-use-media="' + index + '">Use &amp; place</button>' : "") + '</div></div></article>';
  }

  function renderMediaResults() {
    var container = $("#media-results");
    destroyYoutubePlayers();
    if (!state.mediaResults.length) {
      container.className = "media-grid empty-state";
      container.innerHTML = '<div class="empty-illustration">▦</div><h3>Search ' + Core.escapeHtml(state.mediaProvider) + '</h3><p>Downloads are saved beside the active .prproj under Media/' + Core.escapeHtml(state.mediaProvider) + ' and imported into the matching Premiere bin.</p>';
      return;
    }
    container.className = "media-grid";
    container.innerHTML = state.mediaResults.map(mediaCard).join("");
  }

  async function searchMedia() {
    var query = $("#media-search-query").value.trim();
    if (!query) throw new Error("Enter a media search phrase.");
    var button = $("#media-search");
    button.disabled = true;
    button.textContent = "Searching…";
    try {
      state.mediaResults = await Services.searchMedia(state.mediaProvider, query, state.settings);
      renderMediaResults();
      if (!state.mediaResults.length) toast("No media results found. Try a broader phrase.");
    } finally {
      button.disabled = false;
      button.textContent = "Search";
    }
  }

  async function downloadMediaResult(index, button, youtubeStart) {
    requireSavedProject();
    var item = Object.assign({}, state.mediaResults[index]);
    if (!item) return;
    if (item.provider === "Youtube") {
      item.startTime = Math.max(0, Number.isFinite(youtubeStart) ? youtubeStart : youtubeStartValue());
      item.duration = Math.max(0.25, Number($("#youtube-duration").value) || 5);
    }
    button.disabled = true;
    var original = button.textContent;
    try {
      var localPath = await Services.downloadMedia(item, state.context.projectPath, function (progress) { button.textContent = "Downloading " + progress + "%"; });
      button.textContent = "Importing…";
      var result = await Bridge.callHost("importMedia", { paths: [localPath], category: item.provider });
      if (!result.imported.length) throw new Error(result.failed.length ? result.failed[0].error : "Premiere import failed.");
      button.textContent = "Imported";
      toast(basename(localPath) + " added to " + result.bin + ".", "success");
    } finally {
      if (button.textContent !== "Imported") { button.disabled = false; button.textContent = original; }
    }
  }

  async function importLocal() {
    requireProject();
    var paths = await Bridge.showOpenDialog({ multiple: true, title: "Import local media", extensions: ["Media:*.mp4;*.mov;*.mkv;*.avi;*.mxf;*.jpg;*.jpeg;*.png;*.webp;*.wav;*.mp3;*.m4a;*.aac"] });
    if (!paths.length) return;
    var category = $("#local-category").value;
    var result = await Bridge.callHost("importMedia", { paths: paths, category: category });
    if (result.failed.length) toast("Imported " + result.imported.length + "; " + result.failed.length + " failed. " + result.failed[0].error, "error", 8000);
    else toast("Imported " + result.imported.length + " files to " + result.bin + ".", "success");
  }

  function openSettings() {
    $("#setting-groq").value = state.settings.groqKey || "";
    $("#setting-pexels").value = state.settings.pexelsKey || "";
    $("#setting-youtube").value = state.settings.youtubeKey || "";
    $("#setting-audio-preset").value = state.settings.audioPresetPath || "";
    $("#setting-mogrt").value = state.settings.textMogrtPath || "";
    $("#setting-video-track").value = state.settings.videoTrack || 1;
    $("#setting-text-track").value = state.settings.textTrack || 2;
    $("#setting-voiceover-track").value = state.settings.voiceoverTrack || 1;
    $("#settings-modal").classList.remove("hidden");
  }

  function closeSettings() { $("#settings-modal").classList.add("hidden"); }

  async function saveSettings() {
    state.settings = await Services.saveSettings({
      groqKey: $("#setting-groq").value.trim(),
      pexelsKey: $("#setting-pexels").value.trim(),
      youtubeKey: $("#setting-youtube").value.trim(),
      audioPresetPath: $("#setting-audio-preset").value,
      textMogrtPath: $("#setting-mogrt").value,
      videoTrack: Math.max(1, Number($("#setting-video-track").value) || 1),
      textTrack: Math.max(1, Number($("#setting-text-track").value) || 2),
      voiceoverTrack: Math.max(1, Number($("#setting-voiceover-track").value) || 1),
      transcriptionModel: $("#transcription-model").value,
      languageHint: $("#language-hint").value.trim()
    });
    renderSource();
    closeSettings();
    toast("Rhymx settings saved.", "success");
  }

  async function settingsPicker(kind) {
    var options;
    if (kind === "audio-preset") options = { title: "Choose an audio-only Adobe export preset", extensions: ["Adobe export preset:*.epr"] };
    else options = { title: "Choose a text MOGRT", extensions: ["Motion Graphics Template:*.mogrt"] };
    var paths = await Bridge.showOpenDialog(options);
    if (!paths.length) return;
    if (kind === "audio-preset") $("#setting-audio-preset").value = paths[0];
    if (kind === "mogrt") $("#setting-mogrt").value = paths[0];
  }

  async function retryConnection() {
    try {
      await Bridge.ensureHost(true);
      await refreshContext(true);
      toast("Rhymx connected to Premiere Pro.", "success");
    } catch (error) {
      showConnectionFailure(error);
      throw error;
    }
  }

  async function copyConnectionDetails() {
    var details = await Bridge.diagnostics();
    details.panelVersion = "1.4.3";
    details.lastError = state.connectionError;
    var detailText = JSON.stringify(details, null, 2);
    console.log("Rhymx connection diagnostics", detailText);
    var area = document.createElement("textarea");
    area.value = detailText;
    area.setAttribute("readonly", "readonly");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var copied = false;
    try { copied = document.execCommand("copy"); } catch (_) {}
    document.body.removeChild(area);
    if (!copied) throw new Error("Could not copy automatically. Connection details were written to the developer console.");
    toast("Connection diagnostics copied to the clipboard.", "success");
  }

  function bindAudioDrop() {
    var dropZone = $("#audio-drop-zone");
    ["dragenter", "dragover"].forEach(function (eventName) {
      dropZone.addEventListener(eventName, function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        dropZone.classList.add("dragging");
      });
    });
    ["dragleave", "dragend"].forEach(function (eventName) {
      dropZone.addEventListener(eventName, function (event) {
        event.preventDefault();
        event.stopPropagation();
        dropZone.classList.remove("dragging");
      });
    });
    dropZone.addEventListener("drop", function (event) {
      event.preventDefault();
      event.stopPropagation();
      dropZone.classList.remove("dragging");
      var files = event.dataTransfer && event.dataTransfer.files;
      var file = files && files.length ? files[0] : null;
      var filePath = droppedFilePath(file);
      if (!filePath) { toast("CEP could not resolve that dropped file. Use Choose file instead.", "error"); return; }
      if (!isTranscriptionMedia(filePath)) { toast("Drop a supported audio or video file.", "error"); return; }
      setSource(filePath, file && file.name ? file.name : basename(filePath));
      toast("Transcription source selected: " + basename(filePath), "success");
    });
    dropZone.addEventListener("click", function () { guarded("Choose source", chooseSourceFile); });
    dropZone.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        guarded("Choose source", chooseSourceFile);
      }
    });
    document.addEventListener("dragover", function (event) { event.preventDefault(); });
    document.addEventListener("drop", function (event) { event.preventDefault(); });
  }

  function bindEvents() {
    $all(".nav-item").forEach(function (button) { button.addEventListener("click", function () { setView(button.getAttribute("data-view")); }); });
    $("#refresh-context").addEventListener("click", function () { guarded("Refresh Premiere", function () { return refreshContext(true); }); });
    $("#retry-connection").addEventListener("click", function () { guarded("Retry Premiere connection", retryConnection); });
    $("#connection-details").addEventListener("click", function () { guarded("Connection details", copyConnectionDetails); });
    $("#choose-source-file").addEventListener("click", function () { guarded("Choose source", chooseSourceFile); });
    $("#use-project-selection").addEventListener("click", function () { guarded("Use Project selection", useProjectSelection); });
    $("#export-sequence-audio").addEventListener("click", function () { guarded("Export sequence audio", exportSequenceAudio); });
    $("#start-transcription").addEventListener("click", function () { guarded("Transcribe", startTranscription); });
    $("#place-voiceover").addEventListener("click", function () { guarded("Place voiceover", placeVoiceover); });
    $("#create-markers").addEventListener("click", function () { guarded("Create markers", createMarkers); });
    $("#create-captions").addEventListener("click", function () { guarded("Create captions", createCaptions); });
    $("#create-text").addEventListener("click", function () { guarded("Create text", createTextElements); });
    $("#auto-match").addEventListener("click", function () { guarded("Auto-match", autoMatch); });
    $("#place-scenes").addEventListener("click", function () { guarded("Place scenes", placeScenes); });
    $("#scene-list").addEventListener("input", function (event) { if (event.target.getAttribute("data-scene-field")) updateSceneFromInput(event.target); });
    $("#scene-list").addEventListener("click", function (event) {
      if (event.target.hasAttribute("data-select-scene")) {
        var selectedRow = event.target.closest(".scene-row");
        if (selectedRow) startSceneReplacement(selectedRow.getAttribute("data-scene-id"));
        return;
      }
      if (!event.target.hasAttribute("data-delete-scene")) return;
      var row = event.target.closest(".scene-row");
      state.scenes = state.scenes.filter(function (scene) { return scene.id !== row.getAttribute("data-scene-id"); });
      renderScenes(); scheduleWorkspaceSave();
    });
    $all("#media-tabs button").forEach(function (button) { button.addEventListener("click", function () { setMediaProvider(button.getAttribute("data-provider")); }); });
    $("#media-search").addEventListener("click", function () { guarded("Media search", searchMedia); });
    $("#media-search-query").addEventListener("keydown", function (event) { if (event.key === "Enter") guarded("Media search", searchMedia); });
    $("#media-results").addEventListener("click", function (event) {
      var previewButton = event.target.closest("[data-preview-youtube]");
      if (previewButton) {
        guarded("YouTube preview", function () { return previewYoutubeResult(Number(previewButton.getAttribute("data-preview-youtube")), previewButton); });
        return;
      }
      var useButton = event.target.closest("[data-use-media]");
      if (useButton) {
        guarded("Replace scene media", function () { return useMediaForScene(Number(useButton.getAttribute("data-use-media"))); });
        return;
      }
      var sourceButton = event.target.closest("[data-open-media]");
      if (sourceButton) {
        var sourceItem = state.mediaResults[Number(sourceButton.getAttribute("data-open-media"))];
        if (sourceItem && sourceItem.providerUrl) Bridge.openUrl(sourceItem.providerUrl);
        return;
      }
      var button = event.target.closest("[data-download-media]");
      if (button) {
        var resultIndex = Number(button.getAttribute("data-download-media"));
        guarded("Download media", function () { return downloadMediaResult(resultIndex, button, youtubePreviewTime(resultIndex)); });
        return;
      }
      var mediaCard = event.target.closest("[data-use-media-card]");
      if (mediaCard && !event.target.closest("video, iframe, button, a, input")) {
        guarded("Replace scene media", function () { return useMediaForScene(Number(mediaCard.getAttribute("data-use-media-card"))); });
      }
    });
    $("#cancel-media-replace").addEventListener("click", cancelSceneReplacement);
    $("#import-local").addEventListener("click", function () { guarded("Import local", importLocal); });
    $("#open-settings").addEventListener("click", openSettings);
    $("#close-settings").addEventListener("click", closeSettings);
    $("#cancel-settings").addEventListener("click", closeSettings);
    $("#save-settings").addEventListener("click", function () { guarded("Save settings", saveSettings); });
    $all("[data-picker]").forEach(function (button) { button.addEventListener("click", function () { guarded("Choose setting", function () { return settingsPicker(button.getAttribute("data-picker")); }); }); });
    bindAudioDrop();
  }

  function startContextPolling() {
    if (state.contextTimer) clearInterval(state.contextTimer);
    state.contextTimer = setInterval(function () {
      if (state.busy) return;
      refreshContext(false).catch(function (error) {
        console.error("Rhymx project auto-detection", error);
        showConnectionFailure(error);
      });
    }, 2500);
  }

  async function init() {
    if (!Core || !Bridge) throw new Error("Rhymx core scripts failed to load.");
    $("#transcription-model").value = state.settings.transcriptionModel || "whisper-large-v3-turbo";
    $("#language-hint").value = state.settings.languageHint || "";
    bindEvents();
    renderSource();
    renderScenes();
    renderMediaResults();
    if (!Services || Services.unavailable) {
      toast(Services && Services.unavailableReason || "CEP Node.js services are unavailable. Project detection works, but AI and downloads are disabled.", "error", 12000);
    } else {
      Services.configure(Bridge.getSystemPath("extension"));
      try {
        state.settings = Object.assign({}, state.settings, await Services.getSettings());
        $("#transcription-model").value = state.settings.transcriptionModel || "whisper-large-v3-turbo";
        $("#language-hint").value = state.settings.languageHint || "";
        renderSource();
      } catch (error) {
        toast("Rhymx settings could not load: " + errorMessage(error), "error", 12000);
      }
    }
    try {
      await Bridge.ensureHost();
      await refreshContext(true);
    } catch (error) {
      console.error("Rhymx Premiere startup", error);
      showConnectionFailure(error);
      toast(errorMessage(error), "error", 12000);
    }
    startContextPolling();
  }

  document.addEventListener("DOMContentLoaded", function () {
    init().catch(function (error) { console.error(error); toast(errorMessage(error), "error", 12000); });
  });
  root.addEventListener("beforeunload", function () { if (state.contextTimer) clearInterval(state.contextTimer); });
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
