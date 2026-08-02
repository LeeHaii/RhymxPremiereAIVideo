(function (root, factory) {
  var api = factory();
  root.RhymxCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var STOP_WORDS = {
    about: 1, after: 1, again: 1, also: 1, and: 1, are: 1, because: 1,
    been: 1, before: 1, being: 1, but: 1, can: 1, could: 1, does: 1,
    for: 1, from: 1, have: 1, here: 1, into: 1, just: 1, more: 1,
    not: 1, our: 1, that: 1, the: 1, their: 1, there: 1, these: 1,
    they: 1, this: 1, through: 1, was: 1, were: 1, what: 1, when: 1,
    where: 1, which: 1, while: 1, will: 1, with: 1, would: 1, you: 1,
    your: 1
  };

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, Number(value) || 0));
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function sanitizeFilename(value, fallback) {
    var cleaned = String(value || "")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "");
    return (cleaned || fallback || "Rhymx media").slice(0, 120);
  }

  function pad(value, width) {
    var output = String(Math.max(0, Math.floor(value)));
    while (output.length < width) output = "0" + output;
    return output;
  }

  function formatTime(seconds) {
    var totalMs = Math.round(Math.max(0, Number(seconds) || 0) * 1000);
    var hours = Math.floor(totalMs / 3600000);
    var minutes = Math.floor((totalMs % 3600000) / 60000);
    var secs = Math.floor((totalMs % 60000) / 1000);
    var frames = Math.floor(((totalMs % 1000) / 1000) * 30);
    return (hours ? pad(hours, 2) + ":" : "") + pad(minutes, 2) + ":" + pad(secs, 2) + ":" + pad(frames, 2);
  }

  function formatSrtTime(seconds) {
    var totalMs = Math.round(Math.max(0, Number(seconds) || 0) * 1000);
    var hours = Math.floor(totalMs / 3600000);
    var minutes = Math.floor((totalMs % 3600000) / 60000);
    var secs = Math.floor((totalMs % 60000) / 1000);
    var ms = totalMs % 1000;
    return pad(hours, 2) + ":" + pad(minutes, 2) + ":" + pad(secs, 2) + "," + pad(ms, 3);
  }

  function fallbackKeywords(text) {
    var words = String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .split(/\s+/)
      .filter(function (word) { return word.length > 2 && !STOP_WORDS[word]; });
    var unique = [];
    words.forEach(function (word) {
      if (unique.indexOf(word) === -1) unique.push(word);
    });
    var phrases = [];
    if (unique.length) phrases.push(unique.slice(0, 4).join(" "));
    if (unique.length > 4) phrases.push(unique.slice(4, 8).join(" "));
    return phrases.slice(0, 3);
  }

  function joinWords(words) {
    return words.map(function (word) { return String(word.text || word.word || "").trim(); })
      .filter(Boolean)
      .join(" ")
      .replace(/\s+([,.;:!?%…\)\]\}])/g, "$1")
      .replace(/([\(\[\{])\s+/g, "$1")
      .trim();
  }

  function groupWordsIntoScenes(inputWords) {
    var words = (inputWords || []).map(function (word) {
      return {
        text: String(word.word || word.text || "").trim(),
        start: Math.max(0, Number(word.start) || 0),
        end: Math.max(0, Number(word.end) || 0)
      };
    }).filter(function (word) { return word.text && word.end > word.start; })
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });

    var groups = [];
    var group = [];
    words.forEach(function (word, index) {
      group.push(word);
      var next = words[index + 1];
      var duration = word.end - group[0].start;
      var pause = next ? Math.max(0, next.start - word.end) : Infinity;
      var sentenceEnd = /[.!?…]["')\]]?$/.test(word.text);
      var shouldBreak = !next || (duration >= 2.4 && sentenceEnd) ||
        (duration >= 4.0 && pause >= 0.22) || duration >= 5.8;
      if (shouldBreak) {
        groups.push(group);
        group = [];
      }
    });

    return groups.map(function (sceneWords, index) {
      var start = sceneWords[0].start;
      var end = sceneWords[sceneWords.length - 1].end;
      var text = joinWords(sceneWords);
      return {
        id: "scene_" + (index + 1) + "_" + Math.round(start * 1000),
        startTimeSec: start,
        endTimeSec: end,
        durationSec: Math.max(1 / 30, end - start),
        transcriptText: text,
        keywords: fallbackKeywords(text),
        media: null
      };
    });
  }

  function scenesFromTranscript(transcript) {
    if (transcript && transcript.words && transcript.words.length) {
      return groupWordsIntoScenes(transcript.words);
    }
    var segments = transcript && transcript.segments ? transcript.segments : [];
    if (segments.length) {
      return segments.map(function (segment, index) {
        var start = Math.max(0, Number(segment.start) || 0);
        var end = Math.max(start + 1 / 30, Number(segment.end) || start);
        var text = String(segment.text || "").trim();
        return {
          id: "scene_" + (index + 1) + "_" + Math.round(start * 1000),
          startTimeSec: start,
          endTimeSec: end,
          durationSec: end - start,
          transcriptText: text,
          keywords: fallbackKeywords(text),
          media: null
        };
      }).filter(function (scene) { return scene.transcriptText; });
    }
    var text = String(transcript && transcript.text || "").trim();
    if (!text) return [];
    return [{
      id: "scene_1_0",
      startTimeSec: 0,
      endTimeSec: Math.max(1, Number(transcript.duration) || 5),
      durationSec: Math.max(1, Number(transcript.duration) || 5),
      transcriptText: text,
      keywords: fallbackKeywords(text),
      media: null
    }];
  }

  function normalizeScenes(scenes) {
    return (scenes || []).map(function (scene, index) {
      var start = Math.max(0, Number(scene.startTimeSec) || 0);
      var end = Math.max(start + 1 / 30, Number(scene.endTimeSec) || (start + Number(scene.durationSec) || start + 1));
      var text = String(scene.transcriptText || "").trim();
      return {
        id: scene.id || "scene_" + (index + 1) + "_" + Math.round(start * 1000),
        startTimeSec: start,
        endTimeSec: end,
        durationSec: end - start,
        transcriptText: text,
        keywords: Array.isArray(scene.keywords) && scene.keywords.length ? scene.keywords : fallbackKeywords(text),
        media: scene.media || null
      };
    }).filter(function (scene) { return scene.transcriptText; })
      .sort(function (a, b) { return a.startTimeSec - b.startTimeSec; });
  }

  function fillSceneGaps(scenes, totalDuration) {
    var output = normalizeScenes(scenes);
    if (!output.length) return output;
    if (output[0].startTimeSec > 0) output[0].startTimeSec = 0;
    for (var index = 0; index < output.length - 1; index += 1) {
      var current = output[index];
      var next = output[index + 1];
      if (next.startTimeSec > current.endTimeSec) current.endTimeSec = next.startTimeSec;
      current.durationSec = Math.max(1 / 30, current.endTimeSec - current.startTimeSec);
    }
    var last = output[output.length - 1];
    var mediaEnd = Number(totalDuration);
    if (Number.isFinite(mediaEnd) && mediaEnd > last.endTimeSec) last.endTimeSec = mediaEnd;
    last.durationSec = Math.max(1 / 30, last.endTimeSec - last.startTimeSec);
    return output;
  }

  function buildSrt(scenes) {
    return normalizeScenes(scenes).map(function (scene, index) {
      return (index + 1) + "\n" + formatSrtTime(scene.startTimeSec) + " --> " +
        formatSrtTime(scene.endTimeSec) + "\n" + scene.transcriptText.replace(/\r?\n/g, " ") + "\n";
    }).join("\n");
  }

  function bestPexelsFile(video) {
    var files = (video && video.video_files || []).filter(function (file) {
      return file && file.link && /video\/mp4/i.test(file.file_type || "video/mp4") && file.width && file.height;
    });
    var under4k = files.filter(function (file) { return Number(file.width) <= 1920; })
      .sort(function (a, b) { return Number(b.width) - Number(a.width); });
    if (under4k.length) return under4k[0];
    files.sort(function (a, b) { return Number(a.width) - Number(b.width); });
    return files[0] || null;
  }

  function scorePexelsVideo(video, sceneDuration, usedIds) {
    var file = bestPexelsFile(video);
    if (!file || Number(video.duration) + 0.05 < sceneDuration) return -Infinity;
    var ratio = Number(file.width || video.width) / Math.max(1, Number(file.height || video.height));
    var aspect = 30 - Math.abs(16 / 9 - ratio) * 30;
    var duration = 20 - Math.min(20, Math.abs(Number(video.duration) - sceneDuration));
    var resolution = Math.min(20, Number(file.width) / 96);
    var reused = usedIds && usedIds[String(video.id)] ? 100 : 0;
    return aspect + duration + resolution - reused;
  }

  function mergeChunkWords(wordGroups) {
    var all = [];
    (wordGroups || []).forEach(function (group) {
      (group || []).forEach(function (word) { all.push(word); });
    });
    all.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var output = [];
    all.forEach(function (word) {
      var text = String(word.text || word.word || "").trim();
      var normalized = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (!normalized || Number(word.end) <= Number(word.start)) return;
      var duplicate = output.slice(-4).some(function (candidate) {
        return candidate.normalized === normalized &&
          Math.abs(candidate.start - Number(word.start)) < 0.35;
      });
      if (!duplicate) output.push({
        text: text,
        normalized: normalized,
        start: Number(word.start),
        end: Number(word.end)
      });
    });
    return output.map(function (word) { return { text: word.text, start: word.start, end: word.end }; });
  }

  function sourceCategory(provider) {
    var known = ["Pexels Videos", "Pexels Images", "DuckDuckGo", "Youtube", "Local", "Music", "SFX", "Transcripts"];
    return known.indexOf(provider) >= 0 ? provider : "Local";
  }

  return {
    clamp: clamp,
    escapeHtml: escapeHtml,
    sanitizeFilename: sanitizeFilename,
    formatTime: formatTime,
    formatSrtTime: formatSrtTime,
    fallbackKeywords: fallbackKeywords,
    groupWordsIntoScenes: groupWordsIntoScenes,
    scenesFromTranscript: scenesFromTranscript,
    normalizeScenes: normalizeScenes,
    fillSceneGaps: fillSceneGaps,
    buildSrt: buildSrt,
    bestPexelsFile: bestPexelsFile,
    scorePexelsVideo: scorePexelsVideo,
    mergeChunkWords: mergeChunkWords,
    sourceCategory: sourceCategory
  };
});
