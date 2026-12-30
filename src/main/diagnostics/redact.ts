/** Logs are made to be sent to someone else. Keys never go in, and the name of the computer's user is left out of paths. */
export function redactor(home: string) {
  const variants = home.length > 3 ? [...new Set([home, home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\'), encodeURI(home), encodeURIComponent(home)])].sort((a, b) => b.length - a.length) : []
  return (text: string) => {
    for (const path of variants) text = text.replaceAll(path, '~')
    return text
      .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi, '$1 ***')
      .replace(/\b(sk|pk|ak|rk|ghp|gho|github_pat|xox[a-z])[-_][\w-]{8,}/g, '$1-***')
      .replace(/\beyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?/g, '***')
      .replace(/((?:api[-_]?key|access[-_]?key(?:[-_]?id)?|secret(?:[-_]?key)?|token|password|passwd|authorization|cookie|signature|credential)\\?["']?\s*[:=]\s*\\?["']?)(?!\*\*\*|Bearer|Basic)[^\s"'\\,;}&]+/gi, '$1***')
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '***@***')
  }
}
