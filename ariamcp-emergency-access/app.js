// The phone page of Emergency Access (docs/emergency-access.md). It holds no secret. The only thing it sends is an approval that the person just signed, to the address of the
// server it is for (and the About tab reads the published version numbers): it makes a WebAuthn key in the phone, and signs with it what an AriaMCP server
// will accept once, for two minutes: "this agent, on this server, now". The server checks the signature with the public key that was added to it (nuke.go).
(() => {
  'use strict';
  if (window.top !== window.self) { document.body.textContent = ''; return; } // never inside another page

  if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add('oneui'); // the look of the phone's own screens (style.css)
  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();
  const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const STORE = 'ariamcp-nuke'; // the name before the rename: kept, so that the phone keeps its key and its servers
  const APP_VERSION = '1.18'; // version.json holds the same number: raise both, and the cache name in sw.js, with every change
  const RELEASES = 'https://raw.githubusercontent.com/giorgoc/public-media/main/';
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const save = (value) => localStorage.setItem(STORE, JSON.stringify(value));
  // The servers of this phone: { id, name, address, agents }. The id is the server's own, so that two servers of one name stay two. A list of names (before 1.8) is not used any more.
  const serversOf = (data) => (data.servers || []).filter((s) => s && typeof s === 'object' && s.id && s.address);
  const say = (text) => { $('message').textContent = text || ''; };

  // stack: the screens opened on top of the tab (Settings: name, key, servers, then a server); opened: the id of that server
  let tab = 'agents', stack = [], opened = '';
  const waiting = {}; // by server id: the agents that wait for an approval, as the server last said
  const state = {}; // by server id: 'on' (answers, Emergency Access on), 'off' (answers, switched off) or 'gone' (not reached)
  const STATE_NAMES = { on: 'available', off: 'Emergency Access is off', gone: 'cannot be reached' };
  const active = {}; // by server id: the open sessions of the agents of this phone: { agent, until (ms), total (s) }
  let session = null; // the session whose screen is open: { id, agent }
  let wanted = null; // the session that a tap on a notification asks for, until the server has told of it: { id, agent, until }
  const PERIODS = [[5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour']]; // those of the desktop
  const sessionOf = (id, agent) => (active[id] || []).find((x) => sameText(x.agent, agent) && x.until > Date.now());
  const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();
  const serverOf = (id) => serversOf(load()).find((s) => s.id === id);

  // Where a server is reached. Only https, and only the address itself: the path is the page's own.
  function cleanAddress(text) {
    try { const url = new URL(text.trim()); return url.protocol === 'https:' && !url.username ? url.origin : null; }
    catch { return null; }
  }

  const textNode = (kind, className, text) => { const node = document.createElement(kind); node.className = className; node.textContent = text; return node; };
  function paint() {
    const data = load();
    const page = stack[stack.length - 1] || '';
    for (const name of ['agents', 'settings', 'about']) $('view-' + name).hidden = !!page || tab !== name;
    for (const name of ['name', 'key', 'servers', 'server', 'security', 'lockafter', 'session', 'extend']) $('view-' + name).hidden = page !== name;
    for (const b of document.querySelectorAll('nav button')) b.toggleAttribute('aria-current', false), b.dataset.tab === tab && b.setAttribute('aria-current', 'page');
    const all = serversOf(data).sort((a, b) => a.name.localeCompare(b.name));

    const q = $('search').value.trim().toLowerCase();
    const rows = all.flatMap((server) => (server.agents || []).map((agent) => ({ server, agent }))).sort((a, b) => a.agent.localeCompare(b.agent) || a.server.name.localeCompare(b.server.name));
    $('agent-list').replaceChildren(...rows.filter(({ server, agent }) => `${agent} ${server.name}`.toLowerCase().includes(q)).map(({ server, agent }) => {
      const row = textNode('div', 'row agent', ''), name = textNode('span', 'name', '');
      name.append(textNode('span', 'agent-name', agent), textNode('span', 'server-name', server.name));
      row.append(name);
      // an open session: Connected, and a tap on the row opens its screen
      if (sessionOf(server.id, agent)) {
        row.append(textNode('span', 'badge', 'Connected'));
        row.setAttribute('role', 'button');
        row.tabIndex = 0;
        const open = () => openSession(server.id, agent);
        row.addEventListener('click', open);
        row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      } else if (!server.watch || notifyChoice(data) === false || (waiting[server.id] || []).some((x) => sameText(x, agent))) {
        // with notifications not switched off, Authorize is there only while the agent asks; a server that cannot say (none yet) keeps it
        const b = textNode('button', 'sign', 'Authorize');
        b.type = 'button';
        b.addEventListener('click', run(() => authorize(server.id, agent)));
        row.append(b);
      }
      return swipeRow(row, () => removeAgent(server.id, agent));
    }));
    $('search').hidden = !rows.length;
    $('no-agents').hidden = !!rows.length;
    const choice = notifyChoice(data);
    const quiet = targets(data).filter((s) => !s.watch || choice === false);
    $('agent-note').hidden = !rows.length;
    $('agent-note').textContent = quiet.length
      ? `Authorize only when you have asked the agent. To see it only then, ${choice ? 'tap Retry next to' : 'turn on'} Notifications in Settings.`
      : 'Authorize shows when an agent asks for Emergency Access.';

    $('name-value').textContent = data.name || '';
    $('key-state').textContent = data.credential ? data.fingerprint || '' : 'Not created';
    $('key-none').hidden = !!data.credential;
    $('key-made').hidden = !data.credential;
    $('fingerprint').textContent = data.fingerprint || '';
    $('server-count').textContent = all.length ? String(all.length) : '';
    $('server-list').replaceChildren(...all.map((server) => {
      const li = document.createElement('li'), b = textNode('button', 'row chevron', '');
      b.type = 'button';
      const dot = textNode('span', `dot ${state[server.id] || 'gone'}`, '');
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', STATE_NAMES[state[server.id] || 'gone']);
      b.append(dot, textNode('span', 'name', server.name));
      b.addEventListener('click', () => { opened = server.id; push('server'); });
      li.append(b);
      return li;
    }));
    $('no-servers').hidden = !!all.length;
    const server = all.find((s) => s.id === opened);
    $('server-title').textContent = server?.name || '';
    const followers = targets(data), missing = choice === undefined ? 0 : followers.filter((s) => !follows(s, choice)).length;
    $('notify').checked = choice === true;
    $('notify').disabled = switching;
    $('notify-count').textContent = `${followers.length - missing} of ${followers.length} \u00b7`;
    $('notify-count').hidden = $('notify-retry').hidden = !missing || switching;
    $('lock-state').textContent = lockOn() ? 'On' : 'Off';
    $('lock-app').checked = lockOn();
    $('lock-after').disabled = !lockOn();
    $('lock-after-value').textContent = `${lockAfter()} min`;
    $('lock-times').replaceChildren(...LOCK_TIMES.map((n) => {
      const b = textNode('button', 'row', ''), tick = textNode('span', 'tick', n === lockAfter() ? '\u2713' : '');
      b.type = 'button';
      b.append(textNode('span', '', n === 1 ? '1 minute' : `${n} minutes`), tick);
      b.setAttribute('aria-pressed', String(n === lockAfter()));
      b.addEventListener('click', () => { save({ ...load(), lockAfter: n }); history.back(); });
      return b;
    }));
    $('app-version').textContent = APP_VERSION;
    if (data.credential && !data.fingerprint) fingerprint(data.spki).then((print) => { save({ ...load(), fingerprint: print }); paint(); }).catch(() => {});
  }
  // the code the server writes for a key: the start of the SHA-256 of its public key
  async function fingerprint(spki) {
    const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', unb64(spki)))].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    return `${hex.slice(0, 4)} ${hex.slice(4, 8)} ${hex.slice(8, 12)}`;
  }

  // A row that slides left and shows Delete: the row gets narrower, so that the name stays in sight. Delete always asks first.
  const SLIDE = 88;
  const narrow = (front, by) => { front.style.width = by ? `calc(100% - ${by}px)` : ''; };
  function slide(front, open) { narrow(front, open ? SLIDE : 0); front.parentNode?.classList.toggle('open', open); }
  function swipeRow(front, remove) {
    const li = document.createElement('li'), del = document.createElement('button');
    li.className = 'swipe'; del.type = 'button'; del.className = 'delete'; del.textContent = 'Delete';
    del.addEventListener('click', () => { slide(front, false); remove(); });
    front.classList.add('front');
    let from = null, dragging = false, moved = false;
    front.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY, base: li.classList.contains('open') ? -SLIDE : 0 }; dragging = moved = false; });
    front.addEventListener('pointermove', (e) => {
      if (!from) return;
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (!dragging && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        dragging = moved = true; front.setPointerCapture(e.pointerId); li.classList.add('dragging');
        for (const other of document.querySelectorAll('.swipe.open')) if (other !== li) slide(other.querySelector('.front'), false);
      }
      if (dragging) { li.classList.add('open'); narrow(front, -Math.min(0, Math.max(-SLIDE, from.base + dx))); }
    });
    const end = (e) => {
      if (dragging) slide(front, from.base + (e.clientX - from.x) < -SLIDE / 2);
      from = null; dragging = false; li.classList.remove('dragging');
    };
    front.addEventListener('pointerup', end);
    front.addEventListener('pointercancel', end);
    // the click that ends a slide is not a tap; a tap on an open row only closes it
    front.addEventListener('click', (e) => {
      if (!moved && !li.classList.contains('open')) return;
      e.stopPropagation(); e.preventDefault();
      if (!moved) slide(front, false);
      moved = false;
    }, true);
    li.append(del, front);
    return li;
  }

  function removeServer() {
    const server = serverOf(opened);
    if (!server || !confirm(`Remove the server ${server.name} and its agents from this phone?`)) return;
    const data = load();
    save({ ...data, servers: serversOf(data).filter((s) => s.id !== server.id) });
    history.back();
  }
  function removeAgent(id, agent) {
    const server = serverOf(id);
    if (!server || !confirm(`Remove the agent ${agent} of ${server.name}?`)) return;
    clearResult();
    keep({ ...server, agents: server.agents.filter((x) => !sameText(x, agent)) });
    paint();
  }
  // keep writes one server; a server of the same id (or of the same name at the same address: it was installed again) is replaced.
  function keep(server) {
    const data = load();
    save({ ...data, servers: [...serversOf(data).filter((s) => s.id !== server.id && !(sameText(s.name, server.name) && s.address === server.address)), server] });
  }

  function clearResult() { $('result').hidden = true; $('result').textContent = ''; }
  function push(page) {
    say(''); clearResult();
    stack.push(page);
    history.pushState({ page }, ''); // so that the phone's Back closes this screen
    paint();
    if (page === 'servers') poll();
    scrollTo(0, 0);
  }
  function pop() { say(''); stack.pop(); paint(); }
  function show(name) {
    say(''); clearResult();
    if (stack.length) { const n = stack.length; stack = []; history.go(-n); }
    tab = name; paint(); scrollTo(0, 0);
    if (name === 'settings') poll();
    if (name === 'about') versions();
    if (name === 'agents') poll();
  }

  // Notifications: one subscription and one sending (VAPID) key for the phone, given to every server. Without permission or a push service it is empty and only the asking works.
  async function allowNotifications() {
    if (!window.Notification) return false;
    if (Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
    return Notification.permission === 'granted';
  }
  async function subscription() {
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (!registration?.pushManager) return '';
      let vapid = load().vapid;
      if (!vapid) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        vapid = { d: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d, pub: b64(await crypto.subtle.exportKey('raw', pair.publicKey)) };
        save({ ...load(), vapid });
      }
      let sub = await registration.pushManager.getSubscription();
      if (sub && sub.options?.applicationServerKey && b64(sub.options.applicationServerKey) !== vapid.pub) { await sub.unsubscribe(); sub = null; }
      sub ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(vapid.pub) });
      const keys = sub.toJSON().keys;
      return JSON.stringify({ endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth, key: vapid.d });
    } catch { return ''; }
  }
  // One switch for all servers (Settings). Each server takes a signature of its own: a single one for several could be used by one server on another.
  // With it off, Authorize is always shown. It follows a server that has an agent of this phone; Retry is for those it does not follow yet.
  const targets = (data) => serversOf(data).filter((s) => s.agents?.length);
  // before 1.18 each server had its own switch: what was chosen there holds
  const notifyChoice = (data) => data.notifications ?? (serversOf(data).some((s) => s.notify) ? true : serversOf(data).some((s) => s.off) ? false : undefined);
  const follows = (server, on) => !!server.notify === on;
  let switching = false;
  async function setNotifications(on) {
    if (switching) return;
    if (on && !load().credential) { await ask('Create your Device Key first', 'Settings, Device Key, Create Key.'); return; }
    switching = true;
    const was = notifyChoice(load());
    const done = () => targets(load()).filter((s) => follows(s, on)).length;
    const started = done();
    const undo = () => { save({ ...load(), notifications: was }); };
    try {
      let push = '';
      if (on) {
        push = (await allowNotifications()) ? await subscription() : '';
        if (!push) { undo(); await failed('Notifications are not available', 'Allow the notifications of this app in the settings of the phone.'); return; }
      }
      const signed = on ? b64(await crypto.subtle.digest('SHA-256', enc.encode(push))) : 'off';
      save({ ...load(), notifications: on });
      for (const server of targets(load()).filter((s) => !follows(s, on))) {
        if (!(await reached(server))) continue; // no signature is asked for a server that does not answer
        const token = await signClaim({ s: server.id, p: 'watch', k: signed });
        let sent;
        try { sent = await call(server.address, 'subscribe', on ? { token, push } : { token, off: true }); }
        catch { continue; }
        if (!sent.ok || sent.answer.ok !== true) continue;
        const kept = { ...serverOf(server.id), watch: sent.answer.watch, notify: on && !!sent.answer.push };
        delete kept.off;
        keep(kept);
      }
    } catch (error) {
      if (done() === started) undo(); // cancelled before anything changed
      throw error;
    } finally { switching = false; paint(); }
  }

  // App Security: with Lock App on the screen stays closed until the key of this phone confirms the person. It is a lock of the screen; nothing of it goes to a server.
  const LOCK_TIMES = [1, 2, 3, 4, 5];
  const lockOn = () => !!(load().lock && load().credential);
  const lockAfter = () => (LOCK_TIMES.includes(load().lockAfter) ? load().lockAfter : 1);
  const verifyPerson = () => navigator.credentials.get({ publicKey: { rpId: location.hostname, challenge: random(32), allowCredentials: [{ type: 'public-key', id: unb64(load().credential) }], userVerification: 'required', timeout: 60000 } });
  function showLock(on) {
    $('lock').hidden = !on;
    for (const part of document.querySelectorAll('main, nav')) part.inert = on;
  }
  let unlocking = false, hiddenAt = 0;
  async function unlock() {
    if (unlocking) return;
    unlocking = true;
    try { await verifyPerson(); showLock(false); }
    catch { /* cancelled, or the phone wants a tap first: Unlock stays */ }
    finally { unlocking = false; }
  }
  async function switchLock() {
    const box = $('lock-app'), on = box.checked;
    box.checked = !on; // until the person is confirmed
    box.disabled = true;
    try {
      if (on && !load().credential) await createKey(); // making the key confirms the person
      else await verifyPerson();
      save({ ...load(), lock: on });
    } finally { box.disabled = false; paint(); }
  }

  // The screen of an open session: what is left of it, the Kill Switch and Extend Access.
  function openSession(id, agent) { session = { id, agent }; $('session-message').hidden = true; push('session'); tick(); }
  // leaves the session screen and what was opened over it
  function leaveSession() {
    const at = stack.indexOf('session');
    if (at < 0) return;
    const n = stack.length - at;
    stack = stack.slice(0, at);
    history.go(-n);
    paint();
  }
  // a tap on the notification of a session: its screen opens as soon as the server has told of it
  function openWanted() {
    if (!wanted) return;
    if (Date.now() > wanted.until) { wanted = null; return; }
    const server = serverOf(wanted.id), agent = (server?.agents || []).find((x) => sameText(x, wanted.agent));
    if (!agent || !sessionOf(server.id, agent)) return;
    wanted = null;
    if (stack.indexOf('session') >= 0 && session && session.id === server.id && sameText(session.agent, agent)) return;
    if (stack.length) { const n = stack.length; stack = []; history.go(-n); }
    tab = 'agents';
    setTimeout(() => openSession(server.id, agent), 50); // after the screens that were open are gone
  }
  function want(id, agent) { if (id && agent) { wanted = { id, agent, until: Date.now() + 15000 }; tab = 'agents'; poll(); openWanted(); } }
  // Extend Access: a signature of this phone over the period; the server adds it to what is left.
  let extending = false;
  async function extend(minutes) {
    const current = session, server = current && serverOf(current.id), note = $('extend-message');
    if (!server || extending) return;
    const fail = (text) => { note.textContent = text; note.hidden = false; };
    note.hidden = true;
    extending = true;
    try {
      const token = await signClaim({ s: server.id, a: current.agent, p: 'extend', k: String(minutes) });
      let sent;
      try { sent = await call(server.address, 'extend', { token }); }
      catch { fail(`${server.name} could not be reached.`); return; }
      if (sent.status === 404) { fail(`Emergency Access is off on ${server.name}, or its AriaMCP is older.`); return; }
      if (!sent.ok || sent.answer.ok !== true) { fail(`Not extended: ${String(sent.answer.error || sent.status)}.`); return; }
      active[server.id] = [...(active[server.id] || []).filter((x) => !sameText(x.agent, current.agent)), { agent: current.agent, until: Date.now() + Number(sent.answer.seconds) * 1000, total: Number(sent.answer.total) }];
      if (stack[stack.length - 1] === 'extend') history.back();
    } catch (error) {
      fail(sayError(error));
    } finally { extending = false; tick(); }
  }
  const minutesText = (n) => (PERIODS.find(([m]) => m === n) || [n, `${n} minutes`])[1];
  // "Not Now": the request goes; nothing is added and the session stays as it is
  async function notNow() {
    const current = session, server = current && serverOf(current.id);
    const s = current && sessionOf(current.id, current.agent);
    if (!server || !s) return;
    delete s.asks;
    tick();
    try { await call(server.address, 'decline', { watch: server.watch, agent: current.agent }); }
    catch { /* the request dies with the access */ }
  }
  function tick() {
    let ended = false;
    for (const [id, list] of Object.entries(active)) {
      const left = list.filter((x) => x.until > Date.now());
      if (left.length !== list.length) { active[id] = left; ended = true; }
    }
    if (ended && !document.querySelector('.swipe.open, .swipe.dragging')) paint();
    openWanted();
    if (!stack.includes('session') || !session) return;
    const s = sessionOf(session.id, session.agent);
    if (!s) { leaveSession(); return; }
    const seconds = Math.ceil((s.until - Date.now()) / 1000);
    const two = (n) => String(n).padStart(2, '0');
    const clock = (n) => (n >= 3600 ? `${Math.floor(n / 3600)}:${two(Math.floor(n / 60) % 60)}:${two(n % 60)}` : `${two(Math.floor(n / 60))}:${two(n % 60)}`);
    $('session-agent').textContent = s.agent;
    $('session-server').textContent = serverOf(session.id)?.name || '';
    $('ring-time').textContent = clock(seconds);
    $('ring-total').textContent = `remaining of ${clock(s.total)}`;
    $('ring-left').style.strokeDasharray = `${Math.min(100, (seconds / s.total) * 100)} 100`;
    $('ask-box').hidden = !s.asks;
    if (s.asks) {
      $('ask-title').textContent = `${s.agent} has requested ${s.asks.minutes === 60 ? '1 more hour' : `${s.asks.minutes} more minutes`}`;
      $('ask-reason').textContent = s.asks.reason;
      $('allow').textContent = `Allow ${minutesText(s.asks.minutes).replace(/\b[a-z]/g, (c) => c.toUpperCase())}`;
    }
  }
  async function kill() {
    const current = session, server = current && serverOf(current.id), note = $('session-message');
    if (!server || $('kill').disabled) return;
    const fail = (text) => { note.textContent = text; note.hidden = false; };
    note.hidden = true;
    $('kill').disabled = true;
    try {
      const token = await signClaim({ s: server.id, a: current.agent, p: 'kill' });
      let sent;
      try { sent = await call(server.address, 'kill', { token }); }
      catch { fail(`${server.name} could not be reached. Use the Kill Switch on the server.`); return; }
      if (sent.status === 404) { fail(`Emergency Access is off on ${server.name}, or its AriaMCP is older. Use the Kill Switch on the server.`); return; }
      if (!sent.ok || sent.answer.ok !== true) { fail(`Not closed: ${String(sent.answer.error || sent.status)}.`); return; }
      active[server.id] = (active[server.id] || []).filter((x) => !sameText(x.agent, current.agent));
      showResult(`Closed. ${current.agent} has no Emergency Access on ${server.name} now.`, true);
      leaveSession();
    } catch (error) {
      fail(sayError(error));
    } finally { $('kill').disabled = false; }
  }

  // Asks every server that knows this phone whether an agent waits, while My Agents or a session is on the screen; and for the dot of each server, while the servers are.
  let polling = false;
  async function poll() {
    const page = stack[stack.length - 1] || '';
    const servers = page === 'servers' || page === 'server';
    const agentsTab = tab === 'agents' && (!stack.length || stack.includes('session'));
    if (polling || document.hidden || !(servers || agentsTab)) return;
    polling = true;
    let changed = false;
    await Promise.all(serversOf(load()).filter((s) => servers || (s.watch && s.agents?.length)).map(async (server) => {
      let agents = [], now = 'gone';
      try {
        if (!server.watch) { // it can only say that it answers and is on; a server that is off looks like one that is not there
          const hello = await call(server.address, 'hello');
          if (hello.ok && hello.answer.id === server.id) now = 'on';
        } else {
          const sent = await call(server.address, 'waiting', { watch: server.watch }, true);
          if (sent.status === 403) { const kept = serverOf(server.id); if (kept && kept.watch === server.watch) { delete kept.watch; delete kept.notify; keep(kept); changed = true; } }
          else if (sent.ok && sent.answer.off) { now = 'off'; if (active[server.id]?.length) { active[server.id] = []; changed = true; } }
          else if (sent.ok) {
            now = 'on';
            agents = sent.answer.agents || [];
            if (sent.answer.active) { // an older server says nothing about sessions
              const list = sent.answer.active.map((x) => ({ agent: String(x.agent), until: Date.now() + Number(x.seconds) * 1000, total: Number(x.total), ...(x.asks ? { asks: { minutes: Number(x.asks.minutes), reason: String(x.asks.reason) } } : {}) }));
              const names = (l) => JSON.stringify(l.map((x) => [x.agent, x.total]));
              if (names(list) !== names(active[server.id] || [])) changed = true;
              active[server.id] = list;
            }
          }
        }
      } catch { /* not reached: nobody can be authorized there now either */ }
      if (state[server.id] !== now) { state[server.id] = now; changed = true; }
      if (JSON.stringify(waiting[server.id] || []) !== JSON.stringify(agents)) { waiting[server.id] = agents; changed = true; }
    }));
    polling = false;
    if (changed && !document.querySelector('.swipe.open, .swipe.dragging')) paint();
    tick();
  }

  // The codes of the desktop: AMS1 adds a server, AMP1 adds the key of this phone to it, AMG1 adds one of its agents. Each says the server's id, name and address.
  const KINDS = { 'AMS1.': 'server', 'AMP1.': 'key', 'AMG1.': 'agent' };
  function readCode(text) {
    const value = text.trim(), kind = KINDS[value.slice(0, 5)];
    if (!kind) return null;
    try {
      const code = JSON.parse(new TextDecoder().decode(unb64(value.slice(5))));
      const id = String(code.i || ''), name = String(code.s || '').trim(), address = cleanAddress(String(code.a || '')), secret = String(code.k || ''), agent = String(code.g || '').trim();
      if (!id || id.length > 64 || !name || name.length > 100 || !address || agent.length > 100 || secret.length > 100) return null;
      if ((kind !== 'server' && !secret) || (kind === 'agent' && !agent)) return null;
      return { kind, id, name, address, secret, agent };
    } catch { return null; }
  }

  // A message in the middle of the screen. It answers true for the main button, false for Cancel.
  function ask(title, text, { ok = 'OK', cancel = false, tone = '' } = {}) {
    const box = $('dialog');
    $('dialog-title').textContent = title;
    $('dialog-text').textContent = text || '';
    $('dialog-ok').textContent = ok;
    $('dialog-cancel').hidden = !cancel;
    box.querySelector('.alert').className = `alert ${tone}`;
    $('dialog-actions').classList.toggle('one', !cancel);
    box.hidden = false;
    return new Promise((resolve) => {
      const done = (answer) => { box.hidden = true; $('dialog-ok').onclick = $('dialog-cancel').onclick = null; resolve(answer); };
      $('dialog-ok').onclick = () => done(true);
      $('dialog-cancel').onclick = () => done(false);
    });
  }
  const failed = (title, text) => ask(title, text, { tone: 'bad' });

  // Calls the server. Nothing of this page's storage and no cookie goes with it.
  // plain: a body the browser sends without asking first (no preflight), so that a server that is off can answer a phone it knows and stay silent to everybody else
  async function call(address, path, body, plain) {
    const response = await fetch(address + '/emergency-access/' + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
      ...(body ? { headers: { 'Content-Type': plain ? 'text/plain' : 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    return { ok: response.ok, status: response.status, answer: await response.json() };
  }
  async function reached(code) {
    try { const r = await call(code.address, 'hello'); return r.ok && r.answer.product === 'AriaMCP' && r.answer.id === code.id; }
    catch { return false; }
  }

  let busy = false;
  async function takeCode(text) {
    const code = readCode(text);
    if (!code) { $('scan-note').textContent = 'That is not a code of AriaMCP.'; return false; }
    stopScan();
    if (busy) return true;
    busy = true;
    try { await use(code); } catch (error) { await failed('It did not work', sayError(error)); } finally { busy = false; }
    return true;
  }
  const sayError = (error) => error?.name === 'NotAllowedError' ? 'Cancelled, or the phone did not confirm that it was you.' : String(error?.message || error);

  async function use(code) {
    const known = serverOf(code.id);
    if (!(await reached(code))) { await failed(`${code.name} does not answer`, 'Nothing was added. Check that this phone has a connection and that Emergency Access is on, then scan again.'); return; }
    const server = { ...known, id: code.id, name: code.name, address: code.address, agents: known?.agents || [] };
    if (code.kind === 'server') {
      keep(server);
      paint();
      await ask(`Server ${code.name} added successfully`, '', { tone: 'good' });
      return;
    }
    if (code.kind === 'key' && !registering) {
      // the key of this phone is registered from Settings, not from the + of a list
      await ask('This code registers your key', 'Open the server in Settings, Servers, and tap Register Device Key.');
      return;
    }
    if (code.kind === 'key' && code.id !== opened) {
      await failed('That is the code of another server', `It is of ${code.name}. Open that server and tap Register Device Key.`);
      return;
    }
    if (code.kind === 'key') {
      // a tap of its own, so that the phone lets Face ID be asked
      if (!(await ask(`Add this phone to ${code.name}`, '', { ok: 'Continue', cancel: true }))) return;
      const sent = await call(code.address, 'pair', { code: code.secret, key: publicKeyText(load()) });
      if (!sent.ok || sent.answer.ok !== true) { await failed('Not added', String(sent.answer.error || sent.status)); return; }
      keep(server);
      paint();
      await ask(sent.answer.known ? `This phone is already on ${code.name}` : 'Sent', sent.answer.known ? '' : `Press Accept on ${code.name}.`, { tone: 'good' });
      return;
    }
    const first = `This phone is not added to ${code.name} yet. Add the server with + in Settings, Servers, open it, tap Register Device Key and scan the code of + Add Key.`;
    if (!load().credential) { await failed('Create your Device Key first', 'Settings, Device Key, Create Key.'); return; }
    if (!(await ask(`Add ${code.agent} from ${code.name}`, '', { ok: 'Continue', cancel: true }))) return;
    const allowed = notifyChoice(load()) !== false && await allowNotifications();
    const subscribed = allowed ? await subscription() : '';
    const token = await signClaim({ s: code.id, a: code.agent, p: 'link', k: code.secret });
    const sent = await call(code.address, 'link', { token, push: subscribed });
    if (!sent.ok || sent.answer.ok !== true) {
      const why = String(sent.answer.error || sent.status);
      await failed('Not added', why.includes('not of a phone key') ? first : why);
      return;
    }
    if (!server.agents.some((x) => sameText(x, code.agent))) server.agents = [...server.agents, code.agent];
    if (sent.answer.watch) { server.watch = sent.answer.watch; server.notify = !!subscribed; delete server.off; }
    keep(server);
    if (subscribed && load().notifications === undefined) save({ ...load(), notifications: true });
    paint();
    await ask(`${code.agent} added`, '', { tone: 'good' });
    if (tab !== 'agents' || stack.length) show('agents');
    poll();
  }

  // The camera: a picture of it is read a few times a second, on this phone; nothing of it is kept or sent.
  let camera = null, looking = 0;
  let registering = false; // the camera was opened by Register Device Key of a server
  async function scan(title) {
    say('');
    registering = title === 'Register Device Key';
    $('scan-title').textContent = title;
    $('scan-note').textContent = '';
    $('scanner').hidden = false;
    $('scan-video').parentElement.hidden = false;
    const turn = ++looking;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (turn !== looking) { for (const track of stream.getTracks()) track.stop(); return; } // closed while the phone was asking
      camera = stream;
      const video = $('scan-video');
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement('canvas'), context = canvas.getContext('2d', { willReadFrequently: true });
      let seen = '';
      const look = async () => {
        if (turn !== looking) return;
        const width = video.videoWidth, height = video.videoHeight;
        if (width && height) {
          canvas.width = width; canvas.height = height;
          context.drawImage(video, 0, 0, width, height);
          const found = window.jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' });
          if (found && found.data && found.data !== seen) { seen = found.data; if (await takeCode(found.data)) return; }
        }
        setTimeout(look, 150);
      };
      look();
    } catch {
      if (turn !== looking) return;
      $('scan-video').parentElement.hidden = true;
      $('scan-note').textContent = 'The camera cannot be used. Allow it for this app and try again.';
    }
  }
  function stopScan() {
    looking++;
    for (const track of camera?.getTracks() || []) track.stop();
    camera = null;
    $('scan-video').srcObject = null;
    $('scanner').hidden = true;
  }

  const publicKeyText = (data) => 'AMK1.' + b64(enc.encode(JSON.stringify({ k: data.spki, c: data.credential, r: location.hostname, n: data.name || 'My phone', d: data.device || '' })));
  function rename() { // the name is what the server shows when the phone is added
    save({ ...load(), name: $('phone-name').value.trim() });
    paint();
  }

  // The published version numbers (the same files the application looks at). Read only, nothing is sent.
  async function versions() {
    for (const [id, folder] of [['latest-stable', 'ariamcp-updates'], ['latest-early', 'ariamcp-updates-early']]) {
      try {
        const version = (await (await fetch(RELEASES + folder + '/latest.json', { cache: 'no-store' })).json()).version;
        $(id).textContent = /^\d+\.\d+\.\d+$/.test(version) ? version : '\u2013';
      } catch { $(id).textContent = '\u2013'; }
    }
  }

  // Is there a newer page? Asked when the app is opened or comes back to the front; version.json is never taken from the cache.
  const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;
  let put_off = ''; // the version that "Later" was pressed for, until the app is opened again
  async function lookForUpdate() {
    const button = $('update-app'), note = $('update-note');
    try {
      const latest = (await (await fetch('version.json', { cache: 'no-store' })).json()).version;
      const found = /^\d+(\.\d+)+$/.test(latest) && newer(latest, APP_VERSION);
      button.disabled = !found;
      note.textContent = found ? `Version ${latest} is ready.` : 'You have the latest app.';
      if (found && latest !== put_off) {
        $('alert-text').textContent = `Version ${latest}. Your key and servers stay as they are.`;
        $('update-alert').dataset.version = latest;
        $('update-alert').hidden = false;
      }
    } catch { button.disabled = true; note.textContent = 'Could not check for updates.'; }
  }

  // Update App: fetch every file of the page again and reload. Nothing is thrown away unless all of them arrived, and the key and the servers are not touched.
  async function update() {
    const button = $('update-app'), note = $('update-note');
    $('update-alert').hidden = true;
    show('about');
    button.disabled = true;
    note.textContent = 'Updating\u2026';
    try {
      for (const key of (await caches.keys()).filter((k) => k.startsWith('emergency-'))) {
        const cache = await caches.open(key);
        const fresh = await Promise.all((await cache.keys()).map(async (request) => [request, await fetch(request.url, { cache: 'reload' })]));
        if (fresh.some(([, response]) => !response.ok && response.status !== 404)) throw new Error('incomplete');
        for (const [request, response] of fresh) await (response.status === 404 ? cache.delete(request) : cache.put(request, response)); // a file that a newer page no longer has
      }
      await (await navigator.serviceWorker?.getRegistration())?.update();
      location.reload();
    } catch { button.disabled = false; note.textContent = 'Could not update. Check the connection and try again.'; }
  }

  // The key is made the first time a code asks for it: Face ID, fingerprint or the code of the phone. It never leaves the phone or its password manager.
  async function createKey() {
    if (!window.PublicKeyCredential) throw new Error('This browser cannot make a key. Open the app in Safari or Chrome.');
    const name = load().name || 'My phone';
    const credential = await navigator.credentials.create({ publicKey: {
      rp: { id: location.hostname, name: 'AriaMCP' },
      user: { id: random(16), name, displayName: name },
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      attestation: 'none',
      timeout: 60000,
    } });
    const spki = credential.response.getPublicKey?.();
    if (!spki) throw new Error('This browser cannot give the public key. Update the phone.');
    save({ ...load(), credential: b64(credential.rawId), spki: b64(spki), fingerprint: await fingerprint(b64(spki)), name, device: (await device()).label });
    paint();
  }

  async function signClaim(claim) {
    const challenge = enc.encode(JSON.stringify({ v: 1, ...claim, t: Math.floor(Date.now() / 1000), n: b64(random(18)) }));
    const assertion = await navigator.credentials.get({ publicKey: {
      rpId: location.hostname,
      challenge,
      allowCredentials: [{ type: 'public-key', id: unb64(load().credential) }],
      userVerification: 'required',
      timeout: 60000,
    } });
    const r = assertion.response;
    return 'EA1.' + [r.authenticatorData, r.clientDataJSON, r.signature].map(b64).join('.');
  }

  function showResult(text, good) { const p = $('result'); p.textContent = text; p.classList.toggle('good', good); p.hidden = false; p.scrollIntoView({ block: 'nearest' }); }

  // Sign the approval on this phone and send it to the server itself: it never passes through the chat.
  let signing = false;
  async function authorize(id, agent) {
    say('');
    clearResult();
    const server = serverOf(id);
    if (!server) return;
    if (!load().credential) { say('Create your Device Key first: Settings, Device Key.'); return; }
    if (signing) return;
    signing = true;
    try {
      const token = await signClaim({ s: server.id, a: agent });
      showResult('Sending\u2026', true);
      let sent;
      try { sent = await call(server.address, 'approve', { token, watch: !server.watch }); }
      catch { showResult(`${server.name} could not be reached. Check the connection. If its address changed, scan Register Server to Phone again.`, false); return; }
      if (sent.ok && sent.answer.ok === true) showResult(`Approved. ${agent} can use Emergency Access on ${server.name} for ${Number(sent.answer.minutes)} minutes. Tell the agent.`, true);
      else if (sent.status === 404) showResult(`Not approved: Emergency Access is off on ${server.name}.`, false);
      else showResult(`Not approved: ${String(sent.answer.error || sent.status)}.`, false);
      waiting[server.id] = (waiting[server.id] || []).filter((x) => !sameText(x, agent));
      if (sent.ok && sent.answer.ok === true && sent.answer.seconds) {
        if (sent.answer.watch) keep({ ...serverOf(server.id), watch: sent.answer.watch });
        active[server.id] = [...(active[server.id] || []).filter((x) => !sameText(x.agent, agent)), { agent, until: Date.now() + Number(sent.answer.seconds) * 1000, total: Number(sent.answer.total) }];
      }
      if (sent.ok) paint();
    } finally { signing = false; }
  }

  const run = (work) => () => work().catch((error) => say(sayError(error)));
  $('forget').addEventListener('click', () => {
    if (!confirm('Forget this key? This phone must then be added to every server again.')) return;
    const data = load();
    delete data.credential; delete data.spki; delete data.publicKey; delete data.fingerprint; delete data.lock; delete data.notifications;
    for (const s of data.servers || []) { delete s.watch; delete s.notify; delete s.off; }
    for (const id of Object.keys(active)) delete active[id];
    save(data);
    paint();
  });

  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => show(b.dataset.tab));
  $('add-agent').addEventListener('click', run(() => scan('Add Agent')));
  $('add-server').addEventListener('click', run(() => scan('Add Server')));
  $('register-key').addEventListener('click', run(async () => {
    if (load().credential) { await scan('Register Device Key'); return; }
    await ask('Create your Device Key first', '');
    push('key');
  }));
  $('create-key').addEventListener('click', run(createKey));
  $('notify').addEventListener('change', run(() => setNotifications($('notify').checked)));
  $('notify-retry').addEventListener('click', run(() => setNotifications(notifyChoice(load()))));
  $('lock-app').addEventListener('change', run(switchLock));
  $('unlock').addEventListener('click', unlock);
  document.addEventListener('visibilitychange', () => {
    if (!$('lock').hidden) return;
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (lockOn() && hiddenAt && Date.now() - hiddenAt >= lockAfter() * 60000) { showLock(true); unlock(); }
  });
  $('kill').addEventListener('click', run(kill));
  $('allow').addEventListener('click', run(async () => { const s = session && sessionOf(session.id, session.agent); if (s?.asks) await extend(s.asks.minutes); }));
  $('not-now').addEventListener('click', run(notNow));
  $('extend').addEventListener('click', () => { $('extend-message').hidden = true; push('extend'); });
  $('periods').replaceChildren(...PERIODS.map(([minutes, label]) => { const b = textNode('button', 'row', label); b.type = 'button'; b.addEventListener('click', run(() => extend(minutes))); return b; }));
  // a tap on the notification of a session: the open app is told, a closed one is opened with it in its address
  navigator.serviceWorker?.addEventListener?.('message', (e) => want(e.data?.server, e.data?.agent));
  setInterval(tick, 500);
  $('remove-server').addEventListener('click', removeServer);
  for (const b of document.querySelectorAll('[data-page]')) b.addEventListener('click', () => push(b.dataset.page));
  for (const b of document.querySelectorAll('.page .back')) b.addEventListener('click', () => history.back());
  $('scan-cancel').addEventListener('click', stopScan);
  addEventListener('pagehide', stopScan);
  document.addEventListener('visibilitychange', () => { if (document.hidden && !$('scanner').hidden) stopScan(); });
  $('search').addEventListener('input', paint);
  addEventListener('popstate', () => { if (stack.length) pop(); });
  setInterval(poll, 4000);
  document.addEventListener('visibilitychange', poll);
  $('phone-name').addEventListener('change', rename);
  $('update-app').addEventListener('click', update);
  $('update-now').addEventListener('click', update);
  $('update-later').addEventListener('click', () => { put_off = $('update-alert').dataset.version; $('update-alert').hidden = true; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForUpdate(); });
  // A page cannot read the owner's name or the name given to the phone: only the kind of phone, and on Android its model.
  async function device() {
    const about = await navigator.userAgentData?.getHighEntropyValues(['model', 'platformVersion']).catch(() => null);
    const kind = /iPhone|iPad|Android|Windows|Mac/.exec(navigator.userAgent)?.[0] || '';
    const model = about?.model || '';
    const system = kind === 'Android' && about?.platformVersion ? `Android ${about.platformVersion.split('.')[0]}` : kind;
    return { name: model || kind, label: [system, model].filter(Boolean).join(' ') };
  }
  $('phone-name').value = load().name || '';
  if (!$('phone-name').value) device().then(({ name }) => { if (!$('phone-name').value) { $('phone-name').value = name.slice(0, 40); rename(); } });
  const asked = /^#session=([^:]*):(.*)$/.exec(location.hash);
  history.replaceState(null, '', location.pathname + location.search);
  if (asked) want(decodeURIComponent(asked[1]), decodeURIComponent(asked[2]));
  if (!window.PublicKeyCredential) say('This browser cannot make a key. Open the page in Safari or Chrome.');
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
  if (lockOn()) { showLock(true); unlock(); }
  paint();
  poll();
  lookForUpdate();
})();
