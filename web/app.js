'use strict';
const en = new URLSearchParams(location.search).get('lang') === 'en';
const t = (es, english) => en ? english : es;
const locale = t('es-ES', 'en-GB');
const lang = t('es', 'en');
document.documentElement.lang = lang;
document.querySelector('.langs [lang="' + lang + '"]').setAttribute('aria-current', 'true');
document.querySelector('.brand').href = '?lang=' + lang;
if (en) {
  const translations = {
    "Release Lab · Despliegues": "Release Lab · Deployments",
    "Despliegues": "Deployments",
    "Actividad": "Activity",
    "Métricas": "Metrics",
    "Acceso de operador": "Operator access",
    "ENTORNO LOCAL": "LOCAL ENVIRONMENT",
    "Conectando…": "Connecting…",
    "Tráfico activo": "Active traffic",
    "Revisión —": "Revision —",
    "↶  Revertir": "↶  Roll back",
    "Sin versión anterior": "No previous release",
    "Peticiones": "Requests",
    "Errores": "Errors",
    "Latencia media": "Mean latency",
    "Cambios bloqueados": "Blocked changes",
    "Desde el arranque del gateway": "Since gateway startup",
    "Versiones": "Releases",
    "Destino": "Target",
    "Versión": "Version",
    "Disponibilidad": "Readiness",
    "Sonda HTTP": "HTTP probe",
    "Acción": "Action",
    "Preview devuelve un 503 a propósito. Prueba el bloqueo y comprueba qué versión sigue atendiendo las peticiones.": "Preview returns 503 by design. Test the gate and check which release keeps serving requests.",
    "Actividad reciente": "Recent activity",
    "Ver todo": "Show all",
    "Estado de la API": "API status",
    "Token de operador": "Operator token",
    "En Docker Compose, ejecuta en tu terminal": "For Docker Compose, run this in your terminal",
    "Si usas Python, ejecuta": "For Python, run",
    ". El navegador solo lo guarda en memoria hasta recargar o cerrar la sesión.": ". The token stays in memory until you reload or sign out.",
    "Cancelar": "Cancel",
    "Confirmar": "Confirm"
  };
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const label = node.data.trim();
    if (Object.hasOwn(translations, label)) node.data = node.data.replace(label, translations[label]);
  }
  document.querySelector('.flow').setAttribute('aria-label', 'Request routing');
}
const $ = id => document.getElementById(id);
const title = name => name[0].toUpperCase() + name.slice(1);
const time = new Intl.DateTimeFormat(locale, {hour:'2-digit', minute:'2-digit', second:'2-digit'});
const actions = {START:t('Inicio', 'Started'), PROMOTE:t('Promoción', 'Promotion'), ROLLBACK:t('Reversión', 'Rollback'), BLOCKED:t('Bloqueo', 'Blocked')};
const rows = new Map();
let model, pending, key = '', expanded = false, busy = false, latest = 0, connected = false;

function message(text, failed = false) {
  $('result').hidden = !text;
  $('result').textContent = text;
  $('result').classList.toggle('failed', failed);
}

function showHistory() {
  const events = expanded ? model.events : model.events.slice(0, 4);
  $('expand').hidden = model.events.length <= 4;
  $('expand').textContent = expanded ? t('Ver menos', 'Show less') : t('Ver todo', 'Show all');
  $('events').textContent = '';
  $('events').append(...events.map(item => {
    const row = document.createElement('li');
    row.className = item.action;
    const label = document.createElement('span');
    const target = model.slots.find(s => s.name === item.target);
    label.textContent = actions[item.action] + ' · ' + title(item.target) + ' v' + target.version;
    const revision = document.createElement('span');
    revision.className = 'eventrev';
    revision.textContent = 'rev. ' + item.revision;
    const stamp = document.createElement('time');
    stamp.dateTime = item.at;
    stamp.title = new Date(item.at).toLocaleString(locale);
    stamp.textContent = time.format(new Date(item.at));
    row.append(document.createElement('i'), label, revision, stamp);
    return row;
  }));
}

function draw() {
  const active = model.slots.find(s => s.name === model.active);
  $('version').textContent = 'v' + active.version;
  $('active').textContent = title(active.name);
  $('revision').textContent = t('Revisión ', 'Revision ') + model.revision;
  $('previous').textContent = model.previous ? t('Volver a ', 'Roll back to ') + title(model.previous) : t('Sin versión anterior', 'No previous release');
  $('rollback').disabled = !model.previous || !connected;
  $('traffic').textContent = active.ready ? t('Tráfico activo', 'Active traffic') : t('Destino sin servicio', 'Target unavailable');
  for (const name of ['blue','green']) {
    $('node-' + name).classList.toggle('on', name === active.name);
    $('path-' + name).classList.toggle('on', name === active.name);
  }
  $('summary').textContent = model.slots.filter(s => s.ready).length + t(' de ', ' of ') + model.slots.length + t(' listas', ' ready');
  for (const slot of model.slots) {
    if (!rows.has(slot.name)) {
      const row = $('row').content.firstElementChild.cloneNode(true);
      row.classList.add(slot.name);
      row.querySelector('.slot').textContent = title(slot.name);
      row.querySelector('button').addEventListener('click', () => prepare(slot.name));
      rows.set(slot.name, row);
      $('rows').append(row);
    }
    const row = rows.get(slot.name);
    row.querySelector('code').textContent = 'v' + slot.version;
    row.querySelector('.pill').classList.toggle('failed', !slot.ready);
    row.querySelector('.pill span').textContent = slot.ready ? t('Lista', 'Ready') : t('No lista', 'Not ready');
    row.querySelector('.latency').textContent = slot.ms < 0 ? t('Sin respuesta', 'No response') : slot.ms + ' ms';
    const current = slot.name === active.name;
    const button = row.querySelector('button');
    button.disabled = current || !connected;
    button.className = current ? 'inuse' : slot.ready ? '' : 'warn';
    button.textContent = current ? t('✓ En uso', '✓ Active') : slot.ready ? t('Promover', 'Promote') : t('Probar bloqueo', 'Test gate');
  }
  showHistory();
}

async function request(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    return await fetch(path, {...options, signal:controller.signal});
  } finally {
    clearTimeout(timer);
  }
}

async function refresh() {
  const ticket = ++latest;
  void stats();
  try {
    const response = await request('/api/state');
    if (!response.ok) throw new Error();
    const snapshot = await response.json();
    if (ticket !== latest) return;
    model = snapshot;
    connected = true;
    $('sync').textContent = t('Actualizado ', 'Updated ') + time.format(new Date());
    $('refresh').classList.remove('offline');
    draw();
  } catch {
    if (ticket !== latest) return;
    connected = false;
    $('sync').textContent = t('Sin conexión', 'Offline');
    $('refresh').classList.add('offline');
    if (model) draw();
  }
}

function session(token) {
  key = token;
  $('accessText').textContent = key ? t('Cerrar sesión', 'Sign out') : t('Acceso de operador', 'Operator access');
  $('secret').value = '';
}

function prepare(name) {
  if (name && !connected) return;
  const rollback = name === 'rollback';
  const target = name ? title(rollback ? model.previous : name) : null;
  pending = name ? {target, revision:model.revision, path:rollback ? 'rollback' : 'promote/' + name} : null;
  $('dialogTitle').textContent = !name ? t('Acceso de operador', 'Operator access') : (rollback ? t('Volver a ', 'Roll back to ') : t('Comprobar y promover ', 'Check and promote ')) + target;
  $('description').textContent = name
    ? t('Revisión ', 'Revision ') + pending.revision + t('. Solo se cambiará el destino de /live si las dos comprobaciones de ', '. Traffic will switch only if both checks for ') + target + t(' pasan y la revisión sigue vigente.', ' pass and the revision is still current.')
    : t('Las consultas son públicas en este entorno. Para cambiar el tráfico necesitas el token local.', 'Anyone can view this lab. Use the local operator token to change the route.');
  $('authFields').hidden = Boolean(key);
  $('error').textContent = '';
  $('confirm').textContent = name ? t('Confirmar', 'Confirm') : t('Entrar', 'Sign in');
  $('dialog').showModal();
  (key ? $('confirm') : $('secret')).focus();
}

async function submit() {
  if (busy) return;
  const candidate = key || $('secret').value.trim();
  if (!candidate) {
    $('error').textContent = t('Introduce el token local.', 'Enter your local token.');
    return;
  }
  busy = true;
  $('confirm').disabled = $('cancel').disabled = true;
  try {
    const headers = {Authorization:'Bearer ' + candidate};
    if (pending) headers['If-Match'] = '"' + pending.revision + '"';
    const response = await request(pending ? '/api/' + pending.path : '/api/access', {
      method:pending ? 'POST' : 'GET', headers
    });
    const data = await response.json();
    if (response.status === 401 || (!pending && !data.operator)) {
      session('');
      $('authFields').hidden = false;
      $('error').textContent = t('Token incorrecto. Comprueba el archivo del operador.', 'Invalid token. Check the operator file.');
      $('secret').focus();
      return;
    }
    session(candidate);
    $('dialog').close();
    if (!pending) message(t('Acceso autorizado. Ya puedes cambiar el destino del tráfico.', 'Signed in. You can now change the route.'));
    else if (response.ok) message(t('Cambio aplicado. /live apunta a ', 'Route updated. /live points to ') + title(data.active) + t(' · revisión ', ' · revision ') + data.revision + '.');
    else if (response.status === 503 && data.outcome === 'gate_failed') {
      message(t('Cambio bloqueado. ', 'Change blocked. ') + pending.target + t(' no pasó las comprobaciones. /live sigue apuntando a ', ' failed the checks. /live still points to ') + title(data.active) + '.', true);
    } else if (response.status === 412) {
      message(t('La revisión cambió en otra sesión. Revisa el estado y vuelve a confirmar.', 'Another session changed the route. Review the current state and confirm again.'), true);
    } else message(t('El cambio no se ha aplicado. HTTP ', 'Change rejected. HTTP ') + response.status + '.', true);
  } catch {
    $('dialog').close();
    message(t('No se pudo confirmar la operación. Comprueba el estado antes de reintentar.', 'Unable to confirm the operation. Check the route before retrying.'), true);
  } finally {
    busy = false;
    $('confirm').disabled = $('cancel').disabled = false;
    await refresh();
  }
}

$('access').onclick = () => {
  if (!key) prepare();
  else {
    session('');
    message(t('Sesión cerrada. Estás en modo de consulta.', 'Signed out. You now have read-only access.'));
  }
};
$('dialog').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('dialog').addEventListener('close', () => { $('secret').value = ''; });
$('secret').onkeydown = event => { if (event.key === 'Enter') submit(); };
$('cancel').onclick = () => $('dialog').close();
$('confirm').onclick = submit;
$('rollback').onclick = () => prepare('rollback');
$('expand').onclick = () => { expanded = !expanded; showHistory(); };
async function stats() {
  const ids = ['requests', 'failures', 'mean', 'blocks', 'detail'];
  try {
    const response = await request('/metrics');
    if (!response.ok) throw new Error();
    const values = new Map((await response.text()).split('\n').map(line => line.split(' ')));
    function metric(name) {
      const n = Number(values.get('release_lab_' + name));
      if (!Number.isFinite(n)) throw new Error();
      return n;
    }
    const count = metric('live_requests_total');
    const promote = metric('blocked_changes_total{action="promote"}');
    const rollback = metric('blocked_changes_total{action="rollback"}');
    $('requests').textContent = count.toLocaleString(locale);
    $('failures').textContent = metric('live_failures_total').toLocaleString(locale);
    $('mean').textContent = count ? (1000 * metric('live_duration_seconds_sum') / count)
      .toLocaleString(locale, {maximumFractionDigits:2}) + ' ms' : '—';
    $('blocks').textContent = (promote + rollback).toLocaleString(locale);
    $('detail').textContent = t('Promoción ', 'Promotion ') + promote + t(' · Reversión ', ' · Rollback ') + rollback;
  } catch {
    ids.forEach(id => $(id).textContent = '—');
  }
}

refresh();
setInterval(() => { if (!document.hidden && !busy) refresh(); }, 5000);
