import { storefrontAnalyticsEnabled } from './site-analytics-config.js?v=1';

const view = window.soderStorefront;
const metrics = document.getElementById('profile-metrics');
const status = document.getElementById('metrics-status');
const dataPanel = document.getElementById('metrics-data');
const selection = document.getElementById('metrics-view');
const type = document.getElementById('metrics-type');
const reset = document.getElementById('metrics-reset');
const output = document.getElementById('metrics-display');
const totals = document.getElementById('metrics-totals');
const number = new Intl.NumberFormat('pt-BR');
const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const clientKey = 'soder-stats-browser';
let sdk;
let browser;
let started = false;
let report;
let request = 0;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function browserCode() {
  if (browser) return browser;
  browser = crypto.randomUUID();
  try {
    const saved = localStorage.getItem(clientKey);
    if (/^[a-f0-9-]{36}$/i.test(saved ?? '')) browser = saved;
    else localStorage.setItem(clientKey, browser);
  } catch {}
  return browser;
}

async function call(name, payload) {
  sdk ??= import('https://www.gstatic.com/firebasejs/13.5.0/firebase-functions.js').catch(error => {
    sdk = undefined;
    throw error;
  });
  const { getFunctions, httpsCallable } = await sdk;
  const { data } = await httpsCallable(getFunctions(undefined, 'us-central1'), name)(payload);
  return data;
}

function record(event, source) {
  if (!storefrontAnalyticsEnabled || !view.watchOffers) return;
  call('recordStorefrontMetric', { browser: browserCode(), event, ...(source && { source }) }).catch(() => {});
}

function start() {
  if (!started && storefrontAnalyticsEnabled && view.watchOffers) {
    started = true;
    record('visit');
  }
}

function monthLabel(month) {
  return monthFormatter.format(new Date(month + '-01T12:00:00Z'));
}

function addBars(entries, title) {
  const list = element('ul');
  list.setAttribute('aria-label', title);
  const maximum = Math.max(1, ...entries.map(([, value]) => value));
  for (const [label, value] of entries) {
    const row = element('li');
    const bar = element('progress');
    bar.max = maximum;
    bar.value = value;
    bar.setAttribute('aria-label', label);
    row.append(element('span', label), bar, element('span', number.format(value)));
    list.append(row);
  }
  output.append(list);
}

function addTable() {
  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const label of ['Mês', 'Acessos', 'Navegadores únicos', 'Compartilhamentos']) {
    const cell = element('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const row of report.history) {
    body.insertRow().append(...[monthLabel(row.month), row.visits, row.visitors, row.shares]
      .map(value => element('td', typeof value === 'number' ? number.format(value) : value)));
  }
  output.append(table);
}

function render() {
  if (!report) return;
  const cards = [
    ['Acessos', report.current.visits],
    [report.resetAt ? 'Novos navegadores desde o reset' : 'Navegadores únicos', report.current.visitors],
    ['Ações de compartilhamento', report.current.shares]
  ];
  totals.replaceChildren(...cards.map(([label, value]) => {
    const card = element('div');
    card.append(element('strong', number.format(value)), element('span', label));
    return card;
  }));
  output.replaceChildren();
  const mode = selection.value;
  const metric = type.value;
  document.getElementById('metrics-type-label').hidden = mode === 'table' || mode === 'sources';
  if (mode === 'table') addTable();
  else if (mode === 'sources') addBars([
    ['Ofertas', report.current.product], ['Link do site', report.current.site], ['QR Code e link', report.current.qr]
  ], 'Origem dos compartilhamentos');
  else if (mode === 'daily') {
    if (!report.days.length) output.append(element('p', 'Sem movimento registrado neste mês.'));
    else addBars(report.days.map(row => [row.day.slice(-2), row[metric]]), 'Totais diários do mês');
  } else {
    addBars([...report.history].reverse().map(row => [monthLabel(row.month), row[metric]]), 'Totais por mês');
  }
  status.textContent = monthLabel(report.month) + (report.resetAt ? ' · resumo desde o último reset.' : ' · resumo do mês.');
  dataPanel.hidden = false;
}

async function load() {
  if (!view.analyticsCanRead || !metrics.open) return;
  if (!storefrontAnalyticsEnabled) {
    status.textContent = 'A contagem começa quando o serviço de métricas for ativado.';
    return;
  }
  const version = ++request;
  status.textContent = 'Carregando métricas…';
  try {
    const result = await call('readStorefrontAnalytics');
    if (version !== request || !view.analyticsCanRead) return;
    report = result;
    render();
  } catch {
    if (version === request) status.textContent = 'Não foi possível carregar as métricas. Abra o painel para tentar novamente.';
  }
}

function updateAccess() {
  metrics.hidden = !view.analyticsCanRead;
  if (metrics.hidden) {
    request += 1;
    report = undefined;
    dataPanel.hidden = true;
    metrics.open = false;
  }
}

metrics.addEventListener('toggle', load);
selection.addEventListener('change', render);
type.addEventListener('change', render);
reset.addEventListener('click', async () => {
  if (!report || !view.analyticsCanRead) return;
  if (!window.confirm('Zerar o resumo do mês a partir de agora? Os totais do histórico serão preservados.')) return;
  reset.disabled = true;
  try {
    await call('resetStorefrontAnalytics');
    await load();
  } catch {
    status.textContent = 'Não foi possível zerar o resumo. Tente novamente.';
  } finally {
    reset.disabled = false;
  }
});
window.addEventListener('soder-editor-access', updateAccess);
window.addEventListener('soder-offer-updates-ready', start);
window.addEventListener('soder-site-share', () => record('share', 'qr'));
document.addEventListener('click', event => {
  if (!event.isTrusted) return;
  const link = event.target.closest('a');
  if (link?.classList.contains('offer-share')) record('share', 'product');
  if (link?.id === 'site-url-whatsapp') record('share', 'site');
});
updateAccess();
start();
