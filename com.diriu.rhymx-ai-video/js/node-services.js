(function (root, factory) {
  "use strict";
  var nodeRequire = null;
  if (root.cep_node && root.cep_node.require) nodeRequire = root.cep_node.require;
  else if (typeof require === "function") nodeRequire = require;
  var api = factory(nodeRequire, root.RhymxCore || (nodeRequire ? nodeRequire("./core.js") : null));
  root.RhymxServices = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function (nodeRequire, Core) {
  "use strict";

  if (!nodeRequire) {
    return {
      configure: function () {},
      unavailable: true,
      unavailableReason: "CEP Node.js is disabled. Reinstall the extension and confirm --enable-nodejs is present in its manifest."
    };
  }

  var fs = nodeRequire("fs");
  var fsp = fs.promises;
  var path = nodeRequire("path");
  var os = nodeRequire("os");
  var https = nodeRequire("https");
  var http = nodeRequire("http");
  var zlib = nodeRequire("zlib");
  var crypto = nodeRequire("crypto");
  var childProcess = nodeRequire("child_process");
  var urlModule = nodeRequire("url");

  var extensionRoot = "";
  var appDataRoot = path.join(process.env.APPDATA || os.homedir(), "Rhymx Premiere AI");
  var settingsPath = path.join(appDataRoot, "settings.json");
  var workspaceRoot = path.join(appDataRoot, "workspaces");
  var defaultSettings = {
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
  };

  function configure(rootPath) {
    extensionRoot = String(rootPath || "").replace(/^file:\/\//i, "");
    if (/^\/[A-Za-z]:/.test(extensionRoot)) extensionRoot = extensionRoot.slice(1);
    try { extensionRoot = decodeURIComponent(extensionRoot); } catch (_) {}
  }

  async function ensureDirectory(directory) {
    await fsp.mkdir(directory, { recursive: true });
    return directory;
  }

  async function fileExists(filePath) {
    try {
      var stats = await fsp.stat(String(filePath || ""));
      return stats.isFile() && stats.size > 0;
    } catch (_) {
      return false;
    }
  }

  async function removePath(target, recursive) {
    if (fsp.rm) {
      await fsp.rm(target, { recursive: Boolean(recursive), force: true });
      return;
    }
    try {
      if (recursive) await fsp.rmdir(target, { recursive: true });
      else await fsp.unlink(target);
    } catch (error) {
      if (!error || error.code !== "ENOENT") throw error;
    }
  }

  async function readJson(filePath, fallback) {
    try {
      return JSON.parse(await fsp.readFile(filePath, "utf8"));
    } catch (_) {
      return fallback;
    }
  }

  async function writeJsonAtomic(filePath, value) {
    await ensureDirectory(path.dirname(filePath));
    var temporary = filePath + ".tmp-" + process.pid + "-" + Date.now();
    await fsp.writeFile(temporary, JSON.stringify(value, null, 2), "utf8");
    await fsp.rename(temporary, filePath);
  }

  async function getSettings() {
    var saved = await readJson(settingsPath, {});
    return Object.assign({}, defaultSettings, saved || {});
  }

  async function saveSettings(updates) {
    var current = await getSettings();
    var output = Object.assign({}, current, updates || {});
    output.videoTrack = Math.max(1, Number(output.videoTrack) || 1);
    output.textTrack = Math.max(1, Number(output.textTrack) || 2);
    output.voiceoverTrack = Math.max(1, Number(output.voiceoverTrack) || 1);
    await writeJsonAtomic(settingsPath, output);
    return output;
  }

  function workspaceKey(projectPath, sequenceId) {
    return crypto.createHash("sha1")
      .update(String(projectPath || "unsaved") + "|" + String(sequenceId || "none"))
      .digest("hex");
  }

  async function loadWorkspace(projectPath, sequenceId) {
    return await readJson(path.join(workspaceRoot, workspaceKey(projectPath, sequenceId) + ".json"), null);
  }

  async function saveWorkspace(projectPath, sequenceId, document) {
    var output = Object.assign({}, document || {}, {
      projectPath: projectPath || "",
      sequenceId: sequenceId || "",
      updatedAt: new Date().toISOString()
    });
    await writeJsonAtomic(path.join(workspaceRoot, workspaceKey(projectPath, sequenceId) + ".json"), output);
    return output;
  }

  function decodeBody(buffer, encoding) {
    return new Promise(function (resolve, reject) {
      if (/gzip/i.test(encoding || "")) zlib.gunzip(buffer, function (error, result) { error ? reject(error) : resolve(result); });
      else if (/deflate/i.test(encoding || "")) zlib.inflate(buffer, function (error, result) { error ? reject(error) : resolve(result); });
      else resolve(buffer);
    });
  }

  function httpRequest(targetUrl, options, redirectCount) {
    options = options || {};
    redirectCount = redirectCount || 0;
    return new Promise(function (resolve, reject) {
      var parsed = new urlModule.URL(targetUrl);
      var transport = parsed.protocol === "http:" ? http : https;
      var requestOptions = {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method: options.method || "GET",
        headers: Object.assign({
          "User-Agent": "Rhymx-Premiere-CEP/1.0",
          "Accept-Encoding": "gzip, deflate"
        }, options.headers || {})
      };
      var request = transport.request(requestOptions, function (response) {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume();
          if (redirectCount >= 6) {
            reject(new Error("Too many HTTP redirects."));
            return;
          }
          var redirected = new urlModule.URL(response.headers.location, targetUrl).toString();
          httpRequest(redirected, options, redirectCount + 1).then(resolve, reject);
          return;
        }
        var chunks = [];
        response.on("data", function (chunk) { chunks.push(chunk); });
        response.on("end", function () {
          decodeBody(Buffer.concat(chunks), response.headers["content-encoding"]).then(function (body) {
            resolve({ status: response.statusCode || 0, headers: response.headers, body: body, url: targetUrl });
          }, reject);
        });
      });
      request.setTimeout(options.timeout || 90000, function () {
        request.destroy(new Error("The network request timed out."));
      });
      request.on("error", reject);
      if (options.body) request.write(options.body);
      request.end();
    });
  }

  async function jsonRequest(targetUrl, options) {
    var response = await httpRequest(targetUrl, options || {});
    var text = response.body.toString("utf8");
    var parsed;
    try { parsed = JSON.parse(text); }
    catch (_) {
      var invalidError = new Error("The service returned an invalid response (HTTP " + response.status + ").");
      invalidError.status = response.status;
      throw invalidError;
    }
    if (response.status < 200 || response.status >= 300) {
      var message = parsed && parsed.error && (parsed.error.message || parsed.error.code) || parsed.message || text.slice(0, 280);
      var error = new Error(message || "Request failed with HTTP " + response.status + ".");
      error.status = response.status;
      error.retryAfter = response.headers["retry-after"];
      throw error;
    }
    return parsed;
  }

  function queryUrl(base, params) {
    var target = new urlModule.URL(base);
    Object.keys(params || {}).forEach(function (key) {
      if (params[key] !== undefined && params[key] !== null && params[key] !== "") target.searchParams.set(key, String(params[key]));
    });
    return target.toString();
  }

  function binaryPath(name) {
    var local = path.join(extensionRoot || __dirname, "bin", name);
    return fs.existsSync(local) ? local : name.replace(/\.exe$/i, "");
  }

  function spawnCapture(command, args, onOutput) {
    return new Promise(function (resolve, reject) {
      var child = childProcess.spawn(command, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      var stdout = "";
      var stderr = "";
      child.stdout.on("data", function (data) { stdout += String(data); if (onOutput) onOutput(String(data)); });
      child.stderr.on("data", function (data) { stderr += String(data); if (onOutput) onOutput(String(data)); });
      child.once("error", reject);
      child.once("close", function (code) {
        if (code === 0) resolve({ stdout: stdout, stderr: stderr });
        else reject(new Error((stderr || stdout || (path.basename(command) + " exited with code " + code)).trim().slice(-1200)));
      });
    });
  }

  async function mediaDuration(filePath) {
    var result = await spawnCapture(binaryPath("ffprobe.exe"), [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", filePath
    ]);
    var duration = Number(result.stdout.trim());
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Could not read the media duration.");
    return duration;
  }

  async function makeAudioChunks(filePath, onProgress) {
    var duration = await mediaDuration(filePath);
    var directory = await fsp.mkdtemp(path.join(os.tmpdir(), "rhymx-groq-"));
    var chunkLength = 470;
    var overlap = 1.5;
    var chunks = [];
    var start = 0;
    while (start < duration - 0.01) {
      var end = Math.min(duration, start + chunkLength);
      chunks.push({ start: start, end: end, path: path.join(directory, "chunk_" + String(chunks.length + 1).padStart(3, "0") + ".wav") });
      if (end >= duration) break;
      start = end - overlap;
    }
    for (var index = 0; index < chunks.length; index += 1) {
      if (onProgress) onProgress({ stage: "preparing", completed: index, total: chunks.length, message: "Preparing audio chunk " + (index + 1) + " of " + chunks.length });
      var chunk = chunks[index];
      await spawnCapture(binaryPath("ffmpeg.exe"), [
        "-hide_banner", "-loglevel", "error", "-ss", String(chunk.start), "-t", String(chunk.end - chunk.start),
        "-i", filePath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", chunk.path
      ]);
    }
    return { duration: duration, directory: directory, chunks: chunks };
  }

  function multipartBody(fields, file) {
    var boundary = "----Rhymx" + crypto.randomBytes(12).toString("hex");
    var parts = [];
    Object.keys(fields).forEach(function (name) {
      if (fields[name] === "" || fields[name] == null) return;
      parts.push(Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + fields[name] + "\r\n"));
    });
    parts.push(Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n"));
    parts.push(file);
    parts.push(Buffer.from("\r\n--" + boundary + "--\r\n"));
    return { boundary: boundary, body: Buffer.concat(parts) };
  }

  async function withRetries(operation) {
    var lastError;
    for (var attempt = 0; attempt < 4; attempt += 1) {
      try { return await operation(); }
      catch (error) {
        lastError = error;
        var retryable = error && (error.status === 408 || error.status === 409 || error.status === 422 || error.status === 429 || error.status >= 500) || /timeout|ECONNRESET|network/i.test(String(error && error.message));
        if (!retryable || attempt === 3) throw error;
        await new Promise(function (resolve) { setTimeout(resolve, Math.pow(2, attempt) * 1000); });
      }
    }
    throw lastError;
  }

  async function groqTranscribeChunk(apiKey, filePath, model, language) {
    var audio = await fsp.readFile(filePath);
    var multipart = multipartBody({
      model: model,
      response_format: "verbose_json",
      temperature: "0",
      language: language || "",
      "timestamp_granularities[]": "word"
    }, audio);
    return await withRetries(function () {
      return jsonRequest("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "multipart/form-data; boundary=" + multipart.boundary,
          "Content-Length": multipart.body.length
        },
        body: multipart.body,
        timeout: 120000
      });
    });
  }

  function wordsFromChunk(transcript, offset, duration) {
    var words = (transcript.words || []).map(function (word) {
      return { text: String(word.word || "").trim(), start: offset + Number(word.start), end: offset + Number(word.end) };
    }).filter(function (word) { return word.text && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start; });
    if (words.length) return words;
    (transcript.segments || []).forEach(function (segment) {
      var textWords = String(segment.text || "").trim().split(/\s+/).filter(Boolean);
      var start = Math.max(0, Number(segment.start) || 0);
      var end = Math.min(duration, Number(segment.end) || duration);
      textWords.forEach(function (text, index) {
        words.push({ text: text, start: offset + start + (end - start) * index / textWords.length, end: offset + start + (end - start) * (index + 1) / textWords.length });
      });
    });
    return words;
  }

  async function addAiKeywords(apiKey, scenes, onProgress) {
    var output = scenes.map(function (scene) { return Object.assign({}, scene); });
    for (var start = 0; start < output.length; start += 30) {
      var batch = output.slice(start, start + 30);
      if (onProgress) onProgress({ stage: "keywords", completed: start, total: output.length, message: "Creating visual search phrases" });
      var requestBody = Buffer.from(JSON.stringify({
        model: "llama-3.1-8b-instant",
        temperature: 0.25,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Return compact Pexels stock-footage search phrases. Output JSON only: {\"items\":[{\"id\":\"scene id\",\"keywords\":[\"phrase\",\"phrase\"]}]}. Use concrete visible subjects/actions/locations, English phrases, at most 3 per item." },
          { role: "user", content: JSON.stringify(batch.map(function (scene) { return { id: scene.id, transcript: scene.transcriptText }; })) }
        ]
      }));
      try {
        var response = await withRetries(function () {
          return jsonRequest("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "Content-Length": requestBody.length },
            body: requestBody,
            timeout: 90000
          });
        });
        var content = response.choices && response.choices[0] && response.choices[0].message && response.choices[0].message.content || "{}";
        var parsed = JSON.parse(content.replace(/^```json\s*|\s*```$/g, ""));
        (parsed.items || []).forEach(function (item) {
          var target = output.find(function (scene) { return scene.id === item.id; });
          if (target && Array.isArray(item.keywords)) target.keywords = item.keywords.map(String).map(function (value) { return value.trim().slice(0, 100); }).filter(Boolean).slice(0, 3);
        });
      } catch (_) {
        batch.forEach(function (scene) { scene.keywords = Core.fallbackKeywords(scene.transcriptText); });
      }
    }
    return output;
  }

  async function transcribeAudio(filePath, options, onProgress) {
    options = options || {};
    var apiKey = String(options.apiKey || "").trim();
    if (!apiKey) throw new Error("Add a Groq API key in Settings before transcribing.");
    if (!fs.existsSync(filePath)) throw new Error("The selected transcription source no longer exists.");
    var prepared = await makeAudioChunks(filePath, onProgress);
    try {
      var wordGroups = [];
      for (var index = 0; index < prepared.chunks.length; index += 1) {
        var chunk = prepared.chunks[index];
        if (onProgress) onProgress({ stage: "transcribing", completed: index, total: prepared.chunks.length, message: "Groq Whisper chunk " + (index + 1) + " of " + prepared.chunks.length });
        var transcript = await groqTranscribeChunk(apiKey, chunk.path, options.model || "whisper-large-v3-turbo", options.language || "");
        wordGroups.push(wordsFromChunk(transcript, chunk.start, chunk.end - chunk.start));
        if (onProgress) onProgress({ stage: "transcribing", completed: index + 1, total: prepared.chunks.length, message: "Timestamped chunk " + (index + 1) + " of " + prepared.chunks.length });
      }
      var words = Core.mergeChunkWords(wordGroups);
      if (!words.length) throw new Error("Groq returned an empty transcript.");
      var scenes = Core.groupWordsIntoScenes(words);
      scenes = await addAiKeywords(apiKey, scenes, onProgress);
      if (onProgress) onProgress({ stage: "complete", completed: scenes.length, total: scenes.length, message: "Transcript complete" });
      return { duration: prepared.duration, words: words, scenes: scenes };
    } finally {
      await removePath(prepared.directory, true).catch(function () {});
    }
  }

  async function searchPexelsVideos(query, apiKey, perPage) {
    if (!String(apiKey || "").trim()) throw new Error("Add a Pexels API key in Settings.");
    var response = await jsonRequest(queryUrl("https://api.pexels.com/v1/videos/search", {
      query: query, orientation: "landscape", size: "medium", per_page: perPage || 18, locale: "en-US"
    }), { headers: { Authorization: String(apiKey).trim() }, timeout: 20000 });
    return response.videos || [];
  }

  async function searchPexelsImages(query, apiKey) {
    if (!String(apiKey || "").trim()) throw new Error("Add a Pexels API key in Settings.");
    var response = await jsonRequest(queryUrl("https://api.pexels.com/v1/search", {
      query: query, per_page: 24, orientation: "landscape"
    }), { headers: { Authorization: String(apiKey).trim() }, timeout: 20000 });
    return (response.photos || []).map(function (photo) {
      return {
        id: "pexels_image_" + photo.id,
        title: photo.alt || ("Photo by " + photo.photographer),
        creator: photo.photographer,
        providerUrl: photo.url,
        thumbnailUrl: photo.src && (photo.src.medium || photo.src.small),
        downloadUrl: photo.src && (photo.src.large2x || photo.src.original),
        provider: "Pexels Images",
        kind: "image"
      };
    });
  }

  async function searchWikimediaFallback(query) {
    var response = await jsonRequest(queryUrl("https://commons.wikimedia.org/w/api.php", {
      action: "query", format: "json", origin: "*", generator: "search", gsrsearch: query,
      gsrnamespace: 6, gsrlimit: 40, prop: "imageinfo", iiprop: "url|mime", iiurlwidth: 1280
    }), { headers: { Accept: "application/json" }, timeout: 20000 });
    var pages = response.query && response.query.pages || {};
    return Object.keys(pages).map(function (key, index) {
      var page = pages[key] || {};
      var image = page.imageinfo && page.imageinfo[0] || {};
      if (!image.url) return null;
      var extension = path.extname(new urlModule.URL(image.url).pathname).toLowerCase();
      if (!/^image\/(jpeg|png|webp|gif)$/i.test(String(image.mime || "")) && !/^\.(jpg|jpeg|png|webp|gif)$/i.test(extension)) return null;
      return {
        id: "ddg_fallback_" + index + "_" + page.pageid,
        title: String(page.title || "Wikimedia image").replace(/^File:/, ""),
        creator: "Wikimedia Commons fallback",
        providerUrl: image.descriptionurl || image.url,
        thumbnailUrl: image.thumburl || image.url,
        downloadUrl: image.thumburl || image.url,
        provider: "DuckDuckGo",
        kind: "image",
        fallbackProvider: "Wikimedia Commons"
      };
    }).filter(Boolean).slice(0, 24);
  }

  async function searchDuckDuckGo(query) {
    try {
      var userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:141.0) Gecko/20100101 Firefox/141.0";
      var landing = await httpRequest(queryUrl("https://duckduckgo.com/", { q: query }), {
        headers: { Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.5", "User-Agent": userAgent }, timeout: 20000
      });
      var html = landing.body.toString("utf8");
      var tokenMatch = html.match(/vqd=["']([\d-]+)["']/) || html.match(/vqd=([\d-]+)&/) || html.match(/"vqd":"([\d-]+)"/);
      if (!tokenMatch) throw new Error("DuckDuckGo did not return an image-search token. Its unofficial endpoint may have changed.");
      var response = await jsonRequest(queryUrl("https://duckduckgo.com/i.js", { l: "us-en", o: "json", q: query, vqd: tokenMatch[1], p: "1", ct: "AT" }), {
        headers: {
          Accept: "*/*",
          "Accept-Language": "en-US,en;q=0.5",
          Referer: "https://duckduckgo.com/",
          "Sec-GPC": "1",
          Connection: "keep-alive",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-origin",
          Priority: "u=4",
          "User-Agent": userAgent
        },
        timeout: 20000
      });
      return (response.results || []).slice(0, 24).map(function (item, index) {
        return { id: "ddg_" + index + "_" + Date.now(), title: item.title || item.source || "DuckDuckGo image", creator: item.source || "DuckDuckGo", providerUrl: item.url || item.image, thumbnailUrl: item.thumbnail || item.image, downloadUrl: item.image || item.url, provider: "DuckDuckGo", kind: "image" };
      });
    } catch (duckDuckGoError) {
      try {
        var fallback = await searchWikimediaFallback(query);
        if (fallback.length) return fallback;
      } catch (fallbackError) {
        throw new Error("DuckDuckGo search failed (" + duckDuckGoError.message + ") and its Wikimedia fallback also failed (" + fallbackError.message + ").");
      }
      throw duckDuckGoError;
    }
  }

  function youtubeDurationSeconds(value) {
    var match = String(value || "").match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
    if (!match) return 0;
    return (Number(match[1]) || 0) * 86400 + (Number(match[2]) || 0) * 3600 + (Number(match[3]) || 0) * 60 + (Number(match[4]) || 0);
  }

  async function searchYouTube(query, apiKey) {
    if (!String(apiKey || "").trim()) throw new Error("Add a YouTube Data API key in Settings.");
    var cleanKey = String(apiKey).trim();
    var response = await jsonRequest(queryUrl("https://www.googleapis.com/youtube/v3/search", {
      part: "snippet", q: query, type: "video", videoDuration: "long", maxResults: 18, safeSearch: "moderate", videoEmbeddable: "true", videoSyndicated: "true", key: cleanKey
    }), { timeout: 20000 });
    var searchItems = response.items || [];
    var videoIds = searchItems.map(function (item) { return item.id && item.id.videoId; }).filter(Boolean);
    var channelIds = [];
    searchItems.forEach(function (item) {
      var channelId = item.snippet && item.snippet.channelId;
      if (channelId && channelIds.indexOf(channelId) < 0) channelIds.push(channelId);
    });
    var videoDetailsRequest = videoIds.length ? jsonRequest(queryUrl("https://www.googleapis.com/youtube/v3/videos", { part: "statistics,contentDetails", id: videoIds.join(","), key: cleanKey }), { timeout: 20000 }).catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] });
    var channelDetailsRequest = channelIds.length ? jsonRequest(queryUrl("https://www.googleapis.com/youtube/v3/channels", { part: "statistics", id: channelIds.join(","), key: cleanKey }), { timeout: 20000 }).catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] });
    var detailResponses = await Promise.all([videoDetailsRequest, channelDetailsRequest]);
    var videoDetails = {};
    (detailResponses[0].items || []).forEach(function (item) { videoDetails[item.id] = item; });
    var channelDetails = {};
    (detailResponses[1].items || []).forEach(function (item) { channelDetails[item.id] = item; });
    return searchItems.map(function (item) {
      var id = item.id.videoId;
      var video = videoDetails[id] || {};
      var channelId = item.snippet.channelId;
      var channel = channelDetails[channelId] || {};
      var thumbnails = item.snippet.thumbnails || {};
      var thumbnail = thumbnails.high || thumbnails.medium || thumbnails.default || {};
      return {
        id: id,
        sourceId: id,
        title: item.snippet.title,
        creator: item.snippet.channelTitle,
        channelId: channelId,
        channelUrl: "https://www.youtube.com/channel/" + channelId,
        providerUrl: "https://www.youtube.com/watch?v=" + id,
        thumbnailUrl: thumbnail.url || "",
        provider: "Youtube",
        kind: "video",
        duration: youtubeDurationSeconds(video.contentDetails && video.contentDetails.duration),
        viewCount: video.statistics && video.statistics.viewCount,
        subscriberCount: channel.statistics && channel.statistics.subscriberCount,
        subscriberHidden: Boolean(channel.statistics && channel.statistics.hiddenSubscriberCount),
        verificationStatus: "unavailable"
      };
    });
  }

  async function searchMedia(provider, query, settings) {
    if (provider === "Pexels Videos") {
      var videos = await searchPexelsVideos(query, settings.pexelsKey, 24);
      return videos.map(function (video) {
        var file = Core.bestPexelsFile(video);
        return { id: "pexels_video_" + video.id, sourceId: String(video.id), title: "Video by " + (video.user && video.user.name || "Pexels contributor"), creator: video.user && video.user.name, creatorUrl: video.user && video.user.url, providerUrl: video.url, thumbnailUrl: video.image, downloadUrl: file && file.link, provider: "Pexels Videos", kind: "video", duration: Number(video.duration) || 0, raw: video };
      }).filter(function (item) { return item.downloadUrl; });
    }
    if (provider === "Pexels Images") return await searchPexelsImages(query, settings.pexelsKey);
    if (provider === "DuckDuckGo") return await searchDuckDuckGo(query);
    if (provider === "Youtube") return await searchYouTube(query, settings.youtubeKey);
    return [];
  }

  async function autoMatchPexels(scenes, apiKey, onProgress, searcher) {
    if (!String(apiKey || "").trim()) throw new Error("Add a Pexels API key in Settings.");
    var output = Core.normalizeScenes(scenes).map(function (scene) { return Object.assign({}, scene); });
    var usedIds = {};
    output.forEach(function (scene) {
      if (!scene.media) return;
      if (scene.media.kind !== "image" && Number(scene.media.sourceDurationSec) > 0 && Number(scene.media.sourceDurationSec) + 0.05 < scene.durationSec) {
        scene.media = null;
        return;
      }
      var sourceId = String(scene.media.sourceId || "");
      if (!sourceId) {
        var idMatch = String(scene.media.id || "").match(/^pexels_(?:auto|video)_(\d+)/);
        if (idMatch) sourceId = idMatch[1];
      }
      if (sourceId) usedIds[sourceId] = true;
    });
    var cache = {};
    var searchCount = 0;
    var maximumSearches = Math.min(180, Math.max(output.length, output.length * 3));
    var errors = [];
    var stoppedReason = "";
    var searchVideos = typeof searcher === "function" ? searcher : searchPexelsVideos;
    for (var index = 0; index < output.length; index += 1) {
      var scene = output[index];
      if (scene.media) {
        if (onProgress) onProgress({ completed: index + 1, total: output.length, matched: output.filter(function (item) { return item.media; }).length, searches: searchCount, sceneId: scene.id, preserved: true });
        continue;
      }
      var queries = (scene.keywords || []).filter(Boolean).slice(0, 3);
      if (!queries.length) queries = Core.fallbackKeywords(scene.transcriptText);
      var selected = null;
      for (var q = 0; q < queries.length && !selected; q += 1) {
        var query = String(queries[q] || "").trim();
        var cacheKey = query.toLowerCase();
        if (!query) continue;
        if (!Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
          if (searchCount >= maximumSearches) {
            stoppedReason = "Rhymx reached its Pexels safety limit of " + maximumSearches + " searches. Run Match Pexels again to resume unmatched scenes.";
            break;
          }
          searchCount += 1;
          try {
            cache[cacheKey] = await withRetries(function () { return searchVideos(query, apiKey, 12); });
          } catch (error) {
            if (error && (error.status === 401 || error.status === 403)) throw error;
            errors.push("Scene " + (index + 1) + " / " + query + ": " + (error && error.message || String(error)));
            cache[cacheKey] = [];
            if (error && error.status === 429) {
              stoppedReason = "Pexels rate limit reached. Partial matches were kept; run Match Pexels again after the limit resets.";
              break;
            }
          }
        }
        var ranked = cache[cacheKey].map(function (video) { return { video: video, score: Core.scorePexelsVideo(video, scene.durationSec, usedIds) }; })
          .filter(function (candidate) { return Number.isFinite(candidate.score); })
          .sort(function (a, b) { return b.score - a.score; });
        if (ranked.length) selected = ranked[0].video;
      }
      if (selected) {
        var file = Core.bestPexelsFile(selected);
        usedIds[String(selected.id)] = true;
        scene.media = {
          id: "pexels_video_" + selected.id,
          sourceId: String(selected.id),
          title: "Video by " + (selected.user && selected.user.name || "Pexels contributor"),
          provider: "Pexels Videos",
          providerUrl: selected.url,
          creator: selected.user && selected.user.name,
          creatorUrl: selected.user && selected.user.url,
          thumbnailUrl: selected.image,
          downloadUrl: file.link,
          sourceDurationSec: Number(selected.duration) || scene.durationSec,
          kind: "video"
        };
      }
      if (onProgress) onProgress({ completed: index + 1, total: output.length, matched: output.filter(function (item) { return item.media; }).length, searches: searchCount, sceneId: scene.id, stoppedReason: stoppedReason });
      if (stoppedReason) break;
    }
    return {
      scenes: output,
      stats: {
        total: output.length,
        matched: output.filter(function (scene) { return scene.media; }).length,
        searches: searchCount,
        maximumSearches: maximumSearches,
        errors: errors,
        stoppedReason: stoppedReason
      }
    };
  }

  function extensionFromResponse(targetUrl, contentType, kind) {
    var pathname = new urlModule.URL(targetUrl).pathname;
    var extension = path.extname(pathname).toLowerCase();
    if (/^\.(mp4|mov|m4v|webm|jpg|jpeg|png|webp|gif|wav|mp3|m4a|aac)$/i.test(extension)) return extension;
    var types = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "video/mp4": ".mp4", "video/quicktime": ".mov", "audio/mpeg": ".mp3" };
    return types[String(contentType || "").split(";")[0]] || (kind === "image" ? ".jpg" : ".mp4");
  }

  async function availablePath(directory, basename, extension) {
    var candidate = path.join(directory, basename + extension);
    var suffix = 2;
    while (fs.existsSync(candidate)) {
      candidate = path.join(directory, basename + " (" + suffix + ")" + extension);
      suffix += 1;
    }
    return candidate;
  }

  function downloadToFile(targetUrl, directory, basename, kind, onProgress, redirectCount, retryCount, requestHeaders) {
    redirectCount = redirectCount || 0;
    retryCount = retryCount || 0;
    return new Promise(function (resolve, reject) {
      var parsed = new urlModule.URL(targetUrl);
      var transport = parsed.protocol === "http:" ? http : https;
      var headers = Object.assign({
        Accept: kind === "image" ? "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8" : "*/*",
        "Accept-Language": "en-US,en;q=0.7",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:141.0) Gecko/20100101 Firefox/141.0"
      }, requestHeaders || {});
      var request = transport.get(targetUrl, { headers: headers }, function (response) {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume();
          if (redirectCount >= 6) { reject(new Error("Too many media download redirects.")); return; }
          downloadToFile(new urlModule.URL(response.headers.location, targetUrl).toString(), directory, basename, kind, onProgress, redirectCount + 1, retryCount, requestHeaders).then(resolve, reject);
          return;
        }
        if ((response.statusCode === 429 || response.statusCode === 503) && retryCount < 2) {
          response.resume();
          var retryAfter = Number(response.headers["retry-after"]);
          var delay = Number.isFinite(retryAfter) ? Math.max(250, Math.min(5000, retryAfter * 1000)) : 500 * (retryCount + 1);
          setTimeout(function () {
            downloadToFile(targetUrl, directory, basename, kind, onProgress, redirectCount, retryCount + 1, requestHeaders).then(resolve, reject);
          }, delay);
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          response.resume();
          var statusError = new Error("Media download failed with HTTP " + response.statusCode + ".");
          statusError.status = response.statusCode;
          reject(statusError);
          return;
        }
        (async function () {
          var extension = extensionFromResponse(targetUrl, response.headers["content-type"], kind);
          var outputPath = await availablePath(directory, basename, extension);
          var temporary = outputPath + ".part";
          var output = fs.createWriteStream(temporary);
          var received = 0;
          var total = Number(response.headers["content-length"]) || 0;
          var lastProgress = -1;
          response.on("data", function (chunk) {
            received += chunk.length;
            if (total && onProgress) {
              var progress = Math.min(99, Math.round(received / total * 100));
              if (progress > lastProgress) { lastProgress = progress; onProgress(progress); }
            }
          });
          response.pipe(output);
          output.once("error", function (error) {
            response.destroy();
            removePath(temporary, false).catch(function () {}).then(function () { reject(error); });
          });
          output.once("finish", function () {
            output.close(function () {
              fsp.rename(temporary, outputPath).then(function () {
                if (onProgress) onProgress(100);
                resolve(outputPath);
              }, reject);
            });
          });
        })().catch(reject);
      });
      request.setTimeout(120000, function () { request.destroy(new Error("The media download timed out.")); });
      request.once("error", reject);
    });
  }

  function projectMediaDirectory(projectPath, category) {
    var savedProjectPath = String(projectPath || "").trim();
    if (!savedProjectPath || !/\.prproj$/i.test(savedProjectPath)) {
      throw new Error("Save the Premiere project as a .prproj file before downloading media. Rhymx stores media beside the project file.");
    }
    return path.join(path.dirname(savedProjectPath), "Media", Core.sourceCategory(category));
  }

  async function downloadMedia(item, projectPath, onProgress) {
    var category = Core.sourceCategory(item.provider);
    var directory = await ensureDirectory(projectMediaDirectory(projectPath, category));
    if (category === "Youtube") return await downloadYouTube(item, directory, onProgress);
    if (!item.downloadUrl) throw new Error("This result does not contain a downloadable media URL.");
    var requestHeaders = {};
    if (/^https?:\/\//i.test(String(item.providerUrl || ""))) requestHeaders.Referer = item.providerUrl;
    try {
      return await downloadToFile(item.downloadUrl, directory, Core.sanitizeFilename(item.title, item.id), item.kind, onProgress, 0, 0, requestHeaders);
    } catch (error) {
      if ((error.status === 429 || error.status === 403) && item.thumbnailUrl && item.thumbnailUrl !== item.downloadUrl) {
        return await downloadToFile(item.thumbnailUrl, directory, Core.sanitizeFilename(item.title, item.id) + " - preview", item.kind, onProgress, 0, 0, requestHeaders);
      }
      throw error;
    }
  }

  async function downloadYouTube(item, directory, onProgress) {
    var outputPath = await availablePath(directory, Core.sanitizeFilename(item.title, item.id), ".mp4");
    var start = Math.max(0, Number(item.startTime) || 0);
    var duration = Math.max(0.25, Number(item.duration) || 5);
    var args = [
      item.providerUrl,
      "-f", "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
      "--ffmpeg-location", path.join(extensionRoot || __dirname, "bin"),
      "--download-sections", "*" + start + "-" + (start + duration),
      "--force-keyframes-at-cuts", "--merge-output-format", "mp4", "--newline", "--no-playlist", "-o", outputPath
    ];
    var last = 0;
    await spawnCapture(binaryPath("yt-dlp.exe"), args, function (output) {
      var matches = output.match(/(\d{1,3}(?:\.\d+)?)%/g) || [];
      matches.forEach(function (value) {
        var progress = Math.min(99, Math.round(Number(value.replace("%", ""))));
        if (progress > last) { last = progress; if (onProgress) onProgress(progress); }
      });
    });
    if (!fs.existsSync(outputPath) || (await fsp.stat(outputPath)).size === 0) throw new Error("yt-dlp completed without creating a usable clip.");
    if (onProgress) onProgress(100);
    return outputPath;
  }

  async function getYouTubePreviewUrl(providerUrl) {
    if (!String(providerUrl || "").trim()) throw new Error("This YouTube result has no source URL.");
    var result = await spawnCapture(binaryPath("yt-dlp.exe"), [
      "--no-playlist", "--no-warnings", "--no-progress",
      "-f", "best[height<=480][ext=mp4]/best[height<=480]/best",
      "-g", String(providerUrl).trim()
    ]);
    var urls = String(result.stdout || "").split(/\r?\n/).map(function (line) { return line.trim(); }).filter(function (line) { return /^https?:\/\//i.test(line); });
    if (!urls.length) throw new Error("yt-dlp could not resolve a playable YouTube preview stream.");
    return urls[0];
  }

  async function writeSrt(scenes, projectPath, sequenceName) {
    var directory = await ensureDirectory(projectMediaDirectory(projectPath, "Transcripts"));
    var outputPath = await availablePath(directory, Core.sanitizeFilename(sequenceName || "Rhymx transcript") + " - captions", ".srt");
    await fsp.writeFile(outputPath, "\uFEFF" + Core.buildSrt(scenes), "utf8");
    return outputPath;
  }

  async function temporaryExportPath(sequenceName, extension) {
    var directory = await ensureDirectory(path.join(os.tmpdir(), "Rhymx Premiere AI"));
    return path.join(directory, Core.sanitizeFilename(sequenceName || "sequence") + "-" + Date.now() + "." + String(extension || "wav").replace(/^\./, ""));
  }

  return {
    configure: configure,
    getSettings: getSettings,
    saveSettings: saveSettings,
    loadWorkspace: loadWorkspace,
    saveWorkspace: saveWorkspace,
    transcribeAudio: transcribeAudio,
    searchMedia: searchMedia,
    searchPexelsVideos: searchPexelsVideos,
    autoMatchPexels: autoMatchPexels,
    downloadMedia: downloadMedia,
    getYouTubePreviewUrl: getYouTubePreviewUrl,
    writeSrt: writeSrt,
    temporaryExportPath: temporaryExportPath,
    projectMediaDirectory: projectMediaDirectory,
    mediaDuration: mediaDuration,
    fileExists: fileExists,
    paths: function () { return { extensionRoot: extensionRoot, appDataRoot: appDataRoot, settingsPath: settingsPath }; }
  };
});
