# Rhymx AI Video — Premiere Pro CEP extension

Rhymx is a dockable Premiere Pro panel. Premiere owns the timeline and rendering; Rhymx adds AI transcription, timed scene planning, captions/text, stock-media search, automatic media organization, and scene placement.

## Features

- Automatically detects the currently open Premiere project and active sequence, including project or sequence changes while the panel stays open.
- Groq Whisper transcription with timestamped chunks and Groq-generated visual search phrases. Choose a file, select Premiere media, export sequence audio, or drag an audio/video file onto the Transcribe panel.
- Editable transcript scenes persisted per Premiere project and sequence.
- Premiere sequence markers and native caption tracks generated from SRT.
- Optional per-scene MOGRT text graphics.
- Resumable Pexels video matching by scene duration, aspect ratio, resolution, and non-reuse. Existing matches are preserved and only unmatched scenes consume new searches.
- Media panel for Pexels videos, Pexels images, DuckDuckGo images, YouTube search/trimming, and local media/music/SFX imports. Results stay readable in a fixed-size scroll box; in replacement mode, click a card body or **Use & place**. Choose/Replace remains in a separate scene action column instead of covering the visual name.
- In-panel YouTube playback uses the bundled `yt-dlp` to resolve a temporary native-video stream, avoiding the missing-referrer failures of YouTube iframes inside file-based CEP panels. **Download @ preview time** trims from the live preview playhead; before preview playback is available, it falls back to the Start field.
- YouTube result metadata including video views and public channel subscriber counts. YouTube's official Data API does not expose verified-channel badge status.
- YouTube search requests long-form results, matching the original Rhymx app's `videoDuration=long` method and excluding Shorts (as well as other videos under YouTube's long-duration category).
- DuckDuckGo image search uses current request headers; when its unofficial endpoint still blocks CEP with HTTP 403, Rhymx transparently returns Wikimedia Commons results and labels every fallback card.
- Continuous visual timing: voice pauses are filled by extending the preceding scene to the next scene's start.
- Timed Pexels footage placement directly on a selected Premiere video track without creating per-scene Project-panel subclips.
- Explicit placement of the selected transcription source as a voiceover on a configurable audio track.

Rhymx does not provide or manage a separate AME queue. Use Premiere Pro's normal Export controls; Premiere can send jobs to Adobe Media Encoder when you want queued or batch rendering.

## Project-local media

Save the Premiere project before downloading media. Rhymx derives the storage location from the active `.prproj` automatically:

```text
My Project/
├── My Project.prproj
└── Media/
    ├── Pexels Videos/
    ├── Pexels Images/
    ├── DuckDuckGo/
    ├── Youtube/
    └── Transcripts/
```

Each downloaded file is also imported into the equivalent Premiere project bin, such as `Media/Youtube`. Local files selected through **Import local media** remain at their original disk location and are organized into the selected Premiere bin.

## Development install on Windows

1. Close Premiere Pro.
2. Run the installer as your normal Windows user—not from an elevated Administrator terminal:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/install-dev.ps1
   ```

3. Restart Premiere Pro.
4. Open **Window → Extensions (Legacy) → Rhymx AI Video**.
5. Open Rhymx Settings and add the Groq, Pexels, and YouTube API keys you use.

The installer places the extension in `%APPDATA%\Adobe\CEP\extensions` and creates `PlayerDebugMode=1` under the current user's CSXS registry keys.

### Manual global installation

You may instead copy `com.diriu.rhymx-ai-video` to:

```text
C:\Program Files (x86)\Common Files\Adobe\CEP\extensions
```

Unsigned development extensions still require a current-user registry value. For Premiere Pro 2024/CEP 11:

```cmd
reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f
```

Putting this value only under `HKLM` does not enable unsigned panels for the current CEP user.

When upgrading an existing copy, close Premiere, replace the **entire** `com.diriu.rhymx-ai-video` folder, and then restart Premiere. Do not merge only the changed JavaScript files: version 1.4.3 requires all of these bridge components together:

```text
CSXS/manifest.xml
js/vendor/CSInterface.js
js/bridge.js
jsx/bootstrap.jsx
jsx/host.jsx
```

## Premiere setup

- Save the project as a `.prproj` so Rhymx can create the project-local `Media` folder.
- Create target video/audio tracks before placing scene footage, MOGRT graphics, or voiceover. Settings use one-based track numbers (`V1`, `V2`, `A1`, and so on).
- To transcribe the active sequence, select an audio-only `.epr` preset in Settings. Direct file or Project-item transcription does not require it.
- To create text elements, supply a `.mogrt` with an editable property whose name contains `Text` or `Source Text`. Native captions do not require a MOGRT.

## Rhymx application data

API settings and per-sequence scene-plan metadata are stored in:

```text
%APPDATA%\Rhymx Premiere AI
```

API keys are not embedded in `.prproj` files.

## Validation and packaging

```powershell
npm test
npm run check
npm run package
```

Packaging creates `release/rhymx-premiere-ai-video-cep.zip` at the repository root.

## Troubleshooting

- **Panel is listed but does not open:** inspect `%TEMP%\CEP11-PPRO.log`. `Signature verification failed` means `PlayerDebugMode` is missing from `HKCU\Software\Adobe\CSXS.11`.
- **Premiere bridge error / status remains “Connecting”:** version 1.4.3 uses Adobe's `CSInterface`, a minimal ExtendScript bootstrap, and a Premiere 24-compatible ES3 host module. Close Premiere and replace the complete extension folder. If Premiere still shows old panel code, remove only `%TEMP%\cep_cache\PPRO_24.0.0_com.diriu.rhymx-ai-video.panel`, then restart Premiere.
- **Get an exact connection failure stage:** use **Copy details** in the red connection banner. The result reports the CEP transport, bootstrap probe, full host load, extension path, and Premiere host version separately.
- **Project selection:** select an audio/video clip in Premiere's Project panel or timeline. It needs an open project but no longer requires an active sequence. Timeline actions such as captions, markers, text, and scene placement still require an active sequence.
- **Drag and drop transcription:** drag one local audio or video file from Windows Explorer onto **Drop audio here**. If another application does not expose the file's full path to CEP, use **Choose file**.
- **Pexels matching stops at 40:** this was an old hard-coded search ceiling. Version 1.4.0 removes that ceiling for a 57-scene project, preserves the first 40 matches, resumes only the remaining 17, and keeps partial results if Pexels rate-limits or a network request fails.
- **Replace a scene visual manually:** click **Choose** or **Replace** on the scene, search/preview in Media, then click **Use & place** on the desired result. Rhymx downloads and overwrites only that scene's timeline position.
- **Replacing one scene clears later segments / `setInPoint returned null`:** fixed in 1.4.3. Rhymx sets temporary source in/out points to exactly the target scene duration, accepts Premiere 24's `null` success return, then restores the Project item's original points. This avoids the old full-source overwrite without creating redundant subclips.
- **Pexels files download but do not appear in the timeline:** the current host uses Premiere's video-track overwrite API with seconds, verifies that every requested clip actually appears, and reports the first failed scene instead of claiming success. Remembered download paths are checked and missing files are downloaded again.
- **Many “Rhymx Scene” items appear in the Project panel:** these were subclips created by older builds. Current builds no longer create them. Existing redundant items can be deleted manually after confirming they are not used in a timeline.
- **Media results look like thin strips or do not click:** version 1.4.1 replaces CEP's unreliable `aspect-ratio` sizing with explicit preview/card dimensions. Results use a vertical scroll box at normal panel widths and a horizontal fixed-card scroll box below 590px.
- **YouTube preview button does nothing:** fixed in 1.4.3. Search returned the video identifier as `id` while the old click handler silently required `sourceId`; both forms are now supported. Rhymx immediately shows a resolving state, then plays the temporary `yt-dlp` stream in a native video control.
- **Place the transcription audio:** select or drop the voiceover source, choose the desired Voiceover audio track in Settings, then click **Place voiceover on A#**.
- **Downloads are disabled:** save the active project as a `.prproj` first.
- **DuckDuckGo HTTP 403/429:** its image endpoint is unofficial and may reject or rate-limit non-browser clients. Search falls back to clearly labelled Wikimedia Commons results. Downloads use browser-compatible headers, retry 429/503 twice, and use the result's smaller preview image after a persistent 403/429.
- **YouTube trimming:** use only media you are authorized to download.
