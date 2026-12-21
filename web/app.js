'use strict';
const en = new URLSearchParams(location.search).get('lang') === 'en';
const t = (es, english) => en ? english : es;
const locale = t('es-ES', 'en-GB');
const lang = t('es', 'en');
document.documentElement.lang = lang;
document.querySelector('.langs [lang="' + lang + '"]').setAttribute('aria-current', 'true');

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
    const changed = !model || model.events[0].at !== snapshot.events[0].at || model.slots.some((s,i)=>s.ready!==snapshot.slots[i].ready);
    model = snapshot;
    connected = true;
    if ((changed && view!=="load") || view==="timeline" && !workspace.contains(document.activeElement)) renderView();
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
    deniedWrites = metric("unauthorized_writes_total");
    if (view === "security") renderView();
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

// Hash navigation preserves in-memory operator access. Language changes reload the page.
const views = new Map([
  ['summary-view',t('Resumen','Overview')], ['deploy',t('Despliegues','Deployments')],
  ['load',t('Rendimiento','Performance')], ['network',t('Infraestructura','Infrastructure')],
  ['timeline',t('Incidencias','Incidents')], ['security',t('Seguridad','Security')]
]);
let view, report, historyMinutes = 0, metric = 'count', period = 0, blockedOnly = true;
const fmt = value => value.toLocaleString(locale,{maximumFractionDigits:2});
const root = document.documentElement;
const workspace = $('workspace');
const shortcut = document.querySelector('.shortcut');
shortcut.textContent = views.get('summary-view');
$('menu').ariaLabel = t('Navegación','Navigation');
function drawer(open) {
  $('drawer').hidden = !open;
  $('menu').setAttribute('aria-expanded', String(open));
}
// A fragment keeps the current document, including the operator key, alive.
document.querySelector('.brand').addEventListener('click', () => {
  drawer(false);
  if (location.hash === '#deploy') window.scrollTo(0,0);
});
for (const link of document.querySelectorAll('.langs a')) {
  link.addEventListener('click', event => {
    if (link.lang === lang) {
      event.preventDefault();
      return;
    }
    if (key && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        !confirm(t('Cambiar de idioma cerrará la sesión de operador. ¿Continuar?',
                   'Switching languages will sign you out. Continue?'))) event.preventDefault();
  });
}
$('menu').onclick = () => drawer($('drawer').hidden);
document.addEventListener('keydown', e => { if (e.key === 'Escape') drawer(false); });
for (const [hash,label] of views) {
  const link = document.createElement('a');
  link.href = '#' + hash;
  link.textContent = label;
  link.onclick = () => drawer(false);
  $('drawer').append(link);
}
function theme(dark) {
  root.classList.toggle('dark',dark);
  $('theme').textContent = dark ? '☀' : '☾';
  $('theme').ariaLabel = dark ? t('Modo claro','Light mode') : t('Modo oscuro','Dark mode');
  const url = new URL(location.href);
  if (dark) url.searchParams.set('theme','dark');
  else url.searchParams.delete('theme');
  history.replaceState(null,'',url);
  for (const link of document.querySelectorAll('.langs a')) {
    url.searchParams.set('lang',link.lang);
    link.href = url.href;
  }
}
$('theme').onclick = () => theme(!root.classList.contains('dark'));
function node(parent,tag,text,cls) {
  const child = document.createElement(tag);
  if (cls) child.className = cls;
  if (text !== undefined) child.textContent = text;
  parent.append(child);
  return child;
}
function card(label) {
  const box = node(workspace,'section',undefined,'card panel');
  node(box,'h2',label);
  return box;
}
function tiles(parent,items) {
  const grid = node(parent,'div',undefined,'stats');
  for (const [name,value,caption] of items) {
    const tile = node(grid,'div');
    node(tile,'span',name);
    node(tile,'strong',value);
    node(tile,'small',caption);
  }
}
function controls(parent,options,current,select) {
  const group = node(parent,'div',undefined,'choices');
  for (const [id,label] of options) {
    const button = node(group,'button',label,'outline');
    button.setAttribute('aria-pressed',String(current === id));
    button.onclick = () => { select(id); renderView(); };
  }
}
function topology() {
  const panel = card(t('Ruta de las peticiones','Request path'));
  const diagram = node(panel,'div',undefined,'topology');
  node(diagram,'strong','GET /live → Gateway');
  const targets = node(diagram,'div');
  for (const slot of model.slots) {
    const active = model.active === slot.name;
    const branch = node(targets,'div',undefined,active ? 'selected-target' : '');
    node(branch,'strong',title(slot.name)+' · v'+slot.version);
    node(branch,'small',(active ? t('En uso','Active') : t('Sin tráfico','Idle'))+' · '+
      (slot.ready ? t('Lista','Ready') : t('No lista','Not ready')));
  }
  node(panel,'p',t('Última sonda del gateway. Preview falla a propósito.','Latest gateway probe. Preview fails by design.'));
}
function timeline() {
  const panel = card(t('Historial de rutas','Route history'));
  controls(panel,[[0,t('Últimos 50','Latest 50')],[5,'5 min'],[30,'30 min'],[60,'1 h']],historyMinutes,v=>historyMinutes=v);
  controls(panel,[[true,t('Bloqueos','Blocked')],[false,t('Todos','All events')]],blockedOnly,v=>blockedOnly=v);
  const items = model.events.filter(e=>(!blockedOnly || e.action==='BLOCKED') &&
    (!historyMinutes || Date.now()-Date.parse(e.at)<=historyMinutes*60000));
  if (!items.length) node(panel,'p',t('Sin eventos para este filtro.','No matching events.'));
  for (const item of items) {
    const row = node(panel,'div',undefined,'decision');
    node(row,'time',new Date(item.at).toLocaleString(locale));
    node(row,'b',actions[item.action]+' · '+title(item.target));
    node(row,'code','rev. '+item.revision);
  }
  node(panel,'p',t('En Loki, cruza la hora y el destino para consultar la causa.','Match time and target in Loki to check the cause.'));
  node(panel,'code','{service_name="release-lab"} | json | reason="readiness_failed"');
}
function chart(panel) {
  const labels = [['count',t('Peticiones/s','Requests/s')],['p95','p95 · ms'],['vus','VUs'],['errors',t('Errores','Errors')]];
  controls(panel,labels,metric,v=>metric=v);
  controls(panel,[[0,t('Prueba completa','Full run')],[20,'20 s'],[10,'10 s']],period,v=>period=v);
  const rows = report.series.filter(p=>!period || p.second>report.series.at(-1).second-period);
  const max = Math.max(1,...rows.map(p=>p[metric]));
  const plot = node(panel,'div',undefined,'plot');
  const detail = node(panel,'output');
  const describe = p=>'+'+p.second+' s    ·    '+p.count+' req    ·    '+p.vus+' VUs    ·    p95 '+fmt(p.p95)+' ms    ·    Blue '+p.blue+'    /    Green '+p.green+'    ·    '+p.errors+' '+t('errores','errors');
  for (const point of rows) {
    const bar = node(plot,'button');
    bar.ariaLabel = describe(point);
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 10 100');
    svg.setAttribute('preserveAspectRatio','none');
    const rect = document.createElementNS(svg.namespaceURI,'rect');
    const height = 98*point[metric]/max;
    rect.setAttribute('width','10');
    rect.setAttribute('height',height);
    rect.setAttribute('y',100-height);
    rect.setAttribute('rx','1');
    rect.setAttribute('fill',point.errors ? '#ea8152' : point.green>point.blue ? '#0db59d' : '#528af1');
    svg.append(rect);
    bar.append(svg);
    bar.onfocus = bar.onmouseenter = bar.onclick = () => { detail.textContent=describe(point); };
  }
  detail.textContent = describe(rows[Math.floor(rows.length/2)]);
  node(panel,'p',t('Escala de 0 a ','Scale from 0 to ')+fmt(max)+' · '+new Map(labels).get(metric)+
    t(' · Una barra por segundo. Color del destino mayoritario. Naranja indica errores.',' · One bar per second. Colour shows the leading route. Orange indicates errors.'));
}
function performanceView() {
  if (!report) {
    const panel = card(t('Primera prueba de carga','First load test'));
    node(panel,'p',t('Ejecuta en WSL con Docker Compose. La prueba cambia la ruta dos veces.','Run in WSL with Docker Compose. The test switches the route twice.'));
    node(panel,'code','python3 scripts/performance.py --compose');
    return;
  }
  const panel = card(t('Última prueba','Latest run')+' · k6');
  const badge = node(panel,'strong',report.passed ? t('Umbrales superados','Thresholds passed') : t('Revisar umbrales','Check thresholds'), 'pill');
  badge.classList.toggle('failed',!report.passed);
  node(panel,'p',new Date(report.start).toLocaleString(locale)+' · p95 < 250 ms · '+t('0 errores permitidos','0 errors allowed'));
  tiles(panel,[[t('Peticiones','Requests'),fmt(report.count),'GET /live'],
    [t('Máximo de VUs','Peak VUs'),Math.max(...report.series.map(x=>x.vus)),t('Observados en 1 s','Observed in 1 s')],
    ['p95',fmt(report.p95)+' ms',t('Cliente k6','k6 client')],
    [t('Errores','Errors'),fmt(100*report.errors/report.count)+'%',report.errors+' / '+report.count]]);
  chart(panel);
  const compare = card(t('Latencias por versión','Latency by release'));
  const table = node(compare,'table');
  const head = node(table,'tr');
  for (const name of [t('Ruta','Route'),'Req','p50','p90','p95','p99']) node(head,'th',name);
  for (const [name,data] of Object.entries({...report.slots,total:report})) {
    const row = node(table,'tr');
    for (const value of [title(name),data.count,data.p50,data.p90,data.p95,data.p99]) node(row,'td',fmt(value));
  }
  node(compare,'p',t('Milisegundos · Solo respuestas válidas en las filas por destino.','Milliseconds · Per-route rows include valid responses only.'));
  const download = node(compare,'a',t('Descargar informe JSON ↓','Download JSON report ↓'),'download');
  download.href = '/api/performance';
  download.download = 'release-lab-k6.json';
}
function renderView() {
  workspace.replaceChildren();
  if (view==='load' || view==='summary-view') performanceView();
  if (!model) return;
  if (view==='network' || view==='summary-view') topology();
  if (view==='timeline') timeline();
  if (view==='security') {
    const p = card(t('Control de acceso','Access control'));
    node(p,'p',key ? t('Sesión de operador','Operator session') : t('Solo lectura','Read only'));
    node(p,'strong',t('Escrituras rechazadas sin autorización','Unauthorized writes rejected'));
    node(p,'output',String(deniedWrites ?? '—'));
    node(p,'p',t('Desde el arranque. Incluye las pruebas sin token.','Since startup. Includes token-free tests.'));
    node(p,'a',t('Revisar resultados de CI ↗','Review CI results ↗'),'download').href='https://github.com/romeromolinero/release-lab/actions';
  }
}
let deniedWrites;
function navigate() {
  const hash = location.hash.slice(1);
  view = views.has(hash) ? hash : 'deploy';
  document.querySelector('h1').textContent = views.get(view);
  document.title = 'Release Lab · '+views.get(view);
  for (const id of ['releases','history','result']) $(id).hidden = view!=='deploy' || (id==='result' && !$(id).textContent);
  document.querySelector('.hero').hidden = !['deploy','network'].includes(view);
  for (const el of document.querySelectorAll('main > .stats,.caption')) el.hidden = !['deploy','summary-view'].includes(view);
  workspace.hidden = view==='deploy';
  for (const a of $('drawer').children) a.classList.toggle('current',a.hash==='#'+view);
  theme(root.classList.contains('dark'));
  renderView();
  window.scrollTo(0,0);
}
theme(new URLSearchParams(location.search).get('theme')==='dark');
window.addEventListener('hashchange',navigate);
navigate();
async function loadReport() {
  try {
    const response = await request('/api/performance');
    if (!response.ok) return;
    const next = await response.json();
    if (next?.start !== report?.start) {
      report = next;
      if (['summary-view','load'].includes(view)) renderView();
    }
  } catch { /* Keep the last dated report available while offline. */ }
}
loadReport();
setInterval(()=>{ if (!document.hidden) loadReport(); },10000);
