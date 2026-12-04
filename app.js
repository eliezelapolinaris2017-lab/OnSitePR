import { paymentMethods, workshopStore } from './storage.js';
import { businessState, businessTitles, businessView, invoiceBalance, orderType } from './business.js';

const serviceNames = { general: 'Mecánica general', body: 'Hojalatería y pintura', both: 'Ambos' };
const statuses = ['Recibido', 'Esperando autorización', 'Autorizado', 'En reparación', 'Esperando piezas', 'Listo para entrega', 'Entregado'];
const commonCategories = ['Mano de obra', 'Piezas', 'Insumos', 'Trabajo externo'];
const currency = new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' });
const byId = (id) => document.getElementById(id);
const settingsDialog = byId('settings');
const settingsForm = byId('settings-form');
const initialStatuses = statuses.slice(0, 4);
const dialog = byId('editor');
const form = byId('form');
const lines = byId('lines');
const statusFilter = byId('status-filter');
const service = form.elements.service;
let workshop = workshopStore.load();
let editingId = null;
let activeSection = 'main';
let photos = [];
let photoReading = false;
const links = Array.from(byId('module-nav').querySelectorAll('[data-view]'));
const validViews = new Set(links.map((link) => link.dataset.view));
const tabLabels = { home: 'Inicio', records: 'Fichas', book: 'Libro digital', repairs: 'Presupuestos de reparación',
  parts: 'Presupuestos de partes', photos: 'DVI', balances: 'Cuentas por cobrar', payments: 'Pagos recibidos',
  settings: 'Configuración', ...businessTitles };
const openTabs = new Set(['home']);
let activeView = findView();
openTabs.add(activeView);

function findView() {
  const requested = new URLSearchParams(window.location.search).get('modulo');
  return validViews.has(requested) ? requested : 'home';
}
let editingOrder;
let originalSettings;
let wallpaperDraft = '';
let wallpaperPending = false;
let savingSettings = false;
let savingOrder = false;

function showSection(section) {
  activeSection = section;
  for (const panel of form.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== section;
  for (const button of byId('order-nav').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.section === section));
  }
}

function options(select, values) {
  select.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
}

function availableCategories() {
  return service.value === 'general' ? commonCategories : [...commonCategories, 'Pintura', 'Reparación de panel'];
}

function updateService() {
  byId('mechanical').hidden = service.value === 'body';
  byId('bodywork').hidden = service.value === 'general';
  byId('mixed-rate').hidden = service.value !== 'both';
  for (const select of lines.querySelectorAll('select')) {
    const selected = select.value;
    const categories = [...new Set([...availableCategories(), selected].filter(Boolean))];
    options(select, categories.map((category) => [category, category]));
    if (selected) select.value = selected;
  }
  const filter = byId('category-filter');
  const previous = filter.value;
  const categories = [...new Set([...availableCategories(), ...readLines().map((item) => item.category)])];
  options(filter, [['', 'Todas'], ...categories.map((category) => [category, category])]);
  if (categories.includes(previous)) filter.value = previous;
  filterLines();
}

function readLines() {
  return Array.from(lines.children, (row) => {
    const fields = Object.fromEntries(Array.from(row.querySelectorAll('[data-field]'), (input) => [input.dataset.field, input.value]));
    return {
      category: fields.category,
      description: fields.description.trim(),
      quantity: Number(fields.quantity),
      priceCents: Math.round(Number(fields.price) * 100),
    };
  });
}

function totalCents(items) {
  return items.reduce((total, item) => total + lineCents(item), 0);
}

function lineCents(item) {
  return Math.round(item.quantity * item.priceCents);
}

function money(cents) {
  return currency.format(cents / 100);
}

function filterLines() {
  const category = byId('category-filter').value;
  for (const row of lines.children) row.hidden = Boolean(category && row.querySelector('select').value !== category);
}

function readPayments() {
  return Array.from(byId('payments').children, (row) => {
    const fields = Object.fromEntries(Array.from(row.querySelectorAll('[data-payment]'), (input) => [input.dataset.payment, input.value]));
    return { date: fields.date, method: fields.method, amountCents: Math.round(Number(fields.amount) * 100), reference: fields.reference.trim() };
  });
}

function paidCents(payments) {
  return payments.reduce((sum, payment) => sum + payment.amountCents, 0);
}

function updateTotal() {
  const invoice = editingId && invoiceForOrder(editingId);
  const total = invoice ? invoice.totalCents : totalCents(readLines());
  const paid = paidCents(readPayments());
  byId('total').value = money(total);
  byId('paid').value = money(paid);
  byId('balance').value = money(invoice ? invoiceBalance(invoice) : total - paid);
}

function addPayment(payment) {
  const row = byId('payment').content.firstElementChild.cloneNode(true);
  byId('payments').append(row);
  const methods = [...workshop.settings.methods];
  if (payment && !methods.includes(payment.method)) methods.push(payment.method);
  options(row.querySelector('select'), methods.map((method) => [method, method]));
  if (payment) {
    for (const input of row.querySelectorAll('[data-payment]')) {
      input.value = input.dataset.payment === 'amount' ? payment.amountCents / 100 : payment[input.dataset.payment];
    }
  }
  row.querySelector('button').onclick = () => {
    row.remove();
    updateTotal();
  };
  updateTotal();
}

function renderPhotos() {
  byId('photos').replaceChildren(...photos.map((photo, index) => {
    const figure = document.createElement('figure');
    const img = document.createElement('img');
    img.src = photo;
    img.alt = `Foto del vehículo ${index + 1}`;
    const remove = element('button', 'Quitar foto');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.onclick = () => {
      photos.splice(index, 1);
      renderPhotos();
    };
    figure.append(img, remove);
    return figure;
  }));
}

async function addPhoto(input) {
  const file = input.files[0];
  input.value = '';
  if (!file || photoReading) return;
  const status = byId('photo-status');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    status.textContent = 'Selecciona una foto JPEG, PNG o WebP de hasta 12 MB.';
    return;
  }
  photoReading = true;
  input.disabled = true;
  status.textContent = 'Preparando foto...';
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = Math.min(1, 1200 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * ratio));
    canvas.height = Math.max(1, Math.round(img.height * ratio));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    if (dialog.open) {
      photos.push(canvas.toDataURL('image/jpeg', .7));
      renderPhotos();
      status.textContent = 'Foto añadida. Guarda la orden para conservarla.';
    }
  } catch {
    status.textContent = 'No se pudo abrir la foto.';
  } finally {
    URL.revokeObjectURL(url);
    photoReading = false;
    input.disabled = false;
  }
}

function addLine(item) {
  const row = byId('line').content.firstElementChild.cloneNode(true);
  lines.append(row);
  updateService();
  if (item) {
    const category = row.querySelector('select');
    if (!availableCategories().includes(item.category)) category.add(new Option(item.category, item.category));
    category.value = item.category;
    row.querySelector('[data-field="description"]').value = item.description;
    row.querySelector('[data-field="quantity"]').value = item.quantity;
    row.querySelector('[data-field="price"]').value = item.priceCents / 100;
  } else {
    if (activeView === 'parts') row.querySelector('select').value = 'Piezas';
    const price = row.querySelector('[data-field="price"]');
    const category = row.querySelector('select');
    const applyRate = () => {
      const rateType = service.value === 'both' ? byId('mixed-rate-type').value : service.value;
      const rate = workshop.settings[rateType === 'body' ? 'bodyRate' : 'generalRate'];
      price.value = category.value === 'Mano de obra' && rate !== '' ? rate : '0';
      updateTotal();
    };
    category.addEventListener('change', applyRate);
    price.addEventListener('input', () => category.removeEventListener('change', applyRate), { once: true });
    applyRate();
  }
  row.querySelector('.remove').onclick = () => {
    row.remove();
    updateTotal();
  };
  byId('category-filter').value = '';
  filterLines();
  updateTotal();
}

function openOrder(order) {
  editingOrder = order;
  editingId = order?.id ?? null;
  form.reset();
  byId('mixed-rate-type').value = 'general';
  lines.replaceChildren();
  byId('payments').replaceChildren();
  const invoice = order && invoiceForOrder(order.id);
  const paymentPanel = form.querySelector('[data-panel="payments"]');
  paymentPanel.querySelector('h3').textContent = invoice ? `Pagos trasladados a ${invoice.number}` : 'Pagos registrados';
  byId('add-payment').hidden = Boolean(invoice);
  photos = [...(order?.photos ?? [])];
  renderPhotos();
  byId('photo-status').textContent = '';
  byId('category-filter').value = '';
  byId('order-vehicle').hidden = !order;
  byId('order-vehicle').textContent = order ? [order.plate, order.vehicle].join(' · ') : '';
  showSection('main');
  byId('error').textContent = '';
  byId('editor-title').textContent = order ? 'Editar orden' : 'Nueva orden';
  const modes = workshop.mode === 'both' ? Object.keys(serviceNames) : [workshop.mode];
  if (order && !modes.includes(order.service)) modes.push(order.service);
  options(service, modes.map((value) => [value, serviceNames[value]]));
  options(form.elements.status, statuses.map((status) => [status, status]));
  form.elements.status.value = workshop.settings.initialStatus;
  if (!order) form.elements.entryAt.value = localTimestamp();
  if (order) {
    for (const field of Array.from(form.elements)) {
      if (field.name && field.name in order) field.value = order[field.name];
    }
    order.items.forEach(addLine);
    (invoice?.payments ?? order.payments ?? []).forEach(addPayment);
    if (invoice) {
      for (const control of byId('payments').querySelectorAll('input, select, button')) control.disabled = true;
    }
  }
  updateService();
  updateTotal();
  dialog.showModal();
}

function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function quoteReference(order) {
  const code = order.id.slice(0, 8).toUpperCase();
  return order.quotePrefix ? `${order.quotePrefix}-${code}` : code;
}

function printQuote(order, invoice) {
  const print = byId('print-quote');
  const { businessName, businessPhone, businessEmail, businessAddress } = workshop.settings;
  const quoteNote = invoice ? '' : workshop.settings.quoteNote;
  const contact = [businessPhone, businessEmail, businessAddress].filter(Boolean);
  const total = totalCents(order.items);
  const paid = paidCents(order.payments ?? []);
  const credited = invoice ? paidCents(invoice.credits) : 0;
  const reference = invoice ? invoice.number : quoteReference(order);
  const documentKind = invoice ? 'Factura' : 'Cotización';
  const body = print.querySelector('tbody');

  for (const [selector, value] of Object.entries({
    '.quote-business': businessName || 'OnSitePR',
    '.quote-kind': documentKind,
    '.quote-reference': invoice ? `${reference} · ${invoice.date}` : reference,
    '.quote-customer': order.customer,
    '.quote-vehicle': [order.vehicle, order.plate].join(' · '),
    '.quote-service': invoice ? (invoice.kind === 'parts' ? 'Partes' : 'Reparación') : serviceNames[order.service],
    '.quote-delivery dd': [(order.due || '').split('-').reverse().join('/'), order.dueTime].filter(Boolean).join(' · '),
    '.quote-note p': quoteNote,
    '.quote-total-label': invoice ? 'Total facturado' : 'Total cotizado',
    '.quote-total': money(total),
    '.quote-credit dd': money(credited),
    '.quote-payment dd': money(paid),
    '.quote-balance dd': money(total - paid - credited),
  })) print.querySelector(selector).textContent = value;

  print.querySelector('.quote-contact').replaceChildren(...contact.map((value) => element('div', value)));
  print.querySelector('.quote-delivery').hidden = !order.due;
  print.querySelector('.quote-note').hidden = !quoteNote;
  print.querySelector('.quote-payment').hidden = paid === 0;
  print.querySelector('.quote-credit').hidden = credited === 0;
  print.querySelector('.quote-balance').hidden = !invoice && paid === 0;

  body.replaceChildren(...order.items.map((item) => {
    const row = document.createElement('tr');
    const description = element('td', item.description);
    description.append(element('small', item.category));
    row.append(description, element('td', item.quantity), element('td', money(item.priceCents)), element('td', money(lineCents(item))));
    return row;
  }));

  const title = document.title;
  document.title = `${documentKind} ${reference}`;
  document.body.classList.add('printing-quote');
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-quote');
    document.title = title;
  }, { once: true });
  window.print();
}

function whatsappQuote(order) {
  const digits = order.phone.replace(/\D/g, '');
  const recipient = order.phone.startsWith('+') || digits.length === 11
    ? digits
    : digits.length === 10 ? `1${digits}` : '';
  const { businessName, quoteNote } = workshop.settings;
  const message = [
    `Hola, ${order.customer}. ${businessName ? businessName + ' te comparte' : 'Te compartimos'} la cotización ${quoteReference(order)} para tu ${order.vehicle} (${order.plate}).`,
    '',
    ...order.items.map((item) => `• ${item.description} — ${money(lineCents(item))}`),
    '',
    `Total cotizado: ${money(totalCents(order.items))}`,
    quoteNote || 'Déjanos saber si autorizas el trabajo.',
  ].join('\n');
  const url = new URL('https://wa.me/');
  if (/^[1-9]\d{6,14}$/.test(recipient)) url.pathname = recipient;
  url.searchParams.set('text', message);
  const link = element('a', 'WhatsApp');
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function invoiceForOrder(orderId) {
  return businessState(workshop).invoices.find((invoice) => invoice.orderId === orderId);
}

const moduleViews = {
  records: {
    title: 'Fichas de clientes y vehículos',
    description: 'Historial registrado por orden.',
    rows: (order) => [[order.plate, order.vehicle, order.customer, order.phone].filter(Boolean).join(' · ')],
  },
  photos: {
    title: 'Fotografías por orden',
    description: 'Abre una orden para revisar las fotos guardadas.',
    section: 'photos',
    rows: (order) => order.photos?.length ? [`${order.photos.length} fotos`] : [],
  },
  parts: {
    title: 'Partes cotizadas',
    description: 'Piezas incluidas en los presupuestos de reparación.',
    section: 'items',
    rows: (order) => order.items.filter((item) => item.category === 'Piezas')
      .map((item) => `${item.description} · ${item.quantity} × ${money(item.priceCents)} · ${money(lineCents(item))}`),
  },
  balances: {
    title: 'Cuentas por cobrar',
    description: 'Balances pendientes de órdenes con cotización.',
    section: 'payments',
    rows: (order) => {
      const invoice = invoiceForOrder(order.id);
      const balance = invoice ? invoiceBalance(invoice) : totalCents(order.items) - paidCents(order.payments ?? []);
      return balance > 0 ? [`${invoice?.number || 'Presupuesto sin facturar'} · Balance pendiente · ${money(balance)}`] : [];
    },
  },
  payments: {
    title: 'Pagos recibidos',
    description: 'Abonos y pagos registrados en las órdenes.',
    section: 'payments',
    rows: (order) => {
      const invoice = invoiceForOrder(order.id);
      return [...(invoice?.payments ?? order.payments ?? [])].sort((a, b) => b.date.localeCompare(a.date))
        .map((payment) => [invoice?.number, payment.date, payment.method, money(payment.amountCents), payment.reference].filter(Boolean).join(' · '));
    },
  },
};

function renderModule(view) {
  byId('module-title').textContent = view.title;
  byId('module-actions').replaceChildren();
  if (activeView === 'parts') {
    const create = element('button', 'Nuevo presupuesto de partes');
    create.onclick = () => { openOrder(); showSection('items'); addLine(); };
    byId('module-actions').append(create);
  }
  byId('module-description').textContent = view.description;
  const results = workshop.orders.flatMap((order) => {
    const rows = view.rows(order);
    if (!rows.length) return [];
    const card = document.createElement('article');
    const list = document.createElement('ul');
    list.append(...rows.map((row) => element('li', row)));
    const open = element('button', 'Abrir orden');
    open.className = 'secondary';
    open.onclick = () => {
      openOrder(order);
      if (view.section) showSection(view.section);
    };
    card.append(element('h2', `${order.plate} · ${quoteReference(order)}`), list, open);
    return [card];
  });
  byId('module-results').replaceChildren(...(results.length ? results : [element('p', 'Todavía no hay registros en esta sección.')]));
}

function localTimestamp(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Puerto_Rico', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date).replace(' ', 'T');
}

function bookMovements(orders, { query, from, to, kind }) {
  return orders.flatMap((order) => {
    const haystack = [order.plate, order.vehicle, order.customer, order.ownerName, order.vin].filter(Boolean).join(' ').toLocaleLowerCase('es');
    if (query && !haystack.includes(query)) return [];
    const movements = [
      { order, kind: 'entryAt', at: order.entryAt },
      { order, kind: 'exitAt', at: order.exitAt },
    ].filter((movement) => movement.at);
    if (!movements.length) movements.push({ order, kind: 'missing', at: '' });
    return movements.filter((movement) => {
      if (kind && kind !== movement.kind) return false;
      const date = movement.at.slice(0, 10);
      return (!from || date >= from) && (!to || (date && date <= to));
    });
  }).sort((a, b) => b.at.localeCompare(a.at));
}

function movementCard({ order, kind, at }, printable = false) {
  const card = document.createElement('article');
  const heading = kind === 'missing' ? 'Sin movimiento registrado' : kind === 'entryAt' ? 'Entrada' : 'Salida';
  const details = document.createElement('dl');
  for (const [label, value] of [
    ['Orden', quoteReference(order)], ['Número de serie / VIN', order.vin], ['Dueño', order.ownerName],
    ['Dirección del dueño', order.ownerAddress], ['Condición del vehículo', order.vehicleCondition],
    ['Labor realizada', order.workPerformed],
  ]) {
    const field = document.createElement('div');
    field.append(element('dt', label), element('dd', value || 'Sin registrar'));
    details.append(field);
  }
  card.append(element('h2', `${heading} · ${order.plate} · ${order.vehicle}`), element('p', at ? at.replace('T', ' · ') : 'Orden previa sin fecha real registrada.'), details);
  if (!printable) {
    const button = element('button', 'Abrir registro');
    button.className = 'secondary';
    button.onclick = () => { openOrder(order); showSection('vehicleLog'); };
    card.append(button);
  }
  return card;
}

function bookFilter() {
  return {
    query: byId('book-search').value.trim().toLocaleLowerCase('es'),
    from: byId('book-from').value,
    to: byId('book-to').value,
    kind: byId('book-movement').value,
  };
}

function renderBook() {
  const filters = bookFilter();
  const invalid = filters.from && filters.to && filters.to < filters.from;
  const records = invalid ? [] : bookMovements(workshop.orders, filters);
  byId('book-count').textContent = invalid ? 'La fecha final debe ser igual o posterior a la inicial.' : `${records.length} registros`;
  byId('book-results').replaceChildren(...records.map((record) => movementCard(record)));
  byId('book-print').disabled = !records.length;
}

function printBook() {
  const filters = bookFilter();
  const book = byId('print-book');
  book.replaceChildren(
    element('h1', 'Libro digital de vehículos'),
    element('p', workshop.settings.businessName || 'OnSitePR'),
    ...bookMovements(workshop.orders, filters).map((record) => movementCard(record, true)),
  );
  document.body.classList.add('printing-book');
  window.addEventListener('afterprint', () => document.body.classList.remove('printing-book'), { once: true });
  window.print();
}

function applyAppearance() {
  const root = document.documentElement.style;
  for (const [area, option] of [['header', 'headerColor'], ['card', 'cardColor'], ['modules', 'moduleColor']]) {
    const value = workshop.settings[option];
    if (!/^#[a-f0-9]{6}$/i.test(value)) continue;
    const rgb = value.slice(1).match(/../g).map((pair) => parseInt(pair, 16) / 255);
    const luminance = rgb.map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
    root.setProperty(`--${area}-background`, value);
    root.setProperty(`--${area}-foreground`, luminance > .179 ? '#000000' : '#ffffff');
  }
  const wallpaper = workshop.settings.wallpaper;
  root.setProperty('--wallpaper', /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(wallpaper) ? `url("${wallpaper}")` : 'none');
}

function openTab(view, updateAddress = true) {
  if (!validViews.has(view)) return;
  activeView = view;
  openTabs.add(view);
  if (updateAddress) {
    const url = new URL(window.location.href);
    if (view === 'home') url.searchParams.delete('modulo');
    else url.searchParams.set('modulo', view);
    if (url.href !== window.location.href) history.pushState(null, '', url);
  }
  render();
  if (view === 'settings' && !settingsDialog.open) openSettings();
  if (compactModules.matches) modulePanel.open = false;
}

function renderTabs() {
  for (const link of links) {
    if (link.dataset.view === activeView) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  byId('workspace-tabs').replaceChildren(...Array.from(openTabs, (view) => {
    const tab = elTab(view);
    if (view === 'home') return tab;
    const group = element('span', '');
    const close = element('button', '×');
    close.type = 'button';
    close.setAttribute('aria-label', `Cerrar ${tabLabels[view]}`);
    close.onclick = () => {
      openTabs.delete(view);
      if (activeView === view) openTab(Array.from(openTabs).at(-1));
      else renderTabs();
    };
    group.append(tab, close);
    return group;
  }));
}

function elTab(view) {
  const tab = element('button', tabLabels[view]);
  tab.type = 'button';
  tab.setAttribute('aria-pressed', String(view === activeView));
  tab.onclick = () => openTab(view);
  return tab;
}

function renderBusiness(view) {
  byId('module-title').textContent = businessTitles[view];
  byId('module-description').textContent = '';
  byId('module-actions').replaceChildren();
  byId('module-results').replaceChildren(...businessView(workshop, view, {
    today: localTimestamp().slice(0, 10),
    commit: async (change) => { workshop = await workshopStore.update(change); render(); },
    print: (invoice) => printQuote(invoice, invoice),
    printRecord: (title, reference, rows) => {
      byId('print-book').replaceChildren(
        element('h1', `${title} ${reference}`),
        element('p', workshop.settings.businessName || 'OnSitePR'),
        ...rows.map((row) => element('p', row)),
      );
      document.body.classList.add('printing-book');
      window.addEventListener('afterprint', () => document.body.classList.remove('printing-book'), { once: true });
      window.print();
    },
  }));
}

function render() {
  byId('workshop-name').textContent = workshop.settings.businessName || serviceNames[workshop.mode];
  applyAppearance();
  renderTabs();
  const business = Object.hasOwn(businessTitles, activeView);
  const module = moduleViews[activeView];
  byId('book-view').hidden = activeView !== 'book';
  byId('order-view').hidden = Boolean(module) || business || activeView === 'book' || activeView === 'settings';
  byId('module-view').hidden = !module && !business;
  if (business) { renderBusiness(activeView); return; }
  if (activeView === 'book') {
    renderBook();
    return;
  }
  if (activeView === 'settings') {
    byId('module-view').hidden = false;
    byId('module-title').textContent = 'Configuración';
    byId('module-description').textContent = '';
    byId('module-results').replaceChildren();
    const edit = element('button', 'Abrir configuración');
    edit.onclick = openSettings;
    byId('module-actions').replaceChildren(edit);
    return;
  }
  if (module) {
    renderModule(module);
    return;
  }
  byId('order-view-title').textContent = activeView === 'repairs' ? 'Presupuestos de reparación' : 'Órdenes de trabajo';
  byId('summary').hidden = activeView === 'repairs';
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  const active = workshop.orders.filter((order) => order.status !== 'Entregado');
  const metrics = [
    ['En el taller', active.length],
    ['Esperando autorización', active.filter((order) => order.status === 'Esperando autorización').length],
    ['Entregas para hoy', active.filter((order) => order.due === today).length],
  ];
  byId('summary').replaceChildren(...metrics.map(([label, count]) => {
    const card = document.createElement('article');
    card.append(element('strong', count), element('small', label));
    return card;
  }));
  const query = byId('search').value.trim().toLocaleLowerCase('es');
  const matching = workshop.orders.filter((order) => {
    if (activeView === 'repairs' && (!order.items.length || orderType(order) === 'parts')) return false;
    const matchesStatus = !statusFilter.value || statusFilter.value === order.status;
    return matchesStatus && [order.customer, order.plate, order.vehicle, quoteReference(order)].some((value) => value.toLocaleLowerCase('es').includes(query));
  });
  byId('orders').replaceChildren(...matching.map((order) => {
    const card = document.createElement('article');
    const edit = element('button', 'Abrir orden');
    edit.className = 'secondary';
    edit.onclick = () => openOrder(order);
    const invoice = invoiceForOrder(order.id);
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(edit);
    if (invoice) {
      const print = element('button', 'Imprimir factura');
      print.className = 'secondary';
      print.onclick = () => printQuote(invoice, invoice);
      actions.append(print);
    } else if (order.items.length) {
      const print = element('button', 'Imprimir cotización');
      print.className = 'secondary';
      print.onclick = () => printQuote(order);
      actions.append(print, whatsappQuote(order));
    }
    card.append(
      element('h2', order.plate),
      element('p', [order.vehicle, order.customer].join(' · ')),
      element('p', [quoteReference(order), serviceNames[order.service], order.status].join(' · ')),
      element('p', invoice ? `${invoice.number} · Facturado ${money(invoice.totalCents)} · Balance ${money(invoiceBalance(invoice))}` : `Cotización: ${money(totalCents(order.items))} · Balance: ${money(totalCents(order.items) - paidCents(order.payments ?? []))}`),
      ...(order.due ? [element('p', `Entrega: ${[order.due, order.dueTime].filter(Boolean).join(' · ')}`)] : []),
      actions,
    );
    return card;
  }));
  if (!matching.length) byId('orders').append(element('p', query || statusFilter.value ? 'No se encontraron órdenes.' : 'Todavía no hay órdenes.'));
}

function openSettings() {
  settingsForm.reset();
  originalSettings = JSON.stringify([workshop.mode, workshop.settings]);
  wallpaperDraft = workshop.settings.wallpaper;
  byId('wallpaper-status').textContent = wallpaperDraft ? 'Fondo JPG configurado.' : '';

  byId('settings-error').textContent = '';
  byId('settings-status').textContent = '';
  const fields = settingsForm.elements;
  fields.mode.value = workshop.mode;
  for (const [name, value] of Object.entries(workshop.settings)) {
    if (fields.namedItem(name) && name !== 'methods' && name !== 'wallpaper') fields.namedItem(name).value = value;
  }
  for (const input of byId('payment-methods').querySelectorAll('input')) input.checked = workshop.settings.methods.includes(input.value);
  settingsDialog.showModal();
}

options(settingsForm.elements.mode, Object.entries(serviceNames));
options(settingsForm.elements.initialStatus, initialStatuses.map((status) => [status, status]));
byId('payment-methods').append(...paymentMethods.map((method) => {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.name = 'methods';
  input.value = method;
  const label = document.createElement('label');
  label.append(input, method);
  return label;
}));
byId('open-settings').onclick = openSettings;
const modulePanel = byId('module-panel');
const compactModules = window.matchMedia('(max-width: 820px)');
modulePanel.open = !compactModules.matches;
compactModules.addEventListener('change', (event) => { modulePanel.open = !event.matches; });
byId('module-nav').onclick = (event) => {
  const link = event.target.closest('a[data-view]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openTab(link.dataset.view);
};
window.addEventListener('popstate', () => openTab(findView(), false));
const initialGroup = links.find((link) => link.dataset.view === activeView)?.closest('details');
if (initialGroup && initialGroup !== modulePanel) initialGroup.open = true;
for (const id of ['book-search', 'book-from', 'book-to', 'book-movement']) byId(id).oninput = renderBook;
byId('book-print').onclick = printBook;
byId('remove-wallpaper').onclick = () => {
  wallpaperDraft = '';
  byId('wallpaper-status').textContent = 'Se quitará el fondo al guardar.';
};
byId('wallpaper').onchange = async (event) => {
  const input = event.target;
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const status = byId('wallpaper-status');
  if (file.type !== 'image/jpeg' || file.size > 850_000) {
    status.textContent = 'Selecciona un JPG de hasta 850 KB.';
    return;
  }
  wallpaperPending = true;
  input.disabled = true;
  byId('remove-wallpaper').disabled = true;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const reader = new FileReader();
    wallpaperDraft = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    status.textContent = 'JPG listo. Guarda para aplicarlo.';
  } catch {
    status.textContent = 'No se pudo leer la imagen JPG.';
  } finally {
    bitmap?.close();
    wallpaperPending = false;
    input.disabled = false;
    byId('remove-wallpaper').disabled = false;
  }
};
byId('close-settings').onclick = () => { if (!wallpaperPending && !savingSettings) settingsDialog.close(); };
settingsDialog.oncancel = (event) => { if (wallpaperPending || savingSettings) event.preventDefault(); };
settingsForm.onsubmit = async (event) => {
  event.preventDefault();
  if (wallpaperPending || savingSettings) return;
  const data = new FormData(settingsForm);
  const { mode, ...fields } = Object.fromEntries(Array.from(data, ([key, value]) => [key, value.trim()]));
  const methods = data.getAll('methods');
  if (!methods.length) {
    byId('settings-error').textContent = 'Selecciona al menos un método de pago.';
    return;
  }
  const settings = { ...fields, quotePrefix: fields.quotePrefix.toUpperCase(), methods, wallpaper: wallpaperDraft };
  savingSettings = true;
  try {
    workshop = await workshopStore.update((current) => {
      if (JSON.stringify([current.mode, current.settings]) !== originalSettings) throw new Error('La configuración cambió en otra pestaña. Vuelve a abrirla.');
      return { ...current, mode, settings };
    });
    settingsDialog.close();
    byId('settings-status').textContent = 'Configuración guardada.';
    render();
  } catch (error) {
    byId('settings-error').textContent = error.name === 'QuotaExceededError' ? 'El navegador no tiene espacio para guardar el fondo o la configuración.' : error.message;
  } finally {
    savingSettings = false;
  }
};
options(statusFilter, [['', 'Todos los estados'], ...statuses.map((status) => [status, status])]);
statusFilter.onchange = render;
byId('search').oninput = render;
byId('new').onclick = () => openOrder();
byId('cancel').onclick = () => { if (!photoReading && !savingOrder) dialog.close(); };
dialog.oncancel = (event) => { if (photoReading || savingOrder) event.preventDefault(); };
byId('order-nav').onclick = (event) => {
  const section = event.target.closest('button')?.dataset.section;
  if (section && section !== activeSection) showSection(section);
};
byId('category-filter').onchange = filterLines;
byId('add-payment').onclick = () => addPayment();
byId('payments').oninput = updateTotal;
byId('photo-input').onchange = (event) => { void addPhoto(event.target); };
form.addEventListener('invalid', (event) => {
  const section = event.target.closest('[data-panel]')?.dataset.panel;
  if (!section) return;
  if (section === 'items') {
    byId('category-filter').value = '';
    filterLines();
  }
  if (form.querySelector(':invalid:not(form)') === event.target) showSection(section);
}, true);
byId('add-line').onclick = () => addLine();
service.onchange = updateService;
lines.oninput = updateTotal;
lines.onchange = filterLines;
form.onsubmit = async (event) => {
  event.preventDefault();
  if (savingOrder) return;
  if (photoReading) {
    byId('error').textContent = 'Espera a que termine de preparar la foto.';
    return;
  }
  const details = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, value.trim()]));
  const items = readLines();
  if (![details.customer, details.plate, details.vehicle, ...items.map((item) => item.description)].every(Boolean)) {
    byId('error').textContent = 'Completa el cliente, la tablilla, el vehículo y la descripción de cada partida.';
    return;
  }
  if (details.status === 'Entregado' && editingOrder?.status !== 'Entregado' && !details.exitAt) details.exitAt = localTimestamp();
  if (details.exitAt && (!details.entryAt || details.exitAt < details.entryAt)) {
    showSection('vehicleLog');
    byId('error').textContent = 'Registra la entrada real antes de la salida. La salida no puede ser anterior a la entrada.';
    return;
  }
  const order = {
    ...details,
    vin: details.vin.toUpperCase(),
    id: editingId ?? crypto.randomUUID(),
    plate: details.plate.toUpperCase(),
    quotePrefix: editingId ? workshop.orders.find((saved) => saved.id === editingId)?.quotePrefix ?? '' : workshop.settings.quotePrefix,
    items,
    photos,
    payments: editingOrder && invoiceForOrder(editingOrder.id) ? editingOrder.payments ?? [] : readPayments(),
  };
  savingOrder = true;
  try {
    workshop = await workshopStore.update((current) => {
      if (editingId && JSON.stringify(current.orders.find((saved) => saved.id === editingId)) !== JSON.stringify(editingOrder)) {
        throw new Error('Esta orden cambió en otra pestaña. Vuelve a abrirla para ver los cambios.');
      }
      if (editingId && businessState(current).invoices.some((invoice) => invoice.orderId === editingId)) {
        if (JSON.stringify(order.payments) !== JSON.stringify(editingOrder?.payments ?? [])) {
          throw new Error('Esta orden ya fue facturada. Registra el pago desde el módulo de facturas.');
        }
      }
      const orders = editingId ? current.orders.map((saved) => saved.id === editingId ? order : saved) : [order, ...current.orders];
      return { ...current, orders };
    });
    dialog.close();
    render();
  } catch (error) {
    byId('error').textContent = error.name === 'QuotaExceededError' ? 'El navegador no tiene espacio para guardar la orden.' : error.message;
  } finally {
    savingOrder = false;
  }
};

workshopStore.subscribe((current) => { workshop = current; render(); });
render();
if (activeView === 'settings') openSettings();
