/* public/sw.js
 * Service Worker для оффлайн-режима (PWA).
 * - Кэширует оболочку приложения (index.html + статика) при установке.
 * - Навигация: сеть сначала, при сбое — из кэша (страница открывается оффлайн).
 * - Статика: stale-while-revalidate (сначала кэш, фоном обновляется).
 * - API-запросы (api.github.com и другие домены) не перехватываются.
 */
const CACHE_NAME = 'runy-dic-v21'
const APP_SHELL = ['./', './index.html']

// 🧿 Все картинки рун для «Рунной раскладки» (креста) кэшируются сразу при
// установке Service Worker'а: оффлайн работает гарантированно, без зависимости
// от прогрева со страницы (список = содержимое public/images/n_runy/runy/).
const RUNE_IMAGES = [
  './images/n_runy/runy/1_ФАИС-СУ.png',
  './images/n_runy/runy/2_ФАИС-СУ_П.png',
  './images/n_runy/runy/3_ОРС.png',
  './images/n_runy/runy/4_ОРС_П.png',
  './images/n_runy/runy/5_ТУРЗ.png',
  './images/n_runy/runy/6_АЗ.png',
  './images/n_runy/runy/7_РАДО.png',
  './images/n_runy/runy/8_РАДО_П.png',
  './images/n_runy/runy/9_АЛУ.png',
  './images/n_runy/runy/10_ХЕБО.png',
  './images/n_runy/runy/11_ХЕБО_П.png',
  './images/n_runy/runy/12_ВИНЬО.png',
  './images/n_runy/runy/13_ВИНЬО_П.png',
  './images/n_runy/runy/14_ПУСТАЯ.png',
  './images/n_runy/runy/15_ТАК.png',
  './images/n_runy/runy/16_ТАК_П.png',
  './images/n_runy/runy/17_ЙЕХ.png',
  './images/n_runy/runy/18_ЙЕХ_П.png',
  './images/n_runy/runy/19_АЙЯ.png',
  './images/n_runy/runy/20_ЭЙСА.png',
  './images/n_runy/runy/21_ЫРД.png',
  './images/n_runy/runy/22_АЛЬ-ГО.png',
  './images/n_runy/runy/23_ЭЛЬ.png',
  './images/n_runy/runy/24_АМАЮН.png',
  './images/n_runy/runy/25_АМАЮН_П.png',
  './images/n_runy/runy/26_БЕРКУТ.png',
  './images/n_runy/runy/27_БЕРКУТ_П.png',
  './images/n_runy/runy/28_ВОЗ.png',
  './images/n_runy/runy/29_МЭТР.png',
  './images/n_runy/runy/30_МЭТР_П.png',
  './images/n_runy/runy/31_ЛАТХУ.png',
  './images/n_runy/runy/32_ЛАУКАР.png',
  './images/n_runy/runy/33_ША.png',
  './images/n_runy/runy/34_ША_П.png',
  './images/n_runy/runy/35_КИЙГ.png',
  './images/n_runy/runy/36_ЦЭРЭ.png',
  './images/n_runy/runy/37_ЦЭРЭ_П.png',
  './images/n_runy/runy/38_РУНА ТИШИНЫ.png',
]

// 🖼️ Картинки рун для карточки «Отображение Силы Руны» (модалка раскладки):
// runes.json ссылается на латинские имена в public/images/n_runy/. Раньше этот
// набор не кэшировался при установке SW — оффлайн карточка оставалась без
// картинки (raw недоступен, а локальный резерв не в кэше).
const RUNE_CARD_IMAGES = [
  './images/n_runy/01_FAIS-SU.png',
  './images/n_runy/02_FAIS-SU_p.png',
  './images/n_runy/02_FAIS-SU_p_69b813.png',
  './images/n_runy/03_ORS_74e7c2.png',
  './images/n_runy/04_ORS_p.png',
  './images/n_runy/05_TURZ.png',
  './images/n_runy/06_AZ.png',
  './images/n_runy/07_RADO.png',
  './images/n_runy/08_RADO_p.png',
  './images/n_runy/09_ALU.png',
  './images/n_runy/10_KHEBO.png',
  './images/n_runy/11_KHEBO_p.png',
  './images/n_runy/12_VINYO.png',
  './images/n_runy/13_VINYO_p.png',
  './images/n_runy/14_PUSTAYA.png',
  './images/n_runy/15_TAK.png',
  './images/n_runy/16_TAK_p.png',
  './images/n_runy/17_YEH.png',
  './images/n_runy/18_YEH_p.png',
  './images/n_runy/19_AYYA.png',
  './images/n_runy/20_EYSA.png',
  './images/n_runy/21_YRD.png',
  './images/n_runy/22_AL-GO.png',
  './images/n_runy/23_EL.png',
  './images/n_runy/24_AMAYUN.png',
  './images/n_runy/25_AMAYUN_p.png',
  './images/n_runy/26_BERKUT.png',
  './images/n_runy/27_BERKUT_p.png',
  './images/n_runy/28_VOZ.png',
  './images/n_runy/29_METR.png',
  './images/n_runy/30_METR_p.png',
  './images/n_runy/31_LATKHU.png',
  './images/n_runy/32_LAUKAR.png',
  './images/n_runy/33_SHA.png',
  './images/n_runy/34_SHCHA.png',
  './images/n_runy/35_KIYG.png',
  './images/n_runy/36_TCERE.png',
  './images/n_runy/37_TCERE_p.png',
  './images/n_runy/38_RUNA_TISHINY.png',
]

// 📦 Остальная статика разделов: логотип и шрифт рун. Картинки личных словарей
// пользователей (public/images/<папка>/) — пользовательский контент, они
// прогреваются отдельно при загрузке словаря (precacheUrls).
const SECTION_IMAGES = [
  './images/run_r.png',
  './fonts/Dao_Rus.ttf',
]

// 📥 Кладём один URL в кэш устойчиво: cache.add падает с TypeError на
// редиректах, 404 и 206 Partial Content (аудио с Range-запросами).
// Поэтому качаем fetch'ем и сохраняем только полноценный ответ 200,
// не-редирект и same-origin. Ошибки глушим — прекеш не должен ронять SW.
// URL, которые уже не удалось скачать в этой сессии SW. Без этого списка
// каждый прогрев (а он запускается после любого сохранения словаря) заново
// дёргал тысячи отсутствующих аудиофайлов и надолго занимал канал.
const failedPrecacheUrls = new Set()

const cacheOne = async (cache, url) => {
  if (failedPrecacheUrls.has(url)) return false
  try {
    const res = await fetch(url, { credentials: 'same-origin' })
    if (!res || !res.ok || res.status !== 200 || res.redirected) {
      failedPrecacheUrls.add(url)
      return false
    }
    await cache.put(url, res.clone())
    return true
  } catch {
    failedPrecacheUrls.add(url)
    return false
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL)
        // Каждую картинку качаем отдельно: одна ошибка не должна ломать установку SW
        await Promise.all(
          [...RUNE_IMAGES, ...RUNE_CARD_IMAGES, ...SECTION_IMAGES].map((u) => cacheOne(cache, u))
        )
      })
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

// Прогрев кэша: приложение присылает список загруженных ассетов,
// чтобы оффлайн работал уже после первого визита
const PRECACHE_CHUNK_SIZE = 6

self.addEventListener('message', (event) => {
  // 🧿 Админка загрузила/удалила картинку — выкидываем её из кэша, чтобы сразу
  // показать новую версию (stale-while-revalidate иначе отдаёт старую до
  // фонового обновления; удалённый файл перестанет отдаваться из кэша).
  if (event.data && event.data.type === 'INVALIDATE_URL' && typeof event.data.url === 'string') {
    event.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.delete(event.data.url))
        .catch(() => { /* нет кэша — не критично */ })
    )
    return
  }
  if (event.data && event.data.type === 'PRECACHE_URLS' && Array.isArray(event.data.urls)) {
    // Дедупликация: в словаре одно и то же аудио может встречаться много раз.
    const urls = [...new Set(event.data.urls)].filter((u) => {
      try { return new URL(u).origin === self.location.origin } catch { return false }
    })
    if (urls.length) {
      event.waitUntil(
        caches.open(CACHE_NAME)
          .then(async (cache) => {
            // Грузим пачками: сразу 38 картинок рун «забивают» канал на телефоне.
            // cacheOne глушит 404/редиректы/206 — устаревший assets-хеш из
            // списка прогрева больше не сыплет ошибками в консоль.
            for (let i = 0; i < urls.length; i += PRECACHE_CHUNK_SIZE) {
              const part = urls.slice(i, i + PRECACHE_CHUNK_SIZE)
              await Promise.all(part.map((u) => cacheOne(cache, u)))
            }
          })
          .catch((err) => console.error('PRECACHE failed:', err))
      )
    }
  }
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)

  // Не перехватываем запросы на другие домены (GitHub API, raw и т.п.)
  if (url.origin !== self.location.origin) return

  // Навигация по странице — сеть сначала, при ошибке — из кэша
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy))
          return response
        })
        .catch(() => caches.match('./index.html'))
    )
    return
  }

  // 🎵 Аудио (public/audio/): кэш-первый.
  // Медиа-запросы идут с Range-заголовком, и GitHub отвечает 206 Partial Content,
  // который нельзя корректно сохранить в Cache API. Поэтому запрашиваем ПОЛНЫЙ
  // файл (без Range), кэшируем его и отдаём целиком — оффлайн работает.
  if (/\/audio\/.+\.(mp3|ogg|wav|m4a|aac|webm|flac|opus)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(url.href).then((cached) => {
        if (cached) return cached
        const fullRequest = new Request(url.href, { method: 'GET' })
        return fetch(fullRequest)
          .then((response) => {
            if (response && response.ok) {
              const copy = response.clone()
              caches.open(CACHE_NAME).then((cache) => cache.put(url.href, copy))
            }
            return response
          })
          .catch(() => cached)
      })
    )
    return
  }

  // Статические ассеты (JS/CSS/шрифты/картинки) — stale-while-revalidate
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy))
            return response
          }
          // Файл удалён или заменён картинкой с новым именем — старую копию
          // выкидываем. Иначе stale-while-revalidate отдавал бы её вечно:
          // при 404 запись не обновляется (response.ok = false), а cached
          // остаётся в кэше навсегда.
          if (response && response.status === 404 && cached) {
            return caches
              .open(CACHE_NAME)
              .then((cache) => cache.delete(event.request))
              .then(() => response)
              .catch(() => response)
          }
          return response
        })
        .catch(() => cached)
      return cached || network
    })
  )
})
