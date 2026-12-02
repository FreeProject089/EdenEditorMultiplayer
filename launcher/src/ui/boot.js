/* Start-up page: polls /api/startup, shows each check, offers Retry / Continue anyway (the firewall is only reported: Windows asks by itself),
   and goes to the app the moment everything is ready. No inline script (CSP). */
'use strict';
(function () {
  // English unless the user chose French in the app (eem.lang, the EN/FR switch); never the system locale.
  var FR = false;
  try { FR = localStorage.getItem('eem.lang') === 'fr'; } catch (_) { /* storage blocked: English */ }
  var T = {
    starting: ['Starting…', 'Démarrage…'],
    ready: ['Ready.', 'Prêt.'],
    problem: ['EEM cannot start yet.', "EEM ne peut pas démarrer pour l'instant."],
    action: ['One step needs you.', 'Une étape demande votre action.'],
    retry: ['Retry', 'Réessayer'],
    go: ['Continue anyway', 'Continuer quand même'],
    launcher: ['Local app', 'Application locale'],
    firewall: ['Windows Firewall', 'Pare-feu Windows'],
    server: ['EEM server', 'Serveur EEM']
  };
  function t(k) { var v = T[k]; return v ? v[FR ? 1 : 0] : k; }
  var csrf = (document.querySelector('meta[name="eem-csrf"]') || {}).content || '';
  var $ = function (id) { return document.getElementById(id); };
  var timer = null;
  var busy = false;

  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-eem-csrf': csrf }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json(); });
  }
  function mark(s) { return s === 'ok' ? '✓' : s === 'fail' ? '!' : s === 'action' ? '?' : s === 'skipped' ? '-' : '…'; }

  function render(st) {
    var ul = $('bootSteps');
    ul.textContent = '';
    st.steps.forEach(function (s) {
      var li = document.createElement('li');
      li.dataset.state = s.state;
      var m = document.createElement('span'); m.className = 'boot__mark' + (s.state === 'pending' ? ' boot__spin' : ''); m.textContent = mark(s.state);
      var a = document.createElement('span'); a.textContent = t(s.id) + (s.detail ? ' - ' + s.detail : '');
      li.appendChild(m); li.appendChild(a); ul.appendChild(li);
    });
    var failed = st.steps.filter(function (s) { return s.state === 'fail'; });
    var action = st.steps.filter(function (s) { return s.state === 'action'; });
    $('bootLead').textContent = st.phase === 'ready' ? t('ready') : st.phase === 'running' ? t('starting') : failed.length ? t('problem') : t('action');
    var why = $('bootWhy');
    var msg = (failed[0] || action[0] || {}).detail || '';
    why.hidden = !(msg && st.phase === 'blocked');
    why.textContent = msg;
    var blocked = st.phase === 'blocked';
    $('bootRetry').hidden = !blocked;
    $('bootGo').hidden = !blocked;
    if (st.phase === 'ready') { clearInterval(timer); location.replace('/'); }
  }

  function poll() {
    if (busy) return;
    fetch('/api/startup', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(render).catch(function () {
      $('bootLead').textContent = t('problem');
      $('bootWhy').hidden = false;
      $('bootWhy').textContent = 'The EEM app is not answering (http://127.0.0.1).';
      $('bootRetry').hidden = false;
    });
  }
  function act(path, body) {
    busy = true;
    ['bootRetry', 'bootGo'].forEach(function (i) { $(i).disabled = true; });
    post(path, body).then(render).catch(function () { /* next poll shows it */ }).then(function () {
      busy = false;
      ['bootRetry', 'bootGo'].forEach(function (i) { $(i).disabled = false; });
    });
  }
  $('bootRetry').textContent = t('retry');
  $('bootGo').textContent = t('go');
  $('bootRetry').addEventListener('click', function () { act('/api/startup/retry'); });
  $('bootGo').addEventListener('click', function () { act('/api/startup/continue'); });
  poll();
  timer = setInterval(poll, 700);
})();
