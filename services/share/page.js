// Runs before a published page's own scripts. The page is kept apart from every other site, so the browser
// refuses it storage; with a stand-in that forgets, a page that only remembers a setting still works.
(function () {
  var work = document.currentScript && document.currentScript.dataset.work
  function memory() {
    var data = new Map()
    var api = {
      getItem: function (k) { k = String(k); return data.has(k) ? data.get(k) : null },
      setItem: function (k, v) { data.set(String(k), String(v)) },
      removeItem: function (k) { data.delete(String(k)) },
      clear: function () { data.clear() },
      key: function (i) { return Array.from(data.keys())[i] || null },
    }
    return new Proxy(api, {
      get: function (t, k) { return k === 'length' ? data.size : k in t ? t[k] : typeof k === 'string' && data.has(k) ? data.get(k) : undefined },
      set: function (t, k, v) { data.set(String(k), String(v)); return true },
      deleteProperty: function (t, k) { data.delete(String(k)); return true },
      has: function (t, k) { return k in t || data.has(String(k)) },
      ownKeys: function () { return Array.from(data.keys()) },
      getOwnPropertyDescriptor: function (t, k) { return data.has(String(k)) ? { value: data.get(String(k)), enumerable: true, configurable: true, writable: true } : undefined },
    })
  }
  ;['localStorage', 'sessionStorage'].forEach(function (name) {
    try { void window[name].length } catch (e) {
      try { Object.defineProperty(window, name, { value: memory(), configurable: true }) } catch (e) { /* The page has to do without. */ }
    }
  })
  try { void document.cookie } catch (e) {
    try { Object.defineProperty(document, 'cookie', { get: function () { return '' }, set: function () {}, configurable: true }) } catch (e) { /* Same. */ }
  }

  function badge() {
    if (!work || window.top !== window || !document.body) return
    var host = document.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647'
    var root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = '<style>div{display:flex;align-items:center;gap:8px;padding:5px 6px 5px 11px;border-radius:99px;background:rgba(20,28,26,.72);color:#fff;font:12px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;opacity:.75;transition:opacity .15s}div:hover,div:focus-within{opacity:1}a{color:#fff}button{all:unset;cursor:pointer;width:18px;height:18px;border-radius:9px;text-align:center;line-height:18px}button:focus-visible,a:focus-visible{outline:2px solid #fff}@media print{div{display:none}}</style>' +
      '<div><span>由唐伯虎用户发布</span><a target="_blank" rel="noopener">举报</a><button type="button" aria-label="关闭">×</button></div>'
    root.querySelector('a').href = '/_/report?work=' + encodeURIComponent(work)
    root.querySelector('button').onclick = function () { host.remove() }
    document.body.appendChild(host)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', badge)
  else badge()
})()
