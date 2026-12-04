const storageKey = 'doctor-car-pro:v1';

export const workshopStore = {
  load() {
    const saved = localStorage.getItem(storageKey);
    return saved ? JSON.parse(saved) : { mode: 'general', orders: [] };
  },
  save(workshop) {
    localStorage.setItem(storageKey, JSON.stringify(workshop));
  },
};
