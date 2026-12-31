package works

import (
	"path"
	"strings"
)

// What browsers are told a file is. The list is ours: the system's differs between machines.
var types = map[string]string{
	".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
	".json": "application/json", ".map": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm",
	".xml": "application/xml", ".txt": "text/plain", ".md": "text/plain", ".csv": "text/plain", ".srt": "text/plain", ".vtt": "text/vtt",
	".glsl": "text/plain", ".vert": "text/plain", ".frag": "text/plain", ".geojson": "application/json",
	".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon", ".heic": "image/heic",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
	".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac",
	".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
	".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".pdf": "application/pdf", ".zip": "application/zip",
}

// extension is the part of a name that says its type, "" when it says none that we know.
func extension(name string) string {
	ext := strings.ToLower(path.Ext(name))
	if _, known := types[ext]; !known {
		return ""
	}
	return ext
}

func mimeOf(ext string) string {
	if t := types[ext]; t != "" {
		return t
	}
	return "application/octet-stream"
}

func isPage(ext string) bool { return ext == ".html" || ext == ".htm" }

// runs says whether a browser runs scripts in a file that is opened by itself.
func runs(ext string) bool { return isPage(ext) || ext == ".svg" || ext == ".xml" }

// large kinds may come straight from the storage. Style sheets and scripts may not: what they refer to is
// looked up next to where they came from.
func large(ext string) bool {
	t := mimeOf(ext)
	return !runs(ext) && (strings.HasPrefix(t, "image/") || strings.HasPrefix(t, "video/") || strings.HasPrefix(t, "audio/") ||
		t == "application/pdf" || t == "application/zip" || t == "model/gltf-binary" || t == "application/octet-stream")
}
