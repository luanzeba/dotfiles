---
name: yoto-playlists
description: Upload albums and audio folders to Yoto Make Your Own playlists (my.yotoplay.com) using the `yoto` CLI. Use when adding music or audiobooks to a Yoto card, converting audio for Yoto, setting playlist cover art or per-track pixel-art icons, or debugging a Yoto upload.
---

# Yoto playlists

```bash
yoto login                                   # once per machine, device-code prompt
yoto album ~/Music/Album                     # title defaults to the folder name
yoto album ~/Music/Album --title "1989" --no-icons
```

`yoto` prints the playlist URL. Each run creates a **new** playlist; it never updates an existing one.

Only files directly inside the given directory are uploaded, ordered by filename. Point at the subfolder when an album ships MP3s in one (`.../Album/Standard Quality MP3`), and combine loose singles by making a directory of symlinks.

## Source files must be MP3 or AAC/M4A

Yoto rejects FLAC and WAV. Converting them is pointless: Yoto re-encodes every upload to ~96 kbps Opus server-side, so a 320 kbps MP3 and a 24-bit FLAC land in the same place. Prefer downloading the MP3 edition.

Per card: 100 tracks, 100 MB / 60 min per track, 500 MB / 5 h total.

## Titles, cover, icons

Track titles come from the `title` tag (falling back to the filename), cover art from the artwork embedded in the first file, and icons from the most-downloaded [yotoicons.com](https://www.yotoicons.com) match for each track title.

Icon auto-pick is literal-minded ("Style" → Gangnam Style, "Clean" → a tooth). When icons matter, use `--no-icons` or fix individual tracks in the web UI, where uploaded icons are reusable under "My Icons".

Editing existing playlists, reordering, and device control are not supported — use [my.yotoplay.com/cards](https://my.yotoplay.com/cards) or [`yoto-cli`](https://github.com/TheBestMoshe/yoto-cli).
