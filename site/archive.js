// Aylık CSV arşivi: dizini ve ayları indirir, bellekte tutar, arşiv güncellenince tazeler.
// Ağ isteği dışarıdan verilir (`get`: adres -> Response); bu yüzden Node ile test edilebilir.

import { isValidEvent, parseCsv, toEvent } from "./data.js";

export function createArchive(get) {
  let index = null, cache = new Map();

  async function read(url, type) {
    const response = await get(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response[type]();
  }
  const readIndex = () => read(`data/index.json?t=${Date.now()}`, "json");
  // Adresteki sürüm, tarayıcının önbellekteki eski dosyayı vermesini engeller.
  const readMonth = async ({ updated }, key) =>
    parseCsv(await read(`data/${key}.csv?v=${encodeURIComponent(updated)}`, "text")).map(toEvent).filter(isValidEvent);

  return {
    get index() { return index; },
    async open() { index = await readIndex(); },

    // Ayın depremleri; arşivde olmayan ay boştur. Başarısız istek saklanmaz, yeniden denenir.
    load(key) {
      if (!index.months.some((m) => m.month === key)) return Promise.resolve([]);
      if (!cache.has(key)) {
        const months = cache, request = readMonth(index, key);
        request.catch(() => months.delete(key));
        months.set(key, request);
      }
      return cache.get(key);
    },

    // Arşiv sunucuda güncellendiyse açılmış ayları yeniden indirir ve true döner. Yenisi bütünüyle
    // inmeden eskisi bırakılmaz; bağlantı koparsa eldeki veri kalır, sonraki çağrı yeniden dener.
    async refresh() {
      try {
        const fresh = await readIndex();
        if (fresh.updated === index.updated) return false;
        const keys = [...cache.keys()].filter((key) => fresh.months.some((m) => m.month === key));
        const months = await Promise.all(keys.map((key) => readMonth(fresh, key)));
        index = fresh;
        cache = new Map(keys.map((key, i) => [key, Promise.resolve(months[i])]));
        return true;
      } catch {
        return false;
      }
    },
  };
}
