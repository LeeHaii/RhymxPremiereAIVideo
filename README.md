# Rhymx Premiere AI Video

A dockable Premiere Pro CEP extension for Groq transcription, native captions, MOGRT text, AI video scenes, Pexels matching, YouTube trimming, and media search/import.

Premiere remains responsible for editing and rendering. Rhymx automatically detects the open Premiere project and active sequence. Downloaded assets are saved beside the `.prproj` file under `Media/<source>` and imported into matching Premiere bins such as `Media/Youtube` and `Media/Pexels Videos`.

Version 1.4.3 accepts Premiere 24's successful-but-`null` source-point return values, fixes the silent YouTube preview click caused by mismatched result IDs, and retries rate-limited image downloads before falling back to their preview image. It retains safe source-trimmed replacement, the native `yt-dlp` preview, long-form YouTube filtering, and the clearly labelled DuckDuckGo/Wikimedia fallback.

See the [extension installation and usage guide](./com.diriu.rhymx-ai-video/README.md).
