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
  headerColor: '#fffefa',
  cardColor: '#fffefa',
  moduleColor: '#fffefa',
  wallpaper: '',
  methods: paymentMethods,
};

export const workshopStore = {
  load() {
    const saved = localStorage.getItem(storageKey);
    const workshop = saved ? JSON.parse(saved) : { mode: 'general', orders: [] };
    return { ...workshop, settings: { ...defaults, ...workshop.settings } };
  },
  async update(change) {
    const commit = () => {
      const next = change(workshopStore.load());
      localStorage.setItem(storageKey, JSON.stringify(next));
      return next;
    };
    return navigator.locks ? navigator.locks.request(storageKey, commit) : commit();
  },
  subscribe(onChange) {
    window.addEventListener('storage', (event) => {
      if (event.key === storageKey) onChange(workshopStore.load());
    });
  },
};
