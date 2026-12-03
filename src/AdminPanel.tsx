import { useState, useEffect, useMemo, useRef, useCallback, startTransition } from 'react'
import { verifyAdmin, verifyUser, getDictionary, addWord, updateWord, deleteWord, moveWordUp, moveWordDown, moveWordToTop, moveWordToBottom, moveWordToPosition, getUsers, updateUser, blockUser, unblockUser, deleteUser, logoutAllDevices, unbindDevice, getLogs, clearLogs, getCategories, addCategory, updateCategory, deleteCategory, moveCategoryUp, moveCategoryDown, moveCategoryToTop, addPersonalCategory, deletePersonalCategory, getRunes, addRune, updateRune, deleteRune, moveRuneUp, moveRuneDown, moveRuneToTop, moveRuneToEnd, ensureUserDictionaryFile, uploadAudioFile, deleteAudioFile, uploadImageFile, deleteImageFile, buildImageUrl, invalidateImageCache, migrateAllFiles, checkFilesEncryptionStatus, decryptFiles, encryptFiles, emailToFolderName, importDictionary, humanizeImportError, normalizeImportIds, removeCategoryFromAllWords, flushOfflineChanges, collectAudioUrls, precacheUrls } from './githubApi'
import DictionaryTab from './components/admin/DictionaryTab'
import RunesTab from './components/admin/RunesTab'
import { isOnline, cacheDictionaryForOffline, getCachedDictionary, getCachedCategories, getCachedRunes, cacheRunesForOffline } from './api/offline'
import CategoriesTab from './components/admin/CategoriesTab'
import UsersTab from './components/admin/UsersTab'
import LogsTab from './components/admin/LogsTab'
import SecurityTab from './components/admin/SecurityTab'
import WordItem from './components/admin/WordItem'
import ThemeToggle from './components/ThemeToggle'
import { RUNES_IMAGE_DIR } from './api/constants'
import { useScrollRestoration } from './hooks/useScrollRestoration'
import { useAudioRecorder, type RecordTarget } from './hooks/useAudioRecorder'
import './AdminPanel.css'

const getSavedAdmin = () => {
  const savedAdmin = localStorage.getItem('adminUser')
  if (!savedAdmin) return null

  try {
    const parsed = JSON.parse(savedAdmin)
    if (parsed?.role !== 'admin') {
      localStorage.removeItem('adminUser')
      return null
    }
    return parsed
  } catch (e) {
    console.error('Error parsing adminUser:', e)
    localStorage.removeItem('adminUser')
    return null
  }
}

// 🗂 Вкладки админки, недоступные обычному пользователю (restricted-режим):
// он видит только свой словарь. Ключ admin_active_tab общий для браузера —
// без этой проверки пользователь увидел бы секцию, открытую раньше админом
// (например, «Пользователи» с поиском и фильтрами).
const ADMIN_ONLY_TABS = ['runes', 'categories', 'users', 'logs', 'security']

// Сотни карточек в DOM — главный источник задержки при вводе: даже при
// мемоизации сетки поиск/подсветка перерисовывала все 900+ элементов.
// Показываем порцию и догружаем остальное по кнопке.
const WORDS_PAGE_SIZE = 100

/** Выполнить тяжёлую фоновую работу, когда браузер свободен. */
const runWhenIdle = (fn: () => void): (() => void) => {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    const idleWindow = window as Window & {
      requestIdleCallback: (cb: IdleRequestCallback, options?: IdleRequestOptions) => number
      cancelIdleCallback: (handle: number) => void
    }
    const handle = idleWindow.requestIdleCallback(() => fn(), { timeout: 3000 })
    return () => idleWindow.cancelIdleCallback(handle)
  }
  const handle = setTimeout(fn, 0)
  return () => clearTimeout(handle)
}

function isTabAllowed(tab: string, restricted: boolean): boolean {
  return !restricted || !ADMIN_ONLY_TABS.includes(tab)
}

// Ищем карточку в полном списке: у оплаченного пользователя id общего и
// личного словарей могут совпадать, поэтому личные слова приоритетнее.
const findWordIndexById = (arr: any[], id: unknown): number => {
  const key = String(id)
  let idx = arr.findIndex(w => String(w?.id) === key && w?.__dictionarySource !== 'shared')
  if (idx === -1) idx = arr.findIndex(w => String(w?.id) === key)
  return idx
}

function AdminPanel({ currentUser, onAdminLogin, onAdminLogout }) {
  const [adminUser, setAdminUser] = useState(getSavedAdmin)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [words, setWords] = useState<any[]>([])
  const [users, setUsers] = useState<any[]>([])
  const [logs, setLogs] = useState<any[]>([])
  const [activeTab, setActiveTab] = useState(() => {
    let saved = 'dictionary'
    try {
      saved = localStorage.getItem('admin_active_tab') || 'dictionary'
    } catch {
      saved = 'dictionary'
    }
    // Restricted-пользователю доступен только «Словарь»: если в хранилище
    // осталась вкладка, открытую админом («Пользователи», «Логи»…), открываем словарь.
    const restricted = adminUser?.role !== 'admin' && currentUser?.role === 'user'
    return isTabAllowed(saved, restricted) ? saved : 'dictionary'
  })

  // 💾 Сохраняем активную вкладку, чтобы при обновлении страницы оставаться на ней же.
  useEffect(() => {
    try {
      localStorage.setItem('admin_active_tab', activeTab)
    } catch { /* ignore */ }
  }, [activeTab])
  const [editingId, setEditingId] = useState(null)
  const [userEditingId, setUserEditingId] = useState(null)
  const [userFormData, setUserFormData] = useState({ email: '', role: 'user', paid: false, runesPaid: false })
  const [userSaving, setUserSaving] = useState(false)
  const [audioUploading, setAudioUploading] = useState('')
  // 🎤 Запись аудио с микрофона (вкладка «Словарь»): после остановки Blob загружается в public/audio/
  const { isRecording, handleStartRecording } = useAudioRecorder()
  const currentAudioRef = useRef<HTMLAudioElement | null>(null)
  // Номер текущей попытки воспроизведения: запоздавший сбой (error/отклонённый
  // play) у уже остановленного или заменённого файла не поднимает второй плеер —
  // иначе при повторном ▶️ слышно задвоенный звук
  const playTokenRef = useRef(0)
  const msgTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [message, setMessage] = useState<{ text: string; type?: string } | ''>('')

  const showMessage = useCallback((text, type = 'success', ms = 4000) => {
    setMessage({ text, type })
    if (msgTimeoutRef.current) clearTimeout(msgTimeoutRef.current)
    msgTimeoutRef.current = setTimeout(() => setMessage(''), ms)
  }, [])

  const [formData, setFormData] = useState({
    word: '', transcription: '', translation: '', category: [],
    example: '', example2: '', transcription2: '',
    audio: '', audio2: '', textAlign: 'center'
  })
  const [runes, setRunes] = useState<any[]>([])
  const [runeEditingId, setRuneEditingId] = useState(null)
  // 🖼️ Картинка руны, только что загруженная в этой сессии: путь + метка времени.
  // По ней превью берёт raw-URL с кэш-бастером (см. RunesTab) — иначе под тем же
  // именем файла и Pages, и Service Worker ещё отдают старую версию.
  const [runeImageFresh, setRuneImageFresh] = useState<{ path: string, ts: number } | null>(null)
  const [runeFormData, setRuneFormData] = useState({
    name: '', graphic: '', letter: '', image: '', imageUpdatedAt: 0, power: '', keywords: '', description: '', textAlign: 'center'
  })
  const [loading, setLoading] = useState(false)
  // Счётчик фоновых сохранений карточек: форма не блокируется, но пользователь
  // видит, что запись ещё идёт. Порядок ответов не важен — применяем только
  // последнюю правку для этой карточки.
  const [savingWordsCount, setSavingWordsCount] = useState(0)
  // Токены ведутся по id карточки: ошибка старой правки не должна отменять
  // более свежую правку другой карточки.
  const wordSaveSeqRef = useRef(0)
  const wordSaveTokensRef = useRef(new Map<any, number>())
  const [error, setError] = useState('')
  // 🕐 Ошибка/предупреждение в форме не должно висеть вечно: раньше баннер
  // (например, «Такая категория уже есть») оставался навсегда до submit или
  // перезагрузки. Снимаем автоматически через 10 секунд.
  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => setError(''), 10_000)
    return () => clearTimeout(timer)
  }, [error])
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' && !navigator.onLine)
  const [searchTerm, setSearchTerm] = useState('')
  // Значение поля поиска обновляется сразу, а фильтрация — с небольшой
  // задержкой: иначе каждый символ перерисовывал все 900+ карточек.
  const [committedSearch, setCommittedSearch] = useState('')
  // Сколько карточек отрисовано одновременно. Полный словарь (>900) в DOM
  // тормозит ввод даже при мемоизации — показываем по порциям.
  const [visibleWordsLimit, setVisibleWordsLimit] = useState(WORDS_PAGE_SIZE)
  // true — показываем последнюю порцию (переход «К последней»), а не первую.
  const [visibleFromEnd, setVisibleFromEnd] = useState(false)
  const pendingWordsScrollRef = useRef<'top' | 'bottom' | null>(null)

  // Обновление сетки помечаем как переход: поле ввода остаётся отзывчивым,
  // даже если React ещё пересобирает видимые карточки с подсветкой.
  const commitSearch = useCallback((value: string) => {
    startTransition(() => {
      setCommittedSearch(value)
      setVisibleWordsLimit(WORDS_PAGE_SIZE)
      setVisibleFromEnd(false)
    })
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => commitSearch(searchTerm.trim().toLowerCase()), 150)
    return () => clearTimeout(timer)
  }, [searchTerm, commitSearch])

  const changeSearchTerm = useCallback((value: string) => {
    setSearchTerm(value)
    if (!value) commitSearch('')
  }, [commitSearch])

  const [userSearchTerm, setUserSearchTerm] = useState('')
  const [userPaymentFilter, setUserPaymentFilter] = useState('all')
  const [userRoleFilter, setUserRoleFilter] = useState('all')
  const wordsListRef = useRef(null)
  // Фоновые рефреши могут пересекаться: применяем только последний результат.
  const wordsRefreshSeqRef = useRef(0)
  // Актуальный список слов для обработчиков без зависимости от него:
  // иначе handleDelete менялся бы на каждое изменение словаря и ломал memo.
  const wordsRef = useRef(words)
  wordsRef.current = words

  // 💾 Сохраняем/восстанавливаем позицию прокрутки списка слов при обновлении страницы
  useScrollRestoration(wordsListRef, 'scroll_admin_words', [words.length])

  // Active user: admins get full panel, regular users get restricted dictionary-only panel.
  const activeUser = (adminUser && adminUser.role === 'admin') ? adminUser : (currentUser && ['admin', 'user'].includes(currentUser.role) ? currentUser : null)
  // A non-admin (regular) user is restricted and should not be treated as admin here
  const isRestrictedUser = activeUser?.role === 'user'

  // После замены словаря/смены пользователя показываем снова первую порцию.
  useEffect(() => {
    setVisibleWordsLimit(WORDS_PAGE_SIZE)
    setVisibleFromEnd(false)
    pendingWordsScrollRef.current = null
  }, [words.length, activeUser?.email])

  // 🛡 Страховка на случай смены активного пользователя без перезагрузки:
  // если текущая вкладка недоступна restricted-пользователю — возвращаемся
  // на «Словарь», чтобы не показывать остатки чужой секции (и не перезаписывать
  // чужую вкладку в общем ключе хранилища).
  useEffect(() => {
    if (!isTabAllowed(activeTab, isRestrictedUser)) setActiveTab('dictionary')
  }, [activeTab, isRestrictedUser])

  const getAudioSrc = useCallback((fileName, userFolder) => {
    if (!fileName) return ''
    // Локальный URL (same-origin public/audio/) — кэшируется SW и играет оффлайн
    const base = `${import.meta.env.BASE_URL}audio/`
    if (fileName.includes('/')) return `${base}${fileName}`
    if (userFolder) return `${base}${userFolder}/${fileName}`
    return `${base}${fileName}`
  }, [])

  // Резервный URL на raw.githubusercontent — для свежезагруженных файлов,
  // которые ещё не попали в собранный сайт
  const getRawAudioSrc = useCallback((fileName, userFolder) => {
    if (!fileName) return ''
    const base = 'https://raw.githubusercontent.com/kodan76-creator/runy-dic/main/public/audio/'
    if (fileName.includes('/')) return `${base}${fileName}`
    if (userFolder) return `${base}${userFolder}/${fileName}`
    return `${base}${fileName}`
  }, [])

  const stopAudio = useCallback(() => {
    // Отменяет запоздавшую ошибку/откат на raw для остановленного файла
    playTokenRef.current++
    if (currentAudioRef.current) {
      currentAudioRef.current.pause()
      currentAudioRef.current.currentTime = 0
      currentAudioRef.current = null
    }
  }, [])

  const playAudioFile = useCallback((fileName) => {
    stopAudio()
    // Админ — общий словарь (audio в корне public/audio/), пользователь — личный (audio/{emailFolder}/)
    const userFolder = isRestrictedUser && activeUser?.email ? emailToFolderName(activeUser.email) : ''
    const localSrc = getAudioSrc(fileName, userFolder)
    const rawSrc = getRawAudioSrc(fileName, userFolder)
    const fail = () => showMessage(`❌ Файл «${fileName}» не найден на сервере`, 'error')
    // Пробуем локальный URL (кэшируется SW и играет оффлайн); если файл ещё
    // не в сборке сайта — откатываемся на raw.githubusercontent.
    // Новая попытка отменяет запоздавший откат на raw у предыдущей
    const token = ++playTokenRef.current
    const isCurrent = () => token === playTokenRef.current
    const attempt = (src) => {
      // Файл остановили или запустили заново — эта попытка уже неактуальна
      if (!isCurrent()) return
      const audio = new Audio(src)
      currentAudioRef.current = audio
      let settled = false
      const finish = () => { if (currentAudioRef.current === audio) currentAudioRef.current = null }
      // error и отклонённый play() приходят вместе — откат на raw ровно один раз
      const onError = () => {
        if (settled || !isCurrent()) return
        settled = true
        finish()
        if (src === localSrc && rawSrc && src !== rawSrc) attempt(rawSrc)
        else fail()
      }
      const onEnded = () => { if (settled) return; settled = true; finish() }
      audio.addEventListener('ended', onEnded, { once: true })
      audio.addEventListener('error', onError, { once: true })
      audio.play().catch(onError)
    }
    attempt(localSrc)
  }, [stopAudio, getAudioSrc, getRawAudioSrc, isRestrictedUser, activeUser, showMessage])

  const scrollWordsToTop = useCallback(() => {
    const el = wordsListRef.current || document.querySelector('.words-list')
    const isMobile = (typeof window !== 'undefined') && (window.innerWidth <= 768 || /Mobi|Android/i.test(navigator.userAgent))

    try {
      if (el) {
        const canScroll = el.scrollHeight > el.clientHeight
        if (canScroll && typeof el.scrollTo === 'function') {
          el.scrollTo({ top: 0, behavior: 'smooth' })
          return
        }

        // Try bringing the container (or its first child) to viewport
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
          return
        }
        const firstChild = el.firstElementChild || el
        if (firstChild && typeof firstChild.scrollIntoView === 'function') {
          firstChild.scrollIntoView({ behavior: 'smooth', block: 'start' })
          return
        }
      }

      // Try scrolling document/window
      if (document.documentElement && typeof document.documentElement.scrollTo === 'function') {
        document.documentElement.scrollTo({ top: 0, behavior: 'smooth' })
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })

      // If still on mobile and admin-panel blocks scrolling via CSS overflow hidden, temporarily allow it
      const adminPanel = document.querySelector('.admin-panel') as HTMLElement | null
      if (isMobile && adminPanel && getComputedStyle(adminPanel).overflow === 'hidden') {
        const prev = adminPanel.style.overflow
        adminPanel.style.overflow = 'auto'
        // allow layout update then smooth scroll
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'smooth' })
        })
        setTimeout(() => { adminPanel.style.overflow = prev }, 600)
      }
    } catch {
      // last resort
      try { window.scrollTo({ top: 0 }) } catch { /* ignore */ }
    }
  }, [])

  // Переход к краю списка карточек. Прокручиваем сам контейнер .words-list —
  // страница при этом остаётся на месте, а не дёргается целиком.
  const scrollWordsToEdge = useCallback((edge: 'top' | 'bottom') => {
    const el = (wordsListRef.current || document.querySelector('.words-list')) as HTMLElement | null
    const canScrollList = Boolean(el && el.scrollHeight > el.clientHeight &&
      /auto|scroll/.test(getComputedStyle(el).overflowY))
    // На десктопе прокручивается .words-list, на мобильном он растёт вместе
    // со страницей — там двигаем документ целиком.
    const target = canScrollList ? el : (document.scrollingElement || document.documentElement) as HTMLElement | null
    if (!target) return
    const top = edge === 'bottom'
      ? Math.max(0, target.scrollHeight - target.clientHeight)
      : 0
    try { target.scrollTop = top } catch { /* jsdom / не прокручиваемый контейнер */ }
  }, [])
  const [authLoading, setAuthLoading] = useState(false)

  // Миграция шифрования
  const [migrationLoading, setMigrationLoading] = useState(false)
  const [migrationResult, setMigrationResult] = useState<any[] | null>(null)
  const [filesStatus, setFilesStatus] = useState<any[]>([])
  const [filesStatusLoading, setFilesStatusLoading] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState(new Set())
  const [decryptLoading, setDecryptLoading] = useState(false)
  const [decryptResult, setDecryptResult] = useState<any[] | null>(null)
  const [encryptLoading, setEncryptLoading] = useState(false)
  const [encryptResult, setEncryptResult] = useState<any[] | null>(null)

  // Categories
  const [categories, setCategories] = useState<any[]>([])
  const [categoryForm, setCategoryForm] = useState({ name: '', description: '' })
  const [catEditingId, setCatEditingId] = useState(null)

  // Кэш и прогрев аудио не нужны для отрисовки: делаем их после кадра,
  // чтобы JSON на 1 МБ не блокировал ввод и прокрутку.
  const scheduleDictionaryBackgroundWork = useCallback((arr: any[]) => {
    if (!activeUser?.email) return
    // JSON.stringify/запись ~1 МБ в localStorage заметно тормозит ввод, если
    // попадает в тот же кадр. Откладываем до простоя браузера.
    return runWhenIdle(() => {
      // Для обычного пользователя помечаем слова личными, чтобы на странице
      // пользователя счётчик «Личных» считался корректно.
      const cacheArr = isRestrictedUser
        ? arr.map(w => ({ ...w, __dictionarySource: 'personal' }))
        : arr
      cacheDictionaryForOffline(activeUser.email, cacheArr)
      const audioFolder = isRestrictedUser ? emailToFolderName(activeUser.email) : ''
      precacheUrls(collectAudioUrls(arr, audioFolder))
    })
  }, [activeUser, isRestrictedUser])

  const loadWords = useCallback(async () => {
    setLoading(true)
    try {
      const dictionaryOwner = isRestrictedUser ? activeUser?.email : activeUser
      const { data, ok } = await getDictionary(dictionaryOwner)
      const arr = Array.isArray(data) ? data : []
      const offlineNow = !isOnline()
      const fetchFailed = ok === false
      // getDictionary не выбрасывает ошибку при отсутствии сети — возвращает
      // пустые данные. Поэтому явно проверяем статус сети и берём кэш.
      if ((offlineNow || fetchFailed) && arr.length === 0 && activeUser?.email) {
        // Оффлайн: показать словарь из кэша
        const cached = getCachedDictionary(activeUser.email)
        if (Array.isArray(cached)) {
          setWords(cached)
          setIsOffline(true)
          // Категории тоже берём из кэша, иначе вместо названий будут ID
          const cachedCats = getCachedCategories(activeUser.email)
          if (Array.isArray(cachedCats)) setCategories(cachedCats)
          // Прогреваем аудио из кэша, чтобы оно играло офлайн
          const audioFolder = isRestrictedUser && activeUser?.email ? emailToFolderName(activeUser.email) : ''
          runWhenIdle(() => precacheUrls(collectAudioUrls(cached, audioFolder)))
        } else {
          setError('Нет интернета. Словарь не загружен — оффлайн-копия ещё не сохранена.')
        }
      } else {
        setWords(arr)
        setIsOffline(false)
        setError('')
        scheduleDictionaryBackgroundWork(arr)
      }
    } catch (err) {
      setError('Ошибка: ' + err.message)
      // 🌐 Оффлайн: пробуем кэш
      if (activeUser?.email) {
        const cached = getCachedDictionary(activeUser.email)
        if (Array.isArray(cached)) {
          setWords(cached)
          setIsOffline(true)
        }
      }
    }
    setLoading(false)
  }, [isRestrictedUser, activeUser, setLoading, setWords, setError, setIsOffline, scheduleDictionaryBackgroundWork])

  // Тихий рефреш после записи: локальное состояние уже обновлено оптимистично,
  // поэтому достаточно одного чтения — без повторов и JSON.stringify 1 МБ.
  const refreshWordsAfterWrite = useCallback(async () => {
    const seq = ++wordsRefreshSeqRef.current
    if (!isOnline()) {
      if (activeUser?.email) {
        const cached = getCachedDictionary(activeUser.email)
        if (Array.isArray(cached) && seq === wordsRefreshSeqRef.current) setWords(cached)
      }
      return
    }
    try {
      const dictionaryOwner = isRestrictedUser ? activeUser?.email : activeUser
      const { data, ok } = await getDictionary(dictionaryOwner)
      if (!Array.isArray(data) || (ok === false && data.length === 0)) return
      if (seq !== wordsRefreshSeqRef.current) return
      setWords(data)
      scheduleDictionaryBackgroundWork(data)
    } catch { /* оптимистичное состояние уже применено */ }
  }, [isRestrictedUser, activeUser, scheduleDictionaryBackgroundWork])

  // ⚡ Оптимистичные правки: карточка отвечает на действие сразу, не дожидаясь
  // ответа GitHub. Фоновая перезагрузка потом сверяет результат.
  const applyLocalMove = useCallback((id, kind, position?) => {
    setWords(prev => {
      const arr = [...prev]
      const idx = findWordIndexById(arr, id)
      if (idx === -1) return prev
      if (kind === 'up') {
        if (idx === 0) return prev
        ;[arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]]
      } else if (kind === 'down') {
        if (idx >= arr.length - 1) return prev
        ;[arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]]
      } else if (kind === 'top') {
        if (idx === 0) return prev
        arr.unshift(arr.splice(idx, 1)[0])
      } else if (kind === 'bottom') {
        if (idx === arr.length - 1) return prev
        arr.push(arr.splice(idx, 1)[0])
      } else if (kind === 'position') {
        const target = Math.min(Math.max(parseInt(position, 10) - 1, 0), arr.length - 1)
        if (idx === target) return prev
        arr.splice(target, 0, arr.splice(idx, 1)[0])
      }
      return arr
    })
  }, [])

  // Оптимистичная правка: заменяем карточку по id (в том числе временный id
  // новой карточки после ответа сервера), а не только добавляем в конец.
  const applyLocalWordSave = useCallback((saved: any, idToReplace?: any) => {
    setWords(prev => {
      const decorated = isRestrictedUser && activeUser?.paid
        ? { ...saved, __dictionarySource: 'personal' }
        : saved
      const idx = findWordIndexById(prev, idToReplace ?? saved?.id)
      if (idx === -1) return [...prev, decorated]
      const next = [...prev]
      next[idx] = { ...next[idx], ...decorated }
      return next
    })
  }, [isRestrictedUser, activeUser])

  const rollbackLocalWordSave = useCallback((id: any, previous: any | null) => {
    setWords(prev => {
      if (previous) {
        const idx = findWordIndexById(prev, id)
        if (idx === -1) return prev
        const next = [...prev]
        next[idx] = previous
        return next
      }
      return prev.filter(w => String(w?.id) !== String(id))
    })
  }, [])

  const applyLocalDelete = useCallback((id) => {
    // Перерисовка 3699 карточек — тяжёлая операция. Transition позволяет React
    // прерывать её между компонентами, поэтому интерфейс не «зависает».
    startTransition(() => {
      setWords(prev => {
        const idx = findWordIndexById(prev, id)
        if (idx === -1) return prev
        return prev.filter((_, i) => i !== idx)
      })
    })
  }, [])

  // Если запись на GitHub не удалась, возвращаем карточку на прежнее место.
  const rollbackLocalDelete = useCallback((word, index) => {
    if (!word) return
    startTransition(() => {
      setWords(prev => {
        if (prev.some(w => String(w?.id) === String(word.id))) return prev
        const next = [...prev]
        next.splice(Math.min(Math.max(index, 0), next.length), 0, word)
        return next
      })
    })
  }, [])

  // 🧿 Обновление списка рун после записи на GitHub — как refreshWordsAfterWrite,
  // но для рун: повторяем запросы, пока GitHub не отдаст актуальные данные
  // (при слабом интернете первая же попытка часто возвращает устаревший кэш).
  const refreshRunesAfterWrite = useCallback(async () => {
    // 🌐 Оффлайн: читаем актуальный список из кэша (изменения уже применены к нему)
    if (!isOnline()) {
      const cached = getCachedRunes()
      if (Array.isArray(cached)) setRunes(cached)
      return
    }
    const beforeJson = JSON.stringify(runes)
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const { data, ok } = await getRunes()
        const arr = Array.isArray(data) ? data : []
        // Не перезаписываем список пустыми данными при сбое сети (слабый интернет)
        if (ok !== false || arr.length > 0) {
          setRunes(arr)
          // Обновляем и оффлайн-кэш, чтобы копия была свежей
          cacheRunesForOffline(arr)
          if (JSON.stringify(arr) !== beforeJson) return
        }
      } catch { /* пробуем ещё раз */ }
      await new Promise(res => setTimeout(res, 400))
    }
  }, [runes])

  const loadUsers = async () => { try { setUsers(await getUsers()) } catch (err) { console.error(err) } }
  const loadLogs = async () => { try { setLogs(await getLogs()) } catch (err) { console.error(err) } }
  const loadCategories = async () => {
    try {
      // Restricted-пользователь видит СВОИ личные категории (они идут первыми,
      // новая — в самом верху списка) + основные;
      // админ — только основные (личные чужие его не касаются).
      const { data, ok } = await getCategories(isRestrictedUser ? activeUser?.email : null)
      const arr = Array.isArray(data) ? data : []
      const offlineNow = !isOnline()
      if ((offlineNow || ok === false) && arr.length === 0 && activeUser?.email) {
        // 🌐 Оффлайн: категории берём из кэша
        const cached = getCachedCategories(activeUser.email)
        if (Array.isArray(cached)) setCategories(cached)
      } else {
        setCategories(arr)
        // Кэшируем категории для оффлайн-режима (слова сохраняются через prev)
        if (activeUser?.email) cacheDictionaryForOffline(activeUser.email, undefined, arr)
      }
    } catch (err) { console.error('loadCategories error', err) }
  }

  const loadRunes = async () => {
    try {
      const { data, ok } = await getRunes()
      const arr = Array.isArray(data) ? data : []
      if (ok === false && arr.length === 0) {
        // Слабый интернет: руны берём из кэша
        const cached = getCachedRunes()
        if (Array.isArray(cached)) setRunes(cached)
      } else {
        setRunes(arr)
        cacheRunesForOffline(arr)
      }
    } catch (err) { console.error('loadRunes error', err) }
  }

  useEffect(() => {
    if (activeUser) {
      Promise.resolve().then(() => {
        loadWords()
        if (!isRestrictedUser) {
          loadUsers()
          loadLogs()
          loadCategories()
          loadRunes()
        } else {
          loadCategories()
        }
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUser, isRestrictedUser])

  // 🌐 Реагируем на изменение соединения: оффлайн — берём словарь из кэша,
  // при возврате сети — перезагружаем с сервера
  useEffect(() => {
    const handleOffline = () => {
      setIsOffline(true)
      // перезагружаем словарь: при оффлайне loadWords возьмёт кэш
      if (activeUser) loadWords()
    }
    const handleOnline = () => {
      setIsOffline(false)
      if (activeUser) {
        loadWords()
        // 🌐 Синхронизируем изменения, сделанные оффлайн, на GitHub
        flushOfflineChanges(activeUser)
          .then(n => {
            if (n > 0) showMessage(`✅ Синхронизировано изменений: ${n}`)
            loadWords()
          })
          .catch(err => console.error('Ошибка синхронизации оффлайн-изменений:', err))
      }
    }
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUser])

  // When AdminPanel is mounted, prevent page/body scrolling so only central words list scrolls
  useEffect(() => {
    const isMobileLayout = typeof window !== 'undefined' && (window.innerWidth <= 768 || /Mobi|Android/i.test(navigator.userAgent))
    const updateViewportHeight = () => {
      const viewportHeight = window.visualViewport?.height || window.innerHeight
      document.documentElement.style.setProperty('--admin-viewport-height', `${viewportHeight}px`)
    }

    updateViewportHeight()

    if (!isMobileLayout) {
      document.body.classList.add('admin-no-scroll')
    }

    window.addEventListener('resize', updateViewportHeight)
    window.visualViewport?.addEventListener('resize', updateViewportHeight)
    window.visualViewport?.addEventListener('scroll', updateViewportHeight)

    return () => {
      document.body.classList.remove('admin-no-scroll')
      document.documentElement.style.removeProperty('--admin-viewport-height')
      window.removeEventListener('resize', updateViewportHeight)
      window.visualViewport?.removeEventListener('resize', updateViewportHeight)
      window.visualViewport?.removeEventListener('scroll', updateViewportHeight)
    }
  }, [])

  const loadFilesStatus = useCallback(async () => {
    setFilesStatusLoading(true)
    try {
      const status = await checkFilesEncryptionStatus()
      setFilesStatus(status)
      setSelectedFiles(new Set())
      setDecryptResult(null)
      setEncryptResult(null)
    } catch (err) {
      console.error('loadFilesStatus error:', err)
      showMessage(err instanceof Error ? err.message : 'Ошибка проверки файлов', 'error')
    }
    setFilesStatusLoading(false)
  }, [showMessage])

  // Автозагрузка статуса файлов при открытии вкладки "Безопасность"
  useEffect(() => {
    if (activeTab === 'security' && !isRestrictedUser) {
      loadFilesStatus()
    }
  }, [activeTab, isRestrictedUser, loadFilesStatus])

  // Строки для поиска подготавливаем один раз при загрузке словаря, а не на
  // каждый символ в поле поиска.
  const searchIndex = useMemo(() => words.map(w =>
    `${String(w?.word ?? '').toLowerCase()}\u0000${String(w?.translation ?? '').toLowerCase()}`
  ), [words])

  const filteredWords = useMemo(() => {
    const term = committedSearch
    if (!term) return words
    const result: any[] = []
    for (let i = 0; i < words.length; i++) {
      if (searchIndex[i].includes(term)) result.push(words[i])
    }
    return result
  }, [committedSearch, searchIndex, words])

  // Быстрый поиск индекса карточки в полном списке (вместо O(n²) findIndex в map)
  const wordIndexMap = useMemo(() => {
    const map = new Map()
    words.forEach((w, i) => map.set(w.id, i))
    return map
  }, [words])

  // Навигация по списку без полной отрисовки словаря: показываем только
  // последнюю (или первую) порцию, а прокрутку ставим после перерисовки.
  const jumpWordsTo = useCallback((edge: 'top' | 'bottom') => {
    pendingWordsScrollRef.current = edge
    // Не даём useScrollRestoration вернуть прежнюю позицию после прыжка.
    try { sessionStorage.setItem('scroll_admin_words', '0') } catch { /* ignore */ }
    if (edge === 'bottom') {
      setVisibleFromEnd(true)
      setVisibleWordsLimit(WORDS_PAGE_SIZE)
    } else {
      setVisibleFromEnd(false)
      setVisibleWordsLimit(WORDS_PAGE_SIZE)
    }
    // Если нужная порция уже показана, state не изменится и эффект не сработает.
    scrollWordsToEdge(edge)
  }, [scrollWordsToEdge])

  const goToFirstWord = useCallback(() => jumpWordsTo('top'), [jumpWordsTo])
  const goToLastWord = useCallback(() => {
    if (filteredWords.length > 0) jumpWordsTo('bottom')
  }, [filteredWords.length, jumpWordsTo])

  useEffect(() => {
    const edge = pendingWordsScrollRef.current
    if (!edge) return
    pendingWordsScrollRef.current = null
    const raf = window.requestAnimationFrame(() => scrollWordsToEdge(edge))
    return () => window.cancelAnimationFrame(raf)
  }, [visibleFromEnd, visibleWordsLimit, filteredWords.length, scrollWordsToEdge])

  // Актуальная позиция карточки по требованию. Ref обновляем во время рендера,
  // чтобы к моменту отрисовки дочерних карточек он уже содержал свежую карту,
  // а стабильная функция не ломала memo у всех карточек при каждом изменении.
  const wordIndexMapRef = useRef(wordIndexMap)
  wordIndexMapRef.current = wordIndexMap
  const getWordPosition = useCallback((id) => {
    const idx = wordIndexMapRef.current.get(id)
    return idx == null ? 0 : idx + 1
  }, [])

  const filteredUsers = useMemo(() => {
    const term = userSearchTerm.trim().toLowerCase()

    return users.filter(u => {
      const paymentLabel = u?.paid ? 'оплачено' : 'не оплачено'
      const matchesPaymentFilter = userPaymentFilter === 'all' || (userPaymentFilter === 'paid' ? Boolean(u?.paid) : !u?.paid)
      const matchesRoleFilter = userRoleFilter === 'all' || (userRoleFilter === 'admin' ? u?.role === 'admin' : u?.role !== 'admin')
      const matchesSearch = !term || (
        String(u?.email || '').toLowerCase().includes(term) ||
        String(u?.role || '').toLowerCase().includes(term) ||
        paymentLabel.includes(term) ||
        String(u?.paid ?? '').toLowerCase().includes(term)
      )

      return matchesPaymentFilter && matchesRoleFilter && matchesSearch
    })
  }, [userPaymentFilter, userRoleFilter, userSearchTerm, users])

  const handleLogin = async (e) => {
    e.preventDefault(); setError(''); setAuthLoading(true)
    try {
      // Если нет интернета — сразу сообщаем, не пытаясь обратиться к серверу
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new Error('Нет интернета. Для входа необходимо подключение к интернету.')
      }
      const admin = await verifyAdmin(email, password)
      if (admin) {
        const userData = { ...admin, role: 'admin', loginAt: new Date().toISOString() }
        localStorage.removeItem('currentUser')
        localStorage.setItem('adminUser', JSON.stringify(userData))
        setAdminUser(userData); setEmail(''); setPassword('')
        if (onAdminLogin) onAdminLogin(userData)
        setAuthLoading(false)
        return
      }

      const user = await verifyUser(email, password)
      if (user && user.role === 'user') {
        const userData = { ...user, role: 'user', paid: user.paid ?? false, loginAt: new Date().toISOString() }
        try {
          const ensureResult = await ensureUserDictionaryFile(userData)
          if (ensureResult?.created) {
            console.info(`Created missing personal dictionary file: ${ensureResult.fileName}`)
          }
        } catch (ensureErr) {
          console.error('Failed to ensure personal dictionary file:', ensureErr)
        }

        localStorage.removeItem('adminUser')
        localStorage.setItem('currentUser', JSON.stringify(userData))
        setAdminUser(null); setEmail(''); setPassword('')
        if (onAdminLogin) onAdminLogin(userData)
        setAuthLoading(false)
        return
      }

      setError('Неверный email или пароль')
    } catch (err) {
      console.error(err)
      // Для понятных сообщений (например, «Нет интернета») показываем их напрямую
      const msg = err?.message || ''
      setError(msg.includes('Нет интернета') ? msg : 'Ошибка авторизации: ' + msg)
    }
    setAuthLoading(false)
  }

  const handleLogout = async () => {
    localStorage.removeItem('adminUser')
    localStorage.removeItem('currentUser')
    setAdminUser(null)
    setWords([])
    setUsers([])
    setLogs([])
    if (onAdminLogout) onAdminLogout()  // В App.tsx теперь корректно обрабатывает выход
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    const draft = { ...formData }
    const savedId = editingId
    const wasEditing = savedId != null
    const previousIdx = wasEditing ? findWordIndexById(words, savedId) : -1
    const previous = wasEditing && previousIdx !== -1 ? words[previousIdx] : null
    // Временный id нужен, чтобы заменить оптимистично добавленную карточку
    // настоящим id из GitHub, не дожидаясь ответа для отрисовки списка.
    const localId = wasEditing ? savedId : `pending-${Date.now()}-${++wordSaveSeqRef.current}`
    const token = (wordSaveTokensRef.current.get(localId) || 0) + 1
    wordSaveTokensRef.current.set(localId, token)
    const isCurrent = () => wordSaveTokensRef.current.get(localId) === token
    const optimistic = wasEditing ? { ...previous, ...draft, id: savedId } : { ...draft, id: localId }

    // ⚡ Показываем результат сразу. PUT всего словаря (1–30 МБ) идёт в фоне.
    applyLocalWordSave(optimistic, localId)
    setFormData({ word: '', transcription: '', translation: '', category: [], example: '', example2: '', transcription2: '', audio: '', audio2: '', textAlign: 'center' })
    setEditingId(null)
    setSavingWordsCount(n => n + 1)
    showMessage(wasEditing ? '💾 Сохраняем карточку…' : '💾 Добавляем карточку…')

    try {
      const saved = wasEditing
        ? await updateWord(savedId, draft, activeUser)
        : await addWord(draft, activeUser?.email, activeUser)
      // Если пока шла запись пользователь правил ту же карточку ещё раз —
      // её более свежая оптимистичная версия уже в state, старый ответ не применяем.
      if (isCurrent()) {
        applyLocalWordSave(saved, localId)
        showMessage(wasEditing ? '✅ Карточка обновлена' : '✅ Карточка добавлена')
      }
    } catch (err) {
      if (isCurrent()) {
        rollbackLocalWordSave(localId, previous)
        setFormData(draft)
        setEditingId(savedId)
        setError(err.message)
        showMessage('❌ ' + err.message, 'error')
      }
    } finally {
      if (isCurrent()) wordSaveTokensRef.current.delete(localId)
      setSavingWordsCount(n => Math.max(0, n - 1))
    }
  }

  // Импорт словаря: replace — заменить всё, merge — добавить к существующим.
  // id импортируемых слов нормализуется: пустой или не последний+1 → назначаем
  // последний+1 (это не ошибка, а авто-исправление).
  const handleImport = useCallback(async (imported, mode) => {
    setLoading(true)
    try {
      const importedCount = Array.isArray(imported) ? imported.length : 0
      let finalArr
      if (mode === 'replace') {
        // Чистый старт: id идут 1,2,3... (уже правильные сохраняются)
        finalArr = normalizeImportIds(imported, 0)
      } else {
        const existing = Array.isArray(words) ? words : []
        const baseId = existing.reduce((m, w) => {
          const n = Number(w.id)
          return Number.isFinite(n) && n > m ? n : m
        }, 0)
        const normalized = normalizeImportIds(imported, baseId)
        const map = new Map()
        const keyOf = (w) => w?.id ? `id:${w.id}` : `w:${String(w?.word || '')}_t:${String(w?.translation || '')}`
        existing.forEach(w => map.set(keyOf(w), w))
        normalized.forEach(w => map.set(keyOf(w), w))
        finalArr = Array.from(map.values())
      }
      await importDictionary(finalArr, activeUser)
      showMessage(`✅ Импортировано слов: ${importedCount}`)
      await loadWords()
    } catch (err) {
      const human = humanizeImportError(err)
      setError(human)
      showMessage(human, 'error')
    }
    setLoading(false)
  }, [words, activeUser, loadWords, showMessage, setError])

  const handleAudioUpload = async (e, field) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.mp3')) {
      setError('Допускаются только MP3-файлы')
      e.target.value = ''
      return
    }
    if (!activeUser?.email) {
      setError('Не удалось определить пользователя')
      return
    }
    const key = field === 'audio2' ? 'audio2' : 'audio'
    setAudioUploading(key)
    setError('')
    const oldName = formData[key]
    try {
      const result = await uploadAudioFile(file, activeUser.email, !isRestrictedUser)
      setFormData(prev => ({ ...prev, [key]: result.path }))
      showMessage(`✅ Аудиофайл «${result.path}» загружен`)
      // Если был старый файл и он не совпадает с новым — удаляем старый
      if (oldName && oldName !== result.path) {
        try {
          await deleteAudioFile(oldName, activeUser.email, !isRestrictedUser)
        } catch { /* файл мог быть уже удалён — не критично */ }
      }
    } catch (err) {
      const errMsg = err.message || 'Неизвестная ошибка'
      setError('❌ Ошибка загрузки аудио: ' + errMsg)
      showMessage('❌ Ошибка загрузки аудио: ' + errMsg, 'error')
    }
    setAudioUploading('')
    e.target.value = ''
  }

  const handleAudioDelete = async (field) => {
    const key = field === 'audio2' ? 'audio2' : 'audio'
    const fileName = formData[key]
    if (!fileName) return
    if (!activeUser?.email) { setError('Не удалось определить пользователя'); return }
    if (!window.confirm(`Удалить аудиофайл «${fileName}»?`)) return
    setAudioUploading(key)
    setError('')
    try {
      await deleteAudioFile(fileName, activeUser.email, !isRestrictedUser)
      setFormData(prev => ({ ...prev, [key]: '' }))
      showMessage(`✅ Аудиофайл «${fileName}» удалён`)
    } catch (err) {
      const errMsg = err.message || 'Неизвестная ошибка'
      // Если файл не найден — всё равно очищаем поле, т.к. файла уже нет
      if (errMsg.includes('не найден')) {
        setFormData(prev => ({ ...prev, [key]: '' }))
        showMessage(`⚠️ Файл «${fileName}» не найден на сервере — поле очищено`)
      } else {
        setError('❌ Ошибка удаления аудио: ' + errMsg)
        showMessage('❌ Ошибка удаления аудио: ' + errMsg, 'error')
      }
    }
    setAudioUploading('')
  }

  // 🎤 Запись аудио слова с микрофона: первый клик запускает запись, второй —
  // завершает её и сразу загружает файл (админ — корень public/audio/,
  // пользователь — своя папка, как и при загрузке MP3 через 📎).
  const handleAudioRecord = async (field: RecordTarget) => {
    const key = field === 'audio2' ? 'audio2' : 'audio'
    if (!activeUser?.email) { setError('Не удалось определить пользователя'); return }
    setError('')
    try {
      const blob = await handleStartRecording(key)
      if (!blob) return // запись только началась — ждём повторного клика

      // Имя файла: <слово>_runy_<время>.webm | <слово>_r_prim_<время>.webm.
      // MediaRecorder не умеет MP3, поэтому сохраняем родной формат браузера.
      // Отметка времени обязательна: Service Worker кэширует /audio/ «кэш-первым»,
      // поэтому при повторной записи под тем же именем играла бы старая версия.
      const cleaned = String(formData.word || '').trim().toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
      const prefix = /[a-z0-9]/.test(cleaned) ? cleaned : 'word'
      const fileName = `${prefix}${key === 'audio2' ? '_r_prim' : '_runy'}_${Date.now()}.webm`

      setAudioUploading(key)
      const file = new File([blob], fileName, { type: blob.type || 'audio/webm' })
      const oldName = formData[key]
      const result = await uploadAudioFile(file, activeUser.email, !isRestrictedUser)
      setFormData(prev => (key === 'audio2' ? { ...prev, audio2: result.path } : { ...prev, audio: result.path }))
      showMessage(`✅ Аудио «${result.path}» записано и загружено`)
      // Если был старый файл и он не совпадает с новым — удаляем старый
      if (oldName && oldName !== result.path) {
        try { await deleteAudioFile(oldName, activeUser.email, !isRestrictedUser) } catch { /* файла могло уже не быть — не критично */ }
      }
    } catch (err) {
      const errMsg = err.message || 'Неизвестная ошибка'
      setError('❌ Ошибка записи аудио: ' + errMsg)
      showMessage('❌ Ошибка записи аудио: ' + errMsg, 'error')
    }
    setAudioUploading('')
  }

  const handleRuneImageUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const ext = String((file.name || '').split('.').pop() || '').toLowerCase()
    if (!['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) {
      setError('Допускаются только изображения (PNG, JPG, JPEG, WEBP, GIF, SVG)')
      e.target.value = ''
      return
    }
    if (!activeUser?.email) {
      setError('Не удалось определить пользователя')
      return
    }
    setAudioUploading('runeImage')
    setError('')
    try {
      // Руны — картинка в public/images/n_runy/. Перезапись идёт под тем же
      // именем файла (без суффиксов), а мгновенное обновление даёт версия
      // картинки: rune.imageUpdatedAt пишется в runes.json при сохранении
      // (см. handleRuneSubmit) и подставляется в URL как ?v=… — иначе
      // браузер/CDN/SW отдали бы старую копию с кодом 200.
      const result = await uploadImageFile(file, activeUser.email, true, {}, RUNES_IMAGE_DIR)
      setRuneFormData(prev => ({ ...prev, image: result.path }))
      // 💡 Превью в форме: raw-first с raw-URL (файл уже в репозитории, но ещё
      // не в сборке сайта) — картинка видна сразу, без ожидания деплоя Pages
      setRuneImageFresh({ path: result.path, ts: Date.now() })
      // 🧿 Убираем URL из кэша SW (на случай перезаливки под тем же именем):
      // иначе stale-while-revalidate отдал бы старую версию
      invalidateImageCache(buildImageUrl(result.path, RUNES_IMAGE_DIR))
      showMessage(`✅ Картинка «${result.path}» загружена. Она уже видна в превью — на сайте появится сразу после сохранения руны`)
      // Заменённый файл здесь НЕ удаляем: карточка показывает сохранённое
      // состояние и до «Обновить» должна продолжать показывать прежнюю
      // картинку (иначе при «Отмене» ссылка в runes.json осталась бы на
      // удалённый файл). Удаление прежней картинки — в handleRuneSubmit
      // после успешного updateRune.
    } catch (err) {
      const errMsg = err.message || 'Неизвестная ошибка'
      setError('❌ Ошибка загрузки картинки: ' + errMsg)
      showMessage('❌ Ошибка загрузки картинки: ' + errMsg, 'error')
    }
    setAudioUploading('')
    e.target.value = ''
  }

  const handleRuneImageDelete = async () => {
    const fileName = runeFormData.image
    if (!fileName) return
    if (!activeUser?.email) { setError('Не удалось определить пользователя'); return }
    if (!window.confirm(`Удалить картинку «${fileName}»?`)) return
    setAudioUploading('runeImage')
    setError('')
    try {
      await deleteImageFile(fileName, activeUser.email, true, RUNES_IMAGE_DIR)
      // 🧿 Убираем файл из кэша SW: иначе удалённая картинка продолжала бы
      // отдаваться из кэша до фонового обновления.
      invalidateImageCache(buildImageUrl(fileName, RUNES_IMAGE_DIR))
      setRuneFormData(prev => ({ ...prev, image: '', imageUpdatedAt: 0 }))
      setRuneImageFresh(null)
      showMessage(`✅ Картинка «${fileName}» удалена`)
    } catch (err) {
      const errMsg = err.message || 'Неизвестная ошибка'
      // Если файл не найден — всё равно очищаем поле, т.к. файла уже нет
      if (errMsg.includes('не найден')) {
        setRuneFormData(prev => ({ ...prev, image: '', imageUpdatedAt: 0 }))
        showMessage(`⚠️ Файл «${fileName}» не найден на сервере — поле очищено`)
      } else {
        setError('❌ Ошибка удаления картинки: ' + errMsg)
        showMessage('❌ Ошибка удаления картинки: ' + errMsg, 'error')
      }
    }
    setAudioUploading('')
  }

  const handleEdit = useCallback((word) => {
      // Only allow editing if admin or owner
      const isAdmin = activeUser?.role === 'admin'
      const isOwner = activeUser?.role === 'user' && String(activeUser.email).toLowerCase() === String(word.createdBy || '').toLowerCase()
      if (!isAdmin && !isOwner && !isRestrictedUser) {
        setError('Недостаточно прав для редактирования этой записи')
        return
      }

      // Открытие карточки гасит предыдущую ошибку формы — она относилась
      // к прошлому действию и не должна висеть над новой карточкой.
      setError('')
      setEditingId(word.id)
      // Normalize existing category values to ids when possible
      const raw = word.category ? (Array.isArray(word.category) ? word.category : [word.category]) : []
      const normalized = raw.map(item => {
        const found = categories.find(c => c.id === item || c.name === item)
        return found ? found.id : item
      })
      setFormData({
        word: word.word || '', transcription: word.transcription || '', translation: word.translation || '', category: normalized,
        example: word.example || '', example2: word.example2 || '', transcription2: word.transcription2 || '',
        audio: word.audio || '', audio2: word.audio2 || '', textAlign: word.textAlign || 'center'
      })

      // Мобильная версия: после нажатия «Редактировать» прокручиваем страницу
      // в самый вверх, чтобы форма редактирования (вверху) была видна.
      if (typeof window !== 'undefined' && (window.innerWidth <= 768 || /Mobi|Android/i.test(navigator.userAgent))) {
        const adminPanel = document.querySelector('.admin-panel')
        if (adminPanel && typeof adminPanel.scrollTo === 'function') {
          adminPanel.scrollTo({ top: 0, behavior: 'smooth' })
        }
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    }, [activeUser, isRestrictedUser, categories, setEditingId, setFormData, setError])

  const handleDelete = useCallback(async (id, wordOwnerEmail) => {
    if (window.confirm('Удалить эту карточку?')) {
      const isAdmin = activeUser?.role === 'admin'
      const isOwner = activeUser?.role === 'user' && String(activeUser.email).toLowerCase() === String(wordOwnerEmail || '').toLowerCase()
      if (!isAdmin && !isOwner && !isRestrictedUser) {
        setError('Недостаточно прав для удаления этой записи')
        return
      }
      // Убираем карточку сразу: запись большого словаря на GitHub может идти
      // десятки секунд, и пользователь не должен всё это время ждать.
      const index = findWordIndexById(wordsRef.current, id)
      const removedWord = index === -1 ? null : wordsRef.current[index]
      applyLocalDelete(id)
      // Инвалидируем возможный фоновый рефреш, начатый до удаления, чтобы
      // он не вернул удалённую карточку в список.
      ++wordsRefreshSeqRef.current
      showMessage('🗑 Удаляем карточку…')
      try {
        await deleteWord(id, activeUser, removedWord)
        showMessage('✅ Карточка удалена')
        // Полную перезагрузку словаря после удаления не делаем: локальный
        // список уже обновлён, а лишнее чтение 1,3 МБ + перерисовка всех 3699
        // карточек + повторный прогрев тысяч аудиофайлов растягивали удаление
        // на минуты. Следующая загрузка страницы сверяет данные с сервером.
      } catch (err) {
        rollbackLocalDelete(removedWord, index)
        setError('Ошибка удаления: ' + err.message)
        showMessage('❌ ' + err.message, 'error')
      }
    }
  }, [activeUser, isRestrictedUser, applyLocalDelete, rollbackLocalDelete, showMessage, setError])

  const handleMoveWordUp = useCallback(async (id) => {
    try {
      const moved = await moveWordUp(id, activeUser)
      if (moved) applyLocalMove(id, 'up')
      showMessage(moved ? '✅ Карточка перемещена вверх' : 'Карточка уже вверху')
      if (moved) void refreshWordsAfterWrite()
    } catch (err) { setError('Ошибка перемещения: ' + err.message); showMessage('❌ ' + err.message, 'error') }
  }, [activeUser, applyLocalMove, refreshWordsAfterWrite, showMessage, setError])
  const handleMoveWordDown = useCallback(async (id) => {
    try {
      const moved = await moveWordDown(id, activeUser)
      if (moved) applyLocalMove(id, 'down')
      showMessage(moved ? '✅ Карточка перемещена вниз' : 'Карточка уже внизу')
      if (moved) void refreshWordsAfterWrite()
    } catch (err) { setError('Ошибка перемещения: ' + err.message); showMessage('❌ ' + err.message, 'error') }
  }, [activeUser, applyLocalMove, refreshWordsAfterWrite, showMessage, setError])
  const handleMoveWordToTop = useCallback(async (id) => {
    try {
      const moved = await moveWordToTop(id, activeUser)
      if (moved) applyLocalMove(id, 'top')
      showMessage(moved ? '✅ Карточка перемещена в начало' : 'Карточка уже в начале')
      if (moved) void refreshWordsAfterWrite()
    } catch (err) { setError('Ошибка перемещения: ' + err.message); showMessage('❌ ' + err.message, 'error') }
  }, [activeUser, applyLocalMove, refreshWordsAfterWrite, showMessage, setError])
  const handleMoveWordToBottom = useCallback(async (id) => {
    try {
      const moved = await moveWordToBottom(id, activeUser)
      if (moved) applyLocalMove(id, 'bottom')
      showMessage(moved ? '✅ Карточка перемещена в конец' : 'Карточка уже в конце')
      if (moved) void refreshWordsAfterWrite()
    } catch (err) { setError('Ошибка перемещения: ' + err.message); showMessage('❌ ' + err.message, 'error') }
  }, [activeUser, applyLocalMove, refreshWordsAfterWrite, showMessage, setError])
  const handleMoveWordToPosition = useCallback(async (id, posStr) => {
    const pos = parseInt(posStr, 10)
    if (isNaN(pos) || pos < 1 || pos > words.length) {
      showMessage(`Укажите номер от 1 до ${words.length}`, 'error')
      return
    }
    try {
      const moved = await moveWordToPosition(id, pos, activeUser)
      if (moved) applyLocalMove(id, 'position', pos)
      showMessage(moved ? '✅ Позиция обновлена' : 'Позиция не изменилась')
      if (moved) void refreshWordsAfterWrite()
    } catch (err) {
      setError('Ошибка перемещения: ' + err.message)
      showMessage('❌ ' + err.message, 'error')
    }
  }, [activeUser, applyLocalMove, refreshWordsAfterWrite, showMessage, setError, words.length])

  // Начало видимой порции. Нужно и для среза списка, и для CSS-счётчика,
  // чтобы номера карточек не начинались с 1 при показе с конца словаря.
  const wordsVisibleStart = useMemo(
    () => (visibleFromEnd ? Math.max(0, filteredWords.length - visibleWordsLimit) : 0),
    [visibleFromEnd, filteredWords.length, visibleWordsLimit]
  )

  // Мемоизация сетки карточек: перерисовываем карточки только когда меняются сами данные,
  // а не при вводе символов в любом поле формы (иначе 900+ карточек перерисовываются на каждое нажатие)
  const wordsGrid = useMemo(() => {
    if (!(filteredWords.length > 0)) {
      return <div className="no-results">{committedSearch ? 'Ничего не найдено' : 'Словарь пуст'}</div>
    }
    const visibleStart = wordsVisibleStart
    const visibleWords = filteredWords.slice(visibleStart, visibleStart + visibleWordsLimit)
    const hiddenCount = filteredWords.length - visibleWords.length
    const cards = visibleWords.map((word) => {
      const isAdmin = activeUser?.role === 'admin'
      const isOwner = activeUser?.role === 'user' && String(activeUser.email).toLowerCase() === String(word.createdBy || '').toLowerCase()
      // В пользовательском режиме все видимые слова — его личный словарь, поэтому редактирование доступно всегда
      const canEdit = isAdmin || isOwner || isRestrictedUser
      const actualIdx = wordIndexMap.get(word.id) ?? -1
      const isFirst = actualIdx === 0
      const isLast = actualIdx === words.length - 1
      return (
        <WordItem
          key={word.id}
          word={word}
          canEdit={canEdit}
          isFirst={isFirst}
          isLast={isLast}
          getPosition={getWordPosition}
          categories={categories}
          searchTerm={committedSearch}
          onMoveToTop={handleMoveWordToTop}
          onMoveUp={handleMoveWordUp}
          onMoveDown={handleMoveWordDown}
          onMoveToBottom={handleMoveWordToBottom}
          onPositionSubmit={handleMoveWordToPosition}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onPlayAudio={playAudioFile}
          onScrollTop={scrollWordsToTop}
        />
      )
    })
    if (hiddenCount > 0) {
      cards.push(
        <button
          type="button"
          key="load-more-words"
          className="load-more-words"
          onClick={() => setVisibleWordsLimit(limit => limit + WORDS_PAGE_SIZE)}
        >
          {visibleFromEnd
            ? `Показать предыдущие ${Math.min(WORDS_PAGE_SIZE, hiddenCount)} из ${hiddenCount}`
            : `Показать ещё ${Math.min(WORDS_PAGE_SIZE, hiddenCount)} из ${hiddenCount}`}
        </button>
      )
    }
    if (visibleFromEnd) {
      cards.push(
        <button type="button" key="go-first-word" className="load-more-words" onClick={goToFirstWord}>
          ⏮ Вернуться к первой
        </button>
      )
    } else if (hiddenCount > 0) {
      cards.push(
        <button type="button" key="go-last-word" className="load-more-words" onClick={goToLastWord}>
          ⏭ Перейти к последней
        </button>
      )
    }
    return cards
  }, [filteredWords, wordsVisibleStart, visibleWordsLimit, visibleFromEnd, committedSearch, categories, words, wordIndexMap, getWordPosition, isRestrictedUser, activeUser, handleMoveWordToTop, handleMoveWordUp, handleMoveWordDown, handleMoveWordToBottom, handleMoveWordToPosition, handleEdit, handleDelete, playAudioFile, scrollWordsToTop, goToFirstWord, goToLastWord])

  // Categories handlers
  const handleCategorySubmit = async (e) => {
    e?.preventDefault?.()
    if (!categoryForm.name?.trim()) { setError('Имя категории не может быть пустым'); return }
    try {
      if (catEditingId) {
        await updateCategory(catEditingId, { name: categoryForm.name, description: categoryForm.description })
        setCatEditingId(null)
      } else {
        await addCategory({ name: categoryForm.name, description: categoryForm.description }, adminUser?.email)
      }
      setCategoryForm({ name: '', description: '' })
      await loadCategories()
    } catch (err) { setError('Ошибка категорий: ' + err.message) }
  }

  const handleEditCategory = (cat) => {
    setCatEditingId(cat.id)
    setCategoryForm({ name: cat.name || '', description: cat.description || '' })
  }

  const handleDeleteCategory = async (id) => {
    if (window.confirm('Удалить эту категорию?')) {
      try {
        await deleteCategory(id)
        // 🧹 Убираем id из всех словарей (общего и личных): иначе в карточках
        // остаётся «висячий» id удалённой категории и он виден цифрами
        try { await removeCategoryFromAllWords(id) } catch (e) { console.error('Failed to remove deleted category from words:', e) }
        await loadCategories()
        await refreshWordsAfterWrite()
      } catch (err) { setError('Ошибка удаления категории: ' + err.message) }
    }
  }
  const handleMoveCategoryUp = async (id) => {
    try { await moveCategoryUp(id); await loadCategories() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }
  const handleMoveCategoryDown = async (id) => {
    try { await moveCategoryDown(id); await loadCategories() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }
  const handleMoveCategoryToTop = async (id) => {
    try { await moveCategoryToTop(id); await loadCategories() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }

  // 🏷 Личные категории restricted-пользователя: добавляются и удаляются
  // только в его собственном файле (см. src/api/categories.ts).
  const handleAddOwnCategory = async (name) => {
    const trimmed = String(name || '').trim()
    // Проверки ввода — через временный тост showMessage (гаснет сам), а не через
    // постоянный баннер error: тот залипал внизу формы и не исчезал.
    if (!isRestrictedUser || !activeUser?.email) { showMessage('⚠️ Действие доступно только пользователю', 'error'); return null }
    if (!trimmed) { showMessage('⚠️ Имя категории не может быть пустым', 'error'); return null }
    if (categories.some(c => String(c.name || '').trim().toLowerCase() === trimmed.toLowerCase())) {
      showMessage('⚠️ Такая категория уже есть', 'error'); return null
    }
    try {
      const newCat = await addPersonalCategory({ name: trimmed }, activeUser.email)
      await loadCategories()
      setError('') // успешное действие гасит возможную залипшую ошибку формы
      showMessage('✅ Своя категория добавлена')
      return newCat
    } catch (err) {
      showMessage('❌ Ошибка добавления категории: ' + err.message, 'error')
      return null
    }
  }

  const handleDeleteOwnCategory = async (id) => {
    if (!isRestrictedUser || !activeUser?.email) { showMessage('⚠️ Действие доступно только пользователю', 'error'); return }
    const cat = categories.find(c => c.id === id)
    // Удалять можно только СВОИ личные категории — основные не трогаем
    if (!cat?.__personal) { showMessage('⚠️ Удалять можно только свои категории', 'error'); return }
    if (!window.confirm(`Удалить свою категорию «${cat.name}»?`)) return
    try {
      await deletePersonalCategory(id, activeUser.email)
      // 🧹 Убираем id из СВОЕГО словаря — иначе в карточках останутся
      // «висячие» цифры удалённой категории
      try { await removeCategoryFromAllWords(id, activeUser.email) } catch (e) { console.error('Failed to remove deleted own category from words:', e) }
      // Убираем категорию из черновика карточки, если она там отмечена
      setFormData(prev => ({
        ...prev,
        category: Array.isArray(prev.category) ? prev.category.filter(x => x !== id && x !== cat.name) : prev.category,
      }))
      await loadCategories()
      await refreshWordsAfterWrite()
      setError('') // успешное действие гасит возможную залипшую ошибку формы
      showMessage('✅ Своя категория удалена')
    } catch (err) {
      showMessage('❌ Ошибка удаления категории: ' + err.message, 'error')
    }
  }

  // 🧿 Новые Руны — обработчики
  const handleRuneSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (!runeFormData.name?.trim()) { setError('Название руны не может быть пустым'); return }
    try {
      // 🖼️ Метка версии картинки: если файл только что перезалит в этой сессии
      // (runeImageFresh), штампуем rune.imageUpdatedAt. Карточка подставит её в
      // URL как ?v=… — браузер/CDN/SW увидят новый URL и возьмут свежую картинку
      // с raw.githubusercontent сразу, не дожидаясь деплоя Pages.
      const freshTs = runeImageFresh && runeImageFresh.path === runeFormData.image ? runeImageFresh.ts : 0
      const formWithVersion = freshTs ? { ...runeFormData, imageUpdatedAt: freshTs } : { ...runeFormData }
      if (runeEditingId) {
        // Картинка, сохранённая в runes.json до правки. Если она заменена —
        // удаляем прежний файл только ПОСЛЕ успешной записи (в handleRuneImageUpload
        // старый файл намеренно остаётся: карточка показывает сохранённое
        // состояние, а при «Отмене» ссылка не должна остаться на удалённый файл)
        const savedImage = runes.find(r => r.id === runeEditingId)?.image || ''
        await updateRune(runeEditingId, formWithVersion)
        if (activeUser?.email && savedImage && savedImage !== runeFormData.image) {
          try {
            await deleteImageFile(savedImage, activeUser.email, true, RUNES_IMAGE_DIR)
            invalidateImageCache(buildImageUrl(savedImage, RUNES_IMAGE_DIR))
          } catch { /* файл мог быть уже удалён — не критично */ }
        }
        showMessage('✅ Руна обновлена')
      } else {
        await addRune(formWithVersion, adminUser?.email || activeUser?.email)
        showMessage('✅ Руна добавлена')
      }
      setRuneEditingId(null)
      // Метка свежести погашена: версия уже записана в runes.json, повторный
      // штамп при следующем сохранении не нужен
      setRuneImageFresh(null)
      setRuneFormData({ name: '', graphic: '', letter: '', image: '', imageUpdatedAt: 0, power: '', keywords: '', description: '', textAlign: 'center' })
      await refreshRunesAfterWrite()
    } catch (err) { setError('Ошибка рун: ' + err.message) }
  }

  const handleEditRune = (r) => {
    setError('')
    setRuneEditingId(r.id)
    // Правка чужой свежести не наследует: версия уже сидит в r.imageUpdatedAt,
    // а runeImageFresh относится только к файлу, залитому в этой сессии
    setRuneImageFresh(null)
    setRuneFormData({
      name: r.name || '',
      graphic: r.graphic || '',
      letter: r.letter || '',
      image: r.image || '',
      imageUpdatedAt: r.imageUpdatedAt || 0,
      power: r.power || '',
      keywords: r.keywords || '',
      description: r.description || '',
      textAlign: r.textAlign || 'center',
    })
  }

  const handleDeleteRune = async (id) => {
    if (window.confirm('Удалить эту руну?')) {
      try { await deleteRune(id); await refreshRunesAfterWrite() } catch (err) { setError('Ошибка удаления руны: ' + err.message) }
    }
  }

  const handleMoveRuneUp = async (id) => {
    try { await moveRuneUp(id); await refreshRunesAfterWrite() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }
  const handleMoveRuneDown = async (id) => {
    try { await moveRuneDown(id); await refreshRunesAfterWrite() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }
  const handleMoveRuneToTop = async (id) => {
    try { await moveRuneToTop(id); await refreshRunesAfterWrite() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }
  const handleMoveRuneToEnd = async (id) => {
    try { await moveRuneToEnd(id); await refreshRunesAfterWrite() } catch (err) { setError('Ошибка перемещения: ' + err.message) }
  }

  const handleBlockUser = async (userId, userEmail) => {
    if (window.confirm(`Заблокировать ${userEmail}?`)) {
      try { await blockUser(userId, adminUser?.email); await loadUsers(); await loadLogs() } catch (err) { setError('Ошибка: ' + err.message) }
    }
  }
  const handleUnblockUser = async (userId, userEmail) => {
    if (window.confirm(`Разблокировать ${userEmail}?`)) {
      try { await unblockUser(userId, adminUser?.email); await loadUsers(); await loadLogs() } catch (err) { setError('Ошибка: ' + err.message) }
    }
  }
  const handleLogoutAllDevices = async (userId, userEmail) => {
    if (window.confirm(`Разлогинить ${userEmail} на всех устройствах?`)) {
      try { await logoutAllDevices(userId, adminUser?.email || activeUser?.email); await loadUsers(); await loadLogs() } catch (err) { setError('Ошибка: ' + err.message) }
    }
  }
  const handleUnbindDevice = async (userId, userEmail, deviceId) => {
    if (window.confirm(`Отвязать устройство ${String(deviceId || '').slice(0, 8)}… у ${userEmail}?`)) {
      try { await unbindDevice(userId, deviceId, adminUser?.email || activeUser?.email); await loadUsers(); await loadLogs() } catch (err) { setError('Ошибка: ' + err.message) }
    }
  }
  const handleDeleteUser = async (userId, userEmail) => {
    if (window.confirm(`Удалить пользователя ${userEmail}? Это действие нельзя отменить.`)) {
      setError('')
      // Начало процесса — сообщение висит дольше (15 с), чтобы его было видно
      // на время переноса папки пользователя в корзину.
      showMessage(`⏳ Удаление пользователя ${userEmail}… переносим учётную запись и файлы в корзину`, 'success', 15000)
      try {
        const archive = await deleteUser(userId, adminUser?.email)
        await loadUsers()
        await loadLogs()
        const moved = archive?.moved ?? 0
        const errors = archive?.errors ?? []
        // Конец процесса.
        showMessage(
          errors.length
            ? `⚠️ Пользователь ${userEmail} удалён; файлов в корзину: ${moved}, ошибки: ${errors.join('; ')}`
            : `✅ Пользователь ${userEmail} удалён; файлов в корзину: ${moved}`,
          errors.length ? 'error' : 'success'
        )
      } catch (err) { setError('Ошибка: ' + err.message); showMessage(`❌ Не удалось удалить пользователя ${userEmail}: ${err.message}`, 'error') }
    }
  }
  const handleEditUser = (user) => {
    setError('')
    setUserEditingId(user.id)
    setUserFormData({
      email: user.email || '',
      role: user.role === 'admin' ? 'admin' : 'user',
      paid: Boolean(user.paid),
      runesPaid: Boolean(user.runesPaid)
    })
  }
  const handleCancelEditUser = () => {
    setUserEditingId(null)
    setUserFormData({ email: '', role: 'user', paid: false, runesPaid: false })
  }
  const handleSaveUser = async (e) => {
    e.preventDefault()
    setError('')
    setUserSaving(true)
    try {
      if (userFormData.email && !/^[a-zA-Z0-9@._-]+$/.test(userFormData.email)) {
        throw new Error('Логин может содержать только латинские буквы, цифры и символы @ . _ -')
      }
      const prevUser = users.find(u => u.id === userEditingId)
      const becameUnpaid = Boolean(
        prevUser && ((Boolean(prevUser.paid) && !userFormData.paid) || (Boolean(prevUser.runesPaid) && !userFormData.runesPaid))
      )
      await updateUser(userEditingId, userFormData, adminUser?.email || activeUser?.email)
      // 🔄 Оптимистично обновляем локальное состояние сразу, чтобы карточка
      // отразила изменения без ожидания синхронизации с GitHub. Чтение сразу после
      // записи может вернуть устаревшие данные из-за задержки распространения на CDN.
      setUsers(prev => prev.map(u => u.id === userEditingId ? {
        ...u,
        email: userFormData.email,
        role: userFormData.role,
        paid: Boolean(userFormData.paid),
        runesPaid: Boolean(userFormData.runesPaid),
      } : u))
      if (becameUnpaid) {
        showMessage(`⚠️ ${prevUser?.email}: статус «не оплачено» — пользователь будет разлогинен на всех устройствах`, 'error')
      }
      handleCancelEditUser()
      await loadLogs()
      // Синхронизируем список пользователей с сервером с задержкой, чтобы GitHub
      // успел применить изменения (иначе чтение вернёт устаревшие данные и откатит оптимистичное обновление).
      setTimeout(() => { loadUsers() }, 1500)
    } catch (err) {
      setError('Ошибка редактирования пользователя: ' + err.message)
    }
    setUserSaving(false)
  }
  const handleClearLogs = async () => {
    if (window.confirm('Очистить логи?')) {
      try { await clearLogs(); await loadLogs() } catch (err) { setError('Ошибка: ' + err.message) }
    }
  }

  const handleMigrateEncryption = async () => {
    if (!window.confirm('Зашифровать все JSON-файлы в репозитории? Это действие зашифрует данные на GitHub.')) return
    setMigrationLoading(true)
    setMigrationResult(null)
    try {
      const result = await migrateAllFiles()
      setMigrationResult(result)
      // Обновить статус файлов после шифрования
      loadFilesStatus()
    } catch (err) {
      setMigrationResult([{ file: 'error', status: 'error', error: err.message }])
    }
    setMigrationLoading(false)
  }

  const handleDecryptSelected = async () => {
    if (selectedFiles.size === 0) return
    if (!window.confirm(`Расшифровать ${selectedFiles.size} файл(ов)? Данные на GitHub будут расшифрованы.`)) return
    setDecryptLoading(true)
    setDecryptResult(null)
    try {
      const result = await decryptFiles(Array.from(selectedFiles))
      setDecryptResult(result)
      await loadFilesStatus()
    } catch (err) {
      setDecryptResult([{ file: 'error', status: 'error', error: err.message }])
    }
    setDecryptLoading(false)
  }

  const handleEncryptSelected = async () => {
    if (selectedFiles.size === 0) return
    if (!window.confirm(`Зашифровать ${selectedFiles.size} файл(ов)? Данные на GitHub будут зашифрованы.`)) return
    setEncryptLoading(true)
    setEncryptResult(null)
    try {
      const result = await encryptFiles(Array.from(selectedFiles))
      setEncryptResult(result)
      await loadFilesStatus()
    } catch (err) {
      setEncryptResult([{ file: 'error', status: 'error', error: err.message }])
    }
    setEncryptLoading(false)
  }

  const toggleFileSelection = (fileName) => {
    setSelectedFiles(prev => {
      const next = new Set(prev)
      if (next.has(fileName)) next.delete(fileName)
      else next.add(fileName)
      return next
    })
  }

  const selectAllEncrypted = () => {
    const needAction = filesStatus.filter(f => f.encrypted || f.broken).map(f => f.file)
    setSelectedFiles(new Set(needAction))
  }

  const selectAllPlain = () => {
    const plain = filesStatus.filter(f => f.encrypted === false && f.status === 'plain').map(f => f.file)
    setSelectedFiles(new Set(plain))
  }

  const formatDate = (d) => d ? new Date(d).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'

  if (!adminUser && !(currentUser && ['admin', 'user'].includes(currentUser.role))) {
    return (
      <div className="admin-login">
        <div className="login-box">
          <h2>🔐 Админ-панель</h2>
          <form onSubmit={handleLogin}>
            <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} required disabled={authLoading} />
            <input type="password" placeholder="Пароль" value={password} onChange={e => setPassword(e.target.value)} required disabled={authLoading} />
            {error && <div className="error">{error}</div>}
            <button type="submit" className="login-btn" disabled={authLoading}>{authLoading ? 'Проверка...' : 'Войти'}</button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="admin-panel">
      {message && <div className={`admin-message ${message.type || 'success'}`}>{message.text}</div>}
      {isOffline && (
        <div className="offline-banner" role="status">
          ⚠️ Нет интернета или слабое соединение — показана сохранённая копия словаря. Изменения сохранятся, когда появится соединение.
        </div>
      )}
      <div className="admin-fixed-container">
        <div className="admin-header">
          <h2>⚙️ Управление словарём</h2>
          <div className="admin-info">
            <span className="admin-email">{activeUser?.email || adminUser?.email}</span>
            <div className="admin-actions">
              <ThemeToggle className="admin" />
              <button onClick={handleLogout} className="logout-btn">Выйти</button>
            </div>
          </div>

          {/* UI hint moved to top: explain visibility based on role/paid */}
          {activeUser?.role === 'user' ? (
            <p className="top-hint">Вы видите и редактируете только свой личный словарь.</p>
          ) : null}
        </div>
        <div className="admin-tabs">
          <button
            className={`tab-btn ${activeTab === 'dictionary' ? 'active' : ''}`}
            onClick={() => {
              if (activeTab === 'dictionary') {
                const appUrl = `${window.location.origin}${window.location.pathname}#/`
                window.open(appUrl, '_blank', 'noopener,noreferrer')
              } else {
                setActiveTab('dictionary')
              }
            }}
          >
            📚 Словарь
          </button>
          {!isRestrictedUser && (
            <>
              <button className={`tab-btn ${activeTab === 'runes' ? 'active' : ''}`} onClick={() => setActiveTab('runes')}><img src={`${import.meta.env.BASE_URL}golub-icon.png`} alt="" className="rune-tab-icon" /> Новые Руны</button>
              <button className={`tab-btn ${activeTab === 'categories' ? 'active' : ''}`} onClick={() => setActiveTab('categories')}>🗂️ Категории</button>
              <button className={`tab-btn ${activeTab === 'users' ? 'active' : ''}`} onClick={() => setActiveTab('users')}>👥 Пользователи</button>
              <button className={`tab-btn ${activeTab === 'logs' ? 'active' : ''}`} onClick={() => setActiveTab('logs')}>📊 Логи</button>
              <button className={`tab-btn ${activeTab === 'security' ? 'active' : ''}`} onClick={() => setActiveTab('security')}>🔐 Безопасность</button>
            </>
          )}
        </div>

        {activeTab === 'dictionary' && (
          <DictionaryTab
            words={words}
            searchTerm={searchTerm}
            setSearchTerm={changeSearchTerm}
            formData={formData}
            setFormData={setFormData}
            categories={categories}
            editingId={editingId}
            setEditingId={setEditingId}
            loading={loading}
            savingWordsCount={savingWordsCount}
            onGoToFirstWord={goToFirstWord}
            onGoToLastWord={goToLastWord}
            visibleFromEnd={visibleFromEnd}
            canJumpWords={filteredWords.length > WORDS_PAGE_SIZE}
            error={error}
            audioUploading={audioUploading}
            isRecording={isRecording}
            handleSubmit={handleSubmit}
            handleAudioUpload={handleAudioUpload}
            handleAudioRecord={handleAudioRecord}
            handlePlayAudio={playAudioFile}
            handleAudioDelete={handleAudioDelete}
            loadWords={loadWords}
            onImport={handleImport}
            canManageOwnCategories={isRestrictedUser}
            handleAddOwnCategory={handleAddOwnCategory}
            handleDeleteOwnCategory={handleDeleteOwnCategory}
            onDismissError={() => setError('')}
          />
        )}

        {activeTab === 'categories' && !isRestrictedUser && (
          <CategoriesTab
            categories={categories}
            categoryForm={categoryForm}
            setCategoryForm={setCategoryForm}
            catEditingId={catEditingId}
            setCatEditingId={setCatEditingId}
            handleCategorySubmit={handleCategorySubmit}
            handleEditCategory={handleEditCategory}
            handleDeleteCategory={handleDeleteCategory}
            handleMoveCategoryUp={handleMoveCategoryUp}
            handleMoveCategoryDown={handleMoveCategoryDown}
            handleMoveCategoryToTop={handleMoveCategoryToTop}
          />
        )}

        {activeTab === 'runes' && !isRestrictedUser && (
          <RunesTab
            runes={runes}
            runeFormData={runeFormData}
            setRuneFormData={setRuneFormData}
            runeEditingId={runeEditingId}
            setRuneEditingId={setRuneEditingId}
            audioUploading={audioUploading}
            runeImageFresh={runeImageFresh}
            handleRuneSubmit={handleRuneSubmit}
            handleEditRune={handleEditRune}
            handleDeleteRune={handleDeleteRune}
            handleMoveRuneUp={handleMoveRuneUp}
            handleMoveRuneDown={handleMoveRuneDown}
            handleMoveRuneToTop={handleMoveRuneToTop}
            handleMoveRuneToEnd={handleMoveRuneToEnd}
            handleRuneImageUpload={handleRuneImageUpload}
            handleRuneImageDelete={handleRuneImageDelete}
          />
        )}

        {activeTab === 'users' && !isRestrictedUser && (
          <UsersTab
            filteredUsers={filteredUsers}
            userSearchTerm={userSearchTerm}
            setUserSearchTerm={setUserSearchTerm}
            userPaymentFilter={userPaymentFilter}
            setUserPaymentFilter={setUserPaymentFilter}
            userRoleFilter={userRoleFilter}
            setUserRoleFilter={setUserRoleFilter}
            userEditingId={userEditingId}
            userFormData={userFormData}
            setUserFormData={setUserFormData}
            userSaving={userSaving}
            handleSaveUser={handleSaveUser}
            handleEditUser={handleEditUser}
            handleCancelEditUser={handleCancelEditUser}
            handleBlockUser={handleBlockUser}
            handleUnblockUser={handleUnblockUser}
            handleLogoutAllDevices={handleLogoutAllDevices}
            handleUnbindDevice={handleUnbindDevice}
            handleDeleteUser={handleDeleteUser}
            formatDate={formatDate}
          />
        )}

        {activeTab === 'logs' && !isRestrictedUser && (
          <LogsTab
            logs={logs}
            loadLogs={loadLogs}
            handleClearLogs={handleClearLogs}
            formatDate={formatDate}
          />
        )}

        {activeTab === 'security' && !isRestrictedUser && (
          <SecurityTab
            filesStatus={filesStatus}
            filesStatusLoading={filesStatusLoading}
            migrationLoading={migrationLoading}
            decryptLoading={decryptLoading}
            encryptLoading={encryptLoading}
            selectedFiles={selectedFiles}
            migrationResult={migrationResult}
            decryptResult={decryptResult}
            encryptResult={encryptResult}
            handleMigrateEncryption={handleMigrateEncryption}
            loadFilesStatus={loadFilesStatus}
            selectAllEncrypted={selectAllEncrypted}
            selectAllPlain={selectAllPlain}
            handleDecryptSelected={handleDecryptSelected}
            handleEncryptSelected={handleEncryptSelected}
            toggleFileSelection={toggleFileSelection}
            setSelectedFiles={setSelectedFiles}
          />
        )}
      </div>

      <div className="admin-content">
        <div className="words-list" ref={wordsListRef}>
          {activeTab === 'dictionary' && (
            <>
              {loading && !editingId && <div className="loading">Загрузка...</div>}
              <div
                className="words-grid"
                style={{ counterReset: `word-item ${wordsVisibleStart}` }}
              >{wordsGrid}</div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default AdminPanel
