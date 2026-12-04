const cents = (value) => Math.round(Number(value) * 100);
const lineAmount = (line, field) => Math.round(line.quantity * line[field]);
const total = (items, field) => items.reduce((sum, item) => sum + lineAmount(item, field), 0);
const sumAmounts = (records) => records.reduce((sum, record) => sum + record.amountCents, 0);
const money = new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' });
const usd = (amount) => money.format(amount / 100);
const id = () => crypto.randomUUID();

export const businessTitles = {
  repairInvoices: 'Facturas de reparación', partInvoices: 'Facturas de partes',
  profits: 'Reporte de ganancias', credits: 'Notas de crédito',
  multiPayments: 'Pago a múltiples facturas', purchases: 'Órdenes de compra',
  inventory: 'Movimientos de inventario',
};

export function businessState(workshop) {
  return { invoices: [], purchases: [], movements: [], ...workshop.business };
}

export function orderType(order) {
  return order.items.length && order.items.every((item) => item.category === 'Piezas') ? 'parts' : 'repair';
}

export const invoiceBalance = (invoice) => invoice.totalCents - sumAmounts(invoice.payments) - sumAmounts(invoice.credits);

function positive(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Entra un valor positivo para ${label}.`);
}

function required(value, label) {
  if (!value?.trim()) throw new Error(`Completa ${label}.`);
  return value.trim();
}

function invoiceById(state, invoiceId) {
  const invoice = state.invoices.find((item) => item.id === invoiceId);
  if (!invoice) throw new Error('La factura seleccionada ya no está disponible.');
  return invoice;
}

export function stock(state) {
  const skus = new Map();
  for (const move of state.movements) {
    const old = skus.get(move.sku);
    skus.set(move.sku, { description: move.description, quantity: (old?.quantity ?? 0) + move.units });
  }
  return skus;
}

function addMovement(state, movement) {
  const sku = required(movement.sku, 'el SKU').toUpperCase();
  const existing = stock(state).get(sku);
  positive(Math.abs(movement.units), 'la cantidad');
  if ((existing?.quantity ?? 0) + movement.units < 0) throw new Error(`Existencia insuficiente para ${sku}.`);
  return { ...state, movements: [...state.movements, {
    ...movement, id: id(), sku, description: existing?.description ?? required(movement.description, 'la descripción'),
  }] };
}

export function issueInvoice(workshop, input) {
  let state = businessState(workshop);
  const order = workshop.orders.find((entry) => entry.id === input.orderId);
  if (!order || !order.items.length || orderType(order) !== input.kind || state.invoices.some((invoice) => invoice.orderId === order.id)) {
    throw new Error('Selecciona una orden compatible que todavía esté sin facturar.');
  }
  if (input.expectedItems !== JSON.stringify(order.items)) throw new Error('La cotización cambió. Vuelve a seleccionar la orden.');
  const date = required(input.date, 'la fecha');
  const number = 'FAC-' + String(state.invoices.length + 1).padStart(5, '0');
  const items = order.items.map((item, index) => {
    const cost = input.costs[index];
    const sku = input.skus[index];
    if (!Number.isSafeInteger(cost) || cost < 0) throw new Error('Completa el costo de cada partida. Usa cero cuando corresponda.');
    if (sku && item.category === 'Piezas') {
      const product = stock(state).get(sku);
      if (!product) throw new Error(`El SKU ${sku} ya no está disponible.`);
      state = addMovement(state, { sku, description: product.description, units: -Math.round(item.quantity * 100), date, reference: number });
    }
    return { ...item, costCents: cost, sku: sku || '' };
  });
  const totalCents = total(items, 'priceCents');
  positive(totalCents, 'el total de la factura');
  const payments = (order.payments ?? []).map((payment) => ({ ...payment, id: id() }));
  if (sumAmounts(payments) > totalCents) throw new Error('Los abonos de la orden exceden el total a facturar.');
  const invoice = {
    id: id(), number, orderId: order.id, kind: input.kind, date, customer: order.customer,
    vehicle: order.vehicle, plate: order.plate, phone: order.phone || '', items, totalCents, costCents: total(items, 'costCents'), payments, credits: [],
  };
  return { ...workshop, business: { ...state, invoices: [...state.invoices, invoice] } };
}

export function applyPayment(workshop, input) {
  const state = businessState(workshop);
  if (!workshop.settings.methods.includes(input.method)) throw new Error('Selecciona un método de pago habilitado.');
  const allocations = new Map(input.allocations.map(({ invoiceId, amountCents }) => [invoiceId, amountCents]));
  if (!allocations.size || allocations.size !== input.allocations.length) throw new Error('Asigna el pago a una o más facturas.');
  positive(input.totalCents, 'el total del pago');
  if (sumAmounts(input.allocations) !== input.totalCents) throw new Error('La suma aplicada debe coincidir con el total recibido.');
  const date = required(input.date, 'la fecha');
  const paymentId = id();
  const customers = new Set();
  for (const [invoiceId, amountCents] of allocations) {
    const invoice = invoiceById(state, invoiceId);
    customers.add([invoice.customer.trim().toLocaleLowerCase('es'), (invoice.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')].join('|'));
    positive(amountCents, 'cada aplicación');
    if (amountCents > invoiceBalance(invoice)) throw new Error(`El pago excede el balance de ${invoice.number}.`);
  }
  if (customers.size !== 1) throw new Error('Aplica el mismo pago solo a facturas del mismo cliente.');
  return { ...workshop, business: { ...state, invoices: state.invoices.map((invoice) => {
    if (!allocations.has(invoice.id)) return invoice;
    const payment = { id: paymentId, amountCents: allocations.get(invoice.id), date, method: input.method, reference: input.reference };
    return { ...invoice, payments: [...invoice.payments, payment] };
  }) } };
}

export function issueCredit(workshop, input) {
  const state = businessState(workshop);
  const target = invoiceById(state, input.invoiceId);
  positive(input.amountCents, 'la nota de crédito');
  if (input.amountCents > invoiceBalance(target)) throw new Error('El crédito excede el balance pendiente de la factura.');
  const reason = required(input.reason, 'el motivo');
  const date = required(input.date, 'la fecha');
  const count = state.invoices.reduce((sum, invoice) => sum + invoice.credits.length, 0);
  const credit = { id: id(), number: 'NC-' + String(count + 1).padStart(5, '0'), reason, date, amountCents: input.amountCents };
  return { ...workshop, business: { ...state, invoices: state.invoices.map((invoice) =>
    invoice.id === target.id ? { ...invoice, credits: [...invoice.credits, credit] } : invoice) } };
}

export function createPurchase(workshop, input) {
  const state = businessState(workshop);
  const supplier = required(input.supplier, 'el suplidor');
  const date = required(input.date, 'la fecha');
  if (!input.items.length) throw new Error('Añade una partida a la compra.');
  const items = input.items.map((item) => {
    positive(item.units, 'la cantidad');
    if (!Number.isSafeInteger(item.costCents) || item.costCents < 0) throw new Error('Entra un costo unitario válido.');
    return { ...item, sku: required(item.sku, 'el SKU').toUpperCase(), description: required(item.description, 'la descripción') };
  });
  const number = 'OC-' + String(state.purchases.length + 1).padStart(5, '0');
  const purchase = { id: id(), number, supplier, date, items };
  return { ...workshop, business: { ...state, purchases: [...state.purchases, purchase] } };
}

export function receivePurchase(workshop, purchaseId, date) {
  let state = businessState(workshop);
  const purchase = state.purchases.find((entry) => entry.id === purchaseId);
  if (!purchase || purchase.receivedAt) throw new Error('Esta compra ya fue recibida o no está disponible.');
  for (const item of purchase.items) state = addMovement(state, { ...item, date, reference: purchase.number });
  return { ...workshop, business: { ...state, purchases: state.purchases.map((entry) =>
    entry.id === purchaseId ? { ...entry, receivedAt: date } : entry) } };
}

export function moveStock(workshop, input) {
  const movement = { ...input, date: required(input.date, 'la fecha'), reference: required(input.reference, 'el motivo') };
  return { ...workshop, business: addMovement(businessState(workshop), movement) };
}

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, onClick, type = 'button') {
  const control = el('button', label);
  control.type = type;
  if (onClick) control.onclick = onClick;
  return control;
}

function field(label, control) {
  const wrapper = el('label', label);
  wrapper.append(control);
  return wrapper;
}

function input(type = 'text', value = '') {
  const control = el('input');
  control.type = type;
  control.value = value;
  control.required = true;
  if (type === 'number') {
    control.min = '0';
    control.step = '0.01';
    control.max = '10000000';
  }
  return control;
}

function select(choices) {
  const control = el('select');
  control.required = true;
  for (const [value, label] of choices) control.add(new Option(label, value));
  return control;
}

function card(title, ...contents) {
  const container = el('article');
  container.append(el('h2', title), ...contents);
  return container;
}

function formFor(controller, action, label, fields) {
  const form = el('form');
  const error = el('p');
  error.setAttribute('role', 'alert');
  const submit = button(label, null, 'submit');
  form.append(...fields, submit, error);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      await controller.commit(action());
    } catch (problem) {
      error.textContent = problem.message;
      submit.disabled = false;
    }
  };
  return form;
}

function invoiceLabel(invoice) {
  return `${invoice.number} · ${invoice.customer} · ${usd(invoiceBalance(invoice))} pendiente`;
}

function invoiceCards(workshop, invoices, controller) {
  return invoices.map((invoice) => {
    const list = el('ul');
    for (const item of invoice.items) list.append(el('li', `${item.description} · ${item.quantity} × ${usd(item.priceCents)}`));
    const controls = [button('Imprimir factura', () => controller.print(invoice))];
    if (invoiceBalance(invoice) > 0) {
      const payment = el('details');
      payment.append(el('summary', 'Registrar pago'), paymentForm(workshop, [invoice], controller));
      controls.push(payment);
    }
    return card(invoice.number, el('p', `${invoice.date} · ${invoice.customer} · ${invoice.plate}`), list,
      el('p', `Total ${usd(invoice.totalCents)} · Balance ${usd(invoiceBalance(invoice))}`),
      ...controls);
  });
}

function invoiceForm(workshop, state, kind, controller) {
  const orders = workshop.orders.filter((order) => orderType(order) === kind && order.items.length && !state.invoices.some((invoice) => invoice.orderId === order.id));
  if (!orders.length) return el('p', 'No hay presupuestos pendientes de facturar de este tipo.');
  const selection = select(orders.map((order) => [order.id, `${order.customer} · ${order.plate} · ${usd(total(order.items, 'priceCents'))}`]));
  const date = input('date', controller.today);
  const rows = el('div');
  let costControls = [];
  let stockControls = [];
  const update = () => {
    const order = orders.find((entry) => entry.id === selection.value);
    costControls = [];
    stockControls = [];
    rows.replaceChildren(...order.items.map((item) => {
      const row = el('div');
      row.className = 'business-row';
      const cost = input('number');
      costControls.push(cost);
      const sku = select([['', 'Sin descontar inventario'], ...Array.from(stock(state), ([key, product]) => [key, `${key} · ${product.description} (${product.quantity / 100})`])]);
      sku.required = false;
      stockControls.push(sku);
      row.append(el('strong', item.description), field('Costo unitario ($)', cost));
      if (item.category === 'Piezas') row.append(field('SKU a descontar', sku));
      return row;
    }));
  };
  selection.onchange = update;
  update();
  return formFor(controller, () => {
    const data = {
      orderId: selection.value, date: date.value, kind,
      expectedItems: JSON.stringify(orders.find((entry) => entry.id === selection.value).items),
      costs: costControls.map((control) => cents(control.value)),
      skus: stockControls.map((control) => control.value),
    };
    return (current) => issueInvoice(current, data);
  }, 'Emitir factura', [field('Presupuesto', selection), field('Fecha', date), rows]);
}

function paymentForm(workshop, invoices, controller) {
  const date = input('date', controller.today);
  const method = select(workshop.settings.methods.map((name) => [name, name]));
  const reference = input();
  reference.required = false;
  const totalReceived = input('number');
  const amounts = invoices.map((invoice) => {
    const amount = input('number');
    amount.required = false;
    amount.max = String(invoiceBalance(invoice) / 100);
    return [invoice.id, field(invoiceLabel(invoice), amount), amount];
  });
  return formFor(controller, () => {
    const data = {
      date: date.value, method: method.value, reference: reference.value.trim(),
      totalCents: invoices.length === 1 ? cents(amounts[0][2].value) : cents(totalReceived.value),
      allocations: amounts.filter(([, , control]) => cents(control.value) !== 0)
        .map(([invoiceId, , control]) => ({ invoiceId, amountCents: cents(control.value) })),
    };
    return (current) => applyPayment(current, data);
  }, 'Registrar pago', [field('Fecha', date), field('Método', method), field('Referencia', reference), ...(invoices.length > 1 ? [field('Total recibido ($)', totalReceived)] : []), ...amounts.map(([, label]) => label)]);
}

function creditForm(invoices, controller) {
  const target = select(invoices.map((invoice) => [invoice.id, invoiceLabel(invoice)]));
  const amount = input('number');
  const date = input('date', controller.today);
  const reason = input();
  return formFor(controller, () => {
    const data = { invoiceId: target.value, amountCents: cents(amount.value), date: date.value, reason: reason.value };
    return (current) => issueCredit(current, data);
  }, 'Emitir nota de crédito', [field('Factura', target), field('Monto ($)', amount), field('Fecha', date), field('Motivo', reason)]);
}

function purchasesView(state, controller) {
  const supplier = input();
  const date = input('date', controller.today);
  const lines = el('div');
  const rows = [];
  const add = () => {
    const row = el('div');
    row.className = 'business-row';
    const sku = input();
    const description = input();
    const quantity = input('number', '1');
    const cost = input('number');
    const entry = { sku, description, quantity, cost };
    rows.push(entry);
    row.append(field('SKU', sku), field('Descripción', description), field('Cantidad', quantity), field('Costo unitario ($)', cost),
      button('Quitar', () => { rows.splice(rows.indexOf(entry), 1); row.remove(); }));
    lines.append(row);
  };
  add();
  return [
    card('Nueva orden de compra', formFor(controller, () => {
      const data = {
        supplier: supplier.value, date: date.value, items: rows.map(({ sku, description, quantity, cost }) =>
          ({ sku: sku.value, description: description.value, units: cents(quantity.value), costCents: cents(cost.value) })),
      };
      return (current) => createPurchase(current, data);
    }, 'Crear orden de compra', [field('Suplidor', supplier), field('Fecha', date), lines, button('Añadir partida', add)])),
    ...state.purchases.slice().reverse().map((purchase) => {
      const detail = el('ul');
      for (const item of purchase.items) detail.append(el('li', `${item.sku} · ${item.description} · ${item.units / 100} × ${usd(item.costCents)}`));
      const amount = purchase.items.reduce((sum, item) => sum + Math.round(item.units * item.costCents / 100), 0);
      const status = el('p', purchase.receivedAt ? `Recibida el ${purchase.receivedAt}` : 'Pendiente de recibir');
      const receive = formFor(controller, () => (current) => receivePurchase(current, purchase.id, controller.today), 'Recibir mercancía', []);
      return card(purchase.number, el('p', `${purchase.supplier} · ${purchase.date} · ${usd(amount)}`), detail, status,
        button('Imprimir orden de compra', () => controller.printRecord('Orden de compra', purchase.number, [
          `${purchase.supplier} · ${purchase.date}`,
          ...purchase.items.map((item) => `${item.sku} · ${item.description} · ${item.units / 100} × ${usd(item.costCents)}`),
          `Total ${usd(amount)}`, status.textContent,
        ])), ...(purchase.receivedAt ? [] : [receive]));
    }),
  ];
}

function inventoryView(state, controller) {
  const sku = input();
  const description = input();
  description.required = false;
  const kind = select([['in', 'Entrada'], ['out', 'Salida']]);
  const quantity = input('number');
  const date = input('date', controller.today);
  const reference = input();
  const balances = el('ul');
  for (const [code, product] of stock(state)) balances.append(el('li', `${code} · ${product.description} · ${product.quantity / 100} disponibles`));
  const movements = el('ul');
  for (const move of state.movements.slice().reverse()) {
    movements.append(el('li', `${move.date} · ${move.sku} · ${move.units > 0 ? '+' : ''}${move.units / 100} · ${move.reference}`));
  }
  return [
    card('Registrar movimiento', formFor(controller, () => {
      const data = { sku: sku.value, description: description.value, units: cents(quantity.value) * (kind.value === 'out' ? -1 : 1), date: date.value, reference: reference.value };
      return (current) => moveStock(current, data);
    }, 'Guardar movimiento', [field('SKU', sku), field('Descripción (SKU nuevo)', description), field('Tipo', kind), field('Cantidad', quantity), field('Fecha', date), field('Motivo', reference)])),
    card('Existencias', balances.childElementCount ? balances : el('p', 'Todavía no hay inventario.')),
    card('Historial de movimientos', movements.childElementCount ? movements : el('p', 'Todavía no hay movimientos.')),
  ];
}

function profitsView(state) {
  const from = input('date');
  const to = input('date');
  from.required = to.required = false;
  const results = el('div');
  const render = () => {
    if (from.value && to.value && from.value > to.value) {
      results.replaceChildren(el('p', 'La fecha final debe ser igual o posterior a la inicial.'));
      return;
    }
    const invoices = state.invoices.filter((invoice) => (!from.value || invoice.date >= from.value) && (!to.value || invoice.date <= to.value));
    const totals = invoices.reduce((sum, invoice) => ({
      sales: sum.sales + invoice.totalCents - sumAmounts(invoice.credits), costs: sum.costs + invoice.costCents,
    }), { sales: 0, costs: 0 });
    results.replaceChildren(
      el('p', `Facturado neto de créditos ${usd(totals.sales)} · Costos directos ${usd(totals.costs)} · Ganancia bruta ${usd(totals.sales - totals.costs)}`),
      ...invoices.map((invoice) => el('p', `${invoice.number} · ${invoice.customer} · Ganancia bruta ${usd(invoice.totalCents - sumAmounts(invoice.credits) - invoice.costCents)}`)),
    );
  };
  from.oninput = to.oninput = render;
  render();
  return [card('Ganancia bruta por fecha de factura', field('Desde', from), field('Hasta', to), results)];
}

export function businessView(workshop, view, controller) {
  const state = businessState(workshop);
  const openInvoices = state.invoices.filter((invoice) => invoiceBalance(invoice) > 0);
  if (view === 'repairInvoices' || view === 'partInvoices') {
    const kind = view === 'repairInvoices' ? 'repair' : 'parts';
    return [card('Facturar presupuesto', invoiceForm(workshop, state, kind, controller)), ...invoiceCards(workshop, state.invoices.filter((invoice) => invoice.kind === kind).slice().reverse(), controller)];
  }
  if (view === 'multiPayments') return [card('Distribuir un pago', openInvoices.length ? paymentForm(workshop, openInvoices, controller) : el('p', 'No hay facturas con balance pendiente.'))];
  if (view === 'credits') return [
    card('Aplicar crédito a una factura', openInvoices.length ? creditForm(openInvoices, controller) : el('p', 'No hay facturas con balance pendiente.')),
    ...state.invoices.flatMap((invoice) => invoice.credits.map((credit) => card(credit.number, el('p', `${invoice.number} · ${credit.date} · ${usd(credit.amountCents)}`), el('p', credit.reason),
      button('Imprimir nota de crédito', () => controller.printRecord('Nota de crédito', credit.number, [
        `${invoice.number} · ${invoice.customer} · ${credit.date}`, `Crédito ${usd(credit.amountCents)}`, credit.reason,
      ]))))).reverse(),
  ];
  if (view === 'purchases') return purchasesView(state, controller);
  if (view === 'inventory') return inventoryView(state, controller);
  return profitsView(state);
}
