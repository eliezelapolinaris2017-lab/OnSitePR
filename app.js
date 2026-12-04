import { workshopStore } from './storage.js';

const serviceNames = { general: 'Mecánica general', body: 'Hojalatería y pintura', both: 'Ambos' };
const statuses = ['Recibido', 'Esperando autorización', 'Autorizado', 'En reparación', 'Esperando piezas', 'Listo para entrega', 'Entregado'];
const commonCategories = ['Mano de obra', 'Piezas', 'Insumos', 'Trabajo externo'];
const currency = new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' });
const byId = (id) => document.getElementById(id);
const mode = byId('mode');
const dialog = byId('editor');
const form = byId('form');
const lines = byId('lines');
const service = form.elements.service;
let workshop = workshopStore.load();
let editingId = null;

function options(select, values) {
  select.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
}

function availableCategories() {
  return service.value === 'general' ? commonCategories : [...commonCategories, 'Pintura', 'Reparación de panel'];
}

function updateService() {
  byId('mechanical').hidden = service.value === 'body';
  byId('bodywork').hidden = service.value === 'general';
  for (const select of lines.querySelectorAll('select')) {
    const selected = select.value;
    const categories = [...new Set([...availableCategories(), selected].filter(Boolean))];
    options(select, categories.map((category) => [category, category]));
    if (selected) select.value = selected;
  }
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
  return items.reduce((total, item) => total + Math.round(item.quantity * item.priceCents), 0);
}

function updateTotal() {
  byId('total').value = currency.format(totalCents(readLines()) / 100);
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
  }
  row.querySelector('.remove').onclick = () => {
    row.remove();
    updateTotal();
  };
  updateTotal();
}

function openOrder(order) {
  editingId = order?.id ?? null;
  form.reset();
  lines.replaceChildren();
  byId('error').textContent = '';
  byId('editor-title').textContent = order ? 'Editar orden' : 'Nueva orden';
  const modes = workshop.mode === 'both' ? Object.keys(serviceNames) : [workshop.mode];
  if (order && !modes.includes(order.service)) modes.push(order.service);
  options(service, modes.map((value) => [value, serviceNames[value]]));
  options(form.elements.status, statuses.map((status) => [status, status]));
  if (order) {
    for (const field of Array.from(form.elements)) {
      if (field.name && field.name in order) field.value = order[field.name];
    }
    order.items.forEach(addLine);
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

function render() {
  mode.value = workshop.mode;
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
  const matching = workshop.orders.filter((order) => [order.customer, order.plate, order.vehicle].some((value) => value.toLocaleLowerCase('es').includes(query)));
  byId('orders').replaceChildren(...matching.map((order) => {
    const card = document.createElement('article');
    const edit = element('button', 'Abrir orden');
    edit.className = 'secondary';
    edit.onclick = () => openOrder(order);
    card.append(
      element('h2', order.plate),
      element('p', [order.vehicle, order.customer].join(' · ')),
      element('p', [serviceNames[order.service], order.status].join(' · ')),
      element('p', currency.format(totalCents(order.items) / 100)),
      edit,
    );
    return card;
  }));
  if (!matching.length) byId('orders').append(element('p', query ? 'No se encontraron órdenes.' : 'Todavía no hay órdenes.'));
}

mode.onchange = () => {
  try {
    const next = { ...workshop, mode: mode.value };
    workshopStore.save(next);
    workshop = next;
  } catch {
    mode.value = workshop.mode;
    window.alert('No se pudo guardar el modo en este navegador.');
  }
};
byId('search').oninput = render;
byId('new').onclick = () => openOrder();
byId('cancel').onclick = () => dialog.close();
byId('add-line').onclick = () => addLine();
service.onchange = updateService;
lines.oninput = updateTotal;
form.onsubmit = (event) => {
  event.preventDefault();
  const details = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, value.trim()]));
  const items = readLines();
  if (![details.customer, details.plate, details.vehicle, ...items.map((item) => item.description)].every(Boolean)) {
    byId('error').textContent = 'Completa el cliente, la tablilla, el vehículo y la descripción de cada partida.';
    return;
  }
  const order = { ...details, id: editingId ?? crypto.randomUUID(), plate: details.plate.toUpperCase(), items };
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
