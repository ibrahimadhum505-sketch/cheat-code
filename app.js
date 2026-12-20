const API_BASE_URL = 'https://cheat-code-7y09.onrender.com';
const apiUrl = (path) => `${API_BASE_URL}${path}`;
const WIDGET_BASE_URL = 'http://127.0.0.1:3000';
const widgetUrl = (path) => `${WIDGET_BASE_URL}${path}`;
const $ = (selector) => document.querySelector(selector);
const storeKey = 'mono-chat-v1';
const number = (value) => new Intl.NumberFormat('en-US').format(value || 0);
const timeLabel = (timestamp) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(timestamp);
let state = loadState();
let screenFrames = [];
let widgetOpen = false;
let screenBusy = false;
let widgetToastTimer = 0;
let widgetShortcutQueue = Promise.resolve();
let widgetConnected = false;
let widgetEventStream = null;
let widgetHeartbeatTimer = 0;

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey));
    if (saved && Array.isArray(saved.chats)) return { chats: saved.chats, activeId: saved.activeId, usage: Array.isArray(saved.usage) ? saved.usage : [] };
  } catch { /* Start with a clean workspace if stored data is damaged. */ }
  const chat = { id: crypto.randomUUID(), title: 'New conversation', messages: [], createdAt: Date.now() };
  return { chats: [chat], activeId: chat.id, usage: [] };
}
function save() { localStorage.setItem(storeKey, JSON.stringify(state)); }
function activeChat() { return state.chats.find(chat => chat.id === state.activeId) || state.chats[0]; }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]); }
function richText(value) {
  return escapeHtml(value).split(/\n{2,}/).map(block => `<p>${block.replace(/\n/g, '<br>')}</p>`)
    .join('').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
function titleFrom(text) { return text.trim().replace(/\s+/g, ' ').slice(0, 31) + (text.trim().length > 31 ? '…' : ''); }
function render() {
  const chat = activeChat();
  $('#conversationTitle').textContent = chat.title;
  $('#chatCount').textContent = String(state.chats.length).padStart(2, '0');
  $('#chatList').innerHTML = state.chats.slice().sort((a,b) => b.createdAt-a.createdAt).map(item => `<button class="chat-entry ${item.id === chat.id ? 'selected' : ''}" data-chat="${item.id}">${escapeHtml(item.title)}</button>`).join('');
  const messages = $('#messages');
  if (!chat.messages.length) {
    messages.innerHTML = $('#welcome').outerHTML;
    messages.querySelectorAll('.suggestion').forEach(button => button.addEventListener('click', () => { $('#messageInput').value = button.dataset.prompt; $('#messageInput').focus(); resizeInput(); }));
  } else {
    messages.innerHTML = chat.messages.map(message => `<article class="message-row"><div class="message-avatar ${message.role === 'assistant' ? 'assistant-avatar' : ''}">${message.role === 'assistant' ? '✳' : 'M'}</div><div class="message-body"><div class="message-role">${message.role === 'assistant' ? 'MONO' : 'YOU'}</div><div class="message-text">${richText(message.content)}</div></div></article>`).join('');
  }
  messages.scrollTop = messages.scrollHeight;
  renderUsage(); renderChats();
}
function renderChats() {
  $('#chatList').querySelectorAll('.chat-entry').forEach(button => button.addEventListener('click', () => { state.activeId = button.dataset.chat; save(); render(); closeSidebar(); }));
}
function renderUsage() {
  const totalIn = state.usage.reduce((sum, row) => sum + row.input, 0);
  const totalOut = state.usage.reduce((sum, row) => sum + row.output, 0);
  $('#totalTokens').textContent = number(totalIn + totalOut);
  $('#inputTokens').textContent = number(totalIn);
  $('#outputTokens').textContent = number(totalOut);
  const list = $('#usageList');
  if (!state.usage.length) {
    list.innerHTML = '<div class="empty-usage"><span>◴</span><p>Your token activity will<br />show up here.</p></div>';
    return;
  }
  const max = Math.max(...state.usage.map(row => row.input + row.output), 1);
  list.innerHTML = state.usage.slice(0, 40).map(row => `<div class="usage-record"><div class="usage-record-top"><strong>${number(row.input + row.output)} tokens</strong><time>${timeLabel(row.at)}</time></div><div class="usage-bar"><i style="width:${Math.max(4, (row.input + row.output) / max * 100)}%"></i></div><div class="usage-record-bottom"><span>↑ ${number(row.input)} in</span><span>↓ ${number(row.output)} out</span></div></div>`).join('');
}
function resizeInput() { const input = $('#messageInput'); input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; }
function setBusy(busy) {
  $('#sendButton').disabled = busy;
  if (busy) {
    const row = document.createElement('article'); row.className = 'message-row'; row.id = 'typingRow';
    row.innerHTML = '<div class="message-avatar assistant-avatar">✳</div><div class="message-body"><div class="message-role">MONO</div><div class="typing-indicator"><i></i><i></i><i></i></div></div>';
    $('#messages').append(row); $('#messages').scrollTop = $('#messages').scrollHeight;
  } else $('#typingRow')?.remove();
}
async function sendMessage(text = $('#messageInput').value) {
  const content = text.trim(); if (!content || $('#sendButton').disabled) return;
  const chat = activeChat();
  if (!chat.messages.length) { chat.title = titleFrom(content); chat.createdAt = Date.now(); }
  chat.messages.push({ role: 'user', content });
  $('#messageInput').value = ''; resizeInput(); save(); render(); setBusy(true);
  let requestError = '';
  try {
    const response = await fetch(apiUrl('/api/chat'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: $('#modelSelect').value, messages: chat.messages.map(({role,content}) => ({role,content})) }) });
    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || 'The request could not be completed.');
    }
    $('#typingRow')?.remove();
    const row = document.createElement('article');
    row.className = 'message-row';
    row.innerHTML = '<div class="message-avatar assistant-avatar">✳</div><div class="message-body"><div class="message-role">MONO</div><div class="message-text"><span class="streamed-text"></span><span class="stream-cursor">|</span></div></div>';
    $('#messages').append(row);
    const answer = row.querySelector('.streamed-text');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answerText = '';
    let streamFailure = '';
    const characters = [];
    let characterIndex = 0;
    let streamEnded = false;
    const answerNode = document.createTextNode('');
    answer.append(answerNode);
    const typeReply = (async () => {
      let sinceScroll = 0;
      while (!streamEnded || characterIndex < characters.length) {
        if (characterIndex < characters.length) {
          const character = characters[characterIndex++];
          answerNode.appendData(character);
          answerText += character;
          if (++sinceScroll >= 4) {
            $('#messages').scrollTop = $('#messages').scrollHeight;
            sinceScroll = 0;
          }
          await new Promise(resolve => setTimeout(resolve, 18));
        } else {
          await new Promise(resolve => setTimeout(resolve, 8));
        }
      }
    })();
    const handleEvent = (rawEvent) => {
      const dataLine = rawEvent.split(/\r?\n/).find(line => line.startsWith('data:'));
      if (!dataLine) return;
      const event = JSON.parse(dataLine.slice(5).trim());
      if (event.type === 'delta') {
        characters.push(...Array.from(event.text || ''));
      } else if (event.type === 'usage') {
        state.usage.unshift({ input: event.usage?.input_tokens || 0, output: event.usage?.output_tokens || 0, total: event.usage?.total_tokens || 0, at: Date.now(), chatId: chat.id, model: event.model });
        state.usage = state.usage.slice(0, 500);
      } else if (event.type === 'error') streamFailure = event.message || 'The response failed.';
    };
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || '';
      for (const event of events) handleEvent(event);
      if (done) break;
    }
    if (buffer.trim()) handleEvent(buffer);
    streamEnded = true;
    await typeReply;
    if (streamFailure) throw new Error(streamFailure);
    if (!answerText) {
      answerText = 'I wasn’t able to generate a text response.';
      answerNode.appendData(answerText);
    }
    chat.messages.push({ role: 'assistant', content: answerText });
    save();
  } catch (error) {
    requestError = error.message || 'The request could not be completed.';
  } finally {
    document.querySelector('.stream-cursor')?.remove();
    setBusy(false);
    render();
    if (requestError) {
      const notice = document.createElement('div');
      notice.className = 'error-toast';
      notice.textContent = requestError;
      $('#messages').append(notice);
    }
  }
}
function newChat() { const chat = { id: crypto.randomUUID(), title: 'New conversation', messages: [], createdAt: Date.now() }; state.chats.unshift(chat); state.activeId = chat.id; save(); render(); $('#messageInput').focus(); }
function closeSidebar() { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('open'); }
$('#sendButton').addEventListener('click', () => sendMessage());
$('#messageInput').addEventListener('input', resizeInput);
$('#messageInput').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); } });
$('#newChat').addEventListener('click', newChat);
$('#clearHistory').addEventListener('click', () => { state.chats = []; state.activeId = null; newChat(); });
$('#clearUsage').addEventListener('click', () => { state.usage = []; save(); renderUsage(); });
$('#usageToggle').addEventListener('click', () => $('#usagePanel').classList.toggle('hidden'));
$('#closeUsage').addEventListener('click', () => $('#usagePanel').classList.add('hidden'));
$('#openSidebar').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#scrim').classList.add('open'); });
$('#closeSidebar').addEventListener('click', closeSidebar);
$('#scrim').addEventListener('click', closeSidebar);
$('#keyHint').addEventListener('click', () => alert('Create a .env file in the project folder and add:\n\nOPENAI_API_KEY=your_api_key_here\nOPENAI_MODEL=gpt-5.4-mini\n\nThen restart the server. The key is read by the local server and is never sent to the browser.'));
$('#connectWidget').addEventListener('click', connectLocalWidget);
document.addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); newChat(); } });
const quietIntro = $('#quietIntro');
const quietPhrase = $('#quietPhrase');
const setupTablePanel = $('#setupTablePanel');
if (sessionStorage.getItem('mono-quiet-intro-v2-passed') === 'true') quietIntro.classList.add('quiet-intro-dismissed');
quietPhrase.addEventListener('input', () => {
  const phrase = quietPhrase.value.trim().toLowerCase();
  setupTablePanel.hidden = phrase !== 'weee';
  if (phrase === 'hii') {
    sessionStorage.setItem('mono-quiet-intro-v2-passed', 'true');
    quietIntro.classList.add('quiet-intro-dismissed');
    window.setTimeout(() => quietIntro.remove(), 650);
  }
});
document.querySelectorAll('.copy-command').forEach(button => button.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
    button.textContent = '✓';
    window.setTimeout(() => { button.textContent = '▢'; }, 1000);
  } catch {
    const field = document.createElement('textarea');
    field.value = button.dataset.copy;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    button.textContent = copied ? '✓' : '!';
    window.setTimeout(() => { button.textContent = '▢'; }, 1000);
  }
}));
render();
fetch(apiUrl('/api/status')).then(response => response.json()).then(status => {
  $('#connectionState').textContent = status.configured ? 'ready' : 'setup needed';
}).catch(() => { $('#connectionState').textContent = 'offline'; });

function showWidgetToast(message) {
  const toast = $('#widgetToast');
  if (!document.hasFocus()) {
    toast.hidden = true;
    clearTimeout(widgetToastTimer);
    fetch(widgetUrl('/api/widget/toast'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message }), targetAddressSpace: 'loopback'
    }).catch(() => {});
    return;
  }
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(widgetToastTimer);
  widgetToastTimer = setTimeout(() => { toast.hidden = true; }, 1100);
}

function setWidgetStatus(message) { $('#widgetStatus').textContent = message; }

async function connectLocalWidget() {
  const button = $('#connectWidget');
  button.disabled = true;
  button.textContent = 'Connecting…';
  try {
    const response = await fetch(widgetUrl('/api/widget/client-heartbeat'), {
      method: 'POST',
      targetAddressSpace: 'loopback'
    });
    if (!response.ok) throw new Error('Start the local Node server with node server.mjs first.');
    widgetConnected = true;
    button.textContent = 'Companion connected';
    widgetEventStream?.close();
    widgetEventStream = new EventSource(widgetUrl('/api/widget/events'));
    widgetEventStream.onmessage = message => {
      let event;
      try { event = JSON.parse(message.data); } catch { return; }
      widgetShortcutQueue = widgetShortcutQueue.then(() => handleWidgetShortcut(event)).catch(() => {});
    };
    widgetEventStream.onerror = () => {
      widgetConnected = false;
      clearInterval(widgetHeartbeatTimer);
      button.disabled = false;
      button.textContent = 'Reconnect local companion';
    };
    announceWidgetClient();
    clearInterval(widgetHeartbeatTimer);
    widgetHeartbeatTimer = window.setInterval(announceWidgetClient, 3000);
    renderScreenWidget();
  } catch (error) {
    button.disabled = false;
    button.textContent = error instanceof TypeError ? 'Allow local access, then retry' : 'Start local server, then retry';
    button.title = error.message || 'Could not connect to the local companion.';
  }
}

function syncWidgetHelperState() {
  if (!widgetConnected) return;
  fetch(widgetUrl('/api/widget/open-state'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ open: widgetOpen, framesAvailable: screenFrames.length > 0 }),
    targetAddressSpace: 'loopback'
  }).catch(() => {});
}

function renderScreenWidget() {
  syncWidgetHelperState();
  $('#widgetFrameCount').textContent = `${screenFrames.length} / 8`;
  $('#widgetCapture').disabled = screenBusy || screenFrames.length >= 8;
  $('#widgetSend').disabled = screenBusy || !screenFrames.length;
  $('#widgetClear').disabled = screenBusy || !screenFrames.length;
  const list = $('#widgetFrames');
  if (!screenFrames.length) {
    list.innerHTML = '<p class="widget-empty">No frames yet. Press Ctrl + T while the screen you want is visible.</p>';
    return;
  }
  list.innerHTML = screenFrames.map((frame, index) => `<div class="widget-frame-card"><img src="${frame}" alt="Captured frame ${index + 1}"><span>FRAME ${String(index + 1).padStart(2, '0')}</span><button type="button" data-remove-frame="${index}" aria-label="Remove frame ${index + 1}">×</button></div>`).join('');
  list.querySelectorAll('[data-remove-frame]').forEach(button => button.addEventListener('click', () => {
    if (screenBusy) return;
    screenFrames.splice(Number(button.dataset.removeFrame), 1);
    renderScreenWidget();
    setWidgetStatus('Frame removed');
  }));
}

function setWidgetOpen(open, announce = true) {
  widgetOpen = Boolean(open);
  const panel = $('#screenWidget');
  panel.classList.toggle('hidden', !widgetOpen);
  panel.setAttribute('aria-hidden', String(!widgetOpen));
  if (announce) showWidgetToast(widgetOpen ? 'open' : 'close');
  renderScreenWidget();
}

async function captureScreenFrame() {
  if (screenBusy || screenFrames.length >= 8) return;
  const panel = $('#screenWidget');
  clearTimeout(widgetToastTimer);
  $('#widgetToast').hidden = true;
  panel.classList.add('is-capturing');
  setWidgetStatus('Capturing screen…');
  try {
    await new Promise(resolve => setTimeout(resolve, 150));
    const response = await fetch(widgetUrl('/api/widget/capture'), { method: 'POST', targetAddressSpace: 'loopback' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not capture the screen.');
    screenFrames.push(data.frame);
    renderScreenWidget();
    setWidgetStatus(`Frame ${screenFrames.length} captured`);
    showWidgetToast('taken');
  } catch (error) {
    setWidgetStatus(error.message || 'Capture failed');
  } finally {
    panel.classList.remove('is-capturing');
  }
}

async function sendScreenFrames() {
  if (screenBusy || !screenFrames.length) return;
  screenBusy = true;
  const frames = screenFrames.slice();
  const frameCount = frames.length;
  setWidgetStatus('Sending frames…');
  showWidgetToast('sending');
  renderScreenWidget();
  try {
    const response = await fetch(apiUrl('/api/screen'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frames, model: $('#modelSelect').value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not read the captured frames.');
    const answer = String(data.answer || '').trim();
    fetch(widgetUrl('/api/widget/answer'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer }), targetAddressSpace: 'loopback'
    }).catch(() => {});
    const chat = activeChat();
    if (!chat.messages.length) {
      chat.title = `Screen question · ${frameCount} frame${frameCount === 1 ? '' : 's'}`;
      chat.createdAt = Date.now();
    }
    chat.messages.push({ role: 'user', content: `[Question read from ${frameCount} screen frame${frameCount === 1 ? '' : 's'}]` });
    chat.messages.push({ role: 'assistant', content: answer || 'I wasn’t able to generate a text response.' });
    if (data.usage) state.usage.unshift({ input: data.usage.input_tokens || 0, output: data.usage.output_tokens || 0, total: data.usage.total_tokens || 0, at: Date.now(), chatId: chat.id, model: data.model });
    state.usage = state.usage.slice(0, 500);
    screenFrames = [];
    save();
    render();
    setWidgetStatus(`Answer ready · ${frameCount} frame${frameCount === 1 ? '' : 's'}`);
  } catch (error) {
    setWidgetStatus(error.message || 'Could not send frames');
  } finally {
    screenBusy = false;
    renderScreenWidget();
  }
}

function clearScreenFrames() {
  if (!screenFrames.length || screenBusy) return;
  screenFrames = [];
  renderScreenWidget();
  setWidgetStatus('Frames cleared');
  showWidgetToast('cleared');
}

$('#closeScreenWidget').addEventListener('click', () => setWidgetOpen(false));
$('#widgetCapture').addEventListener('click', captureScreenFrame);
$('#widgetSend').addEventListener('click', sendScreenFrames);
$('#widgetClear').addEventListener('click', clearScreenFrames);

function handleWidgetShortcut(event) {
  if (event.action === 'toggle') setWidgetOpen(!widgetOpen);
  else if (event.action === 'capture') return captureScreenFrame();
  else if (event.action === 'send') return sendScreenFrames();
  else if (event.action === 'clear') clearScreenFrames();
}

setWidgetOpen(false, false);
renderScreenWidget();
if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') connectLocalWidget();
function announceWidgetClient() {
  if (!widgetConnected) return;
  fetch(widgetUrl('/api/widget/client-heartbeat'), { method: 'POST', keepalive: true, targetAddressSpace: 'loopback' }).catch(() => {});
}
