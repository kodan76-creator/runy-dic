// src/pages/Home.jsx
// Главный экран для ПОЛЬЗОВАТЕЛЕЙ
import { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react'
import { logoutUser, getDictionary, logSearch, getCategories, getFavoritesForUser, updateFavoritesForUser, collectAudioUrls, collectImageUrls, getRunes, precacheUrls, emailToFolderName, getCachedCategories, getCachedRunes, cacheRunesForOffline, flushOfflineChanges } from '../githubApi'
import { categoryLabel } from '../api/categories'
import { RUNES_IMAGE_DIR } from '../api/constants'
import { prefetchOfflineContent } from '../api/offlineContent'
import { useAudioPlayback } from '../hooks/useAudioPlayback'
import { useScrollRestoration } from '../hooks/useScrollRestoration'
import WordCard from '../components/WordCard'
import RuneCard from '../components/RuneCard'
import RuneLayout from '../components/RuneLayout'
import RuneAlphabet from '../components/RuneAlphabet'
import ScrollTopButton from '../components/ScrollTopButton'
import FilterModal from '../components/FilterModal'
import ThemeToggle from '../components/ThemeToggle'
import {
  DEFAULT_SEARCH_OPTIONS,
  indexWords,
  normalizeSearchOptions,
  scoreDictionaryWord,
  type SearchMode,
  type SearchOptions,
  type SearchScope,
} from '../utils/dictionarySearch'
import '../App.css'

const SCOPE_OPTIONS: Array<{ value: SearchScope; label: string }> = [
  { value: 'all', label: 'Везде' },
  { value: 'word', label: 'Слово' },
  { value: 'translation', label: 'Перевод' },
  { value: 'transcription', label: 'Транскрипция' },
  { value: 'examples', label: 'Примеры' },
]

const MODE_OPTIONS: Array<{ value: SearchMode; label: string; title: string }> = [
  { value: 'all', label: 'Все слова', title: 'Найти карточки, где есть каждое слово запроса' },
  { value: 'any', label: 'Любое слово', title: 'Найти карточки, где есть хотя бы одно слово запроса' },
  { value: 'phrase', label: 'Точная фраза', title: 'Искать как непрерывную фразу' },
]

export default function Home({ user, onLogout, onUserUpdate }) {
  const [searchTerm, setSearchTerm] = useState('')
  const [runesSearchTerm, setRunesSearchTerm] = useState('')
  const [words, setWords] = useState<any[]>([])
  const [runes, setRunes] = useState<any[]>([])
  const [categories, setCategories] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' && !navigator.onLine)
  const [reloadToken, setReloadToken] = useState(0)
  const [viewMode, setViewMode] = useState<'dictionary' | 'runes'>(() => {
    try {
      const saved = localStorage.getItem('home_view_mode')
      if (saved === 'runes' && user?.runesPaid) return 'runes'
    } catch { /* ignore */ }
    return 'dictionary'
  })
  // 🥚 Подраздел «Новых Рун»: список рун, «Рунная раскладка» (фото в эллипсе)
  // или «Рунный алфавит» (32 знака с листа)
  const [runesSubMode, setRunesSubMode] = useState<'cards' | 'layout' | 'alphabet'>(() => {
    try {
      const saved = localStorage.getItem('home_runes_submode')
      if (saved === 'layout' || saved === 'alphabet') return saved
    } catch { /* ignore */ }
    return 'cards'
  })
  const [headerCollapsed, setHeaderCollapsed] = useState(() => {
    try {
      return localStorage.getItem('home_header_collapsed') === '1'
    } catch {
      return false
    }
  })
  // 🪶 Режим рунного ввода: клик по логотипу run_r включает шрифт Dao Rus
  // в поле поиска (Словарь и Новые Руны).
  const [runicSearchMode, setRunicSearchMode] = useState(false)

  // 🌐 Оффлайн-кэш личного словаря: сохраняем только личные слова пользователя,
  // чтобы при отсутствии интернета можно было пользоваться своим словарём.
  const offlineCacheKey = (email) => `offline_dict:${email}`
  const saveOfflineCache = (user, personalWords, cats) => {
    if (!user?.email) return
    try {
      localStorage.setItem(offlineCacheKey(user.email), JSON.stringify({
        words: personalWords,
        categories: Array.isArray(cats) ? cats : [],
        savedAt: Date.now(),
      }))
    } catch (e) {
      console.error('Не удалось сохранить оффлайн-кэш', e)
    }
  }
  const loadOfflineCache = (email) => {
    try {
      const raw = localStorage.getItem(offlineCacheKey(email))
      if (!raw) return null
      return JSON.parse(raw)
    } catch (e) {
      console.error('Не удалось прочитать оффлайн-кэш', e)
      return null
    }
  }

  // Отслеживаем статус интернет-соединения
  useEffect(() => {
    // При возврате сети синхронизируем избранное, изменённое оффлайн
    const resyncFavorites = async () => {
      if (!user?.email) return
      try {
        const raw = localStorage.getItem(`favorites:${user.email}`)
        if (!raw) return
        const localFavs = JSON.parse(raw)
        if (!Array.isArray(localFavs)) return
        const now = new Date().toISOString()
        const ok = await updateFavoritesForUser(user.email, localFavs, now)
        if (ok) {
          setFavorites(new Set(localFavs.map(String)))
          setFavoritesSyncStatus('idle')
          lastSyncedFavoritesRef.current = JSON.stringify([...localFavs.map(String)].sort())
          favoritesLoadedRef.current = true
          // после успешной синхронизации локальная копия больше не нужна
          localStorage.removeItem(`favorites:${user.email}`)
        }
      } catch (e) {
        console.error('Failed to resync favorites after reconnect:', e)
        setFavoritesSyncStatus('error')
      }
    }
    const handleOnline = () => {
      setIsOffline(false)
      setReloadToken(t => t + 1) // перезагружаем словарь при появлении сети
      resyncFavorites() // синхронизируем избранное, изменённое оффлайн
      // 🖼️ Синхронизируем отложенное фото Рунной раскладки (если было оффлайн-применение)
      flushOfflineChanges(user).catch(e => console.error('flushOfflineChanges photo sync error:', e))
    }
    const handleOffline = () => setIsOffline(true)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [user])

  // Настройки пользователя, сохраняемые в localStorage (по email, как и избранное)
  const DEFAULT_SETTINGS = {
    playMode: 'sequential',
    sortMode: 'order',
    dictionarySourceFilter: 'all',
    selectedFilters: [],
    showOnlyFavorites: false,
    searchOptions: DEFAULT_SEARCH_OPTIONS,
    searchHistory: [] as string[],
  }
  const loadSettings = () => {
    if (!user?.email) return { ...DEFAULT_SETTINGS }
    try {
      const raw = localStorage.getItem(`settings:${user.email}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          searchOptions: normalizeSearchOptions(parsed.searchOptions),
          searchHistory: Array.isArray(parsed.searchHistory)
            ? parsed.searchHistory.filter((v: unknown) => typeof v === 'string' && v.trim()).slice(0, 8)
            : [],
        }
      }
    } catch (e) {
      console.error('Failed to load settings from localStorage', e)
    }
    return { ...DEFAULT_SETTINGS }
  }
  const savedSettings = loadSettings()

  const [playMode, setPlayMode] = useState(savedSettings.playMode)
  const [sortMode, setSortMode] = useState(savedSettings.sortMode)
  const [showFilterModal, setShowFilterModal] = useState(false)
  const [selectedFilters, setSelectedFilters] = useState(savedSettings.selectedFilters) // array of category ids
  const [favorites, setFavorites] = useState(new Set())
  const [showOnlyFavorites, setShowOnlyFavorites] = useState(savedSettings.showOnlyFavorites)
  const [dictionarySourceFilter, setDictionarySourceFilter] = useState(savedSettings.dictionarySourceFilter)
  const [searchOptions, setSearchOptions] = useState<SearchOptions>(savedSettings.searchOptions)
  const [searchHistory, setSearchHistory] = useState<string[]>(savedSettings.searchHistory)
  const [showSearchOptions, setShowSearchOptions] = useState(false)
  const searchWrapperRef = useRef<HTMLDivElement | null>(null)
  const writeQueueRef = useRef(Promise.resolve()) // serialize favorites writes
  const favoritesLoadedRef = useRef(false) // избранное загружено хотя бы раз — до этого на сервер не пишем
  const lastSyncedFavoritesRef = useRef<string | null>(null) // снимок последней записи — то же самое повторно не пишем
  const favoritesRef = useRef(favorites) // зеркало favorites для async-проверок «не изменилось, пока читали сервер»
  favoritesRef.current = favorites
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const runesSectionRef = useRef<HTMLDivElement | null>(null)
  const categoryScrollRef = useRef<HTMLDivElement | null>(null)

  // 💾 Сохраняем/восстанавливаем позицию прокрутки списков при обновлении страницы
  useScrollRestoration(resultsRef, 'scroll_home_results', [viewMode, words.length])
  useScrollRestoration(runesSectionRef, 'scroll_home_runes', [viewMode, runes.length])

  const scrollResultsToTop = () => {
    const el = resultsRef.current || (document.querySelector('.results') as HTMLElement | null)
    if (el && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  // load favorites for current user from localStorage
  useEffect(() => {
    let mounted = true
    if (!user || !user.email) return
    // Избранное проверяем только когда активен словарь
    if (viewMode !== 'dictionary') return
    // load from server, fallback to localStorage
    // Применяем загруженное избранное и фиксируем снимок: пока загрузка не
    // завершена, эффект сохранения молчит — иначе пустой Set с начального
    // рендера затирал бы favorites.json на сервере.
    const applyLoaded = (arr: unknown) => {
      if (!mounted) return
      const normalized = (Array.isArray(arr) ? arr : []).map(String)
      setFavorites(new Set(normalized))
      lastSyncedFavoritesRef.current = JSON.stringify([...normalized].sort())
      favoritesLoadedRef.current = true
    }
    const load = async () => {
      // 📥 Есть локальная копия несохранённых изменений — отправляем её на сервер.
      // Раньше копия применялась «вслепую» и навсегда блокировала чтение с сервера:
      // устройство показывало устаревший список и не видело избранное, отмеченное
      // на другом устройстве/в другом браузере.
      try {
        const pending = localStorage.getItem(`favorites:${user.email}`)
        if (pending) {
          let parsed: unknown
          try {
            parsed = JSON.parse(pending)
          } catch {
            // Повреждённая копия — убираем, чтобы не блокировала чтение с сервера
            localStorage.removeItem(`favorites:${user.email}`)
            parsed = null
          }
          if (Array.isArray(parsed)) {
            const localFavs = parsed.map(String)
            const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false
            if (!browserOffline) {
              try {
                const pushed = await updateFavoritesForUser(user.email, localFavs, new Date().toISOString())
                if (pushed) {
                  // после успешной отправки локальная копия больше не нужна
                  localStorage.removeItem(`favorites:${user.email}`)
                  applyLoaded(localFavs)
                  return
                }
              } catch (e) {
                console.warn('Failed to push pending favorites to server:', e)
              }
            }
            // Сервер недоступен — работаем с локальной копией, повторим отправку
            // при следующей загрузке страницы
            applyLoaded(localFavs)
            return
          }
          // Повреждённая копия — убираем, чтобы не блокировала чтение с сервера
          localStorage.removeItem(`favorites:${user.email}`)
        }
      } catch { /* ignore */ }
      try {
        const server = await getFavoritesForUser(user.email)
        if (Array.isArray(server)) {
          // normalize ids to strings for consistent comparisons
          applyLoaded(server)
          return
        }
      } catch (e) {
        console.warn('Failed to load favorites from server, falling back to localStorage', e)
      }

      try {
        const raw = localStorage.getItem(`favorites:${user.email}`)
        applyLoaded(raw ? JSON.parse(raw) : [])
      } catch (e) {
        console.error('Failed to load favorites from localStorage', e)
        applyLoaded([])
      }
    }
    load()
    return () => { mounted = false }
  }, [user, viewMode])

  const [favoritesSyncStatus, setFavoritesSyncStatus] = useState('idle') // 'idle' | 'saving' | 'error'

  // 🔄 Подтягиваем избранное с сервера, когда вкладка снова становится активной
  // (и периодически): изменения, сделанные на другом устройстве/в другом браузере,
  // должны появляться без перезагрузки страницы.
  useEffect(() => {
    if (!user || !user.email) return
    if (viewMode !== 'dictionary') return
    const snapOf = (set: typeof favorites) => JSON.stringify(Array.from(set).map(String).sort())
    const refresh = async () => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (!favoritesLoadedRef.current) return
      // Есть несохранённые локальные изменения — их отправит эффект сохранения
      if (snapOf(favoritesRef.current) !== lastSyncedFavoritesRef.current) return
      const before = snapOf(favoritesRef.current)
      try {
        // Локальная копия «ждёт» отправки — сервер сознательно не читаем
        if (localStorage.getItem(`favorites:${user.email}`)) return
        const server = await getFavoritesForUser(user.email)
        if (!Array.isArray(server)) return
        // Пока читали сервер, пользователь мог изменить избранное — не затираем
        if (snapOf(favoritesRef.current) !== before) return
        const normalized = server.map(String)
        const snap = JSON.stringify([...normalized].sort())
        if (snap === before) return
        setFavorites(new Set(normalized))
        lastSyncedFavoritesRef.current = snap
        setFavoritesSyncStatus('idle')
      } catch { /* тихо: повторим при следующем срабатывании */ }
    }
    const handleFocus = () => { void refresh() }
    const handleVisibility = () => { if (!document.hidden) void refresh() }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)
    const timer = setInterval(() => { void refresh() }, 45_000)
    return () => {
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
      clearInterval(timer)
    }
  }, [user, viewMode, favorites])

  // persist favorites on change (enqueue write to server, fallback to localStorage)
  // Пишем только в разделе «Словарь» и только после первой загрузки: в «Рунной
  // раскладке» избранное не загружается (остаётся пустой Set с монтирования) —
  // без этих guards каждое монтирование перезаписывало бы favorites.json.
  // Повторную запись тех же данных тоже пропускаем (сверяем со снимком).
  useEffect(() => {
    if (!user || !user.email) return
    if (viewMode !== 'dictionary') return
    if (!favoritesLoadedRef.current) return
    const snapshot = JSON.stringify(Array.from(favorites).map(String).sort())
    if (lastSyncedFavoritesRef.current === snapshot) {
      setFavoritesSyncStatus('idle')
      return
    }
    const saveTask = async () => {
      setFavoritesSyncStatus('saving')
      try {
        const now = new Date().toISOString()
        const ok = await updateFavoritesForUser(user.email, Array.from(favorites), now)
        if (ok) {
          setFavoritesSyncStatus('idle')
          lastSyncedFavoritesRef.current = snapshot
          // Удачное сохранение — локальная копия-«страховка» больше не нужна.
          // Если оставить её, при следующей загрузке она применится вместо данных
          // с сервера и «заморозит» избранное этого устройства (не будет видно
          // изменений, сделанных на другом устройстве).
          try { localStorage.removeItem(`favorites:${user.email}`) } catch { /* ignore */ }
        }
        else {
          setFavoritesSyncStatus('error')
          try { localStorage.setItem(`favorites:${user.email}`, JSON.stringify(Array.from(favorites))) } catch (err) { console.error('Failed to save favorites locally', err) }
        }
      } catch (e) {
        console.error('Failed to sync favorites to server:', e)
        setFavoritesSyncStatus('error')
        try { localStorage.setItem(`favorites:${user.email}`, JSON.stringify(Array.from(favorites))) } catch (err) { console.error('Failed to save favorites locally', err) }
      }
    }

    // enqueue write to serialize concurrent updates
    writeQueueRef.current = writeQueueRef.current.then(() => saveTask()).catch(err => { console.error('Favorites queue task error', err) })

    return () => {}
  }, [favorites, user, viewMode])

  const toggleFavorite = (id) => {
    const idStr = String(id)
    setFavorites(prev => {
      const next = new Set(prev)
      if (next.has(idStr)) next.delete(idStr)
      else next.add(idStr)
      return next
    })
  }

  // Сохраняем выбранные настройки (сортировка, поиск, воспроизведение, фильтры) в localStorage
  useEffect(() => {
    if (!user?.email) return
    try {
      localStorage.setItem(`settings:${user.email}`, JSON.stringify({
        playMode,
        sortMode,
        dictionarySourceFilter,
        selectedFilters,
        showOnlyFavorites,
        searchOptions,
        searchHistory,
      }))
    } catch (e) {
      console.error('Failed to save settings to localStorage', e)
    }
  }, [user, playMode, sortMode, dictionarySourceFilter, selectedFilters, showOnlyFavorites, searchOptions, searchHistory])

  // Меню расширенного поиска закрывается по клику вне и по Escape
  useEffect(() => {
    if (!showSearchOptions) return
    const onPointerDown = (e: PointerEvent) => {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(e.target as Node)) {
        setShowSearchOptions(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSearchOptions(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [showSearchOptions])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    setLoading(true)
    setLoadError(false)

    const loadWords = async () => {
      const result = await getDictionary(user)
      const { data, ok } = result
      const sourceFallback = user.role === 'user' ? 'personal' : 'shared'
      // Сохраняем порядок карточек как в файле словаря (последовательность, заданная в админке)
      const words = [...(Array.isArray(data) ? data : [])]
        .map(item => ({ ...item, __dictionarySource: item.__dictionarySource || sourceFallback }))
      return { words, ok: ok !== false }
    }

    const loadCategories = async () => {
      // Свои личные категории + основные: личные идут первыми в фильтрах,
      // самая новая (только что добавленная) — в самом верху списка
      const { data, ok } = await getCategories(user?.email || null)
      return { categories: Array.isArray(data) ? data : [], ok: ok !== false }
    }

    // Руны — отдельный словарь, виден только оплатившим (runesPaid)
    const loadRunes = async () => {
      if (!user?.runesPaid) return { runes: [], ok: true }
      const { data, ok } = await getRunes()
      return { runes: Array.isArray(data) ? data : [], ok: ok !== false }
    }

    // Оффлайн: показать личный словарь из кэша (слова + категории + руны)
    const applyOfflineCache = () => {
      const cache = loadOfflineCache(user.email)
      if (cache && Array.isArray(cache.words) && cache.words.length > 0) {
        setWords(cache.words)
        setCategories(Array.isArray(cache.categories) ? cache.categories : [])
        setIsOffline(true)
        setLoadError(false)
        // Прогреваем аудио из кэша, чтобы оно играло оффлайн
        const userFolder = user?.email ? emailToFolderName(user.email) : null
        precacheUrls(collectAudioUrls(cache.words, (w) => w.__dictionarySource === 'personal' ? userFolder : null))
        // Руны из кэша
        const cachedRunes = getCachedRunes()
        if (Array.isArray(cachedRunes)) {
          setRunes(cachedRunes)
          // 🧿 Прогреваем картинки рун из кэша: без этого оффлайн-карточка
          // «Отображение Силы Руны» в модалке раскладки остаётся без картинки
          // (raw недоступен, а локальный резерв не в кэше SW).
          if (cachedRunes.length > 0) precacheUrls(collectImageUrls(cachedRunes, RUNES_IMAGE_DIR))
        }
      } else {
        setLoadError(true)
      }
    }

    Promise.all([loadWords(), loadCategories(), loadRunes()])
      .then(([wordRes, catRes, runeRes]) => {
        if (cancelled) return
        const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine
        const wordsOk = wordRes.ok
        const hasWords = wordRes.words.length > 0
        // getDictionary/getCategories не выбрасывают ошибку при слабом интернете —
        // возвращают пустые данные с ok:false. Если сеть отключена ИЛИ запрос не
        // удался (ok:false) и данных нет — показываем офлайн-кэш.
        if ((offlineNow || !wordsOk) && !hasWords) {
          applyOfflineCache()
          return
        }
        setWords(wordRes.words)
        // Категории: если сервер вернул пусто (слабый интернет) — берём из кэша
        if (catRes.ok || catRes.categories.length > 0) {
          setCategories(catRes.categories)
        } else {
          const cachedCats = getCachedCategories(user.email)
          setCategories(Array.isArray(cachedCats) ? cachedCats : [])
        }
        // Руны: если сервер вернул пусто — берём из кэша
        if (runeRes.ok || runeRes.runes.length > 0) {
          setRunes(runeRes.runes)
        } else {
          const cachedRunes = getCachedRunes()
          setRunes(Array.isArray(cachedRunes) ? cachedRunes : [])
        }
        setIsOffline(false)
        // Кэшируем только личные слова — их и показываем оффлайн
        const personalWords = wordRes.words.filter(w => w.__dictionarySource === 'personal')
        saveOfflineCache(user, personalWords, catRes.categories)
        // Кэшируем руны для офлайн-режима
        cacheRunesForOffline(runeRes.runes)
        // 🎵 Прогреваем аудио в кэше SW, чтобы оно играло оффлайн
        const userFolder = user?.email ? emailToFolderName(user.email) : null
        const personalAudioUrls = collectAudioUrls(wordRes.words, (w) => w.__dictionarySource === 'personal' ? userFolder : null)
        precacheUrls(personalAudioUrls)
        // 🧿 Прогреваем картинки рун для оффлайн-режима
        const runeImageUrls = runeRes.runes.length > 0 ? collectImageUrls(runeRes.runes, RUNES_IMAGE_DIR) : []
        if (runeImageUrls.length > 0) precacheUrls(runeImageUrls)
        // 💾 Гарантированно складываем весь оффлайн-контент локально (IndexedDB):
        // картинки рун + аудио личного словаря. В отличие от HTTP-кэша SW,
        // IndexedDB не вытесняется браузером — контент доступен оффлайн всегда.
        prefetchOfflineContent({
          imageUrls: runeImageUrls,
          audioUrls: personalAudioUrls,
          version: 'v21',
        }).catch(() => { /* фоновый прогрев — ошибки не критичны */ })
      })
      .catch((err) => {
        console.error('Ошибка загрузки:', err)
        if (cancelled) return
        // Оффлайн/слабый интернет: пробуем кэш личного словаря
        applyOfflineCache()
      })
      .finally(() => { if (!cancelled) setLoading(false) })

    return () => { cancelled = true }
    // Зависим только от полей пользователя, влияющих на загрузку словаря.
    // Обновление фото во весь рост (fullBodyPhoto) не должно перезагружать
    // словарь и размонтировать «Рунную раскладку» — иначе фото пропадает
    // после фиксации.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.email, user?.role, user?.runesPaid, reloadToken])

  // toggle category id in selectedFilters
  const toggleFilter = (id) => {
    setSelectedFilters(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const clearFilters = () => setSelectedFilters([])

  const applyFilters = () => setShowFilterModal(false)

  const dictionaryStats = useMemo(() => {
    const personal = words.filter(item => item.__dictionarySource === 'personal').length
    return { personal, total: words.length }
  }, [words])

  // Статистика по категориям (для шапки/панели над результатами)
  const categoryCounts = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>()
    for (const w of words) {
      let ids: string[] = []
      if (Array.isArray(w.category)) ids = w.category
      else if (typeof w.category === 'string' && w.category.trim().length > 0) {
        const m = categories.find((c: any) => c.name === w.category)
        if (m) ids = [m.id]
      }
      for (const id of ids) {
        // Подпись чипа — как в карточках (categoryLabel): висячий id удалённой
        // категории не должен отображаться цифрами под шапкой, поэтому такой
        // chip вообще не строим. Легальные имена из старых данных остаются.
        const name = categoryLabel(id, categories)
        if (!name) continue
        const entry = map.get(id) || { id, name, count: 0 }
        entry.count += 1
        map.set(id, entry)
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count)
  }, [words, categories])

  // Логирование поиска
  useEffect(() => {
    if (!user) return
    const timer = setTimeout(() => {
      if (searchTerm && searchTerm.trim().length > 0) {
        logSearch(searchTerm, user.email)
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [searchTerm, user])

  const hasSharedDictionaryAccess = Boolean(user?.paid)
  const deferredSearchTerm = useDeferredValue(searchTerm)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(800)

  const categoryNameToId = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of categories as any[]) {
      if (!c) continue
      const name = String(c.name || '').trim().toLowerCase()
      if (name && c.id != null) map.set(name, String(c.id))
    }
    return map
  }, [categories])

  const indexedWords = useMemo(() => indexWords(words, categoryNameToId), [words, categoryNameToId])
  const hasQuery = deferredSearchTerm.trim().length > 0

  const matchedWords = useMemo(() => {
    const selected = new Set((selectedFilters as any[]).map((v) => String(v)))
    return indexedWords
      .filter((entry) => {
        const w = entry.word
        if (hasSharedDictionaryAccess && dictionarySourceFilter !== 'all') {
          const expectedSource = dictionarySourceFilter === 'shared' ? 'shared' : 'personal'
          if ((w as any).__dictionarySource !== expectedSource) return false
        }
        if (selected.size > 0) {
          if (entry.categoryIds.length === 0) return false
          let intersects = false
          for (const id of entry.categoryIds) {
            if (selected.has(String(id))) { intersects = true; break }
          }
          if (!intersects) return false
        }
        if (searchOptions.onlyWithAudio) {
          const fields = searchOptions.ignoreYo ? entry.fields : entry.fieldsExactYo
          if (!fields.audio.trim()) return false
        }
        if (showOnlyFavorites && !favorites.has(String(w.id))) return false
        return true
      })
      .map(entry => ({
        entry,
        score: hasQuery ? scoreDictionaryWord(entry, deferredSearchTerm, searchOptions) : 1,
      }))
      .filter(({ score }) => score > 0)
  }, [indexedWords, deferredSearchTerm, hasQuery, hasSharedDictionaryAccess, dictionarySourceFilter, selectedFilters, favorites, showOnlyFavorites, searchOptions])

  const filtered = useMemo(() => {
    if (sortMode === 'relevance' && hasQuery) {
      return [...matchedWords].sort((a, b) => b.score - a.score).map(({ entry }) => entry.word)
    }
    const result = matchedWords.map(({ entry }) => entry.word)
    if (sortMode === 'order') return result
    const key = sortMode === 'runes' ? 'word' : 'translation'
    return result.sort((a: any, b: any) => String(a[key] || '').localeCompare(String(b[key] || ''), 'ru'))
  }, [matchedWords, sortMode, hasQuery])

  const highlightOptions = useMemo(() => ({
    mode: searchOptions.mode,
    wholeWords: searchOptions.wholeWords,
    ignoreYo: searchOptions.ignoreYo,
  }), [searchOptions.mode, searchOptions.wholeWords, searchOptions.ignoreYo])

  const updateSearchOption = <K extends keyof SearchOptions>(key: K, value: SearchOptions[K]) =>
    setSearchOptions(prev => ({ ...prev, [key]: value }))

  const addSearchHistory = (term: string) => {
    const query = term.trim()
    if (!query) return
    setSearchHistory(prev =>
      [query, ...prev.filter(item => item.toLowerCase() !== query.toLowerCase())].slice(0, 8))
  }

  const resetSearchOptions = () => setSearchOptions({ ...DEFAULT_SEARCH_OPTIONS })

  useEffect(() => {
    const el = resultsRef.current
    if (el) el.scrollTop = 0
    setScrollTop(0)
  }, [deferredSearchTerm, dictionarySourceFilter, selectedFilters, sortMode, showOnlyFavorites, searchOptions, viewMode])

  useEffect(() => {
    const el = resultsRef.current
    if (!el || viewMode !== 'dictionary') return
    const update = () => {
      setScrollTop(el.scrollTop)
      setViewportHeight(el.clientHeight || 800)
    }
    update()
    let raf = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(update)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => update()) : null
    ro?.observe(el)
    window.addEventListener('resize', update)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('scroll', onScroll)
      ro?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [viewMode, loading, filtered.length])

  const ITEM_ESTIMATE = 190
  const OVERSCAN = 8
  const virtual = useMemo(() => {
    const total = filtered.length
    const start = Math.max(0, Math.floor(scrollTop / ITEM_ESTIMATE) - OVERSCAN)
    const visible = Math.ceil(viewportHeight / ITEM_ESTIMATE) + OVERSCAN * 2
    const end = Math.min(total, start + visible)
    return {
      start,
      end,
      topPad: start * ITEM_ESTIMATE,
      bottomPad: Math.max(0, (total - end) * ITEM_ESTIMATE),
    }
  }, [filtered.length, scrollTop, viewportHeight])

  const visibleFiltered = useMemo(
    () => filtered.slice(virtual.start, virtual.end),
    [filtered, virtual.start, virtual.end]
  )
  const filteredRunes = useMemo(() => {
    const term = (runesSearchTerm || '').toLowerCase().trim()
    if (!term) return runes
    if (runicSearchMode) {
      // Рунный режим: ищем только по графическому изображению руны
      return runes.filter(r => r.graphic && String(r.graphic).toLowerCase().includes(term))
    }
    return runes.filter(r =>
      [r.name, r.power, r.keywords, r.description, r.letter, r.graphic]
        .some(v => v && String(v).toLowerCase().includes(term))
    )
  }, [runes, runesSearchTerm, runicSearchMode])

  const audio = useAudioPlayback({ user, words: filtered, playMode })

  const handleLogout = async () => {
    audio.stopAudio()
    await logoutUser(user?.email)
    localStorage.removeItem('currentUser')
    onLogout()
  }

  // Запрещаем прокрутку страницы — скроллится только список результатов.
  // Высота шапки больше не замеряется JS (никакого ResizeObserver/polling):
  // раскладка сделана флекс-колонкой на весь экран в App.css.
  useEffect(() => {
    document.body.classList.add('app-no-scroll')
    return () => {
      document.body.classList.remove('app-no-scroll')
      audio.stopAudio()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Лента категорий: единый drag через Pointer Events для мыши и пальца.
  // На тачскринах (включая Яндекс Браузер) нативный pan-x уходил в выделение
  // текста, поэтому горизонталь ведём сами; вертикаль пробрасываем в .results.
  // Лента монтируется только при categoryCounts.length > 0, поэтому вешаем
  // обработчики через ref-колбэк, а не через categoryScrollRef.current в useEffect.
  const attachCategoryDrag = (el: HTMLDivElement | null) => {
    categoryScrollRef.current = el
    if (!el || (el as any).__catDragAttached) return
    ;(el as any).__catDragAttached = true
    // Единый drag через Pointer Events: горизонталь ведём сами на любом
    // устройстве (мышь и тач, включая Яндекс Браузер-тачскрины, где нативный
    // pan-x ленты уходил в выделение текста), вертикаль пробрасываем в .results.
    let activeId: number | null = null
    let hDir: 0 | 1 | -1 = 0 // 0 — не решено, 1 — горизонталь, -1 — вертикаль
    let startX = 0
    let startY = 0
    let startLeft = 0
    let lastY = 0
    let moved = false
    let vScrollEl: HTMLElement | null = null
    let vMoves: Array<{ y: number; t: number }> = []
    let vVel = 0
    // 🔒 Захват указателя берём ТОЛЬКО когда жест уже распознан как
    // перетаскивание (см. pointermove ниже). Если захватить указатель сразу на
    // pointerdown, браузер отправит pointerup в ленту, а click — в ближайшего
    // общего предка целей pointerdown/pointerup (Chrome, Яндекс Браузер,
    // Safari), т.е. в саму ленту вместо чипа. Тогда «нажатие на категорию»
    // вообще не срабатывало — ни мышью, ни пальцем.
    const capturePointer = (pointerId: number) => {
      try { el.setPointerCapture(pointerId) } catch { /* ignore */ }
    }
    const releasePointer = (pointerId: number) => {
      try { el.releasePointerCapture(pointerId) } catch { /* ignore */ }
    }
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (activeId !== null) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      activeId = e.pointerId
      hDir = 0
      moved = false
      startX = e.clientX
      startY = e.clientY
      lastY = e.clientY
      startLeft = el.scrollLeft
      vScrollEl = (resultsRef.current
        || (document.querySelector('.results') as HTMLElement | null))
      vVel = 0
      vMoves = [{ y: e.clientY, t: performance.now() }]
    })
    el.addEventListener('pointermove', (e: PointerEvent) => {
      if (activeId === null || e.pointerId !== activeId || !vScrollEl) return
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      if (hDir === 0) {
        // Ждём явный перевес, чтобы диагональный жест не улетал не туда.
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) + 6) hDir = 1
        else if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) + 8) hDir = -1
        else return
        el.classList.add('dragging')
        // Только теперь захватываем указатель: перетаскивание может уходить
        // за пределы ленты, но обычные нажатия на чипы остаются «кликами».
        capturePointer(e.pointerId)
      }
      moved = true
      if (hDir === 1) {
        el.scrollLeft = startLeft - dx
      } else {
        const delta = lastY - e.clientY
        lastY = e.clientY
        vScrollEl.scrollTop += delta
        const now = performance.now()
        vMoves.push({ y: e.clientY, t: now })
        if (vMoves.length > 6) vMoves.shift()
        if (vMoves.length >= 2) {
          const a = vMoves[0]
          const b = vMoves[vMoves.length - 1]
          const dt = Math.max(1, b.t - a.t)
          vVel = (a.y - b.y) / dt // px за мс, > 0 при свайпе вверх
        }
      }
      // Блокируем выделение/лупу и клик-«дребезг» во время тяги.
      e.preventDefault()
    })
    const stop = (e: PointerEvent) => {
      if (activeId === null || (e && e.pointerId !== activeId)) return
      const wasVertical = hDir === -1
      const target = vScrollEl
      const v = vVel
      const pointerId = activeId
      activeId = null
      hDir = 0
      // Снимаем захват явно: pointerup его и так отпускает, но pointercancel —
      // не всегда, а «залипший» захват снова ломает клики по чипам.
      releasePointer(pointerId)
      el.classList.remove('dragging')
      if (!wasVertical) return
      // Лёгкая инерция вертикального свайпа в .results (как нативный скролл).
      if (!target || !isFinite(v) || Math.abs(v) < 0.15) return
      let vv = Math.max(-3, Math.min(3, v))
      const step = () => {
        if (!target.isConnected) return
        target.scrollTop += vv * 16
        vv *= 0.94
        if (Math.abs(vv) > 0.05) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }
    el.addEventListener('pointerup', stop)
    el.addEventListener('pointercancel', stop)
    // Клик после перетаскивания не должен переключать фильтр.
    el.addEventListener('click', (e: MouseEvent) => {
      if (moved) {
        e.stopPropagation()
        e.preventDefault()
        moved = false
      }
    }, true)
  }

  if (loading) {
    return (
      <div className="container">
        <div className="results" aria-busy="true" aria-label="Загрузка словаря">
          {[0, 1, 2, 3, 4, 5].map(i => (
            <div className="skeleton-card" key={i} aria-hidden="true">
              <div className="skeleton-line skeleton-short" />
              <div className="skeleton-line skeleton-medium" />
              <div className="skeleton-line skeleton-long" />
            </div>
          ))}
          <span className="visually-hidden">Загрузка словаря...</span>
        </div>
      </div>
    )
  }

  if (loadError && words.length === 0) {
    return (
      <div className="container">
        <div className="state-block error-state" role="alert">
          <div className="state-icon" aria-hidden="true">⚠️</div>
          <h2>Не удалось загрузить словарь</h2>
          <p>Проверьте подключение к интернету и попробуйте ещё раз.</p>
          <button className="state-retry-btn" onClick={() => setReloadToken(t => t + 1)}>
            Повторить загрузку
          </button>
        </div>
      </div>
    )
  }

  // «Рунная раскладка» и «Рунный алфавит» — экраны, где шапка компактная
  // и логотип скрыт. Подрежим «Новых Рун» хранится в localStorage и остаётся
  // 'layout'/'alphabet' даже после возврата в «Словарь», поэтому смотрим
  // на оба состояния вместе: иначе логотип run_r пропадал бы в Словаре
  // после посещения этих подразделов.
  const isCompactRuneView =
    viewMode === 'runes' && (runesSubMode === 'layout' || runesSubMode === 'alphabet')

  return (
    <div className="container">
      {isOffline && (
        <div className="offline-banner" role="status">
          ⚠️ Нет интернета или слабое соединение !
        </div>
      )}
      <div className={`header${headerCollapsed ? ' header-collapsed' : ''}${isCompactRuneView ? ' header-layout-mode' : ''}`}>
        <button
          type="button"
          className="header-collapse-btn"
          onClick={() => setHeaderCollapsed(c => {
            const next = !c
            try {
              localStorage.setItem('home_header_collapsed', next ? '1' : '0')
            } catch { /* ignore */ }
            return next
          })}
          aria-expanded={!headerCollapsed}
          aria-label={headerCollapsed ? 'Развернуть шапку' : 'Свернуть шапку'}
          title={headerCollapsed ? 'Развернуть шапку' : 'Свернуть шапку'}
        >
          {headerCollapsed ? '▼' : '▲'}
        </button>
        {viewMode === 'dictionary' && (
          <>
            <button
              className={`listen-btn ${audio.isPlaying ? 'playing' : ''}`}
              onClick={audio.handleListenAll}
              disabled={!filtered.some(item => item.audio || item.audio2)}
            >
              {audio.isPlaying ? 'Стоп' : 'Слушать'}
            </button>
            <div className="play-mode">
              <label className="mode-label">
                <input
                  type="radio"
                  name="playMode"
                  value="sequential"
                  checked={playMode === 'sequential'}
                  onChange={() => setPlayMode('sequential')}
                />
                Подряд
              </label>
              <label className="mode-label">
                <input
                  type="radio"
                  name="playMode"
                  value="random"
                  checked={playMode === 'random'}
                  onChange={() => setPlayMode('random')}
                />
                Случайно
              </label>
            </div>
          </>
        )}
        {!isCompactRuneView && (
          <img
            src={`${import.meta.env.BASE_URL}images/run_r.png`}
            alt="Логотип"
            className={`logo ${runicSearchMode ? 'logo-runic-active' : ''}`}
            title={runicSearchMode ? 'Рунный ввод включён — нажмите, чтобы выключить' : 'Нажмите для рунного ввода в поиске'}
            onClick={() => setRunicSearchMode(m => !m)}
          />
        )}
        {/* Переключатель режима: Словарь / Новые Руны */}
        {user?.runesPaid && (
          <div className="view-toggle" role="group" aria-label="Режим отображения">
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === 'dictionary' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('dictionary')
                try { localStorage.setItem('home_view_mode', 'dictionary') } catch { /* ignore */ }
              }}
            >
              📚 Словарь
            </button>
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === 'runes' ? 'active' : ''}`}
              onClick={() => {
                setViewMode('runes')
                try { localStorage.setItem('home_view_mode', 'runes') } catch { /* ignore */ }
              }}
            >
              <img src={`${import.meta.env.BASE_URL}images/n_runy/runy/36_ЦЭРЭ.png`} alt="" className="rune-tab-icon" /> Новые Руны
            </button>
          </div>
        )}
        {/* Поиск по рунам нужен только в режиме списка карточек */}
        {viewMode === 'runes' && runesSubMode === 'cards' && (
          <div className="search-row runes-search">
            <div className="search-wrapper" style={{flex: 1}}>
              <input
                type="text"
                placeholder="Поиск по тексту..."
                aria-label="Поиск по рунам"
                value={runesSearchTerm}
                onChange={(e) => setRunesSearchTerm(e.target.value)}
                className={`search-input ${runicSearchMode ? 'runic-input' : ''}`}
              />
              {runesSearchTerm && (
                <button
                  className="search-clear-btn"
                  onClick={() => setRunesSearchTerm('')}
                  aria-label="Очистить поиск"
                  title="Очистить поиск"
                >
                  ❌
                </button>
              )}
            </div>
          </div>
        )}
        {viewMode === 'dictionary' && (
          <>
            <div className="filter-mode">
              <span className="filter-title">Сортировать:</span>
              <label className="mode-label">
                <input
                  type="radio"
                  name="sortMode"
                  value="order"
                  checked={sortMode === 'order'}
                  onChange={() => setSortMode('order')}
                />
                порядок
              </label>
              <label className="mode-label">
                <input
                  type="radio"
                  name="sortMode"
                  value="translation"
                  checked={sortMode === 'translation'}
                  onChange={() => setSortMode('translation')}
                />
                перевод
              </label>
              <label className="mode-label">
                <input
                  type="radio"
                  name="sortMode"
                  value="runes"
                  checked={sortMode === 'runes'}
                  onChange={() => setSortMode('runes')}
                />
                Руны
              </label>
              <label className="mode-label" title="Сначала точные совпадения и совпадения в слове">
                <input
                  type="radio"
                  name="sortMode"
                  value="relevance"
                  checked={sortMode === 'relevance'}
                  onChange={() => setSortMode('relevance')}
                />
                совпадение
              </label>
            </div>
            {hasSharedDictionaryAccess && (
              <div className="dictionary-source-mode">
                <span className="filter-title">Словари:</span>
                <label className="mode-label">
                  <input
                    type="radio"
                    name="dictionarySourceFilter"
                    value="all"
                    checked={dictionarySourceFilter === 'all'}
                    onChange={() => setDictionarySourceFilter('all')}
                  />
                  все
                </label>
                <label className="mode-label">
                  <input
                    type="radio"
                    name="dictionarySourceFilter"
                    value="personal"
                    checked={dictionarySourceFilter === 'personal'}
                    onChange={() => setDictionarySourceFilter('personal')}
                  />
                  свой
                </label>
                <label className="mode-label">
                  <input
                    type="radio"
                    name="dictionarySourceFilter"
                    value="shared"
                    checked={dictionarySourceFilter === 'shared'}
                    onChange={() => setDictionarySourceFilter('shared')}
                  />
                  основной
                </label>
              </div>
            )}
            <div className="search-row dictionary-search">
              <button className="filter-btn" onClick={() => setShowFilterModal(true)}>
                <span className="filter-label">Фильтр</span>
                {selectedFilters.length > 0 && <span className="filter-badge" aria-hidden>{selectedFilters.length}</span>}
              </button>
              <div className="search-wrapper" style={{flex: 1}} ref={searchWrapperRef}>
                <input
                  type="text"
                  placeholder="Поиск по словарю..."
                  aria-label="Поиск по словарю"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addSearchHistory(searchTerm) }}
                  className={`search-input ${runicSearchMode ? 'runic-input' : ''}`}
                />
                <button
                  type="button"
                  className={`search-options-btn ${showSearchOptions ? 'active' : ''}`}
                  onClick={() => setShowSearchOptions(v => !v)}
                  aria-label="Расширенный поиск"
                  aria-expanded={showSearchOptions}
                  title="Расширенный поиск: поля, логика слов, ё/е, аудио, история"
                >
                  ⚙
                </button>
                {searchTerm && (
                  <button
                    className="search-clear-btn"
                    onClick={() => setSearchTerm('')}
                    aria-label="Очистить поиск"
                    title="Очистить поиск"
                  >
                    ❌
                  </button>
                )}
                {showSearchOptions && (
                  <div className="search-options-panel" role="dialog" aria-label="Расширенный поиск">
                    <div className="search-options-group">
                      <div className="search-options-title">Искать в</div>
                      <div className="search-options-chips" role="group" aria-label="Область поиска">
                        {SCOPE_OPTIONS.map(({ value, label }) => (
                          <button
                            key={value}
                            type="button"
                            className={`search-option-chip ${searchOptions.scope === value ? 'active' : ''}`}
                            aria-pressed={searchOptions.scope === value}
                            onClick={() => updateSearchOption('scope', value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="search-options-group">
                      <div className="search-options-title">Несколько слов</div>
                      <div className="search-options-chips" role="group" aria-label="Режим поиска">
                        {MODE_OPTIONS.map(({ value, label, title }) => (
                          <button
                            key={value}
                            type="button"
                            title={title}
                            className={`search-option-chip ${searchOptions.mode === value ? 'active' : ''}`}
                            aria-pressed={searchOptions.mode === value}
                            onClick={() => updateSearchOption('mode', value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="search-options-checks">
                      <label className="search-option-check">
                        <input
                          type="checkbox"
                          checked={searchOptions.wholeWords}
                          onChange={(e) => updateSearchOption('wholeWords', e.target.checked)}
                        />
                        Целые слова
                      </label>
                      <label className="search-option-check">
                        <input
                          type="checkbox"
                          checked={searchOptions.ignoreYo}
                          onChange={(e) => updateSearchOption('ignoreYo', e.target.checked)}
                        />
                        Не различать ё/е
                      </label>
                      <label className="search-option-check">
                        <input
                          type="checkbox"
                          checked={searchOptions.onlyWithAudio}
                          onChange={(e) => updateSearchOption('onlyWithAudio', e.target.checked)}
                        />
                        Только с аудио
                      </label>
                    </div>
                    {searchHistory.length > 0 && (
                      <div className="search-options-group">
                        <div className="search-options-title">
                          Недавние запросы
                          <button
                            type="button"
                            className="search-history-clear"
                            onClick={() => setSearchHistory([])}
                          >
                            Очистить
                          </button>
                        </div>
                        <div className="search-history-list">
                          {searchHistory.map(q => (
                            <button
                              key={q}
                              type="button"
                              className="search-history-chip"
                              title={`Повторить запрос «${q}»`}
                              onClick={() => { setSearchTerm(q); setShowSearchOptions(false) }}
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="search-options-footer">
                      <span className="search-options-hint">Enter — сохранить в историю</span>
                      <button type="button" className="search-options-reset" onClick={resetSearchOptions}>
                        Сбросить настройки
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
        <div className="header-actions">
          {viewMode === 'dictionary' && (
            <>
              <div className="dictionary-stats" title="Количество карточек в словарях">
                <span>Личных: {dictionaryStats.personal}</span>
                <span>Всего: {dictionaryStats.total}</span>
              </div>
              <div className="favorites-block">
                <button
                  className={`favorites-toggle ${showOnlyFavorites ? 'active' : ''}`}
                  aria-label={showOnlyFavorites ? 'Показывать все карточки' : 'Показывать только избранное'}
                  aria-pressed={showOnlyFavorites}
                  title={showOnlyFavorites ? 'Показывать все' : 'Показывать только избранное'}
                  onClick={() => setShowOnlyFavorites(s => !s)}
                >
                  {showOnlyFavorites ? '❤️' : '🤍'}
                  <span className="fav-count">{favorites.size}</span>
                </button>
                <div
                  className="fav-status"
                  role="status"
                  aria-label={favoritesSyncStatus === 'error' ? 'Ошибка синхронизации избранного' : favoritesSyncStatus === 'saving' ? 'Сохранение избранного' : 'Избранное синхронизировано'}
                  title={favoritesSyncStatus === 'error' ? 'Ошибка синхронизации. Нажмите, чтобы попытаться снова.' : favoritesSyncStatus === 'saving' ? 'Сохраняется...' : 'Синхронизировано'}
                  onClick={async () => {
                    if (!user || !user.email) return
                    setFavoritesSyncStatus('saving')
                    try {
                      const now = new Date().toISOString()
                      const ok = await updateFavoritesForUser(user.email, Array.from(favorites), now)
                      setFavoritesSyncStatus(ok ? 'idle' : 'error')
                      if (ok) {
                        // удачное сохранение — снимаем локальную копию, чтобы она не блокировала чтение с сервера
                        try { localStorage.removeItem(`favorites:${user.email}`) } catch { /* ignore */ }
                      }
                    } catch (e) {
                      console.error('Manual sync failed', e)
                      setFavoritesSyncStatus('error')
                    }
                  }}
                >
                  {favoritesSyncStatus === 'saving' ? '…' : favoritesSyncStatus === 'error' ? '⚠' : '✓'}
                </div>
              </div>
            </>
          )}
          <button className="header-admin-btn" type="button" onClick={() => { window.open(`${window.location.origin}${window.location.pathname}#/admin`, '_blank', 'noopener,noreferrer') }}>
            Админка
          </button>
          <ThemeToggle />
          <button className="logout-btn-user" onClick={handleLogout}>
            👤 {user?.email?.split('@')[0]} <br/> <small>Выйти</small>
          </button>
        </div>
      </div>

      {viewMode === 'dictionary' ? (
        <>
          <FilterModal
            open={showFilterModal}
            categories={categories}
            selectedFilters={selectedFilters}
            onToggleFilter={toggleFilter}
            onApply={applyFilters}
            onClose={() => setShowFilterModal(false)}
            onReset={() => { clearFilters(); applyFilters() }}
          />

          {categoryCounts.length > 0 && (
            <div className="category-stats" aria-label="Статистика по категориям" role="region">
              <span className="category-stats-title" aria-hidden="true">Категории:</span>
              <div className="category-stats-scroll" ref={attachCategoryDrag} role="list" aria-label="Фильтры по категориям">
              {categoryCounts.map(({ id, name, count }) => (
                <button
                  key={id}
                  type="button"
                  role="listitem"
                  className={`category-stat-chip ${selectedFilters.includes(id) ? 'active' : ''}`}
                  aria-pressed={selectedFilters.includes(id)}
                  title={selectedFilters.includes(id) ? 'Снять фильтр по категории' : 'Показать только эту категорию'}
                  onClick={() => toggleFilter(id)}
                >
                  {name} <b>{count}</b>
                </button>
              ))}
              </div>
            </div>
          )}

          {(hasQuery || searchOptions.onlyWithAudio) && (
            <div className="search-summary" role="status" aria-live="polite">
              <span className="search-summary-count">Найдено: {filtered.length} из {words.length}</span>
              {searchOptions.scope !== 'all' && (
                <span className="search-summary-tag">{SCOPE_OPTIONS.find(o => o.value === searchOptions.scope)?.label}</span>
              )}
              {searchOptions.mode !== 'all' && hasQuery && (
                <span className="search-summary-tag">{MODE_OPTIONS.find(o => o.value === searchOptions.mode)?.label}</span>
              )}
              {searchOptions.wholeWords && <span className="search-summary-tag">целые слова</span>}
              {!searchOptions.ignoreYo && <span className="search-summary-tag">ё ≠ е</span>}
              {searchOptions.onlyWithAudio && <span className="search-summary-tag">с аудио</span>}
              <button
                type="button"
                className="search-summary-reset"
                onClick={() => {
                  setSearchTerm('')
                  clearFilters()
                  setShowOnlyFavorites(false)
                  setDictionarySourceFilter('all')
                  resetSearchOptions()
                }}
              >
                Сбросить всё
              </button>
            </div>
          )}

          <div className="results" ref={resultsRef}>
            {filtered.length > 0 ? (
              <>
                {virtual.topPad > 0 && <div style={{ height: virtual.topPad }} aria-hidden="true" />}
                {visibleFiltered.map(item => (
                  <WordCard
                    key={`${item.__dictionarySource || 'personal'}:${item.id}`}
                    item={item}
                    categories={categories}
                    searchTerm={deferredSearchTerm}
                    highlightOptions={highlightOptions}
                    isFavorite={favorites.has(String(item.id))}
                    onToggleFavorite={() => toggleFavorite(item.id)}
                    onPlayAudio={audio.handleSingleAudio}
                    onScrollTop={scrollResultsToTop}
                  />
                ))}
                {virtual.bottomPad > 0 && <div style={{ height: virtual.bottomPad }} aria-hidden="true" />}
                <div className="results-virtual-status" style={{ padding: '8px 0 16px', textAlign: 'center', opacity: 0.75, fontSize: 12 }}>
                  Показано {Math.min(virtual.end, filtered.length)} из {filtered.length}
                </div>
              </>
            ) : (
              <div className="state-block empty-state">
                <div className="state-icon" aria-hidden="true">🔍</div>
                <h2>{words.length === 0 ? 'Словарь пуст' : 'Ничего не найдено'}</h2>
                <p>
                  {words.length === 0
                    ? 'В словаре пока нет записей.'
                    : 'По вашему запросу ничего не нашлось. Попробуйте изменить поиск или фильтры.'}
                </p>
                {(searchTerm || selectedFilters.length > 0 || showOnlyFavorites) && (
                  <button
                    className="state-reset-btn"
                    onClick={() => { setSearchTerm(''); clearFilters(); setShowOnlyFavorites(false); resetSearchOptions() }}
                  >
                    Сбросить поиск и фильтры
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className={`runes-dictionary-section${runesSubMode === 'layout' ? ' runes-layout-active' : ''}`} ref={runesSectionRef}>
          <div className="runes-sub-toggle" role="group" aria-label="Подраздел рун">
            <button
              type="button"
              className={`runes-sub-toggle-btn ${runesSubMode === 'cards' ? 'active' : ''}`}
              aria-pressed={runesSubMode === 'cards'}
              aria-label="Новые Руны"
              title="Новые Руны"
              onClick={() => {
                setRunesSubMode('cards')
                try { localStorage.setItem('home_runes_submode', 'cards') } catch { /* ignore */ }
              }}
            >
              <img src={`${import.meta.env.BASE_URL}images/n_runy/runy/36_ЦЭРЭ.png`} alt="" className="rune-tab-icon" /> Новые Руны
            </button>
            <button
              type="button"
              className={`runes-sub-toggle-btn ${runesSubMode === 'alphabet' ? 'active' : ''}`}
              aria-pressed={runesSubMode === 'alphabet'}
              aria-label="Рунный алфавит"
              title="Рунный алфавит"
              onClick={() => {
                setRunesSubMode('alphabet')
                try { localStorage.setItem('home_runes_submode', 'alphabet') } catch { /* ignore */ }
              }}
            >
              <img src={`${import.meta.env.BASE_URL}images/n_runy/runy/6_АЗ.png`} alt="" className="rune-tab-icon" /> Алфавит
            </button>
            <button
              type="button"
              className={`runes-sub-toggle-btn ${runesSubMode === 'layout' ? 'active' : ''}`}
              aria-pressed={runesSubMode === 'layout'}
              aria-label="Рунная раскладка"
              title="Рунная раскладка"
              onClick={() => {
                setRunesSubMode('layout')
                try { localStorage.setItem('home_runes_submode', 'layout') } catch { /* ignore */ }
              }}
            >
              <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" className="rune-tab-icon" /> Рунная раскладка
            </button>
          </div>
          {runesSubMode === 'layout' ? (
            <RuneLayout user={user} onUserUpdate={onUserUpdate} />
          ) : runesSubMode === 'alphabet' ? (
            <RuneAlphabet runes={runes} />
          ) : Array.isArray(runes) && runes.length > 0 ? (
            filteredRunes.length > 0 ? (
              <>
                <div className="runes-list-cards">
                  {filteredRunes.map((r, i) => (
                    <RuneCard key={r.id || r.name} rune={r} highlight={runesSearchTerm} runicMode={runicSearchMode} animationIndex={i} />
                  ))}
                </div>
                <ScrollTopButton />
              </>
            ) : (
              <div className="state-block empty-state">
                <div className="state-icon" aria-hidden="true">🔍</div>
                <h2>Ничего не найдено</h2>
                <p>По запросу «{runesSearchTerm}» руны не найдены.</p>
                <button className="state-reset-btn" onClick={() => setRunesSearchTerm('')}>
                  Сбросить поиск
                </button>
              </div>
            )
          ) : (
            <div className="state-block empty-state">
              <div className="state-icon" aria-hidden="true">🧿</div>
              <h2>Рун пока нет</h2>
              <p>Новые руны скоро появятся.</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
