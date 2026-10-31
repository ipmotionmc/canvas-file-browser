/* Standalone interaction prototype. All Agent events and file deliveries are simulated.
   Existing image assets are reused; this page never executes a CLI or writes project files. */
(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const canvas = $('#canvas');
  const world = $('#world');
  const prompt = $('#prompt');
  const files = {
    story: { name: '故事.md', folder: '01_故事与分镜', type: 'doc' },
    csv: { name: '分镜表.csv', folder: '01_故事与分镜', type: 'table' },
    refs: { name: '02_参考素材', folder: '', type: 'folder' },
    station: { name: '海边车站.png', folder: '02_参考素材', type: 'image', still: 0 },
    character: { name: '女主角.png', folder: '02_参考素材', type: 'image', still: 1 },
    letter: { name: '一封来信.png', folder: '02_参考素材', type: 'image', still: 2 },
    train: { name: '末班列车.png', folder: '02_参考素材', type: 'image', still: 3 }
  };
  const shotNames = ['S001_雨夜车站.png', 'S002_女主角.png', 'S003_一封来信.png', 'S004_末班列车.png'];
  shotNames.forEach((name, still) => { files[`output-${still}`] = { name, type: 'image', folder: '03_分镜参考图', still }; });
  const initialPrompt = '根据分镜表和参考素材，为每个镜头生成一张参考图。';
  const sessions = [
    { id: 1, title: '把末班车的故事变成画面', provider: 'Codex', time: '刚刚', refs: ['csv', 'refs'], draft: initialPrompt, messages: [
      { role: 'user', text: '我把故事、分镜表和参考素材放进了项目目录，接下来想做一组有电影感的分镜。' },
      { role: 'agent', provider: 'Codex', text: '可以从这 4 个镜头开始。画面延续参考素材中的冷青雨夜与暖黄灯光，人物、场景和道具保持一致。', type: 'intro' }
    ] },
    { id: 2, title: '统一参考素材的视觉风格', provider: 'Claude Code', time: '20 分钟前', refs: ['refs'], draft: '', messages: [
      { role: 'user', text: '这几张参考图，适合什么样的整体视觉风格？' },
      { role: 'agent', provider: 'Claude Code', text: '用冷青色环境光衬托站台的暖黄灯光。雨水与反光可以贯穿整个短片；人物镜头保留自然肤色，信封则作为温暖、安静的视觉线索。', type: 'reference' }
    ] },
    { id: 3, title: '整理故事与分镜', provider: 'Codex', time: '今天 10:24', refs: ['story', 'csv'], draft: '', messages: [
      { role: 'user', text: '把这个故事拆成几个镜头，保存成普通 CSV，方便我后面修改。' },
      { role: 'agent', provider: 'Codex', text: '分镜表包含镜号、画面描述、景别、时长和参考文件。你可以在画布里查看表格，也可以用其他表格软件继续编辑。', type: 'csv' }
    ] }
  ];
  let activeId = 1;
  let currentView = 'canvas';
  let selected = null;
  let previewFile = null;
  let hasOutputs = false;
  let changesCamera = null;
  let changesCrumb = '';
  let camera = { x: 0, y: 0, scale: 1 };
  let gesture = null;
  let suppressClick = false;
  let cameraTimer;
  let toastTimer;
  let previousSize = { w: canvas.clientWidth, h: canvas.clientHeight };
  const tasks = new Map();
  const active = () => sessions.find(session => session.id === activeId);

  function toast(message) {
    $('#toast').textContent = message;
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 2900);
  }

  function renderCamera(animate = false) {
    clearTimeout(cameraTimer);
    world.classList.toggle('animating', animate);
    world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    $('#zoom-label').textContent = `${Math.round(camera.scale * 100)}%`;
    world.style.setProperty('--label-scale', Math.max(1, 1 / camera.scale));
    world.classList.toggle('overview', camera.scale < .72);
    canvas.style.backgroundPosition = `${camera.x}px ${camera.y}px`;
    canvas.style.backgroundSize = `${22 * Math.max(.6, camera.scale)}px ${22 * Math.max(.6, camera.scale)}px`;
    if (animate) cameraTimer = setTimeout(() => world.classList.remove('animating'), 470);
  }

  function fitRect(rect, animate = true, maxScale = 1.15) {
    const area = canvas.getBoundingClientRect();
    const dockTop = currentView === 'split' ? area.height - 38 : $('.agent-dock').getBoundingClientRect().top - area.top;
    const top = 112;
    const availableHeight = Math.max(140, dockTop - top - 30);
    const availableWidth = Math.max(200, area.width - 74);
    const scale = Math.min(availableWidth / rect.width, availableHeight / rect.height, maxScale);
    camera = { scale, x: area.width / 2 - (rect.x + rect.width / 2) * scale, y: top + availableHeight / 2 - (rect.y + rect.height / 2) * scale };
    renderCamera(animate);
  }

  function groupRect(group) {
    return { x: parseFloat(group.style.left), y: parseFloat(group.style.top), width: group.offsetWidth, height: group.offsetHeight };
  }

  function fitAll(animate = true) {
    const rects = $$('.folder-group').map(groupRect);
    const x = Math.min(...rects.map(r => r.x), 0) - 5;
    const y = Math.min(...rects.map(r => r.y), 0);
    const right = Math.max(...rects.map(r => r.x + r.width), 1340) + 5;
    const bottom = Math.max(...rects.map(r => r.y + r.height), 607);
    fitRect({ x, y, width: right - x, height: bottom - y }, animate);
  }

  function crumb(name = '') {
    $('#folder-crumb').innerHTML = name ? `${icon('chevron')}<span>${escape(name)}</span>` : '';
  }

  function focusFolder(id) {
    if (currentView === 'conversation') setView('canvas');
    if (changesCamera) exitChanges(false);
    const group = document.getElementById(id);
    fitRect(groupRect(group), true, 1.45);
    crumb(group.dataset.folder);
    selectFile(null);
  }

  function home() {
    if (currentView === 'conversation') setView('canvas');
    if (changesCamera) exitChanges(false);
    crumb();
    selectFile(null);
    fitAll();
  }

  function zoom(factor, point) {
    world.classList.remove('animating');
    const scale = Math.max(.25, Math.min(2.6, camera.scale * factor));
    const anchor = point || { x: canvas.clientWidth / 2, y: canvas.clientHeight * .42 };
    camera.x = anchor.x - (anchor.x - camera.x) * scale / camera.scale;
    camera.y = anchor.y - (anchor.y - camera.y) * scale / camera.scale;
    camera.scale = scale;
    renderCamera();
  }

  function showChanges() {
    if (!hasOutputs) return;
    if (currentView === 'conversation') setView('canvas');
    if (!changesCamera) {
      changesCamera = { ...camera };
      changesCrumb = $('#folder-crumb').textContent;
    }
    canvas.classList.add('changes-mode');
    $('#changes-banner').hidden = false;
    selectFile(null);
    crumb('03_分镜参考图');
    fitRect(groupRect($('#group-outputs')), true, 1.6);
  }

  function exitChanges(restore = true) {
    if (!changesCamera) return;
    if (restore) { camera = { ...changesCamera }; renderCamera(true); }
    changesCamera = null;
    canvas.classList.remove('changes-mode');
    $('#changes-banner').hidden = true;
    crumb(changesCrumb);
  }

  function setView(view) {
    const oldWidth = previousSize.w;
    currentView = view;
    $('#canvas').hidden = view === 'conversation';
    $('#conversation').hidden = view === 'canvas';
    $('#split-resizer').hidden = view !== 'split';
    document.body.classList.toggle('conversation-mode', view === 'conversation');
    document.body.classList.toggle('split-mode', view === 'split');
    resizePrompt();
    $$('[data-view]').forEach(button => {
      button.classList.toggle('active', button.dataset.view === view);
      if (button.closest('.view-switch')) button.setAttribute('aria-pressed', String(button.dataset.view === view));
    });
    $('.expand-chat span').textContent = view === 'canvas' ? '展开对话' : view === 'split' ? '专注对话' : '收起对话';
    if (view !== 'conversation') {
      const delta = (canvas.clientWidth - oldWidth) / 2;
      camera.x += delta;
      if (changesCamera) changesCamera.x += delta;
      previousSize = { w: canvas.clientWidth, h: canvas.clientHeight };
      renderCamera();
      $('#split-resizer').setAttribute('aria-valuenow', String(Math.round($('#conversation').getBoundingClientRect().width)));
    }
    if (view !== 'canvas') {
      renderMessages();
      requestAnimationFrame(() => { $('#conversation').scrollTop = $('#conversation').scrollHeight; });
    }
  }

  function openSessions(open) {
    $('#session-drawer').hidden = !open;
    $('.drawer-scrim').hidden = !open;
    $('.session-toggle').setAttribute('aria-expanded', String(open));
    if (open) { renderSessions(); $('.new-session').focus(); }
    else $('.session-toggle').focus();
  }

  function renderSessions() {
    $('.session-count').textContent = sessions.length;
    $('#session-list').innerHTML = sessions.map(session => `<button class="session-item ${session.id === activeId ? 'active' : ''}" data-session="${session.id}" aria-current="${session.id === activeId}"><strong>${escape(session.title)}</strong><small>${escape(session.provider)} · ${session.time}<span class="session-status">${tasks.has(session.id) ? '进行中' : session.completed ? '已交付' : ''}</span></small></button>`).join('');
  }

  function switchSession(id) {
    active().draft = prompt.value;
    activeId = id;
    prompt.value = active().draft;
    resizePrompt();
    renderActive();
    openSessions(false);
    if (currentView === 'conversation') $('#conversation').scrollTop = $('#conversation').scrollHeight;
  }

  function newSession() {
    const id = Math.max(...sessions.map(s => s.id)) + 1;
    sessions.unshift({ id, title: '新的创作会话', provider: active().provider, time: '刚刚', refs: [], draft: '', messages: [] });
    switchSession(id);
    setView('conversation');
    prompt.focus();
  }

  function renderRefs() {
    $('#reference-chips').innerHTML = active().refs.map(key => `<span class="reference-chip">${icon(files[key].type)}<span>${escape(files[key].name)}</span><button data-remove-ref="${key}" title="移除 ${escape(files[key].name)}">${icon('close')}</button></span>`).join('');
  }

  function addReference(key) {
    if (!key || !files[key]) { toast('先选中画布里的文件，再交给 Agent'); return; }
    if (!active().refs.includes(key)) active().refs.push(key);
    renderRefs();
    toast(`已引用 ${files[key].name}`);
    prompt.focus();
  }

  function selectFile(key) {
    selected = key;
    $$('.file-node').forEach(node => node.classList.toggle('selected', node.dataset.file === key));
    $('#selection-tools').hidden = !key;
    $('#selection-name').textContent = key ? files[key].name : '';
  }

  function preview(key) {
    if (!key) return;
    previewFile = key;
    const file = files[key];
    $('#preview-title').textContent = file.name;
    $('#preview-icon use').setAttribute('href', `#i-${file.type}`);
    $('#preview-path').textContent = `末班车 / ${file.folder} / ${file.name}`;
    if (file.type === 'image') $('#preview-content').innerHTML = `<div class="film-still still-${file.still}" role="img" aria-label="${escape(file.name)}"></div>`;
    else if (key === 'csv') renderCsv('table');
    else $('#preview-content').innerHTML = `<article class="full-story"><span class="eyebrow">THE LAST TRAIN</span><h2>有些话，要赶在末班车之前。</h2><p>她回到海边的小站，手里的信已被雨水打湿。远处，一束暖黄的灯光穿过雨幕。</p><p>广播说，这是今晚最后一班列车。她低头看了看信封，又望向铁轨的尽头。</p><p>车门打开的那一刻，她终于做了决定。</p><small>01 — 雨夜 · 车站</small></article>`;
    if (!$('#preview-dialog').open) $('#preview-dialog').showModal();
  }

  function renderCsv(mode) {
    const rows = [
      ['S001', '雨夜，海边小站的灯亮着', '全景', '4', '海边车站.png'],
      ['S002', '她攥紧信封，望向轨道尽头', '中景', '3', '女主角.png'],
      ['S003', '雨水滴在信封上', '特写', '2', '一封来信.png'],
      ['S004', '末班列车缓缓驶入站台', '全景', '5', '末班列车.png']
    ];
    const header = ['镜号', '画面描述', '景别', '时长(秒)', '参考文件'];
    const raw = [header, ...rows].map(row => row.join(',')).join('\n');
    $('#preview-content').innerHTML = `<div class="preview-tabs"><button data-csv="table" class="${mode === 'table' ? 'active' : ''}">${icon('table')}表格</button><button data-csv="raw" class="${mode === 'raw' ? 'active' : ''}">CSV 原文</button></div>${mode === 'table' ? `<table class="full-table"><thead><tr>${header.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<pre class="csv-raw">${escape(raw)}</pre>`}<p class="preview-hint">同一个 CSV 文件，可以在画布里读，也可以交给 Agent 继续创作。</p>`;
  }

  function setProviderMenu(open) {
    $('#provider-menu').hidden = !open;
    $('#provider-toggle').setAttribute('aria-expanded', String(open));
  }

  function renderActive() {
    const session = active();
    $('#provider-name').textContent = session.provider;
    const mark = $('#provider-toggle .provider-mark');
    mark.textContent = session.provider === 'Codex' ? 'C' : '✳';
    mark.classList.toggle('claude', session.provider !== 'Codex');
    $$('[data-provider]').forEach(button => { $('.provider-check', button).hidden = button.dataset.provider !== session.provider; });
    $('#provider-toggle').disabled = tasks.has(session.id);
    $('#conversation-title').textContent = session.title;
    renderRefs();
    renderActivity();
    renderSessions();
    renderMessages();
  }

  function outputSummary() {
    return `<div class="result-summary"><div><span>${icon('folder')}03_分镜参考图</span><span>4 张参考图</span></div><div class="result-images">${shotNames.map((name, index) => `<div><div class="film-still still-${index}"></div><span>${escape(name)}</span></div>`).join('')}</div><button data-action="changes">在画布中查看本轮交付 ${icon('chevron')}</button></div>`;
  }

  function renderMessages() {
    const session = active();
    const thread = $('#conversation');
    const followLatest = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 100;
    if (!session.messages.length) {
      $('#message-list').innerHTML = `<div class="message agent"><div class="message-heading">${icon('spark')}从一个想法开始</div><p>描述想做的内容，或回到画布选择几个文件交给 Agent。</p><div class="message-path">${icon('folder')}创作项目 / 末班车</div></div>`;
      return;
    }
    $('#message-list').innerHTML = session.messages.map(message => {
      if (message.role === 'user') return `<div class="message user">${escape(message.text)}</div>`;
      let extra = '';
      if (message.type === 'intro') extra = `<div class="message-path">${icon('table')}分镜表.csv <span>·</span> ${icon('folder')}02_参考素材</div><p class="preview-hint">发送下方任务，体验一次模拟交付。</p>`;
      if (message.type === 'reference') extra = `<button class="message-path" data-focus="group-refs">${icon('folder')}在画布中查看参考素材 ${icon('chevron')}</button>`;
      if (message.type === 'csv') extra = `<button class="message-path" data-preview="csv">${icon('table')}查看分镜表.csv ${icon('chevron')}</button>`;
      if (message.type === 'delivery') extra = outputSummary();
      if (message.type === 'task') {
        const labels = ['读取分镜表 · 4 个镜头', '参考角色、场景与道具', '生成分镜参考图', '保存到 03_分镜参考图'];
        extra = `<ul class="step-list">${labels.map((label, index) => `<li class="${index > message.step ? 'pending' : ''}">${icon(index < message.step ? 'check' : 'clock')}${label}${index === message.step ? '…' : ''}</li>`).join('')}</ul><div class="task-progress"><span style="width:${(message.step + 1) * 23}%"></span></div>`;
      }
      return `<div class="message agent"><div class="message-heading"><span class="provider-mark ${message.provider !== 'Codex' ? 'claude' : ''}">${message.provider === 'Codex' ? 'C' : '✳'}</span>${escape(message.provider)}<time>演示会话</time></div><p>${escape(message.text)}</p>${extra}</div>`;
    }).join('');
    if (currentView !== 'canvas' && followLatest) requestAnimationFrame(() => { thread.scrollTop = thread.scrollHeight; });
  }

  function renderActivity() {
    const session = active();
    const task = tasks.get(session.id);
    const strip = $('#activity-strip');
    strip.classList.toggle('running', !!task);
    strip.classList.toggle('complete', !!session.completed && !task);
    $('#activity-text').textContent = task ? task.label : session.completed ? '分镜参考图已交付 · 4 个文件' : session.stopped ? '任务已停止，可以修改要求后继续' : session.id === 1 ? '参考素材已就绪，继续把故事变成画面' : '在同一个目录里，继续这段创作';
    $('.activity-result').hidden = !session.completed || !!task;
    $('#send-button').innerHTML = task ? '<span style="width:10px;height:10px;border-radius:2px;background:currentColor"></span>' : icon('up');
    $('#send-button').title = task ? '停止模拟任务' : '发送任务 · Enter';
    $('#send-button').setAttribute('aria-label', task ? '停止模拟任务' : '发送任务');
    $('#send-button').disabled = !task && !prompt.value.trim();
    $('#provider-toggle').disabled = !!task;
  }

  function deliverOutputs() {
    hasOutputs = true;
    $('#group-outputs').classList.add('has-output');
    $('#output-count').textContent = '4 项';
    $('#output-body').innerHTML = shotNames.map((name, index) => `<article class="file-node image-node output-node" data-file="output-${index}" tabindex="0" role="button" aria-label="${escape(name)}，双击预览" style="left:${index % 2 === 0 ? 17 : 172}px;top:${index < 2 ? 20 : 167}px;width:135px;animation-delay:${index * .09}s"><div class="film-still still-${index}" role="img" aria-label="${escape(name)}"><span class="new-label">NEW</span></div><div class="file-caption"><span>${escape(name)}</span></div></article>`).join('');
    $('.changes-button').hidden = false;
  }

  function runTask() {
    const session = active();
    if (tasks.has(session.id)) { stopTask(session.id); return; }
    const text = prompt.value.trim();
    if (!text) return;
    if (session.title === '新的创作会话') session.title = text.length > 18 ? `${text.slice(0, 18)}…` : text;
    session.stopped = false;
    session.messages.push({ role: 'user', text });
    const message = { role: 'agent', provider: session.provider, type: 'task', step: 0, text: '开始演示：根据分镜与参考素材生成 4 张参考图，结果保存在项目目录中。' };
    session.messages.push(message);
    prompt.value = '';
    session.draft = '';
    resizePrompt();
    const labels = ['正在读取分镜表 · 4 个镜头', '正在参考角色、场景与道具', '正在生成参考图 · 2 / 4', '正在整理交付文件 · 4 / 4'];
    const task = { step: 0, label: labels[0], message, timer: null };
    tasks.set(session.id, task);
    task.timer = setInterval(() => {
      task.step += 1;
      if (task.step < 4) {
        task.label = labels[task.step];
        message.step = task.step;
      } else {
        clearInterval(task.timer);
        tasks.delete(session.id);
        session.completed = true;
        session.time = '刚刚';
        message.type = 'delivery';
        message.text = '4 张分镜参考图已就绪，分别对应车站、人物、信封与列车。你可以在画布里逐张查看，再把需要调整的文件交给我。';
        deliverOutputs();
        if (session.id !== activeId) toast(`「${session.title}」已完成模拟交付`);
      }
      if (session.id === activeId) { renderActivity(); renderMessages(); }
      renderSessions();
    }, 1650);
    renderActive();
    if (currentView !== 'canvas') requestAnimationFrame(() => { $('#conversation').scrollTop = $('#conversation').scrollHeight; });
  }

  function stopTask(id) {
    const task = tasks.get(id);
    if (!task) return;
    clearInterval(task.timer);
    tasks.delete(id);
    task.message.type = 'stopped';
    task.message.text = '任务已停止。本次没有交付新的文件，可以修改要求后再试。';
    sessions.find(s => s.id === id).stopped = true;
    renderActive();
    toast('已停止模拟任务');
  }

  function resizePrompt() {
    prompt.style.height = 'auto';
    prompt.style.height = `${Math.max(25, Math.min(prompt.scrollHeight, 110))}px`;
  }

  function suggest() {
    prompt.value = initialPrompt;
    active().draft = initialPrompt;
    active().refs = ['csv', 'refs'];
    resizePrompt();
    renderRefs();
    renderActivity();
    prompt.focus();
    toast('任务已准备好，点击发送开始演示');
  }

  document.addEventListener('click', event => {
    if (suppressClick) { suppressClick = false; event.preventDefault(); return; }
    const action = event.target.closest('[data-action]')?.dataset.action;
    const button = event.target.closest('button');
    if (!event.target.closest('.provider-wrap')) setProviderMenu(false);
    if (button?.dataset.view) setView(button.dataset.view);
    if (button?.dataset.focus) focusFolder(button.dataset.focus);
    if (button?.dataset.session) switchSession(Number(button.dataset.session));
    if (button?.dataset.removeRef) { active().refs = active().refs.filter(key => key !== button.dataset.removeRef); renderRefs(); }
    if (button?.dataset.csv) renderCsv(button.dataset.csv);
    if (button?.dataset.preview) preview(button.dataset.preview);
    if (button?.dataset.provider) {
      active().provider = button.dataset.provider;
      setProviderMenu(false);
      renderActive();
    }
    if (button?.id === 'provider-toggle') setProviderMenu($('#provider-menu').hidden);
    const actions = {
      home, sessions: () => openSessions($('#session-drawer').hidden),
      'close-sessions': () => openSessions(false), 'new-session': newSession,
      'zoom-in': () => zoom(1.2), 'zoom-out': () => zoom(1 / 1.2),
      changes: showChanges, 'exit-changes': () => exitChanges(),
      reference: () => addReference(selected), 'add-context': () => addReference(selected),
      preview: () => preview(selected), deselect: () => selectFile(null),
      'close-preview': () => $('#preview-dialog').close(),
      'reference-preview': () => { $('#preview-dialog').close(); addReference(previewFile); },
      'expand-chat': () => setView(currentView === 'conversation' ? 'canvas' : 'conversation'), suggest
    };
    if (action && actions[action]) actions[action]();
    const node = event.target.closest('.file-node');
    if (node && !button) selectFile(node.dataset.file);
  });

  canvas.addEventListener('dblclick', event => {
    const node = event.target.closest('.file-node');
    if (node) preview(node.dataset.file);
  });

  canvas.addEventListener('wheel', event => {
    if (event.target.closest('button')) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoom(Math.exp(-event.deltaY * .0018), { x: event.clientX - rect.left, y: event.clientY - rect.top });
  }, { passive: false });

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('#selection-tools, .canvas-controls, #changes-banner, .canvas-heading')) return;
    const file = event.target.closest('.file-node');
    const header = event.target.closest('.group-header');
    if (event.target.closest('button') && !event.target.closest('.folder-name')) return;
    const element = file || header?.closest('.folder-group');
    gesture = { element, startX: event.clientX, startY: event.clientY, x: element ? parseFloat(element.style.left) : camera.x, y: element ? parseFloat(element.style.top) : camera.y, moved: false, pointer: event.pointerId };
  });

  canvas.addEventListener('pointermove', event => {
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true;
    if (!canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
    world.classList.remove('animating');
    if (gesture.element) {
      const isFile = gesture.element.classList.contains('file-node');
      gesture.element.classList.add('dragging');
      gesture.element.style.left = `${Math.max(isFile ? 12 : -1200, gesture.x + dx / camera.scale)}px`;
      gesture.element.style.top = `${Math.max(isFile ? 12 : -900, gesture.y + dy / camera.scale)}px`;
      if (isFile) {
        const group = gesture.element.closest('.folder-group');
        group.style.width = `${Math.max(group.offsetWidth, parseFloat(gesture.element.style.left) + gesture.element.offsetWidth + 20)}px`;
        group.style.height = `${Math.max(group.offsetHeight, parseFloat(gesture.element.style.top) + gesture.element.offsetHeight + 65)}px`;
      }
    } else {
      camera.x = gesture.x + dx;
      camera.y = gesture.y + dy;
      canvas.classList.add('panning');
      renderCamera();
    }
  });

  function finishGesture(event) {
    if (!gesture) return;
    suppressClick = gesture.moved;
    // Capture starts only after movement, so ordinary clicks and double-clicks
    // still target the file or folder, rather than being retargeted to the canvas.
    if (!gesture.moved && !gesture.element) selectFile(null);
    gesture.element?.classList.remove('dragging');
    canvas.classList.remove('panning');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    gesture = null;
    // Do not let a cancelled gesture swallow an unrelated subsequent control click.
    setTimeout(() => { suppressClick = false; }, 0);
  }
  canvas.addEventListener('pointerup', finishGesture);
  canvas.addEventListener('pointercancel', finishGesture);

  $('#prompt-form').addEventListener('submit', event => { event.preventDefault(); runTask(); });
  prompt.addEventListener('input', () => { active().draft = prompt.value; resizePrompt(); renderActivity(); });
  prompt.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); runTask(); }
  });
  document.addEventListener('keydown', event => {
    const isInput = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j' && !$('#preview-dialog').open) { event.preventDefault(); setView(currentView === 'conversation' ? 'canvas' : 'conversation'); }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n' && !$('#preview-dialog').open) { event.preventDefault(); newSession(); }
    if (event.key === 'Escape' && !$('#preview-dialog').open) {
      if (!$('#session-drawer').hidden) openSessions(false);
      else if (!$('#provider-menu').hidden) setProviderMenu(false);
      else if (changesCamera) exitChanges();
      else selectFile(null);
    }
    if (!isInput && (event.key === 'Enter' || event.key === ' ')) {
      const file = document.activeElement?.closest('.file-node');
      if (file) { event.preventDefault(); selectFile(file.dataset.file); preview(file.dataset.file); }
    }
  });
  $('#preview-dialog').addEventListener('click', event => { if (event.target === $('#preview-dialog')) $('#preview-dialog').close(); });
  function resizeSidebar(width) {
    const maxWidth = Math.max(300, Math.min(560, $('#workspace').clientWidth - 280));
    const actual = Math.max(300, Math.min(maxWidth, width));
    document.documentElement.style.setProperty('--chat-width', `${actual}px`);
    resizePrompt();
    const nextWidth = canvas.clientWidth;
    const delta = (nextWidth - previousSize.w) / 2;
    camera.x += delta;
    if (changesCamera) changesCamera.x += delta;
    previousSize.w = nextWidth;
    $('#split-resizer').setAttribute('aria-valuenow', String(Math.round(actual)));
    $('#split-resizer').setAttribute('aria-valuemax', String(maxWidth));
    renderCamera();
  }
  const resizer = $('#split-resizer');
  let resizing = false;
  resizer.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    resizing = true;
    resizer.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-sidebar');
  });
  resizer.addEventListener('pointermove', event => {
    if (resizing) resizeSidebar($('#workspace').getBoundingClientRect().right - event.clientX);
  });
  const finishResize = () => { resizing = false; document.body.classList.remove('resizing-sidebar'); };
  resizer.addEventListener('pointerup', finishResize);
  resizer.addEventListener('pointercancel', finishResize);
  resizer.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    resizeSidebar($('#conversation').getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 20 : -20));
  });
  // Preserve the same world point when panels or the browser are resized.
  window.addEventListener('resize', () => {
    if (currentView === 'conversation') return;
    const next = { w: canvas.clientWidth, h: canvas.clientHeight };
    camera.x += (next.w - previousSize.w) / 2;
    camera.y += (next.h - previousSize.h) / 2;
    previousSize = next;
    renderCamera();
  });
  renderActive();
  resizePrompt();
  requestAnimationFrame(() => fitAll(false));
})();
