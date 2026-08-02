/* Rhymx AI Video - Premiere Pro ExtendScript host bridge. Keep this file ES3-compatible. */
(function () {
  var TICKS_PER_SECOND = 254016000000;

  function asError(error) {
    if (!error) return "Unknown Premiere Pro error.";
    var message = error.message || String(error);
    if (error.line) message += " (host.jsx line " + error.line + ")";
    return message;
  }

  function activeSequence() {
    if (!app.project) throw new Error("Open a Premiere Pro project first.");
    var sequence = app.project.activeSequence;
    if (!sequence) throw new Error("Open or activate a Premiere sequence first.");
    return sequence;
  }

  function isBin(item) {
    if (!item) return false;
    if (typeof ProjectItemType !== "undefined") return item.type === ProjectItemType.BIN;
    return Number(item.type) === 2;
  }

  function childBin(parent, name) {
    if (!parent || !parent.children) return null;
    for (var index = 0; index < parent.children.numItems; index += 1) {
      var child = parent.children[index];
      if (isBin(child) && String(child.name).toLowerCase() === String(name).toLowerCase()) return child;
    }
    return null;
  }

  function cleanBinName(value) {
    var source = String(value || "Local");
    var invalidCharacters = "\\/:*?" + String.fromCharCode(34) + "<>|";
    var cleaned = "";
    var index;
    for (index = 0; index < source.length; index += 1) {
      var character = source.charAt(index);
      cleaned += invalidCharacters.indexOf(character) >= 0 ? "_" : character;
    }
    var start = 0;
    var end = cleaned.length;
    while (start < end && (cleaned.charAt(start) === " " || cleaned.charAt(start) === "\t" || cleaned.charAt(start) === "\r" || cleaned.charAt(start) === "\n")) start += 1;
    while (end > start && (cleaned.charAt(end - 1) === " " || cleaned.charAt(end - 1) === "\t" || cleaned.charAt(end - 1) === "\r" || cleaned.charAt(end - 1) === "\n")) end -= 1;
    cleaned = cleaned.substring(start, end);
    return cleaned || "Local";
  }

  function ensureMediaBin(category) {
    if (!app.project) throw new Error("Open a Premiere Pro project first.");
    var root = app.project.rootItem;
    var media = childBin(root, "Media") || root.createBin("Media");
    if (!media) throw new Error("Premiere could not create the Media bin.");
    var safeCategory = cleanBinName(category);
    var destination = childBin(media, safeCategory) || media.createBin(safeCategory);
    if (!destination) throw new Error("Premiere could not create Media/" + safeCategory + ".");
    return destination;
  }

  function findMediaItem(mediaPath) {
    var matches = app.project.rootItem.findItemsMatchingMediaPath(mediaPath, 1);
    if (matches && matches.length) return matches[0];
    return null;
  }

  function importIntoBin(mediaPath, category) {
    var destination = ensureMediaBin(category);
    var item = findMediaItem(mediaPath);
    if (!item) {
      var success = app.project.importFiles([mediaPath], true, destination, false);
      if (!success) throw new Error("Premiere could not import " + mediaPath + ".");
      item = findMediaItem(mediaPath);
    }
    if (!item) throw new Error("The imported Project item could not be found: " + mediaPath);
    try {
      if (item.parent && String(item.parent.nodeId) !== String(destination.nodeId)) item.moveBin(destination);
    } catch (_) {}
    return item;
  }

  function timeFromSeconds(seconds) {
    var time = new Time();
    time.seconds = Math.max(0, Number(seconds) || 0);
    return time;
  }

  function ticksFromSeconds(seconds) {
    return String(Math.round(Math.max(0, Number(seconds) || 0) * TICKS_PER_SECOND));
  }

  function selectedProjectItems() {
    try {
      if (app.getCurrentProjectViewSelection) return app.getCurrentProjectViewSelection() || [];
    } catch (_) {}
    return [];
  }

  function selectedProjectMedia() {
    var selection = selectedProjectItems();
    for (var index = 0; index < selection.length; index += 1) {
      var item = selection[index];
      try {
        var mediaPath = item.getMediaPath();
        if (mediaPath) return { path: mediaPath, name: item.name, nodeId: String(item.nodeId) };
      } catch (_) {}
    }
    try {
      var sequence = app.project.activeSequence;
      var timelineSelection = sequence ? sequence.getSelection() : [];
      for (var timelineIndex = 0; timelineIndex < timelineSelection.length; timelineIndex += 1) {
        var trackItem = timelineSelection[timelineIndex];
        if (!trackItem.projectItem) continue;
        var timelineMediaPath = trackItem.projectItem.getMediaPath();
        if (timelineMediaPath) return { path: timelineMediaPath, name: trackItem.projectItem.name, nodeId: String(trackItem.projectItem.nodeId) };
      }
    } catch (_) {}
    throw new Error("Select one audio or video item in Premiere's Project panel or timeline, then try again.");
  }

  function getContext() {
    if (!app.project) return { connected: true, projectOpen: false, sequences: [] };
    var projectPath = "";
    var projectDirectory = "";
    try {
      if (app.project.path) {
        var projectFile = new File(app.project.path);
        projectPath = projectFile.fsName;
        projectDirectory = projectFile.parent.fsName;
      }
    } catch (_) {}
    var sequences = [];
    for (var index = 0; index < app.project.sequences.numSequences; index += 1) {
      var sequence = app.project.sequences[index];
      if (!sequence.projectItem) continue;
      sequences.push({
        id: String(sequence.sequenceID),
        name: sequence.name,
        durationSec: Number(sequence.end) / TICKS_PER_SECOND,
        videoTrackCount: sequence.videoTracks ? sequence.videoTracks.numTracks : 0,
        audioTrackCount: sequence.audioTracks ? sequence.audioTracks.numTracks : 0
      });
    }
    var active = app.project.activeSequence;
    var videoTracks = [];
    if (active && active.videoTracks) {
      for (var trackIndex = 0; trackIndex < active.videoTracks.numTracks; trackIndex += 1) {
        videoTracks.push({ index: trackIndex, name: "V" + (trackIndex + 1), clipCount: active.videoTracks[trackIndex].clips.numItems });
      }
    }
    return {
      connected: true,
      projectOpen: true,
      projectName: app.project.name || "Untitled",
      projectPath: projectPath,
      projectDirectory: projectDirectory,
      projectSaved: Boolean(projectPath),
      activeSequenceId: active ? String(active.sequenceID) : "",
      activeSequenceName: active ? active.name : "",
      activeSequenceDurationSec: active ? Number(active.end) / TICKS_PER_SECOND : 0,
      frameWidth: active ? active.frameSizeHorizontal : 0,
      frameHeight: active ? active.frameSizeVertical : 0,
      videoTracks: videoTracks,
      sequences: sequences
    };
  }

  function addSceneMarkers(payload) {
    var sequence = activeSequence();
    var scenes = payload.scenes || [];
    var created = 0;
    for (var index = 0; index < scenes.length; index += 1) {
      var scene = scenes[index];
      var marker = sequence.markers.createMarker(Number(scene.startTimeSec) || 0);
      if (!marker) continue;
      marker.name = "Rhymx Scene " + (index + 1);
      marker.comments = String(scene.transcriptText || "") + (scene.keywords && scene.keywords.length ? "\nSearch: " + scene.keywords.join(" | ") : "");
      marker.end = timeFromSeconds(Number(scene.endTimeSec) || Number(scene.startTimeSec) || 0);
      created += 1;
    }
    return { created: created };
  }

  function createCaptionTrack(payload) {
    var sequence = activeSequence();
    var captionItem = importIntoBin(payload.srtPath, "Transcripts");
    var format = typeof Sequence !== "undefined" && Sequence.CAPTION_FORMAT_SUBTITLE !== undefined ? Sequence.CAPTION_FORMAT_SUBTITLE : undefined;
    var success = format !== undefined ? sequence.createCaptionTrack(captionItem, 0, format) : sequence.createCaptionTrack(captionItem, 0);
    if (!success) throw new Error("Premiere could not create a caption track from the generated SRT.");
    return { created: true, projectItemName: captionItem.name };
  }

  function setMogrtText(trackItem, text) {
    var component = null;
    try { component = trackItem.getMGTComponent(); } catch (_) {}
    if (!component || !component.properties) return false;
    var preferred = null;
    var fallback = null;
    for (var index = 0; index < component.properties.numItems; index += 1) {
      var property = component.properties[index];
      var name = String(property.displayName || "").toLowerCase();
      if (name === "source text" || name === "text" || name.indexOf("source text") >= 0) { preferred = property; break; }
      if (!fallback && name.indexOf("text") >= 0) fallback = property;
    }
    var target = preferred || fallback;
    if (!target) return false;
    try {
      var current = target.getValue();
      if (typeof current === "string" && current.charAt(0) === "{") {
        var parsed = JSON.parse(current);
        if (parsed.mTextParam && parsed.mTextParam.mStyleSheet) {
          parsed.mTextParam.mStyleSheet.mText = text;
          return target.setValue(JSON.stringify(parsed), true);
        }
      }
    } catch (_) {}
    try { return target.setValue(String(text), true); }
    catch (error) { throw new Error("The MOGRT text property could not be updated: " + asError(error)); }
  }

  function createTextElements(payload) {
    var sequence = activeSequence();
    var mogrtPath = String(payload.mogrtPath || "");
    if (!mogrtPath) throw new Error("Choose a text MOGRT in Rhymx Settings first.");
    var trackIndex = Math.max(0, Number(payload.trackIndex) || 0);
    if (!sequence.videoTracks || trackIndex >= sequence.videoTracks.numTracks) {
      throw new Error("V" + (trackIndex + 1) + " does not exist. Add that video track in Premiere or change the Text graphics track setting.");
    }
    var scenes = payload.scenes || [];
    var created = 0;
    var warnings = [];
    for (var index = 0; index < scenes.length; index += 1) {
      var scene = scenes[index];
      var clip = sequence.importMGT(mogrtPath, ticksFromSeconds(scene.startTimeSec), trackIndex, 0);
      if (!clip) { warnings.push("Scene " + (index + 1) + " could not import the MOGRT."); continue; }
      try { clip.end = timeFromSeconds(scene.endTimeSec); } catch (_) {}
      if (!setMogrtText(clip, String(scene.transcriptText || ""))) warnings.push("Scene " + (index + 1) + " has no editable Text property in the MOGRT.");
      created += 1;
    }
    return { created: created, warnings: warnings };
  }

  function clipAtTime(track, seconds) {
    for (var index = track.clips.numItems - 1; index >= 0; index -= 1) {
      var clip = track.clips[index];
      if (Math.abs(Number(clip.start.seconds) - Number(seconds)) < 0.08) return clip;
    }
    return null;
  }

  function sourcePointValue(point) {
    if (!point) return null;
    if (point.ticks !== undefined && point.ticks !== null && String(point.ticks) !== "") return String(point.ticks);
    if (point.seconds !== undefined && point.seconds !== null && isFinite(Number(point.seconds))) return Number(point.seconds);
    return null;
  }

  function restoreSourceRange(projectItem, oldInPoint, oldOutPoint) {
    var oldIn = sourcePointValue(oldInPoint);
    var oldOut = sourcePointValue(oldOutPoint);
    try {
      if (oldIn !== null && typeof projectItem.setInPoint === "function") projectItem.setInPoint(oldIn, 1);
      else if (typeof projectItem.clearInPoint === "function") projectItem.clearInPoint();
    } catch (_) {}
    try {
      if (oldOut !== null && typeof projectItem.setOutPoint === "function") projectItem.setOutPoint(oldOut, 1);
      else if (typeof projectItem.clearOutPoint === "function") projectItem.clearOutPoint();
    } catch (_) {}
  }

  function overwriteSourceRange(targetTrack, projectItem, timelineStartSec, sourceStartSec, durationSec) {
    if (typeof projectItem.setInPoint !== "function" || typeof projectItem.setOutPoint !== "function") {
      throw new Error("Premiere cannot source-trim this media safely; the timeline was not changed.");
    }
    var oldInPoint = null;
    var oldOutPoint = null;
    try { if (typeof projectItem.getInPoint === "function") oldInPoint = projectItem.getInPoint(); } catch (_) {}
    try { if (typeof projectItem.getOutPoint === "function") oldOutPoint = projectItem.getOutPoint(1); } catch (_) {}
    try {
      var inResult = projectItem.setInPoint(Math.max(0, Number(sourceStartSec) || 0), 1);
      var outResult = projectItem.setOutPoint(Math.max(0, Number(sourceStartSec) || 0) + durationSec, 1);
      if (inResult !== undefined && inResult !== null && inResult !== 0 && inResult !== true) throw new Error("setInPoint returned " + inResult);
      if (outResult !== undefined && outResult !== null && outResult !== 0 && outResult !== true) throw new Error("setOutPoint returned " + outResult);
      var success = targetTrack.overwriteClip(projectItem, timelineStartSec);
      if (success === false) throw new Error("overwriteClip returned false");
    } finally {
      restoreSourceRange(projectItem, oldInPoint, oldOutPoint);
    }
  }

  function placeSceneMedia(payload) {
    var sequence = activeSequence();
    var trackIndex = Math.max(0, Number(payload.trackIndex) || 0);
    if (!sequence.videoTracks || trackIndex >= sequence.videoTracks.numTracks) {
      throw new Error("V" + (trackIndex + 1) + " does not exist. Add that video track in Premiere or change the Scene video track setting.");
    }
    var items = payload.items || [];
    var targetTrack = sequence.videoTracks[trackIndex];
    var placed = 0;
    var failures = [];
    var placements = [];
    for (var index = 0; index < items.length; index += 1) {
      var scene = items[index];
      try {
        var projectItem = importIntoBin(scene.path, cleanBinName(scene.category));
        var duration = Math.max(1 / 30, Number(scene.durationSec) || 1);
        var startSeconds = Math.max(0, Number(scene.startTimeSec) || 0);
        var sourceStartSeconds = Math.max(0, Number(scene.sourceStartSec) || 0);
        overwriteSourceRange(targetTrack, projectItem, startSeconds, sourceStartSeconds, duration);
        var inserted = clipAtTime(targetTrack, startSeconds);
        if (!inserted) throw new Error("Premiere did not create a timeline clip at " + startSeconds + " seconds");
        try { inserted.end = timeFromSeconds(startSeconds + duration); }
        catch (trimError) { throw new Error("Clip was inserted but could not be trimmed: " + asError(trimError)); }
        placements.push({ sceneIndex: index, path: scene.path, startTimeSec: startSeconds, endTimeSec: startSeconds + duration, projectItemNodeId: String(projectItem.nodeId) });
        placed += 1;
      } catch (error) {
        failures.push("Scene " + (index + 1) + ": " + asError(error));
      }
    }
    if (!placed && failures.length) throw new Error(failures.join("\n"));
    return { requested: items.length, placed: placed, failures: failures, placements: placements, track: "V" + (trackIndex + 1) };
  }

  function placeVoiceover(payload) {
    var sequence = activeSequence();
    var trackIndex = Math.max(0, Number(payload.trackIndex) || 0);
    if (!sequence.audioTracks || trackIndex >= sequence.audioTracks.numTracks) {
      throw new Error("A" + (trackIndex + 1) + " does not exist. Add that audio track in Premiere or change the Voiceover audio track setting.");
    }
    var mediaPath = String(payload.path || "");
    if (!mediaPath) throw new Error("Choose a transcription source before placing the voiceover.");
    var projectItem = importIntoBin(mediaPath, "Voiceover");
    var startSeconds = Math.max(0, Number(payload.startTimeSec) || 0);
    var targetTrack = sequence.audioTracks[trackIndex];
    var success = targetTrack.overwriteClip(projectItem, startSeconds);
    if (success === false) throw new Error("Audio overwriteClip returned false");
    var inserted = clipAtTime(targetTrack, startSeconds);
    if (!inserted) throw new Error("Premiere did not create the voiceover clip on A" + (trackIndex + 1) + ".");
    return { placed: true, path: mediaPath, track: "A" + (trackIndex + 1), startTimeSec: startSeconds, projectItemNodeId: String(projectItem.nodeId) };
  }

  function importMedia(payload) {
    var paths = payload.paths || [];
    var category = cleanBinName(payload.category || "Local");
    var imported = [];
    var failed = [];
    for (var index = 0; index < paths.length; index += 1) {
      try {
        var item = importIntoBin(paths[index], category);
        imported.push({ path: paths[index], name: item.name, nodeId: String(item.nodeId), bin: "Media/" + category });
      } catch (error) { failed.push({ path: paths[index], error: asError(error) }); }
    }
    return { imported: imported, failed: failed, bin: "Media/" + category };
  }

  function exportExtension(payload) {
    var sequence = activeSequence();
    var extension = sequence.getExportFileExtension(payload.presetPath);
    if (!extension) throw new Error("Premiere could not determine the export format from that .epr preset.");
    extension = String(extension);
    if (extension.charAt(0) === ".") extension = extension.substring(1);
    return { extension: extension };
  }

  function exportActiveSequence(payload) {
    var sequence = activeSequence();
    var success = sequence.exportAsMediaDirect(payload.outputPath, payload.presetPath, 0);
    if (!success) throw new Error("Premiere could not export the active sequence with the selected audio preset.");
    return { outputPath: payload.outputPath };
  }

  $._rhymx = {
    ping: function () {
      return "RHYMX_HOST_OK|1.4.3";
    },
    dispatch: function (method, encodedPayload) {
      try {
        var payload = encodedPayload ? JSON.parse(decodeURIComponent(encodedPayload)) : {};
        if (!this[method] || method === "dispatch") throw new Error("Unknown Rhymx host method: " + method);
        return JSON.stringify({ ok: true, data: this[method](payload) });
      } catch (error) {
        return JSON.stringify({ ok: false, error: asError(error) });
      }
    },
    getContext: getContext,
    getSelectedProjectMedia: selectedProjectMedia,
    importMedia: importMedia,
    addSceneMarkers: addSceneMarkers,
    createCaptionTrack: createCaptionTrack,
    createTextElements: createTextElements,
    placeSceneMedia: placeSceneMedia,
    placeVoiceover: placeVoiceover,
    getExportExtension: exportExtension,
    exportActiveSequence: exportActiveSequence
  };
})();
