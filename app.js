import { paymentMethods, workshopStore } from './storage.js';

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
let activeView = 'home';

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
  const total = totalCents(readLines());
  const paid = paidCents(readPayments());
  byId('total').value = money(total);
  byId('paid').value = money(paid);
  byId('balance').value = money(total - paid);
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
  editingId = order?.id ?? null;
  form.reset();
  byId('mixed-rate-type').value = 'general';
  lines.replaceChildren();
  byId('payments').replaceChildren();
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
  if (order) {
    for (const field of Array.from(form.elements)) {
      if (field.name && field.name in order) field.value = order[field.name];
    }
    order.items.forEach(addLine);
    (order.payments ?? []).forEach(addPayment);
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

function printQuote(order) {
  const print = byId('print-quote');
  const { businessName, businessPhone, businessEmail, businessAddress, quoteNote } = workshop.settings;
  const contact = [businessPhone, businessEmail, businessAddress].filter(Boolean);
  const total = totalCents(order.items);
  const paid = paidCents(order.payments ?? []);
  const body = print.querySelector('tbody');

  for (const [selector, value] of Object.entries({
    '.quote-business': businessName || 'OnSitePR',
    '.quote-reference': quoteReference(order),
    '.quote-customer': order.customer,
    '.quote-vehicle': [order.vehicle, order.plate].join(' · '),
    '.quote-service': serviceNames[order.service],
    '.quote-delivery dd': [(order.due || '').split('-').reverse().join('/'), order.dueTime].filter(Boolean).join(' · '),
    '.quote-note p': quoteNote,
    '.quote-total': money(total),
    '.quote-payment dd': money(paid),
    '.quote-balance dd': money(total - paid),
  })) print.querySelector(selector).textContent = value;

  print.querySelector('.quote-contact').replaceChildren(...contact.map((value) => element('div', value)));
  print.querySelector('.quote-delivery').hidden = !order.due;
  print.querySelector('.quote-note').hidden = !quoteNote;
  print.querySelector('.quote-payment').hidden = paid === 0;
  print.querySelector('.quote-balance').hidden = paid === 0;

  body.replaceChildren(...order.items.map((item) => {
    const row = document.createElement('tr');
    const description = element('td', item.description);
    description.append(element('small', item.category));
    row.append(description, element('td', item.quantity), element('td', money(item.priceCents)), element('td', money(lineCents(item))));
    return row;
  }));

  const title = document.title;
  document.title = `Cotización ${quoteReference(order)}`;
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
      const balance = totalCents(order.items) - paidCents(order.payments ?? []);
      return balance > 0 ? [`Balance pendiente · ${money(balance)}`] : [];
    },
  },
  payments: {
    title: 'Pagos recibidos',
    description: 'Abonos y pagos registrados en las órdenes.',
    section: 'payments',
    rows: (order) => [...(order.payments ?? [])].sort((a, b) => b.date.localeCompare(a.date))
      .map((payment) => [payment.date, payment.method, money(payment.amountCents), payment.reference].filter(Boolean).join(' · ')),
  },
};

function renderModule(view) {
  byId('module-title').textContent = view.title;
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

function render() {
  byId('workshop-name').textContent = workshop.settings.businessName || serviceNames[workshop.mode];
  const module = moduleViews[activeView];
  byId('order-view').hidden = Boolean(module);
  byId('module-view').hidden = !module;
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
    if (activeView === 'repairs' && !order.items.length) return false;
    const matchesStatus = !statusFilter.value || statusFilter.value === order.status;
    return matchesStatus && [order.customer, order.plate, order.vehicle, quoteReference(order)].some((value) => value.toLocaleLowerCase('es').includes(query));
  });
  byId('orders').replaceChildren(...matching.map((order) => {
    const card = document.createElement('article');
    const edit = element('button', 'Abrir orden');
    edit.className = 'secondary';
    edit.onclick = () => openOrder(order);
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(edit);
    if (order.items.length) {
      const print = element('button', 'Imprimir cotización');
      print.className = 'secondary';
      print.onclick = () => printQuote(order);
      actions.append(print, whatsappQuote(order));
    }
    card.append(
      element('h2', order.plate),
      element('p', [order.vehicle, order.customer].join(' · ')),
      element('p', [quoteReference(order), serviceNames[order.service], order.status].join(' · ')),
      element('p', `Cotización: ${money(totalCents(order.items))} · Balance: ${money(totalCents(order.items) - paidCents(order.payments ?? []))}`),
      ...(order.due ? [element('p', `Entrega: ${[order.due, order.dueTime].filter(Boolean).join(' · ')}`)] : []),
      actions,
    );
    return card;
  }));
  if (!matching.length) byId('orders').append(element('p', query || statusFilter.value ? 'No se encontraron órdenes.' : 'Todavía no hay órdenes.'));
}

function openSettings() {
  settingsForm.reset();
  byId('settings-error').textContent = '';
  byId('settings-status').textContent = '';
  const fields = settingsForm.elements;
  fields.mode.value = workshop.mode;
  for (const [name, value] of Object.entries(workshop.settings)) {
    if (fields.namedItem(name) && name !== 'methods') fields.namedItem(name).value = value;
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
byId('module-settings').onclick = openSettings;
const modulePanel = byId('module-panel');
const compactModules = window.matchMedia('(max-width: 820px)');
modulePanel.open = !compactModules.matches;
compactModules.addEventListener('change', (event) => { modulePanel.open = !event.matches; });
byId('module-nav').onclick = (event) => {
  const button = event.target.closest('button[data-view]');
  if (!button) return;
  activeView = button.dataset.view;
  byId('module-nav').querySelector('[aria-current]')?.removeAttribute('aria-current');
  button.setAttribute('aria-current', 'page');
  render();
  if (compactModules.matches) modulePanel.open = false;
  (moduleViews[activeView] ? byId('module-title') : byId('order-view-title')).focus();
};
byId('close-settings').onclick = () => settingsDialog.close();
settingsForm.onsubmit = (event) => {
  event.preventDefault();
  const data = new FormData(settingsForm);
  const { mode, ...fields } = Object.fromEntries(Array.from(data, ([key, value]) => [key, value.trim()]));
  const methods = data.getAll('methods');
  if (!methods.length) {
    byId('settings-error').textContent = 'Selecciona al menos un método de pago.';
    return;
  }
  const settings = { ...fields, quotePrefix: fields.quotePrefix.toUpperCase(), methods };
  try {
    const next = { ...workshop, mode, settings };
    workshopStore.save(next);
    workshop = next;
    settingsDialog.close();
    byId('settings-status').textContent = 'Configuración guardada.';
    render();
  } catch {
    byId('settings-error').textContent = 'No se pudo guardar la configuración en este navegador.';
  }
};
options(statusFilter, [['', 'Todos los estados'], ...statuses.map((status) => [status, status])]);
statusFilter.onchange = render;
byId('search').oninput = render;
byId('new').onclick = () => openOrder();
byId('cancel').onclick = () => { if (!photoReading) dialog.close(); };
dialog.oncancel = (event) => { if (photoReading) event.preventDefault(); };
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
form.onsubmit = (event) => {
  event.preventDefault();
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
  const order = {
    ...details,
    id: editingId ?? crypto.randomUUID(),
    plate: details.plate.toUpperCase(),
    quotePrefix: editingId ? workshop.orders.find((saved) => saved.id === editingId)?.quotePrefix ?? '' : workshop.settings.quotePrefix,
    items,
    photos,
    payments: readPayments(),
  };
  const orders = editingId ? workshop.orders.map((saved) => saved.id === editingId ? order : saved) : [order, ...workshop.orders];
  try {
    const next = { ...workshop, orders };
    workshopStore.save(next);
    workshop = next;
    dialog.close();
    render();
  } catch {
    byId('error').textContent = 'No se pudo guardar la orden en este navegador.';
  }
};

render();
