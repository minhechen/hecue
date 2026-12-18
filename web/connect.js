// A receipt can outlive a connection. Never infer a live peer from the
// archive's last successful exchange or reuse counts from an earlier link.
export function liveExchange({ management, pair, sync }) {
  if (!management || !pair || !sync) return null;
  const waiting = sync.pending + sync.deletedPending;
  const pending = waiting > 0;
  if (pair.state === 'connected' || pair.state === 'offline') {
    const offline = pair.state === 'offline';
    const syncing = !pair.lastSync || pending;
    return {
      state:offline ? 'offline' : syncing ? 'syncing' : 'ok',
      message:offline ? offlineMessage(pair) : syncing ? 'syncing' : 'connected',
      mode:pair.mode, peer:pair.peer, lastSync:pair.lastSync, waiting,
      sent:pair.sent, received:pair.received,
    };
  }
  if (!pair.drive) return null;
  const current = sync.mode === 'folder';
  const state = !current ? 'never' : sync.state === 'ok' && pending ? 'pending' : sync.state;
  return {
    state, message:state === 'pending' ? 'changesPending' : state,
    mode:'folder', lastSync:current ? sync.lastSuccess : null, waiting,
    sent:current ? sync.sent : 0, received:current ? sync.received : 0,
  };
}

function offlineMessage(pair) {
  return pair.error === 'bridgeChanged' ? 'bridgeChangedTitle' : 'reconnect';
}

// This module loads only on the private local dashboard. Nothing read by the
// scanner leaves the browser except a validated code for the local join API.
export function createConnections({
  $, t, el, label, icon, count, fullTime, sources, request, reportError, status, project, onSynced,
}) {
  const capture = $('#capture-dialog');
  const pair = $('#pair-dialog');
  const codeInput = $('#join-code');
  const camera = $('#camera');
  const cameraButton = $('#use-camera');
  const linked = data => ['connected','offline'].includes(data.state);
  const inProgress = data => ['hosting','connecting','verify','waiting'].includes(data.state);
  const controls = new Map();
  let captureBusy = false;
  let current, view, changing = false, disconnected = false, revision = 0, poll;
  let scanVersion = 0, scanTimer, invitation, connectingViaBridge = false;

  function render() {
    const info = status();
    const canPair = info.management && !!info.pair;
    const canCapture = info.management && !!info.capture;
    $('#quick-actions').hidden = !$('#setup').hidden || !(canPair || canCapture);
    $('.setup-options').hidden = !(canPair || canCapture);
    const welcome = canPair && !info.messages && !info.pair.drive && !linked(info.pair) && !inProgress(info.pair);
    $('#quick-join').hidden = $('#setup-intro').hidden = !welcome;
    for (const button of document.querySelectorAll('.connect-action')) button.hidden = !canPair;
    for (const button of document.querySelectorAll('.capture-action')) button.hidden = !canCapture;
    if (canCapture) {
      const {rules} = info.capture;
      const dot = $('.capture-action .status-dot');
      dot.hidden = !rules.length;
      const issue = rules.some(rule => rule.error);
      dot.parentElement.dataset.state = issue ? 'error' : 'ok';
      label(dot.parentElement,rules.length ? t(issue ? 'captureIssue' : 'captureOn') + ' · ' + rules.map(rule => sources[rule.source]).join(', ') : t('captureOff'));
      $('#capture-hint').textContent = rules.map(rule => sources[rule.source]).join(' · ') || t('captureHint');
      if (capture.open && !captureBusy) updateRules(rules);
    } else if (capture.open) capture.close();
    if (canPair) {
      const data = pair.open && current ? current : info.pair;
      const key = linked(data) ? 'linked' : inProgress(data) ? 'pairing' : 'pair';
      for (const name of document.querySelectorAll('.pair-name')) name.textContent = t(key);
      $('#pair-hint').textContent = linked(data) ? [data.peer,t(data.state === 'offline' ? offlineMessage(data) : 'connected')].join(' · ') :
        t(info.pair.drive ? 'folder' : info.pair.bridge || info.pair.custom ? 'onlineHint' : 'pairHint');
      const action = $('#quick-actions .connect-action');
      action.dataset.state = data.state;
      label(action,[t(key),data.peer].filter(Boolean).join(' · '));
      $('#pair-received').hidden = !linked(data) || !info.latestReceived || !$('#preview').hidden;
      $('#pair-empty').hidden = data.state !== 'connected' || !data.lastSync || !!info.messages;
    } else if (pair.open) pair.close();
  }

  // Leave any unsaved project label and its cursor position alone on refresh.
  function openCapture() {
    if (!status().management || captureBusy) return;
    reportError('#capture-error');
    $('#capture-status').textContent = '';
    $('#capture-projects').replaceChildren(...status().projects.map(value => new Option(value,value)));
    controls.clear();
    const rows = [];
    for (const [source,name] of Object.entries(sources)) {
      const row = el('div','capture-row');
      const title = el('div','flow-row');
      const toggle = el('button','switch');
      toggle.setAttribute('role','switch');
      toggle.setAttribute('aria-label',name + ' · ' + t('autoCapture'));
      toggle.onclick = () => changeRule(source);
      title.append(icon(source),el('strong',null,name),toggle);
      const field = el('label','field');
      const input = el('input');
      input.maxLength = 128;
      input.autocomplete = 'off';
      input.required = true;
      input.setAttribute('list','capture-projects');
      input.value = project()?.trim() || 'Personal';
      field.append(el('span',null,t('projectLabel')),input);
      const details = el('small','hint');
      const warning = el('small','capture-issue');
      controls.set(source,{toggle,input,details,warning});
      row.append(title,field,details,warning);
      rows.push(row);
    }
    $('#capture-tools').replaceChildren(...rows);
    updateRules(status().capture.rules);
    capture.showModal();
  }
  function updateRules(rules) {
    for (const [source,{toggle,input,details,warning}] of controls) {
      const rule = rules.find(item => item.source === source);
      toggle.setAttribute('aria-checked',String(!!rule));
      toggle.disabled = captureBusy;
      input.disabled = captureBusy || !!rule;
      if (rule) input.value = rule.project;
      details.hidden = !rule;
      if (rule) {
        const key = rule.lastCapture ? 'lastCapture' : 'lastScan';
        details.textContent = count(rule.captured) + ' · ' + t(key) + ' ' + fullTime(rule.lastCapture || rule.lastScan);
      }
      warning.hidden = !rule?.error;
      const issue = rule?.error === 'unavailable' ? 'captureUnavailable' : rule?.error === 'limit' ? 'captureLimit' : 'captureRead';
      warning.textContent = rule?.error ? t(issue) : '';
    }
  }
  async function changeRule(source) {
    if (captureBusy) return;
    const {input,toggle} = controls.get(source);
    const enable = toggle.getAttribute('aria-checked') !== 'true';
    const name = input.value.trim();
    if (enable && (!name || !input.reportValidity())) {
      reportError('#capture-error',new Error(),'invalidName');
      input.focus();
      return;
    }
    captureBusy = true;
    reportError('#capture-error');
    $('#capture-status').textContent = t('loading');
    capture.setAttribute('aria-busy','true');
    for (const b of capture.querySelectorAll('button,input')) b.disabled = true;
    try {
      const next = enable ? await request('capture/enable',{source,project:name}) : await request('capture/disable',{source});
      status().capture = next;
      $('#capture-status').textContent = sources[source] + ' · ' + t(enable ? 'captureOn' : 'captureOff');
    } catch (error) {
      $('#capture-status').textContent = '';
      reportError('#capture-error',error);
    } finally {
      captureBusy = false;
      capture.setAttribute('aria-busy','false');
      for (const b of capture.querySelectorAll('button.dismiss')) b.disabled = false;
      render();
      toggle.focus({preventScroll:true});
    }
  }
  capture.oncancel = event => { if (captureBusy) event.preventDefault(); };
  capture.onclose = () => {
    if (capture.open) return;
    controls.clear();
    $('#capture-tools').replaceChildren();
    $('#capture-projects').replaceChildren();
  };
  for (const button of document.querySelectorAll('.capture-action')) button.onclick = openCapture;

  const errors = {
    invalid:'invalidCode',expired:'expired',network:'pairNetwork',unavailable:'pairNetwork',
    disconnected:'pairEnded',limit:'pairLimit',failed:'pairIssue',
    bridge:'bridgeIssue',bridgeChanged:'bridgeChanged',notFound:'wrongRoom',drive:'usingFolder',worker:'workerIssue',
  };
  function progress(key) {
    const node = $('#pair-progress');
    const message = key ? t(key) : '';
    if (node.textContent !== message) node.textContent = message;
    node.hidden = !message;
  }
  function countdown(data) {
    const seconds = Math.max(0,Math.ceil((Date.parse(data.expiresAt)-Date.now())/1000));
    $('#code-expiry').textContent = t('expires') + ' ' + Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
  }
  function showPair(data) {
    // Until the first handshake succeeds, preserve this window's invitation
    // and selected provider so a network error doesn't force a second scan.
    if (connectingViaBridge && data.state !== 'connecting') {
      if (['worker','bridge','notFound'].includes(data.error)) view = 'internet';
      else invitation = null;
      connectingViaBridge = false;
    }
    current = data;
    disconnected = false;
    const checking = ['verify','waiting'].includes(data.state);
    const hosting = data.state === 'hosting';
    const ready = linked(data);
    const step = ready ? view === 'forget' ? 'forget' : 'linked' :
      checking ? 'check' : hosting ? 'hosting' : data.state === 'connecting' ? '' : view || 'start';
    const {bridge,drive,custom,freeBridge} = data.bridge !== undefined ? data : status().pair;
    const online = !!bridge || custom;
    const steps = $('#pair-steps');
    steps.hidden = drive || step === 'forget';
    const stage = ready ? 2 : checking ? 1 : 0;
    [...steps.children].forEach((item,index) => {
      item.dataset.complete = String(index < stage);
      if (index === stage) item.setAttribute('aria-current','step');
      else item.removeAttribute('aria-current');
    });
    $('#internet-pair').hidden = !online || drive;
    $('#host-pair').hidden = $('#join-pair').hidden = drive;
    $('#pair-intro').textContent = t(drive ? 'usingFolder' : online ? 'onlineIntro' : 'pairIntro');
    $('#local-title').textContent = t(online ? 'localHost' : 'host');
    $('#local-hint').textContent = t(online ? 'localHostHint' : 'hostHint');
    $('#internet-host-hint').textContent = t(freeBridge ? 'internetHostHint' : 'privateHostHint');
    $('#bridge-choice').hidden = !custom;
    $('#shared-option').hidden = !freeBridge;
    $('#free-address').textContent = freeBridge || '';
    $('#bridge-name').parentElement.hidden = custom || !bridge;
    $('#bridge-name').textContent = bridge || '';
    $('#use-internet').textContent = t(invitation ? 'joinNow' : 'host');
    if (step !== 'join') stopCamera();
    for (const section of ['start','hosting','join','internet','check','linked','forget']) {
      $('#pair-' + section).hidden = step !== section;
    }
    $('#pair-title').textContent = t(({check:'compare',linked:'linked',forget:'disconnect',join:'join',internet:'internet',hosting:'host'})[step] || 'pair');
    $('#cancel-pair').hidden = ready || step === 'start';
    $('#cancel-pair').textContent = t(inProgress(data) ? 'cancelPair' : 'cancel');
    $('#local-name').textContent = status().device;
    const qr = $('#pair-qr');
    const validQR = hosting && data.qr?.startsWith('data:image/svg+xml;base64,');
    qr.hidden = !validQR;
    if (validQR && qr.getAttribute('src') !== data.qr) qr.src = data.qr;
    if (!validQR) qr.removeAttribute('src');
    $('#host-code').textContent = hosting ? data.code : '';
    $('#host-bridge').hidden = !hosting || data.mode !== 'internet';
    $('#host-bridge bdi').textContent = hosting ? bridge || '' : '';
    if (hosting) countdown(data);
    $('#verify-code').textContent = checking ? data.verification : '';
    $('#confirm-pair').hidden = data.state !== 'verify' || !/^\d{6}$/.test(data.verification);
    if (ready) {
      $('#peer-name').textContent = data.peer;
      const state = data.state === 'offline' ? offlineMessage(data) : data.lastSync ? 'connected' : 'syncing';
      $('#peer-state').textContent = t(state) + ' · ' + t(data.mode || 'direct');
      $('#link-hint').textContent = data.error === 'bridgeChanged' ? '' : t(data.mode === 'internet' ? 'onlineLinked' : 'directHint');
      $('#link-bridge').hidden = data.mode !== 'internet';
      $('#link-bridge bdi').textContent = bridge || '—';
      $('.peer').dataset.state = data.state;
      $('#peer-time').textContent = fullTime(data.lastSync);
      $('#peer-sent').textContent = data.sent;
      $('#peer-received').textContent = data.received;
    }
    progress(data.state === 'connecting' ? 'searching' : data.state === 'waiting' ? 'waiting' : null);
    reportError('#pair-error',data.error ? new Error() : null,errors[data.error] || 'pairIssue');
    render();
  }
  // POSTs invalidate any overlapping poll. Never confirm digits that changed
  // between rendering and the click, even if another tab is pairing too.
  function schedulePoll() {
    clearTimeout(poll);
    if (!pair.open || changing || view) return;
    poll = setTimeout(readPair,linked(current) ? 2000 : 1000);
  }
  async function readPair() {
    const version = ++revision;
    try {
      const next = await request('pair');
      if (!pair.open || version !== revision) return;
      const justConnected = !linked(current) && linked(next);
      // Keep the code selectable and avoid re-announcing an unchanged step.
      if (disconnected || JSON.stringify(next) !== JSON.stringify(current)) showPair(next);
      else if (next.state === 'hosting') countdown(next);
      if (justConnected) onSynced();
    } catch (error) {
      if (pair.open && version === revision) {
        disconnected = true;
        reportError('#pair-error',error,'connection');
      }
    } finally {
      if (version === revision) schedulePoll();
    }
  }
  async function changePair(action,body = {},close = false) {
    if (changing || !pair.open) return;
    clearTimeout(poll);
    ++revision;
    stopCamera();
    changing = true;
    pair.setAttribute('aria-busy','true');
    for (const b of pair.querySelectorAll('input,button')) b.disabled = true;
    reportError('#pair-error');
    progress(action === 'join' ? 'searching' : 'loading');
    try {
      const next = await request('pair/'+action,body);
      if (!pair.open) return;
      connectingViaBridge = body.mode === 'internet' && view === 'internet';
      if (!connectingViaBridge) invitation = null;
      view = null;
      codeInput.value = '';
      showPair(next);
      if (close) pair.close();
      if (linked(next) || action === 'forget') onSynced();
    } catch (error) {
      progress(null);
      reportError('#pair-error',error,errors[error.message] || 'pairIssue');
      if (close) pair.close();
    } finally {
      changing = false;
      pair.setAttribute('aria-busy','false');
      for (const b of pair.querySelectorAll('input,button')) b.disabled = false;
      if (view === 'internet' && current?.error === 'worker') $('#worker').focus();
      schedulePoll();
    }
  }
  function openPair(join = false) {
    if (!status().management || changing) return;
    if ($('#sync-dialog').open) $('#sync-dialog').close();
    pair.showModal();
    view = null;
    showPair(status().pair);
    if (join && !linked(current) && !inProgress(current) && !current.drive) return openJoin();
    readPair();
  }
  function closePair() {
    if (changing) return;
    if (inProgress(current)) changePair('cancel',{},true);
    else pair.close();
  }
  pair.oncancel = event => { event.preventDefault(); closePair(); };
  pair.onclose = () => {
    if (pair.open) return;
    clearTimeout(poll);
    ++revision;
    stopCamera();
    current = view = invitation = null;
    connectingViaBridge = false;
    $('#worker').value = '';
    $('#pair-qr').removeAttribute('src');
    $('#host-code').textContent = $('#verify-code').textContent = codeInput.value = '';
    onSynced();
  };
  for (const button of document.querySelectorAll('.connect-action')) button.onclick = () => openPair();
  $('#quick-join').onclick = () => openPair(true);
  $('#close-pair').onclick = $('#finish-pair').onclick = closePair;
  $('#host-pair').onclick = () => changePair('host');
  function reviewInternet(code) {
    if (!status().pair.bridge && !status().pair.custom) {
      reportError('#pair-error',new Error(),'noBridge');
      return;
    }
    clearTimeout(poll);
    ++revision;
    view = 'internet';
    invitation = code;
    $('#bridge-own').checked = true;
    $('#worker-field').hidden = false;
    showPair({state:'idle'});
    $(status().pair.custom ? '#bridge-own' : '#use-internet').focus();
  }
  $('#bridge-choice').onchange = () => {
    $('#worker-field').hidden = !$('#bridge-own').checked;
    reportError('#pair-error');
  };
  $('#internet-pair').onclick = () => reviewInternet(null);
  $('#use-internet').onclick = () => {
    const provider = status().pair.custom ? ($('#bridge-free').checked ? 'free' : 'own') : 'fixed';
    const worker = provider === 'own' ? $('#worker').value.trim() : undefined;
    if (provider === 'own' && !worker) {
      reportError('#pair-error',new Error(),'workerIssue');
      $('#worker').focus();
      return;
    }
    changePair(invitation ? 'join' : 'host',{mode:'internet',code:invitation,provider,worker});
  };
  function openJoin() {
    clearTimeout(poll);
    ++revision;
    view = 'join';
    showPair({state:'idle'});
    codeInput.focus();
  }
  $('#join-pair').onclick = openJoin;
  $('#cancel-pair').onclick = () => {
    if (inProgress(current)) return changePair('cancel');
    invitation = view = null;
    codeInput.value = '';
    showPair({state:'idle'});
    schedulePoll();
  };
  $('#confirm-pair').onclick = () => {
    const verification = $('#verify-code').textContent;
    if (current.state === 'verify' && current.verification === verification) changePair('confirm',{verification});
  };
  $('#forget-pair').onclick = () => {
    view = 'forget';
    clearTimeout(poll);
    ++revision;
    showPair(current);
    $('#keep-pair').focus();
  };
  $('#keep-pair').onclick = () => {
    view = null;
    showPair(current);
    readPair();
  };
  $('#confirm-forget').onclick = () => changePair('forget');
  $('#copy-code').onclick = async () => {
    try {
      await navigator.clipboard.writeText(current.code);
      progress('codeCopied');
    } catch { reportError('#pair-error',new Error(),'copyError'); }
  };

  function joinCode(raw) {
    const code = raw.trim().replace(/[\s-]/g,'');
    if (!/^[a-z0-9]{12}$/i.test(code)) {
      reportError('#pair-error',new Error(),'invalidCode');
      codeInput.focus();
      return;
    }
    if (/^W/i.test(code)) return reviewInternet(code.toUpperCase());
    changePair('join',{code:code.toUpperCase()});
  }
  $('#submit-code').onclick = () => joinCode(codeInput.value);
  codeInput.onkeydown = event => {
    if (!event.isComposing && event.key === 'Enter') joinCode(codeInput.value);
  };

  function stopCamera() {
    ++scanVersion;
    clearTimeout(scanTimer);
    camera.srcObject?.getTracks().forEach(track => track.stop());
    camera.srcObject = null;
    camera.hidden = true;
    cameraButton.querySelector('[data-text]').textContent = t('camera');
  }
  function readFrame(image,width,height) {
    const scale = Math.min(1,1600/Math.max(width,height));
    const canvas = el('canvas');
    canvas.width = Math.round(width*scale);
    canvas.height = Math.round(height*scale);
    const context = canvas.getContext('2d',{willReadFrequently:true});
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const frame = context.getImageData(0,0,canvas.width,canvas.height);
    return window.jsQR(frame.data,frame.width,frame.height,{inversionAttempts:'dontInvert'})?.data;
  }
  function scanCamera(version) {
    if (version !== scanVersion) return;
    try {
      if (camera.readyState >= 2 && camera.videoWidth) {
        const found = readFrame(camera,camera.videoWidth,camera.videoHeight);
        if (found) {
          stopCamera();
          joinCode(found);
          return;
        }
      }
      scanTimer = setTimeout(() => scanCamera(version),240);
    } catch {
      stopCamera();
      reportError('#pair-error',new Error(),'cameraIssue');
    }
  }
  cameraButton.onclick = async () => {
    if (!camera.hidden) return stopCamera();
    const version = ++scanVersion;
    reportError('#pair-error');
    try {
      await loadDecoder();
      if (version !== scanVersion) return;
      const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
      if (version !== scanVersion) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      camera.srcObject = stream;
      camera.hidden = false;
      cameraButton.querySelector('[data-text]').textContent = t('stopCamera');
      await camera.play();
      scanCamera(version);
    } catch (error) {
      if (version !== scanVersion) return;
      stopCamera();
      reportError('#pair-error',error,'cameraIssue');
    }
  };
  window.addEventListener('pagehide',stopCamera);
  document.addEventListener('visibilitychange',() => { if (document.hidden) stopCamera(); });
  async function scanImage(file) {
    if (!file) return;
    stopCamera();
    const version = scanVersion;
    reportError('#pair-error');
    let bitmap;
    try {
      if (file.size > 12*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error();
      await loadDecoder();
      if (version !== scanVersion) return;
      bitmap = await createImageBitmap(file);
      if (version !== scanVersion) return;
      const code = readFrame(bitmap,bitmap.width,bitmap.height);
      if (!code) throw new Error();
      joinCode(code);
    } catch (error) {
      if (version === scanVersion) reportError('#pair-error',error,'imageIssue');
    } finally {
      bitmap?.close();
    }
  }
  $('#choose-image').onclick = () => $('#qr-file').click();
  $('#qr-file').onchange = event => {
    scanImage(event.target.files[0]);
    event.target.value = '';
  };
  pair.onpaste = event => {
    if (view !== 'join' || changing) return;
    const file = event.clipboardData?.files[0];
    if (file) {
      event.preventDefault();
      scanImage(file);
    }
  };
  return {render, exchange:() => liveExchange(status())};
}

let decoder;
function loadDecoder() {
  if (!decoder) {
    decoder = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = '/jsQR.js';
      script.onload = () => typeof window.jsQR === 'function' ? resolve() : reject(new Error());
      script.onerror = () => reject(new Error());
      document.head.append(script);
    }).catch(error => { decoder = null; throw error; });
  }
  return decoder;
}
