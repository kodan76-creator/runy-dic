// src/api/favorites.ts
// Избранное пользователей — личный файл в папке пользователя:
// public/users/<email_folder>/favorites.json
import { QUEUE_FILE, GITHUB_OWNER, GITHUB_REPO, GITHUB_BRANCH } from './constants'
import { fetchGitHubFile, safeUpdateGitHubFile, updateGitHubFile, getHeaders } from './client'
import { emailToFolderName } from './audio'

// 📁 Путь к файлу избранного конкретного пользователя
export const getFavoritesFileNameForEmail = (email: string | null | undefined): string | null => {
  const folder = emailToFolderName(email)
  if (!folder) return null
  return `public/users/${folder}/favorites.json`
}

// 📂 Список файлов избранного пользователей (Git Trees API)
export const listUserFavoritesFiles = async (): Promise<string[]> => {
  try {
    const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/trees/${GITHUB_BRANCH}?recursive=1`
    const resp = await fetch(url, { headers: getHeaders(), cache: 'no-cache' })
    if (!resp.ok) return []
    const data = await resp.json()
    if (!Array.isArray(data.tree)) return []
    return data.tree
      .filter(item => item.type === 'blob' && /^public\/users\/[^/]+\/favorites\.json$/.test(item.path))
      .map(item => item.path)
  } catch { return [] }
}

// 🗑️ Удалить ID слова из файлов избранного пользователей
// (вызывается при удалении слова из словаря).
// userEmail задан → чистим только файл этого пользователя (личное слово),
// иначе — все файлы (админ удалил слово из общего словаря).
const removeWordFromFavoritesNow = async (
  wordId: string | number,
  userEmail: string | null = null
) => {
  const idStr = String(wordId)
  const files = userEmail
    ? [getFavoritesFileNameForEmail(userEmail)].filter((f): f is string => Boolean(f))
    : await listUserFavoritesFiles()

  // Читаем/обновляем файлы небольшими пачками: последовательный обход десятков
  // файлов избранного растягивал очистку на минуты.
  const CONCURRENCY = 4
  let cursor = 0

  const cleanFile = async (fileName: string) => {
    try {
      const { data, sha, encrypted } = await fetchGitHubFile(fileName)
      if (!sha || !Array.isArray(data)) return
      const normalized = data.map(String)
      if (!normalized.includes(idStr)) return
      // Одно чтение + одна запись: safeUpdateGitHubFile дополнительно читал
      // файл для бэкапа и верификации, хотя формат уже известен из чтения.
      await updateGitHubFile(
        fileName,
        normalized.filter(f => f !== idStr),
        sha,
        { encrypted: encrypted ?? true, pretty: false }
      )
    } catch (e) {
      console.error(`Failed to remove word from ${fileName}:`, e)
    }
  }

  const workers = Array.from(
    { length: Math.min(CONCURRENCY, files.length) },
    async () => {
      while (cursor < files.length) {
        const fileName = files[cursor++]
        await cleanFile(fileName)
      }
    }
  )
  await Promise.all(workers)
}

// Очистки запускаются в фоне после удаления карточки и могут пересекаться.
// Выполняем их строго по одной: иначе два параллельных обновления одного
// favorites.json получают 409 и могут вернуть уже удалённый id.
let favoritesCleanupTail: Promise<void> = Promise.resolve()

export const removeWordFromAllFavorites = (
  wordId: string | number,
  userEmail: string | null = null
): Promise<void> => {
  const run = favoritesCleanupTail.then(() => removeWordFromFavoritesNow(wordId, userEmail))
  favoritesCleanupTail = run.catch(() => {})
  return run
}

export const getFavoritesForUser = async (userEmail) => {
  if (!userEmail) return null
  const fileName = getFavoritesFileNameForEmail(userEmail)
  if (!fileName) return null
  try {
    const { data, ok } = await fetchGitHubFile(fileName)
    // Слабый интернет / сетевая ошибка — возвращаем null, чтобы вызывающий
    // (Home) упал на локальном кэше favorites:<email>.
    if (ok === false) return null
    if (!Array.isArray(data)) return []
    return data.map(String)
  } catch (e) {
    console.error('getFavoritesForUser error:', e)
    return null
  }
}

export const updateFavoritesForUser = async (userEmail, favoritesArray, clientUpdatedAt: string | null = null) => {
  if (!userEmail) throw new Error('userEmail required')
  const fileName = getFavoritesFileNameForEmail(userEmail)
  if (!fileName) throw new Error('Invalid email')

  const toTs = (s) => { const t = Date.parse(s); return isNaN(t) ? 0 : t }
  const maxRetries = 5
  const baseDelay = 400

  // helper: append an entry to global queue file (persist intent оффлайн)
  const enqueueToQueue = async (entry) => {
    let attempts = 0
    while (attempts < 3) {
      try {
        const { data: qdata, sha: qsha } = await fetchGitHubFile(QUEUE_FILE)
        const qarr = Array.isArray(qdata) ? qdata : []
        qarr.push(entry)
        await safeUpdateGitHubFile(QUEUE_FILE, qarr, qsha)
        return true
      } catch (e) {
        if (e.message && (e.message.includes('409') || e.message.includes('Conflict'))) {
          attempts++
          await new Promise(res => setTimeout(res, 200 + attempts * 150))
          continue
        }
        console.error('enqueueToQueue error:', e)
        return false
      }
    }
    console.error('Failed to enqueue after attempts')
    return false
  }

  // Применить отложенные записи из очереди для данного пользователя.
  // Берём самую свежую запись (последний оффлайн-интент) и записываем в файл.
  const processQueueForUser = async () => {
    try {
      const { data: qdata, sha: qsha } = await fetchGitHubFile(QUEUE_FILE)
      const queueArr = Array.isArray(qdata) ? qdata : []
      const myEntries = queueArr
        .filter(q => String(q.userEmail).toLowerCase() === String(userEmail).toLowerCase())
        .sort((a, b) => toTs(a.updatedAt || a.createdAt) - toTs(b.updatedAt || b.createdAt))

      if (myEntries.length === 0) return

      const latest = myEntries[myEntries.length - 1]
      const qFavs = Array.isArray(latest.favorites) ? latest.favorites.map(String) : []

      const { sha: currentSha } = await fetchGitHubFile(fileName)
      await safeUpdateGitHubFile(fileName, qFavs, currentSha)

      // Удалить обработанные записи из глобальной очереди
      const remaining = queueArr.filter(q =>
        !(String(q.userEmail).toLowerCase() === String(userEmail).toLowerCase() && myEntries.includes(q))
      )
      await safeUpdateGitHubFile(QUEUE_FILE, remaining, qsha)
    } catch (e) {
      console.warn('Failed to process favorites queue:', e)
    }
  }

  let retries = 0
  while (retries < maxRetries) {
    try {
      // Сначала обработать отложенные записи из очереди
      await processQueueForUser()

      // Записать текущее состояние избранного в личный файл пользователя
      const { sha } = await fetchGitHubFile(fileName)
      const normalized = (favoritesArray || []).map(String)
      await safeUpdateGitHubFile(fileName, normalized, sha)
      return true
    } catch (error) {
      if (error.message && (error.message.includes('409') || error.message.includes('Conflict'))) {
        retries++
        console.warn(`Favorites update conflict, attempt ${retries}`)
        await new Promise(res => setTimeout(res, baseDelay * retries + Math.random() * 200))
        continue
      }
      console.error('updateFavoritesForUser error:', error)
      // Сохранить намерение в очередь (оффлайн / повтор при следующем входе)
      const entry = { id: Date.now().toString() + Math.floor(Math.random() * 1000), userEmail, favorites: (favoritesArray || []).map(String), updatedAt: clientUpdatedAt || new Date().toISOString(), createdAt: new Date().toISOString() }
      try {
        await enqueueToQueue(entry)
        console.warn('Saved favorites update intent to queue for later processing')
      } catch (e) {
        console.error('Failed to persist favorites intent to queue:', e)
      }
      return false
    }
  }

  // Exhausted retries — persist intent
  const entry = { id: Date.now().toString() + Math.floor(Math.random() * 1000), userEmail, favorites: (favoritesArray || []).map(String), updatedAt: clientUpdatedAt || new Date().toISOString(), createdAt: new Date().toISOString() }
  try {
    await enqueueToQueue(entry)
    console.warn('Saved favorites update intent to queue after retries exhausted')
  } catch (e) {
    console.error('Failed to persist favorites intent to queue after retries exhausted:', e)
  }
  return false
}
