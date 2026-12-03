// src/api/dictionary.test.ts
// Регресс: при удалении категории её id убирается из словарей — иначе в
// карточках остаётся «висячий» id и он отображается цифрами.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  fetchGitHubFile: vi.fn(),
  updateGitHubFile: vi.fn(),
}))

vi.mock('./client', () => ({
  fetchGitHubFile: h.fetchGitHubFile,
  updateGitHubFile: h.updateGitHubFile,
  isRetryableGitHubError: vi.fn(() => false),
  getHeaders: vi.fn(() => ({})),
  withWriteLock: vi.fn((_fileName: string, task: () => Promise<unknown>) => task()),
}))
vi.mock('./favorites', () => ({ removeWordFromAllFavorites: vi.fn(async () => {}) }))
vi.mock('./offline', () => ({
  isOnline: vi.fn(() => true),
  enqueueOfflineChange: vi.fn(),
  getOfflineChanges: vi.fn(() => []),
  removeOfflineChanges: vi.fn(),
  applyOfflineChange: vi.fn((x: unknown) => x),
  getCachedDictionary: vi.fn(() => undefined),
  cacheDictionaryForOffline: vi.fn(),
}))

import { removeWordFromAllFavorites } from './favorites'
import { getDictionary, removeCategoryFromAllWords, addWord, updateWord, deleteWord, moveWordUp } from './dictionary'

const USER_FILE = 'public/users/user_x.ru/dictionary.json'
const WORDS = [
  { id: 1, word: 'а', category: ['123', '456'] },
  { id: 2, word: 'б', category: ['456'] },
  { id: 3, word: 'в' },
]

describe('removeCategoryFromAllWords', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.fetchGitHubFile.mockImplementation(async (name: string) =>
      name === USER_FILE || name === 'dictionary.json'
        ? { data: WORDS, sha: 'sha1', ok: true, exists: true }
        : { data: [], sha: null, ok: true, exists: false })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('с email чистит только словарь этого пользователя', async () => {
    const updated = await removeCategoryFromAllWords('456', 'user@x.ru')

    expect(h.fetchGitHubFile).toHaveBeenCalledTimes(1)
    expect(h.fetchGitHubFile).toHaveBeenCalledWith(USER_FILE)
    expect(updated).toBe(1)

    const [file, arr, sha] = h.updateGitHubFile.mock.calls[0]
    expect(file).toBe(USER_FILE)
    expect(sha).toBe('sha1')
    expect(arr).toEqual([
      { id: 1, word: 'а', category: ['123'] },
      { id: 2, word: 'б', category: [] },
      { id: 3, word: 'в' },
    ])
  })

  it('когда id ни в одном слове нет — файлы не перезаписываются', async () => {
    const updated = await removeCategoryFromAllWords('нет-такого-id', 'user@x.ru')
    expect(updated).toBe(0)
    expect(h.updateGitHubFile).not.toHaveBeenCalled()
  })

  it('без email чистит общий словарь и личные (кроме архива _deleted)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        tree: [
          { type: 'blob', path: 'dictionary.json' },
          { type: 'blob', path: USER_FILE },
          { type: 'blob', path: 'public/users/_deleted/gone.ru/dictionary.json' },
          { type: 'blob', path: 'categories.json' },
        ],
      }),
    })))

    const updated = await removeCategoryFromAllWords('456')

    const requested = h.fetchGitHubFile.mock.calls.map(c => c[0])
    expect(requested).toContain('dictionary.json')
    expect(requested).toContain(USER_FILE)
    expect(requested).not.toContain('public/users/_deleted/gone.ru/dictionary.json')
    expect(requested).not.toContain('categories.json')
    expect(updated).toBe(2) // оба словаря содержали удаляемый id
  })
})

describe('getDictionary', () => {
  it('оплаченный пользователь видит личные слова с id, совпадающими с общими', async () => {
    h.fetchGitHubFile.mockImplementation(async (name: string) => {
      if (name === 'dictionary.json') {
        return { data: [{ id: '1', word: 'общее' }], sha: 's1', ok: true, exists: true }
      }
      if (name === USER_FILE) {
        return { data: [{ id: '1', word: 'личное' }], sha: 's2', ok: true, exists: true }
      }
      return { data: [], sha: null, ok: true, exists: false }
    })

    const result = await getDictionary({ role: 'user', paid: true, email: 'user@x.ru' })

    expect(result.data.map((w: any) => w.word)).toEqual(['общее', 'личное'])
    expect(result.data[1]).toMatchObject({ __dictionarySource: 'personal' })
  })

  it('скрывает карточку, удалённую через журнал удалений', async () => {
    h.fetchGitHubFile.mockImplementation(async (name: string) => {
      if (name === 'deleted_words.json') {
        return {
          data: [{ file: 'dictionary.json', id: '2', fp: '2\u0000б\u0000b' }],
          sha: 'd1', ok: true, exists: true, encrypted: true,
        }
      }
      return {
        data: [
          { id: '1', word: 'а', translation: 'a' },
          { id: '2', word: 'б', translation: 'b' },
          { id: '3', word: 'в', translation: 'v' },
        ],
        sha: 's1', ok: true, exists: true, encrypted: true,
      }
    })

    const result = await getDictionary({ role: 'admin' })

    expect(result.data.map((w: any) => w.id)).toEqual(['1', '3'])
  })

  it('не скрывает общее слово из-за удаления личного с тем же id', async () => {
    h.fetchGitHubFile.mockImplementation(async (name: string) => {
      if (name === 'deleted_words.json') {
        return {
          data: [{ file: USER_FILE, id: '2', fp: '2\u0000б\u0000b' }],
          sha: 'd1', ok: true, exists: true, encrypted: true,
        }
      }
      return {
        data: [{ id: '2', word: 'б', translation: 'b' }],
        sha: 's1', ok: true, exists: true, encrypted: true,
      }
    })

    const result = await getDictionary({ role: 'admin' })

    expect(result.data.map((w: any) => w.id)).toEqual(['2'])
  })
})

// ⚡ Регресс скорости: одна операция со словарём = одно чтение + одна запись.
// Раньше безопасная запись дополнительно читала файл для бэкапа, для проверки
// формата и для верификации после PUT — 4 запроса 1 МБ на каждое действие.
describe('запись словаря без лишних чтений', () => {
  const admin: any = { role: 'admin' }
  const DELETED_FILE = 'deleted_words.json'
  const wordsRead = () => h.fetchGitHubFile.mock.calls.filter(c => c[0] === 'dictionary.json')

  beforeEach(() => {
    vi.clearAllMocks()
    h.fetchGitHubFile.mockImplementation(async (name: string) => {
      if (name === DELETED_FILE) {
        return { data: [], sha: null, ok: true, exists: false }
      }
      return {
        data: [{ id: '1', word: 'а' }, { id: '2', word: 'б' }, { id: '3', word: 'в' }],
        sha: 'sha-1',
        ok: true,
        exists: true,
        encrypted: true,
      }
    })
  })

  it('addWord обновляет файл после одного чтения и передаёт формат в запись', async () => {
    await addWord({ word: 'новое' }, 'admin@example.com', admin)

    expect(wordsRead()).toHaveLength(1)
    expect(h.updateGitHubFile).toHaveBeenCalledTimes(1)
    const [file, arr, sha, options] = h.updateGitHubFile.mock.calls[0] as any
    expect(file).toBe('dictionary.json')
    expect(arr).toHaveLength(4)
    expect(sha).toBe('sha-1')
    expect(options).toEqual({ encrypted: true, pretty: false })
  })

  it('updateWord меняет только нужную карточку', async () => {
    const saved = await updateWord('2', { word: 'исправленное' }, admin)

    expect(wordsRead()).toHaveLength(1)
    expect(h.updateGitHubFile).toHaveBeenCalledTimes(1)
    expect(saved).toMatchObject({ id: '2', word: 'исправленное' })
    const arr = h.updateGitHubFile.mock.calls[0][1] as any[]
    expect(arr.map(w => w.word)).toEqual(['а', 'исправленное', 'в'])
  })

  it('moveWordUp переставляет карточку без повторного чтения файла', async () => {
    const moved = await moveWordUp('3', admin)

    expect(moved).toBe(true)
    expect(wordsRead()).toHaveLength(1)
    expect(h.updateGitHubFile).toHaveBeenCalledTimes(1)
    const arr = h.updateGitHubFile.mock.calls[0][1] as any[]
    expect(arr.map(w => w.id)).toEqual(['1', '3', '2'])
  })

  it('moveWordUp считает позиции без уже удалённых карточек', async () => {
    h.fetchGitHubFile.mockImplementation(async (name: string) => {
      if (name === DELETED_FILE) {
        return {
          data: [{ file: 'dictionary.json', id: '1', fp: '1\u0000а\u0000' }],
          sha: 'd2', ok: true, exists: true, encrypted: true,
        }
      }
      return {
        data: [{ id: '1', word: 'а' }, { id: '2', word: 'б' }, { id: '3', word: 'в' }],
        sha: 'sha-1', ok: true, exists: true, encrypted: true,
      }
    })

    const moved = await moveWordUp('3', admin)

    expect(moved).toBe(true)
    const arr = h.updateGitHubFile.mock.calls[0][1] as any[]
    // Удалённая карточка физически убирается, видимая «в» поднимается над «б».
    expect(arr.map(w => w.id)).toEqual(['3', '2'])
  })

  it('deleteWord не ждёт очистку избранного', async () => {
    let finishFavorites: (() => void) | undefined
    vi.mocked(removeWordFromAllFavorites).mockImplementationOnce(
      () => new Promise<void>((resolve) => { finishFavorites = resolve })
    )

    const removed = await deleteWord('2', admin)

    expect(removed).toMatchObject({ id: '2' })
    expect(removeWordFromAllFavorites).toHaveBeenCalledWith('2', null)
    finishFavorites?.()
  })

  it('deleteWord дописывает журнал, а не перезаписывает словарь', async () => {
    const snapshot = { id: '2', word: 'б' }
    await deleteWord('2', admin, snapshot)

    // Словарь на 1,3 МБ даже не читается и не записывается.
    expect(wordsRead()).toHaveLength(0)
    const dictionaryWrites = h.updateGitHubFile.mock.calls.filter(c => c[0] === 'dictionary.json')
    expect(dictionaryWrites).toHaveLength(0)

    const [file, arr] = h.updateGitHubFile.mock.calls[0] as any
    expect(file).toBe(DELETED_FILE)
    expect(arr).toEqual([{ file: 'dictionary.json', id: '2', fp: '2\u0000б\u0000' }])
  })

  it('deleteWord пользователя чистит только его избранное', async () => {
    await deleteWord('2', { role: 'user', email: 'user@x.ru' })

    expect(removeWordFromAllFavorites).toHaveBeenCalledWith('2', 'user@x.ru')
  })
})