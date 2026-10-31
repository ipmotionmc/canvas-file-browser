/* Prototype directory lifecycle. Metadata stays mounted; previews are mounted on demand.
   Detached preview fragments are an in-memory demo cache, not filesystem IO. */
(() => {
  const records = new Map();
  let config = null;
  let releaseTimer = null;
  let updating = false;

  function queryAll(selector, root = document) {
    const found = [...root.querySelectorAll(selector)];
    for (const record of records.values()) {
      if (!record.mounted && record.node.isConnected && (root === document || root.contains(record.node))) {
        found.push(...record.fragment.querySelectorAll(selector));
      }
    }
    return found;
  }
  function query(selector, root = document) {
    return queryAll(selector, root)[0] || null;
  }
  function mount(record) {
    if (record.mounted) return;
    record.node.replaceChildren(record.fragment);
    record.node.style.height = record.originalHeight;
    record.node.removeAttribute('aria-label');
    record.node.classList.remove('preview-dormant');
    record.node.classList.add('preview-arriving');
    setTimeout(() => record.node.classList.remove('preview-arriving'), 240);
    record.mounted = true;
    record.node.dataset.previewState = 'mounted';
  }
  function release(record) {
    if (!record.mounted) return;
    const { node } = record;
    node.style.height = node.offsetHeight + 'px';
    while (node.firstChild) record.fragment.append(node.firstChild);
    node.classList.add('preview-dormant');
    node.setAttribute('aria-label', node.dataset.path || '目录内容');
    record.mounted = false;
    node.dataset.previewState = 'cached';
  }
  function register() {
    for (const [node] of records) if (!node.isConnected) records.delete(node);
    for (const group of document.querySelectorAll('.folder-group')) {
      if (!group.querySelector(':scope > .directory-surface')) {
        const surface = document.createElement('div');
        surface.className = 'directory-surface';
        surface.setAttribute('aria-hidden', 'true');
        group.prepend(surface);
        const summary = document.createElement('button');
        summary.className = 'directory-summary';
        summary.dataset.action = 'focus-group';
        summary.dataset.target = group.dataset.group;
        summary.setAttribute('aria-label', '进入' + group.querySelector('.group-title strong').textContent);
        group.append(summary);
      }
    }
    for (const node of document.querySelectorAll('.spatial-node,.output-placeholder')) {
      if (!records.has(node)) {
        records.set(node, {node, fragment: document.createDocumentFragment(), mounted: true,
          originalHeight: node.style.height, idleSince: null});
        node.dataset.previewState = 'mounted';
      }
    }
  }
  function updateCover(group) {
    const key = group.dataset.group;
    const files = [...group.querySelectorAll('[data-node]')].filter(n => n.closest('.folder-group') === group);
    const childDirs = [...group.querySelectorAll('.folder-group')].filter(g => g.parentElement.closest('.folder-group') === group);
    const count = files.length + ' 个文件' + (childDirs.length ? ' · ' + childDirs.length + ' 个目录' : '');
    const first = files[0]?.dataset.path || '等待新的作品';
    const label = key === 'script' ? (query('#row-count')?.textContent || '0') + ' 个分镜' : count;
    const kind = {script:'table',reference:'image',character:'image',output:'film',code:'code'}[key] || 'folder';
    const still = key === 'character' ? 1 : key === 'reference' ? 0 : key === 'output' && files.length ? 3 : null;
    const summary = group.querySelector(':scope > .directory-summary');
    const signature = JSON.stringify([label,first,still]);
    if (summary.dataset.signature === signature) return;
    summary.dataset.signature = signature;
    summary.replaceChildren();
    const visual = document.createElement('span');
    visual.className = 'summary-visual' + (still !== null ? ' summary-photo' : ' summary-' + kind);
    if (still !== null) {
      const picture = document.createElement('span');
      picture.className = 'cover-picture film-still still-' + still;
      visual.append(picture);
    }
    if (still === null) {
      visual.innerHTML = '<svg aria-hidden="true"><use href="#i-' + kind + '"/></svg><i></i><i></i><i></i>';
    }
    const meta = document.createElement('strong'); meta.textContent = label;
    const filename = document.createElement('span'); filename.className = 'summary-filename'; filename.textContent = first;
    const hint = document.createElement('span'); hint.className = 'summary-enter'; hint.textContent = '进入目录 ↗';
    summary.append(visual, meta, filename, hint);
  }
  function update() {
    if (!config || updating) return;
    updating = true;
    clearTimeout(releaseTimer);
    const c = config.getCamera();
    const modes = new Map();
    const now = performance.now();
    let pending = false;
    for (const group of document.querySelectorAll('.folder-group')) {
      const r = config.getBounds(group);
      const x = c.x + r.x * c.scale, y = c.y + r.y * c.scale;
      const w = r.width * c.scale, h = r.height * c.scale;
      const visible = x + w > -100 && y + h > -100 && x < config.stage.clientWidth + 100 && y < config.stage.clientHeight + 100;
      const parent = group.parentElement.closest('.folder-group');
      const ancestorOpen = !parent || modes.get(parent) === 'detail';
      const threshold = Number(group.dataset.expandPx) || 220;
      const slack = group.dataset.view === 'detail' ? 22 : 0;
      const editing = group.contains(document.activeElement) && document.activeElement?.matches('input,[contenteditable="true"]');
      const detail = visible && ancestorOpen && (editing || (w >= threshold - slack && h >= 116 - slack));
      const mode = !visible ? 'outside' : detail ? 'detail' : 'summary';
      group.dataset.view = mode;
      group.dataset.parentClosed = String(!ancestorOpen);
      group.style.setProperty('--directory-label-size', Math.min(24, Math.max(13, 10 / c.scale)) + 'px');
      updateCover(group);
      modes.set(group, mode);
    }
    for (const record of records.values()) {
      const group = record.node.closest('.folder-group');
      const wanted = modes.get(group) === 'detail';
      record.node.classList.toggle('preview-muted', !wanted);
      record.node.inert = !wanted;
      if (wanted) {
        record.idleSince = null;
        mount(record);
      } else {
        record.idleSince ??= now;
        if (now - record.idleSince >= 350) release(record);
        else if (record.mounted) pending = true;
      }
    }
    for (const [group, mode] of modes) {
      const mounted = [...records.values()].some(r => r.node.closest('.folder-group') === group && r.mounted);
      group.dataset.loadState = mode === 'detail' ? 'mounted' : mounted ? 'pending-release' : 'cached';
    }
    updating = false;
    if (pending) releaseTimer = setTimeout(update, 370);
  }
  window.directoryRuntime = {
    query, queryAll, update,
    refresh() { if (config) { register(); update(); } },
    init(options) { config = options; register(); update(); }
  };
})();
