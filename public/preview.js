const panel = document.querySelector('#app-preview');
const toggle = document.querySelector('#preview-toggle');
const select = panel.querySelector('select');
const frame = panel.querySelector('iframe');
const canvas = panel.querySelector('canvas');
const context = canvas.getContext('2d');
const stage = panel.querySelector('.preview-stage');
const toolbar = panel.querySelector('.preview-toolbar');
const form = panel.querySelector('form');
const note = form.querySelector('textarea');
const status = form.querySelector('[role="status"]');
const empty = panel.querySelector('.preview-empty');
const address = panel.querySelector('.preview-address');
const draw = panel.querySelector('[data-action="draw"]');
const undo = panel.querySelector('[data-action="undo"]');
const clear = panel.querySelector('[data-action="clear"]');
const open = panel.querySelector('a');
const submit = form.querySelector('button');
const localHost = ['localhost', '127.0.0.1'].includes(location.hostname);
let previews = [];
let session;
let selected;
let loadedTask;
let frameUrl;
let marks = [];
let pointer;
let drawingSize;
let sending = false;
const seen = new Set();

function show(visible) {
  panel.hidden = !visible;
  toggle.setAttribute('aria-expanded', String(visible));
  renderSelection();
  if (visible && matchMedia('(max-width:760px)').matches) panel.scrollIntoView({ block: 'start' });
}

function paint() {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = 3;
  context.strokeStyle = '#c44b16';
  context.fillStyle = '#c44b16';
  marks.forEach((stroke, index) => {
    const [x, y] = stroke[0].map((value, i) => value / 1000 * (i ? height : width));
    context.beginPath();
    context.moveTo(x, y);
    for (const [px, py] of stroke.slice(1)) context.lineTo(px / 1000 * width, py / 1000 * height);
    context.stroke();
    context.beginPath();
    context.arc(x, y, 9, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#fff';
    context.font = 'bold 10px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(index + 1), x, y);
    context.fillStyle = '#c44b16';
  });
  undo.disabled = clear.disabled = !marks.length;
}

function setDrawing(enabled) {
  canvas.dataset.drawing = String(enabled);
  draw.setAttribute('aria-pressed', String(enabled));
  draw.textContent = enabled ? 'Done drawing' : 'Draw';
  if (!enabled) pointer = undefined;
}

function resetMarks() {
  marks = [];
  pointer = undefined;
  drawingSize = undefined;
  paint();
}

function renderSelection() {
  const item = previews.find(preview => preview.id === selected);
  select.value = item?.id ?? '';
  select.hidden = !previews.length || !localHost;
  toolbar.hidden = stage.hidden = form.hidden = !item || !localHost;
  empty.hidden = !!item && localHost;
  if (!localHost) empty.textContent = 'Open Office on the computer running the app to use its local preview.';
  const target = item && localHost && !panel.hidden ? new URL(item.url) : undefined;
  if (target) target.hostname = 'preview.localhost';
  const next = target?.href;
  if (next !== frameUrl || loadedTask !== item?.id) {
    loadedTask = item?.id;
    frameUrl = next;
    if (next) frame.src = next;
    else frame.removeAttribute('src');
    setDrawing(false);
    resetMarks();
    note.value = '';
    status.textContent = '';
  }
  if (item && next) {
    address.textContent = item.url;
    open.href = item.url;
    submit.textContent = `Send to ${item.agent}`;
    submit.disabled = sending;
  } else address.textContent = '';
}

function sync(nextSession, tasks, agents) {
  const firstLoad = session !== nextSession;
  if (firstLoad) {
    session = nextSession;
    selected = undefined;
    previews = [];
    seen.clear();
    show(false);
  }
  if (!session) { previews = []; renderSelection(); return; }
  const byId = new Map(agents.map(agent => [agent.id, agent.name]));
  const next = tasks.filter(task => task.previewUrl && byId.has(task.agentId))
    .map(task => ({ id: task.id, url: task.previewUrl, title: task.title, agent: byId.get(task.agentId) }));
  if (JSON.stringify(previews) !== JSON.stringify(next) || firstLoad) {
    previews = next;
    select.replaceChildren(...previews.map(item => new Option(`${item.agent} · ${item.title}`, item.id)));
  }
  const published = previews.filter(item => !seen.has(item.id));
  for (const item of published) seen.add(item.id);
  if (published.length && !firstLoad && localHost) {
    selected = published.at(-1).id;
    show(true);
  } else if (!previews.some(item => item.id === selected)) selected = previews.at(-1)?.id;
  renderSelection();
}

toggle.addEventListener('click', () => show(panel.hidden));
panel.querySelector('[data-action="close"]').addEventListener('click', () => show(false));
select.addEventListener('change', () => {
  selected = select.value;
  resetMarks();
  note.value = '';
  status.textContent = '';
  renderSelection();
});
panel.querySelector('[data-action="reload"]').addEventListener('click', () => {
  if (frameUrl) frame.src = frameUrl;
  resetMarks();
});
frame.addEventListener('load', () => {
  if (marks.length) {
    resetMarks();
    status.textContent = 'The preview navigated. Draw again on the current page.';
  }
});
draw.addEventListener('click', () => setDrawing(canvas.dataset.drawing !== 'true'));
undo.addEventListener('click', () => { marks.pop(); paint(); });
clear.addEventListener('click', resetMarks);
new ResizeObserver(() => {
  if (marks.length && drawingSize &&
      (canvas.clientWidth !== drawingSize.width || canvas.clientHeight !== drawingSize.height)) {
    resetMarks();
    status.textContent = 'The preview resized. Draw again to mark the current layout.';
  } else paint();
}).observe(stage);

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]
    .map(value => Math.round(Math.max(0, Math.min(1, value)) * 1000));
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer !== undefined || marks.length >= 20) return;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  drawingSize ??= { width: canvas.clientWidth, height: canvas.clientHeight };
  marks.push([point(event)]);
  paint();
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer) return;
  const stroke = marks.at(-1);
  if (!stroke || stroke.length >= 80) return;
  const next = point(event), last = stroke.at(-1);
  if (Math.hypot(next[0] - last[0], next[1] - last[1]) >= 8) { stroke.push(next); paint(); }
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (event.pointerId === pointer) pointer = undefined; });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const item = previews.find(preview => preview.id === selected);
  if (!item || sending || !note.value.trim()) return;
  const submittedSession = session;
  const drawing = { ...(marks.length ? drawingSize : { width: canvas.clientWidth, height: canvas.clientHeight }), strokes: marks };
  sending = true;
  submit.disabled = true;
  status.textContent = 'Sending…';
  try {
    const response = await fetch(`/api/tasks/${encodeURIComponent(item.id)}/preview-feedback?sessionId=${encodeURIComponent(session)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: item.url, note: note.value, drawing }),
    });
    const result = await response.json();
    if (session !== submittedSession || selected !== item.id) return;
    if (!response.ok) throw new Error(result.error || 'Could not send feedback.');
    note.value = '';
    resetMarks();
    setDrawing(false);
    status.textContent = `Queued for ${item.agent}.`;
  } catch (error) {
    if (session === submittedSession && selected === item.id) status.textContent = error.message;
  } finally {
    sending = false;
    submit.disabled = false;
  }
});

window.OfficePreview = { sync };
render();
