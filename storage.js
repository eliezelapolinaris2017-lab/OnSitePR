const storageKey = 'doctor-car-pro:v1';

export const paymentMethods = ['Efectivo', 'ATH Móvil', 'Tarjeta', 'Transferencia', 'Cheque', 'Otro'];

const defaults = {
  businessName: '',
  businessPhone: '',
  businessEmail: '',
  businessAddress: '',
  initialStatus: 'Recibido',
  generalRate: '',
  bodyRate: '',
  quotePrefix: '',
  quoteNote: '',
  methods: paymentMethods,
};

export const workshopStore = {
  load() {
    const saved = localStorage.getItem(storageKey);
    const workshop = saved ? JSON.parse(saved) : { mode: 'general', orders: [] };
    return { ...workshop, settings: { ...defaults, ...workshop.settings } };
  },
  save(workshop) {
    localStorage.setItem(storageKey, JSON.stringify(workshop));
  },
};
