'use strict';

// La URL de la Lambda se lee de .env (clave LAMBDA_URL).
// config.env lo genera el build de Amplify (algunos hosts no publican archivos que empiezan con punto)
const ENV_PATHS = ['config.env', '../.env', '/.env', '.env'];
const REQUEST_TIMEOUT_MS = 120000;
const MAX_LEN = 2000;
const COUNTER_FROM = 1500;
const CONFIRM_MS = 4000;
const NOTICE = 'Cada pregunta se consulta de forma independiente a la base de conocimiento. Al cerrar el navegador se perderán todos los chats.';
const SUGGESTIONS = [
  '¿Qué es Código Facilito?',
  '¿Qué cursos y rutas de aprendizaje ofrece?',
  '¿Qué certificaciones puedo preparar?',
  '¿Qué son los bootcamps en vivo?'
];

const $ = (id) => document.getElementById(id);
const $messages = $('messages');
const $form = $('form');
const $input = $('input');
const $send = $('send');
const $status = $('status');
const $list = $('chat-list');
const $newChat = $('new-chat');
const $clearAll = $('clear-all');
const $sidebar = $('sidebar');
const $backdrop = $('backdrop');
const $menu = $('menu');
const $theme = $('theme');
const $toBottom = $('to-bottom');
const $counter = $('counter');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let lambdaUrl = null;
let configError = null;

// Los chats viven solo en memoria (sin localStorage, sessionStorage ni cookies):
// se pierden al cerrar o recargar la página. Se usan únicamente para mostrarlos;
// al agente solo se le envía la pregunta actual con un sessionId nuevo.
let chats = [];
let activeId = null;
let confirmId = null;
let confirmTimer = null;
let clearArmed = false;
let clearTimer = null;

/* ---------- tema (única preferencia que se guarda: 'tema') ---------- */
let savedTheme = null;
try { savedTheme = localStorage.getItem('tema'); } catch (_) { /* sin acceso a storage */ }
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const label = theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro';
  $theme.setAttribute('aria-label', label);
  $theme.title = label;
}
applyTheme(savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : (darkQuery.matches ? 'dark' : 'light'));
darkQuery.addEventListener('change', (e) => { if (!savedTheme) applyTheme(e.matches ? 'dark' : 'light'); });
$theme.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  savedTheme = next;
  try { localStorage.setItem('tema', next); } catch (_) { /* sin acceso a storage */ }
  applyTheme(next);
});

/* ---------- chats ---------- */
function createChat() {
  const chat = { id: crypto.randomUUID(), title: 'Nuevo chat', messages: [], pending: false, createdAt: Date.now() };
  chats.unshift(chat);
  activeId = chat.id;
  return chat;
}

function newChat() {
  createChat();
  closeSidebar();
  renderAll();
  $input.focus();
}

const activeChat = () => chats.find(c => c.id === activeId);

function cancelConfirm() {
  clearTimeout(confirmTimer);
  confirmId = null;
}

function askDelete(id) {
  cancelConfirm();
  confirmId = id;
  confirmTimer = setTimeout(() => { confirmId = null; renderList(); }, CONFIRM_MS);
  renderList();
  $list.querySelector('.confirm-btn--no')?.focus();
}

function deleteChat(id) {
  cancelConfirm();
  chats = chats.filter(c => c.id !== id);
  if (activeId === id) activeId = chats.length ? chats[0].id : null;
  renderAll();
}

function disarmClearAll() {
  clearTimeout(clearTimer);
  clearArmed = false;
  updateClearAll();
}

function updateClearAll() {
  $clearAll.hidden = !chats.length;
  $clearAll.classList.toggle('armed', clearArmed);
  $clearAll.textContent = clearArmed ? '¿Seguro? Pulsa de nuevo para borrar todo' : 'Eliminar todos los chats';
}

$clearAll.addEventListener('click', () => {
  if (!clearArmed) {
    clearArmed = true;
    clearTimer = setTimeout(disarmClearAll, CONFIRM_MS);
    updateClearAll();
    return;
  }
  disarmClearAll();
  cancelConfirm();
  chats = [];
  activeId = null;
  closeSidebar();
  renderAll();
});

/* ---------- .env ---------- */
async function readEnv() {
  // Según desde qué carpeta se sirva la página, el .env queda en una ruta distinta.
  for (const path of ENV_PATHS) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (res.ok) return await res.text();
    } catch (_) { /* probar la siguiente ruta */ }
  }
  return null;
}

async function loadLambdaUrl() {
  const text = await readEnv();
  if (text === null) {
    throw new Error('No se pudo leer el archivo .env. Sirve la carpeta raíz del proyecto (python3 -m http.server 8000) y abre http://localhost:8000/web/');
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    if (line.slice(0, i).trim() === 'LAMBDA_URL') {
      const value = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (value) return value;
    }
  }
  throw new Error('Falta LAMBDA_URL en el archivo .env');
}

/* ---------- Markdown -> HTML (seguro: todo se escapa antes de generar etiquetas) ---------- */
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// El agente a veces devuelve "\n" literal (barra + n) en vez de saltos de línea reales.
function normalizeText(text) {
  return !text.includes('\n') && text.includes('\\n') ? text.replace(/\\n/g, '\n') : text;
}

function inline(raw) {
  const codes = [];
  let s = escapeHtml(raw).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(`<code>${c}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = s
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<strong>${a || b}</strong>`)
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\s][^_]*?)_(?![_\w])/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
}

const RE_FENCE = /^\s*```/;
const RE_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RE_HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const RE_QUOTE = /^\s*>\s?(.*)$/;
const RE_ITEM = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/;
const RE_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
}

function renderMarkdown(text) {
  const lines = normalizeText(text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  const isSpecial = (l) => RE_FENCE.test(l) || RE_HEADING.test(l) || RE_HR.test(l) || RE_QUOTE.test(l) || RE_ITEM.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (RE_FENCE.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !RE_FENCE.test(lines[i])) code.push(lines[i++]);
      i++;
      out.push(`<div class="code-block"><button type="button" class="code-copy">Copiar</button><pre><code>${escapeHtml(code.join('\n'))}</code></pre></div>`);
      continue;
    }

    const hm = line.match(RE_HEADING);
    if (hm) {
      const h = Math.max(3, hm[1].length);
      out.push(`<h${h}>${inline(hm[2])}</h${h}>`);
      i++;
      continue;
    }

    if (RE_HR.test(line)) { out.push('<hr>'); i++; continue; }

    if (RE_QUOTE.test(line)) {
      const q = [];
      while (i < lines.length && RE_QUOTE.test(lines[i])) q.push(lines[i++].match(RE_QUOTE)[1]);
      out.push(`<blockquote>${renderMarkdown(q.join('\n'))}</blockquote>`);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
      out.push('<div class="table-wrap"><table><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') +
        '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>');
      continue;
    }

    if (RE_ITEM.test(line)) {
      const stack = [];
      let html = '';
      while (i < lines.length) {
        const im = lines[i].match(RE_ITEM);
        if (!im) break;
        const indent = im[1].replace(/\t/g, '    ').length;
        const tag = /\d/.test(im[2]) ? 'ol' : 'ul';
        while (stack.length && indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
        const top = stack[stack.length - 1];
        if (!top || indent > top.indent) { html += `<${tag}><li>`; stack.push({ indent, tag }); }
        else html += '</li><li>';
        html += inline(im[3]);
        i++;
      }
      while (stack.length) html += `</li></${stack.pop().tag}>`;
      out.push(html);
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim() && !isSpecial(lines[i])) para.push(inline(lines[i++]));
    out.push(`<p>${para.join('<br>')}</p>`);
  }
  return out.join('');
}

/* ---------- utilidades de interfaz ---------- */
const timeLabel = () => new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

const ICON_COPY = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
const ICON_RETRY = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { /* sin soporte */ }
    ta.remove();
    return ok;
  }
}

function flash(btn, html, done) {
  btn.innerHTML = done;
  setTimeout(() => { btn.innerHTML = html; }, 1500);
}

const isNearBottom = () => $messages.scrollHeight - $messages.scrollTop - $messages.clientHeight < 80;
function scrollToBottom(smooth = false) {
  $messages.scrollTo({ top: $messages.scrollHeight, behavior: smooth && !reducedMotion ? 'smooth' : 'auto' });
}
function updateToBottom() {
  $toBottom.classList.toggle('show', $messages.scrollHeight - $messages.scrollTop - $messages.clientHeight > 160);
}
$messages.addEventListener('scroll', updateToBottom, { passive: true });
$toBottom.addEventListener('click', () => scrollToBottom(true));

// Copiar bloques de código (delegación de eventos).
$messages.addEventListener('click', async (e) => {
  const btn = e.target.closest('.code-copy');
  if (!btn) return;
  const code = btn.parentElement.querySelector('code').textContent;
  btn.textContent = (await copyText(code)) ? 'Copiado' : 'No se pudo copiar';
  setTimeout(() => { btn.textContent = 'Copiar'; }, 1500);
});

/* ---------- elementos de mensaje ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function miniAvatar() {
  const a = el('div', 'mini-avatar', '🤖');
  a.setAttribute('aria-hidden', 'true');
  return a;
}

function rowEl(m, { animate = false } = {}) {
  const isUser = m.kind === 'user';
  const row = el('div', `row row--${isUser ? 'user' : 'bot'}`);
  if (!isUser) row.append(miniAvatar());

  const msg = el('div', `msg msg--${m.kind}`);
  const body = el('div', 'msg__body');
  if (m.kind === 'bot') { if (!animate) body.innerHTML = renderMarkdown(m.text); }
  else body.textContent = m.text;

  const meta = el('div', 'msg__meta');
  meta.append(el('span', 'msg__time', m.time));

  if (m.kind === 'bot') {
    const copy = el('button', 'msg-btn');
    copy.type = 'button';
    copy.title = 'Copiar respuesta';
    copy.setAttribute('aria-label', 'Copiar respuesta');
    const idle = `${ICON_COPY} Copiar`;
    copy.innerHTML = idle;
    copy.addEventListener('click', async () => {
      const ok = await copyText(normalizeText(m.text));
      flash(copy, idle, ok ? 'Copiado' : 'No se pudo copiar');
    });
    meta.append(copy);
  }
  if (m.kind === 'error' && m.retryPrompt) {
    const retry = el('button', 'msg-btn always');
    retry.type = 'button';
    retry.innerHTML = `${ICON_RETRY} Reintentar`;
    retry.addEventListener('click', () => retryMessage(m));
    meta.append(retry);
  }

  msg.append(body, meta);
  row.append(msg);
  return { row, body };
}

function typingRow() {
  const row = el('div', 'row row--bot typing-row');
  row.append(miniAvatar());
  const msg = el('div', 'msg msg--bot');
  msg.innerHTML = '<div class="typing" role="status" aria-label="Escribiendo"><span></span><span></span><span></span></div>';
  row.append(msg);
  return row;
}

function welcomeEl() {
  const box = el('div', 'welcome');
  box.append(el('div', 'welcome__icon', '🤖'));
  box.append(el('h2', '', '¿Qué quieres saber?'));
  box.append(el('p', 'welcome__hint', 'Puedes usar una de estas preguntas rápidas o escribir tu propia pregunta en el campo de abajo.'));
  const chips = el('div', 'chips');
  for (const text of SUGGESTIONS) {
    const chip = el('button', 'chip', text);
    chip.type = 'button';
    chip.disabled = !lambdaUrl;
    chip.addEventListener('click', () => submitPrompt(text));
    chips.append(chip);
  }
  box.append(chips);
  return box;
}

// Muestra la respuesta de forma progresiva (efecto visual: la Lambda responde completa).
function reveal(body, rawText, stick) {
  const text = normalizeText(rawText);
  if (reducedMotion || text.length < 40) {
    body.innerHTML = renderMarkdown(text);
    return;
  }
  const duration = Math.min(2200, 400 + text.length * 6);
  const start = performance.now();
  const frame = (now) => {
    if (!body.isConnected) return;
    const p = Math.min(1, (now - start) / duration);
    body.innerHTML = renderMarkdown(p < 1 ? text.slice(0, Math.floor(text.length * p)) : text);
    if (stick) scrollToBottom();
    updateToBottom();
    if (p < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/* ---------- render ---------- */
function renderMessages() {
  const chat = activeChat();
  const children = [el('div', 'notice', NOTICE)];
  $messages.replaceChildren(...children);
  if (configError) $messages.append(rowEl({ kind: 'error', text: configError, time: timeLabel() }).row);
  if (!chat || (!chat.messages.length && !chat.pending)) $messages.append(welcomeEl());
  if (chat) chat.messages.forEach(m => $messages.append(rowEl(m).row));
  if (chat && chat.pending) $messages.append(typingRow());
  scrollToBottom();
  updateToBottom();
}

function dayGroup(ts) {
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = startOf(new Date());
  const day = startOf(new Date(ts));
  if (day === today) return 'Hoy';
  if (day === today - 86400000) return 'Ayer';
  return 'Anteriores';
}

function renderList() {
  const items = [];
  let lastGroup = null;
  for (const chat of chats) {
    const group = dayGroup(chat.createdAt);
    if (group !== lastGroup) {
      const g = el('li', 'chat-group', group);
      g.setAttribute('aria-hidden', 'true');
      items.push(g);
      lastGroup = group;
    }
    const li = el('li', 'chat-item');

    if (chat.id === confirmId) {
      li.classList.add('confirming');
      const ask = el('span', 'chat-item__ask', '¿Eliminar?');
      const yes = el('button', 'confirm-btn confirm-btn--yes', 'Sí');
      const no = el('button', 'confirm-btn confirm-btn--no', 'No');
      yes.type = no.type = 'button';
      yes.setAttribute('aria-label', `Confirmar eliminar chat: ${chat.title}`);
      yes.addEventListener('click', () => deleteChat(chat.id));
      no.addEventListener('click', () => { cancelConfirm(); renderList(); });
      li.append(ask, yes, no);
    } else {
      if (chat.id === activeId) li.classList.add('active');
      const open = el('button', 'chat-item__open', chat.title);
      open.type = 'button';
      open.title = chat.title;
      if (chat.id === activeId) open.setAttribute('aria-current', 'true');
      open.addEventListener('click', () => { cancelConfirm(); activeId = chat.id; closeSidebar(); renderAll(); $input.focus(); });

      const del = el('button', 'chat-item__del');
      del.type = 'button';
      del.innerHTML = ICON_TRASH;
      del.title = 'Eliminar chat';
      del.setAttribute('aria-label', `Eliminar chat: ${chat.title}`);
      del.addEventListener('click', () => askDelete(chat.id));
      li.append(open, del);
    }
    items.push(li);
  }
  $list.replaceChildren(...items);
  updateClearAll();
}

function renderAll() {
  renderList();
  renderMessages();
  updateSend();
}

function updateSend() {
  const chat = activeChat();
  const pending = !!(chat && chat.pending);
  $status.textContent = pending ? 'Consultando…' : 'Base de conocimiento';
  $status.classList.toggle('busy', pending);
  $send.disabled = pending || !lambdaUrl || !$input.value.trim();
}

function closeSidebar() {
  $sidebar.classList.remove('open');
  $backdrop.classList.remove('show');
}

/* ---------- consulta ---------- */
async function ask(prompt) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(lambdaUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: ctrl.signal,
      // Solo la pregunta actual y un sessionId nuevo: el agente no recibe contexto previo.
      body: JSON.stringify({ prompt, sessionId: crypto.randomUUID() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || `Error ${res.status}`);
    return data.response || 'No se recibió respuesta.';
  } finally {
    clearTimeout(timer);
  }
}

function pushMessage(chat, kind, text, opts = {}) {
  const m = { kind, text, time: timeLabel(), retryPrompt: opts.retryPrompt };
  chat.messages.push(m);
  if (chat.id !== activeId) return;

  const stick = kind === 'user' || isNearBottom();
  $messages.querySelector('.welcome')?.remove();
  if (kind !== 'user') $messages.querySelector('.typing-row')?.remove();
  const { row, body } = rowEl(m, { animate: !!opts.animate });
  $messages.append(row);
  if (opts.animate) reveal(body, text, stick);
  if (stick) scrollToBottom();
  updateToBottom();
}

async function run(chat, prompt) {
  chat.pending = true;
  if (chat.id === activeId) {
    $messages.append(typingRow());
    scrollToBottom();
  }
  updateSend();
  try {
    const answer = await ask(prompt);
    chat.pending = false;
    pushMessage(chat, 'bot', answer, { animate: true });
  } catch (err) {
    chat.pending = false;
    const msg = err.name === 'AbortError' ? 'La consulta tardó demasiado.' : `No se pudo consultar: ${err.message}`;
    pushMessage(chat, 'error', msg, { retryPrompt: prompt });
  } finally {
    chat.pending = false;
    updateSend();
    if (chat.id === activeId) $input.focus();
  }
}

function submitPrompt(raw) {
  const prompt = raw.trim();
  let chat = activeChat();
  if (!prompt || (chat && chat.pending) || !lambdaUrl) return false;
  if (!chat) { chat = createChat(); renderAll(); }
  if (!chat.messages.length) {
    chat.title = prompt.length > 40 ? prompt.slice(0, 40) + '…' : prompt;
    renderList();
  }
  pushMessage(chat, 'user', prompt);
  run(chat, prompt);
  return true;
}

function retryMessage(m) {
  const chat = activeChat();
  if (!chat || chat.pending || !lambdaUrl) return;
  chat.messages = chat.messages.filter(x => x !== m);
  renderMessages();
  run(chat, m.retryPrompt);
}

/* ---------- campo de texto ---------- */
$form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (submitPrompt($input.value)) {
    $input.value = '';
    autoGrow();
  }
});

function autoGrow() {
  const prev = $input.offsetHeight;
  $input.style.height = 'auto';
  const next = Math.min($input.scrollHeight, 140);
  $input.style.height = `${prev}px`;
  void $input.offsetHeight; // fuerza el reflow para animar el cambio de altura
  $input.style.height = `${next}px`;

  const len = $input.value.length;
  $counter.textContent = `${len}/${MAX_LEN}`;
  $counter.classList.toggle('show', len >= COUNTER_FROM);
  $counter.classList.toggle('warn', len >= MAX_LEN - 100);
  updateSend();
}
$input.addEventListener('input', autoGrow);
$input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $form.requestSubmit();
  }
});

/* ---------- eventos generales ---------- */
$newChat.addEventListener('click', newChat);
$menu.addEventListener('click', () => { $sidebar.classList.add('open'); $backdrop.classList.add('show'); });
$backdrop.addEventListener('click', closeSidebar);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeSidebar();
  if (confirmId) { cancelConfirm(); renderList(); }
  if (clearArmed) disarmClearAll();
});

newChat();
loadLambdaUrl()
  .then(url => { lambdaUrl = url; renderMessages(); updateSend(); })
  .catch(err => { configError = err.message; renderMessages(); });
