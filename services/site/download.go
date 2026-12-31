package main

import (
	"net/http"
	"regexp"
)

// Installers are served by the CDN, next to the Mac updates. This route only
// exists so each download passes through the site once and lands in its access
// log, where the download statistics count it, and in the statistics. It never redirects anywhere but
// these fixed files, so it cannot be used to send people elsewhere.
const installerOrigin = "https://oss.zqyd.setbug.com/bohu/beta/"

var releaseVersion = regexp.MustCompile(`^(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})$`)

func installerURL(platform, version string) (string, bool) {
	if !releaseVersion.MatchString(version) {
		return "", false
	}
	switch platform {
	case "mac":
		return installerOrigin + "macos-arm64/Bohu-mac-" + version + "-arm64.dmg", true
	case "windows":
		return installerOrigin + "windows-x64/Bohu-win-" + version + "-x64.exe", true
	}
	return "", false
}

func (s *Server) download(w http.ResponseWriter, r *http.Request) {
	url, ok := installerURL(r.PathValue("platform"), r.URL.Query().Get("v"))
	if !ok {
		fail(w, 404, "not_found", "没有这个安装包")
		return
	}
	if r.Method == http.MethodGet { // not a HEAD, which only asks
		s.countDownload(r.Context(), r.PathValue("platform"), r.URL.Query().Get("v"))
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, url, http.StatusFound)
}
