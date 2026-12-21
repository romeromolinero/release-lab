'use strict';
const $ = id => document.getElementById(id);
const title = name => name[0].toUpperCase() + name.slice(1);
const time = new Intl.DateTimeFormat('es-ES', {hour:'2-digit', minute:'2-digit', second:'2-digit'});
const actions = {START:'Inicio', PROMOTE:'Promoción', ROLLBACK:'Reversión', BLOCKED:'Bloqueo'};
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
  $('expand').textContent = expanded ? 'Ver menos' : 'Ver todo';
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
    stamp.title = new Date(item.at).toLocaleString('es-ES');
    stamp.textContent = time.format(new Date(item.at));
    row.append(document.createElement('i'), label, revision, stamp);
    return row;
  }));
}

function draw() {
  const active = model.slots.find(s => s.name === model.active);
  $('version').textContent = 'v' + active.version;
  $('active').textContent = title(active.name);
  $('revision').textContent = 'Revisión ' + model.revision;
  $('previous').textContent = model.previous ? 'Volver a ' + title(model.previous) : 'Sin versión anterior';
  $('rollback').disabled = !model.previous || !connected;
  $('traffic').textContent = active.ready ? 'Tráfico activo' : 'Destino sin servicio';
  for (const name of ['blue','green']) {
    $('node-' + name).classList.toggle('on', name === active.name);
    $('path-' + name).classList.toggle('on', name === active.name);
  }
  $('summary').textContent = model.slots.filter(s => s.ready).length + ' de ' + model.slots.length + ' listas';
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
    row.querySelector('.pill span').textContent = slot.ready ? 'Lista' : 'No lista';
    row.querySelector('.latency').textContent = slot.ms < 0 ? 'Sin respuesta' : slot.ms + ' ms';
    const current = slot.name === active.name;
    const button = row.querySelector('button');
    button.disabled = current || !connected;
    button.className = current ? 'inuse' : slot.ready ? '' : 'warn';
    button.textContent = current ? '✓ En uso' : slot.ready ? 'Promover' : 'Probar bloqueo';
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
  try {
    const response = await request('/api/state');
    if (!response.ok) throw new Error();
    const snapshot = await response.json();
    if (ticket !== latest) return;
    model = snapshot;
    connected = true;
    $('sync').textContent = 'Actualizado ' + time.format(new Date());
    $('refresh').classList.remove('offline');
    draw();
  } catch {
    if (ticket !== latest) return;
    connected = false;
    $('sync').textContent = 'Sin conexión';
    $('refresh').classList.add('offline');
    if (model) draw();
  }
}

function session(token) {
  key = token;
  $('accessText').textContent = key ? 'Cerrar sesión' : 'Acceso de operador';
  $('secret').value = '';
}

function prepare(name) {
  if (name && !connected) return;
  const rollback = name === 'rollback';
  const target = name ? title(rollback ? model.previous : name) : null;
  pending = name ? {target, revision:model.revision, path:rollback ? 'rollback' : 'promote/' + name} : null;
  $('dialogTitle').textContent = !name ? 'Acceso de operador' : (rollback ? 'Volver a ' : 'Comprobar y promover ') + target;
  $('description').textContent = name
    ? 'Revisión ' + pending.revision + '. Solo se cambiará el destino de /live si las dos comprobaciones de ' + target + ' pasan y la revisión sigue vigente.'
    : 'Las consultas son públicas en este entorno. Para cambiar el tráfico necesitas el token local.';
  $('authFields').hidden = Boolean(key);
  $('error').textContent = '';
  $('confirm').textContent = name ? 'Confirmar' : 'Entrar';
  $('dialog').showModal();
  (key ? $('confirm') : $('secret')).focus();
}

async function submit() {
  if (busy) return;
  const candidate = key || $('secret').value.trim();
  if (!candidate) {
    $('error').textContent = 'Introduce el token local.';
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
      $('error').textContent = 'Token incorrecto. Comprueba el archivo del operador.';
      $('secret').focus();
      return;
    }
    session(candidate);
    $('dialog').close();
    if (!pending) message('Acceso autorizado. Ya puedes cambiar el destino del tráfico.');
    else if (response.ok) message('Cambio aplicado. /live apunta a ' + title(data.active) + ' · revisión ' + data.revision + '.');
    else if (response.status === 503 && data.outcome === 'gate_failed') {
      message('Cambio bloqueado. ' + pending.target + ' no pasó las comprobaciones. /live sigue apuntando a ' + title(data.active) + '.', true);
    } else if (response.status === 412) {
      message('La revisión cambió en otra sesión. Revisa el estado y vuelve a confirmar.', true);
    } else message('El cambio no se ha aplicado. HTTP ' + response.status + '.', true);
  } catch {
    $('dialog').close();
    message('No se pudo confirmar la operación. Comprueba el estado antes de reintentar.', true);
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
    message('Sesión cerrada. Estás en modo de consulta.');
  }
};
$('dialog').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('dialog').addEventListener('close', () => { $('secret').value = ''; });
$('secret').onkeydown = event => { if (event.key === 'Enter') submit(); };
$('cancel').onclick = () => $('dialog').close();
$('confirm').onclick = submit;
$('rollback').onclick = () => prepare('rollback');
$('expand').onclick = () => { expanded = !expanded; showHistory(); };
refresh();
setInterval(() => { if (!document.hidden && !busy) refresh(); }, 5000);
