// src/AdminPanel.test.tsx
// Регрессия: активная вкладка админки хранится в общем ключе localStorage
// (admin_active_tab). Раньше админ открывал «Пользователи», разлогинился —
// и обычный пользователь видел остатки секции (заголовок «Пользователи (0)»,
// поиск, фильтры, «Пользователи не найдены»), хотя кнопки вкладок ему скрыты.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import AdminPanel from './AdminPanel'
import { getDictionary, getCategories, addWord, updateWord, deleteWord, getRunes, updateRune, deleteImageFile } from './githubApi'

// ── Моки: панель не должна ходить в сеть и в кэши ────────────────────────────
vi.mock('./githubApi', () => {
  const dictResponse = async () => ({ data: [], ok: true })
  return {
    verifyAdmin: vi.fn(async () => null),
    verifyUser: vi.fn(async () => null),
    getDictionary: vi.fn(dictResponse),
    addWord: vi.fn(async () => ({})),
    updateWord: vi.fn(async () => ({})),
    deleteWord: vi.fn(async () => ({})),
    moveWordUp: vi.fn(async () => ({})),
    moveWordDown: vi.fn(async () => ({})),
    moveWordToTop: vi.fn(async () => ({})),
    moveWordToBottom: vi.fn(async () => ({})),
    moveWordToPosition: vi.fn(async () => ({})),
    getUsers: vi.fn(async () => []),
    updateUser: vi.fn(async () => ({})),
    blockUser: vi.fn(async () => ({})),
    unblockUser: vi.fn(async () => ({})),
    deleteUser: vi.fn(async () => ({ moved: 0 })),
    logoutAllDevices: vi.fn(async () => ({})),
    unbindDevice: vi.fn(async () => ({})),
    getLogs: vi.fn(async () => []),
    clearLogs: vi.fn(async () => ({})),
    getCategories: vi.fn(dictResponse),
    addCategory: vi.fn(async () => ({})),
    updateCategory: vi.fn(async () => ({})),
    deleteCategory: vi.fn(async () => ({})),
    moveCategoryUp: vi.fn(async () => ({})),
    moveCategoryDown: vi.fn(async () => ({})),
    moveCategoryToTop: vi.fn(async () => ({})),
    addPersonalCategory: vi.fn(async () => ({ id: 'u1', name: 'Моя' })),
    deletePersonalCategory: vi.fn(async () => true),
    getRunes: vi.fn(dictResponse),
    addRune: vi.fn(async () => ({})),
    updateRune: vi.fn(async () => ({})),
    deleteRune: vi.fn(async () => ({})),
    moveRuneUp: vi.fn(async () => ({})),
    moveRuneDown: vi.fn(async () => ({})),
    moveRuneToTop: vi.fn(async () => ({})),
    moveRuneToEnd: vi.fn(async () => ({})),
    ensureUserDictionaryFile: vi.fn(async () => ({})),
    uploadAudioFile: vi.fn(async () => ({})),
    deleteAudioFile: vi.fn(async () => ({})),
    uploadImageFile: vi.fn(async () => ({})),
    deleteImageFile: vi.fn(async () => ({})),
    buildImageUrl: vi.fn((file: string, folder?: string) => (folder ? `${folder}/${file}` : file)),
    migrateAllFiles: vi.fn(async () => []),
    checkFilesEncryptionStatus: vi.fn(async () => []),
    decryptFiles: vi.fn(async () => []),
    encryptFiles: vi.fn(async () => []),
    emailToFolderName: vi.fn((email: string) => String(email).replace(/[@.]/g, '_')),
    importDictionary: vi.fn(async () => 0),
    humanizeImportError: vi.fn((e: unknown) => String((e as Error)?.message ?? e)),
    normalizeImportIds: vi.fn((arr: unknown) => arr),
    removeCategoryFromAllWords: vi.fn(async () => 0),
    flushOfflineChanges: vi.fn(async () => 0),
    collectAudioUrls: vi.fn(() => []),
    precacheUrls: vi.fn(),
    invalidateImageCache: vi.fn(() => false),
  }
})

vi.mock('./api/offline', () => ({
  isOnline: vi.fn(() => true),
  cacheDictionaryForOffline: vi.fn(),
  getCachedDictionary: vi.fn(() => undefined),
  getCachedCategories: vi.fn(() => undefined),
  getCachedRunes: vi.fn(() => undefined),
  cacheRunesForOffline: vi.fn(),
}))

vi.mock('./hooks/useScrollRestoration', () => ({ useScrollRestoration: vi.fn() }))

describe('AdminPanel: активная вкладка и restricted-пользователь', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('обычному пользователю не показываются «остатки» секции «Пользователи» из-под админа', async () => {
    // Админ оставил открытой вкладку «Пользователи» и разлогинился
    localStorage.setItem('admin_active_tab', 'users')

    render(
      <AdminPanel
        currentUser={{ email: 'user@example.com', role: 'user' }}
        onAdminLogin={vi.fn()}
        onAdminLogout={vi.fn()}
      />,
    )

    // Секция «Пользователи» не отрисована: ни заголовка, ни поиска, ни фильтров
    expect(screen.queryByRole('heading', { name: /Пользователи \(/ })).toBeNull()
    expect(screen.queryByPlaceholderText('Поиск пользователя...')).toBeNull()
    expect(screen.queryByText('Пользователи не найдены')).toBeNull()
    // Кнопки чужих вкладок тоже нет
    expect(screen.queryByRole('button', { name: /Пользователи/ })).toBeNull()
    // Открыт «Словарь» — единственная доступная restricted-пользователю вкладка
    expect(screen.getByRole('button', { name: /Словарь/ })).toHaveClass('active')

    // Хранилище перезаписано: следующий вход откроет словарь
    await waitFor(() => expect(localStorage.getItem('admin_active_tab')).toBe('dictionary'))
  })

  it('админу сохранённая вкладка «Пользователи» продолжает открываться', async () => {
    localStorage.setItem('admin_active_tab', 'users')
    localStorage.setItem('adminUser', JSON.stringify({ email: 'admin@example.com', role: 'admin' }))

    render(
      <AdminPanel
        currentUser={null}
        onAdminLogin={vi.fn()}
        onAdminLogout={vi.fn()}
      />,
    )

    expect(await screen.findByRole('button', { name: /Пользователи/ })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /Пользователи \(/ })).toBeInTheDocument()
    expect(localStorage.getItem('admin_active_tab')).toBe('users')
  })
})

// 🗑 Удаление карточки: локальное состояние обновляется сразу, полный словарь
// (1,3 МБ) повторно не скачивается — иначе на 3699 карточках удаление зависало.
describe('AdminPanel: удаление карточки', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('adminUser', JSON.stringify({ email: 'admin@example.com', role: 'admin' }))
    vi.mocked(getDictionary).mockResolvedValue({
      data: [
        { id: '1', word: 'а', translation: 'a' },
        { id: '2', word: 'б', translation: 'b' },
      ],
      sha: null,
      ok: true,
      exists: true,
    } as never)
    vi.mocked(deleteWord).mockClear()
    vi.mocked(getDictionary).mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.mocked(getDictionary).mockResolvedValue({ data: [], sha: null, ok: true, exists: true } as never)
  })

  it('убирает карточку локально и не перезагружает весь словарь', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(
      <AdminPanel currentUser={null} onAdminLogin={vi.fn()} onAdminLogout={vi.fn()} />,
    )

    await waitFor(() => expect(container.querySelectorAll('.word-item')).toHaveLength(2))
    const dictionaryLoadsBefore = vi.mocked(getDictionary).mock.calls.length

    fireEvent.click(container.querySelector('.word-item .delete-btn') as HTMLElement)

    await waitFor(() => expect(deleteWord).toHaveBeenCalledWith(
      '1',
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({ id: '1' })
    ))
    await waitFor(() => expect(container.querySelectorAll('.word-item')).toHaveLength(1))
    expect(vi.mocked(getDictionary).mock.calls.length).toBe(dictionaryLoadsBefore)
    expect(confirmSpy).toHaveBeenCalled()
  })

  it('возвращает карточку, если запись на GitHub не удалась', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(deleteWord).mockRejectedValueOnce(new Error('нет сети'))
    const { container } = render(
      <AdminPanel currentUser={null} onAdminLogin={vi.fn()} onAdminLogout={vi.fn()} />,
    )

    await waitFor(() => expect(container.querySelectorAll('.word-item')).toHaveLength(2))
    fireEvent.click(container.querySelector('.word-item .delete-btn') as HTMLElement)

    await waitFor(() => expect(deleteWord).toHaveBeenCalled())
    await waitFor(() => expect(container.querySelectorAll('.word-item')).toHaveLength(2))
  })
})

// 🖼 Замена картинки руны: прежний файл удаляется только ПОСЛЕ успешного
// сохранения. Пока не нажато «Обновить», карточка показывает сохранённое
// состояние (старая картинка остаётся рабочей), а при «Отмене» ссылка в
// runes.json не остаётся на удалённый файл.
describe('AdminPanel: замена картинки руны', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('admin_active_tab', 'runes')
    localStorage.setItem('adminUser', JSON.stringify({ email: 'admin@example.com', role: 'admin' }))
    vi.mocked(getRunes).mockResolvedValue({
      data: [{ id: 'r1', name: 'ФАИС-СУ', image: '01_FAIS-SU.png', power: '', keywords: '' }],
      ok: true,
    } as never)
    vi.mocked(updateRune).mockClear()
    vi.mocked(deleteImageFile).mockClear()
  })

  afterEach(() => {
    vi.mocked(getRunes).mockResolvedValue({ data: [], ok: true } as never)
  })

  const renderRunesTab = () =>
    render(<AdminPanel currentUser={null} onAdminLogin={vi.fn()} onAdminLogout={vi.fn()} />)

  it('картинка заменена и нажато «Обновить» — прежний файл удалён', async () => {
    const { container } = renderRunesTab()

    // Руна подгрузилась, открываем её на редактирование
    await screen.findByText('ФАИС-СУ')
    fireEvent.click(container.querySelector('.rune-item .edit-btn') as HTMLElement)

    // В поле картинки — сохранённое имя; подставляем новое (как после загрузки)
    const imageInput = await screen.findByLabelText('Имя файла картинки руны')
    expect((imageInput as HTMLInputElement).value).toBe('01_FAIS-SU.png')
    fireEvent.change(imageInput, { target: { value: '01_FAIS-SU_a1b2c3.png' } })

    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))

    await waitFor(() =>
      expect(deleteImageFile).toHaveBeenCalledWith('01_FAIS-SU.png', 'admin@example.com', true, 'n_runy'),
    )
    expect(updateRune).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ image: '01_FAIS-SU_a1b2c3.png' }),
    )
  })

  it('картинка не менялась — прежний файл не удаляется', async () => {
    const { container } = renderRunesTab()

    await screen.findByText('ФАИС-СУ')
    fireEvent.click(container.querySelector('.rune-item .edit-btn') as HTMLElement)
    fireEvent.click(await screen.findByRole('button', { name: 'Обновить' }))

    await waitFor(() => expect(updateRune).toHaveBeenCalledTimes(1))
    expect(deleteImageFile).not.toHaveBeenCalled()
  })
})

// ── Заглушка Audio: jsdom не декодирует медиа и не шлёт error/ended ──────────
class MockAudio {
  static instances: MockAudio[] = []
  src: string
  currentTime = 0
  paused = false
  listeners: Record<string, Array<() => void>> = {}

  constructor(src: string) {
    this.src = src
    MockAudio.instances.push(this)
  }
  addEventListener(type: string, cb: () => void) {
    ;(this.listeners[type] ||= []).push(cb)
  }
  pause() { this.paused = true }
  play() { this.paused = false; return Promise.resolve() }
  emit(type: string) {
    ;(this.listeners[type] || []).forEach(cb => cb())
  }
}

describe('AdminPanel: повторное нажатие ▶️ не задваивает звук', () => {
  beforeEach(() => {
    localStorage.clear()
    MockAudio.instances = []
    vi.stubGlobal('Audio', MockAudio)
    // Словарь с аудио — в сетке появляется карточка слова с кнопкой ▶️
    vi.mocked(getDictionary).mockResolvedValue({
      data: [{ id: 1, word: 'sun', translation: 'солнце', audio: 'sun_runy.webm' }],
      sha: null,
      ok: true,
      exists: true,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    // Пустой словарь — как в значении по умолчанию из фабрики мока
    vi.mocked(getDictionary).mockResolvedValue({ data: [], sha: null, ok: true, exists: true })
  })

  const renderPanel = () => render(
    <AdminPanel
      currentUser={{ email: 'user@example.com', role: 'user' }}
      onAdminLogin={vi.fn()}
      onAdminLogout={vi.fn()}
    />,
  )

  it('повторное ▶️ останавливает предыдущее воспроизведение', async () => {
    renderPanel()
    const btn = await screen.findByTitle('Воспроизвести')

    fireEvent.click(btn)
    expect(MockAudio.instances).toHaveLength(1)
    expect(MockAudio.instances[0].paused).toBe(false)

    fireEvent.click(btn)
    expect(MockAudio.instances).toHaveLength(2)
    expect(MockAudio.instances[0].paused).toBe(true)
    expect(MockAudio.instances[1].paused).toBe(false)
  })

  it('запоздавший сбой первой попытки не поднимает второй плеер', async () => {
    renderPanel()
    const btn = await screen.findByTitle('Воспроизвести')

    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(MockAudio.instances).toHaveLength(2)

    // Первая попытка «падает» уже после повторного нажатия (404 на локальный URL)
    act(() => { MockAudio.instances[0].emit('error') })

    // Без токена попытки запоздавший откат на raw создавал бы третий плеер —
    // два источника звучали бы одновременно (задвоенный звук)
    expect(MockAudio.instances).toHaveLength(2)
    expect(MockAudio.instances[1].paused).toBe(false)
  })

  it('error и отклонённый play() дают один откат на raw', async () => {
    renderPanel()
    const btn = await screen.findByTitle('Воспроизвести')

    fireEvent.click(btn)
    act(() => { MockAudio.instances[0].emit('error') })

    expect(MockAudio.instances).toHaveLength(2)
    expect(MockAudio.instances[1].src).toContain('raw.githubusercontent.com')

    // Второй сигнал той же попытки: в браузере error и play() падают вместе
    act(() => { MockAudio.instances[0].emit('error') })
    expect(MockAudio.instances).toHaveLength(2)
  })
})

// ── Предупреждения формы словаря не должны залипать ─────────────────────────
// Регресс: «Такая категория уже есть» из проверки своей категории попадала в
// постоянный баннер error внизу формы и не гасла — ни при вводе нового текста,
// ни при «Отмене», ни при открытии другой карточки (только submit/перезагрузка).
// Теперь дубликат показывается временным тостом, а баннер формы самоустраняется.
describe('AdminPanel: предупреждения формы не висят вечно', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('дубликат своей категории — временный тост, постоянный баннер не появляется', async () => {
    vi.mocked(getCategories).mockResolvedValueOnce({ data: [{ id: 'c1', name: 'Молитва' }], sha: null, ok: true, exists: true } as any)

    render(
      <AdminPanel
        currentUser={{ email: 'user@example.com', role: 'user' }}
        onAdminLogin={vi.fn()}
        onAdminLogout={vi.fn()}
      />,
    )

    const input = await screen.findByLabelText('Название своей категории')
    fireEvent.change(input, { target: { value: 'молитва' } })
    fireEvent.click(screen.getByRole('button', { name: 'Добавить свою категорию' }))

    await waitFor(() => expect(screen.getByText(/Такая категория уже есть/)).toBeInTheDocument())
    // Постоянный баннер внизу формы не использовался — он и «залипал» раньше
    expect(document.querySelector('.word-form .error')).toBeNull()
  })

  it('ошибка формы гаснет автоматически, а не висит до перезагрузки', async () => {
    vi.useFakeTimers()
    try {
      vi.mocked(addWord).mockRejectedValueOnce(new Error('boom'))
      render(
        <AdminPanel
          currentUser={{ email: 'user@example.com', role: 'user' }}
          onAdminLogin={vi.fn()}
          onAdminLogout={vi.fn()}
        />,
      )
      await act(async () => { await vi.advanceTimersByTimeAsync(50) })

      const form = document.querySelector('form.word-form') as HTMLFormElement
      expect(form).toBeTruthy()
      await act(async () => {
        fireEvent.submit(form)
        await vi.advanceTimersByTimeAsync(1)
      })

      // Ошибка сохранения показана в баннере формы
      expect(screen.getByText('boom')).toBeInTheDocument()

      // …но не висит вечно: через 10 секунд баннер убирается сам
      await act(async () => { await vi.advanceTimersByTimeAsync(10_001) })
      expect(document.querySelector('.word-form .error')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

// ── Большая сетка слов не должна целиком жить в DOM ──────────────────────────
// Раньше поиск/подсветка перерисовывали все 900+ карточек, из-за чего ввод в
// админке подтормаживал и грузил CPU. Показываем порцию и догружаем остальное.
describe('AdminPanel: порционная отрисовка сетки слов', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('admin_active_tab', 'dictionary')
    localStorage.setItem('adminUser', JSON.stringify({ email: 'admin@example.com', role: 'admin' }))
    vi.mocked(getDictionary).mockResolvedValue({
      data: Array.from({ length: 150 }, (_, i) => ({
        id: i + 1,
        word: `Слово ${i}`,
        translation: `Перевод ${i}`,
      })),
      sha: null,
      ok: true,
      exists: true,
    })
  })

  afterEach(() => {
    vi.mocked(getDictionary).mockResolvedValue({ data: [], sha: null, ok: true, exists: true })
  })

  it('сначала показывает 100 карточек, остальные — по кнопке «Показать ещё»', async () => {
    render(<AdminPanel currentUser={null} onAdminLogin={vi.fn()} onAdminLogout={vi.fn()} />)

    expect(await screen.findByText('Слово 0')).toBeInTheDocument()
    expect(document.querySelectorAll('.word-item')).toHaveLength(100)

    fireEvent.click(screen.getByRole('button', { name: /Показать ещё/ }))
    expect(document.querySelectorAll('.word-item')).toHaveLength(150)
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull()
  })

  it('переход к последней карточке не загружает весь словарь в DOM', async () => {
    render(<AdminPanel currentUser={null} onAdminLogin={vi.fn()} onAdminLogout={vi.fn()} />)

    expect(await screen.findByText('Слово 0')).toBeInTheDocument()
    expect(screen.queryByText('Слово 149')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /К последней/ }))

    expect(screen.getByText('Слово 149')).toBeInTheDocument()
    expect(screen.queryByText('Слово 0')).toBeNull()
    expect(document.querySelectorAll('.word-item')).toHaveLength(100)
    expect(screen.getByRole('button', { name: /К первой/ })).not.toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /К первой/ }))

    expect(screen.getByText('Слово 0')).toBeInTheDocument()
    expect(screen.queryByText('Слово 149')).toBeNull()
    expect(document.querySelectorAll('.word-item')).toHaveLength(100)
  })
})

// ── Обновление карточки не должно ждать запись всего словаря ─────────────────
// Раньше кнопка висела «Сохранение…» пока GitHub не перезапишет 1–30 МБ,
// и только потом карточка менялась в списке. Теперь правка видна сразу.
describe('AdminPanel: оптимистичное обновление карточки', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('admin_active_tab', 'dictionary')
    localStorage.setItem('adminUser', JSON.stringify({ email: 'admin@example.com', role: 'admin' }))
    vi.mocked(getDictionary).mockResolvedValue({
      data: [{ id: '1', word: 'Старое слово', translation: 'Старый перевод' }],
      sha: null,
      ok: true,
      exists: true,
    })
    vi.mocked(updateWord).mockReset()
    vi.mocked(updateWord).mockResolvedValue({ id: '1', word: 'Новое слово', translation: 'Новый перевод' })
  })

  afterEach(() => {
    vi.mocked(getDictionary).mockResolvedValue({ data: [], sha: null, ok: true, exists: true })
  })

  const openEditor = async () => {
    render(<AdminPanel currentUser={null} onAdminLogin={vi.fn()} onAdminLogout={vi.fn()} />)
    await screen.findByText('Старое слово')
    fireEvent.click(document.querySelector('.word-item .edit-btn') as HTMLElement)
    const wordInput = screen.getByPlaceholderText('Слово на рунном языке') as HTMLTextAreaElement
    fireEvent.change(wordInput, { target: { value: 'Новое слово' } })
    return wordInput
  }

  it('показывает новое значение до ответа GitHub', async () => {
    let resolveSave!: (value: any) => void
    vi.mocked(updateWord).mockImplementationOnce(() => new Promise(resolve => { resolveSave = resolve }))

    await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))

    // Ответ ещё не пришёл, но карточку уже видно, форма свободна для работы.
    expect(document.querySelector('.word-title')).toHaveTextContent('Новое слово')
    expect(screen.getByText('💾 Сохраняем…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Добавить' })).not.toBeDisabled()

    await act(async () => { resolveSave({ id: '1', word: 'Новое слово', translation: 'Старый перевод' }) })
    expect(screen.queryByText('💾 Сохраняем…')).toBeNull()
  })

  it('при ошибке записи возвращает прежнее значение и черновик формы', async () => {
    vi.mocked(updateWord).mockRejectedValueOnce(new Error('HTTP 500'))

    await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))

    await waitFor(() => expect(document.querySelector('.word-title')).toHaveTextContent('Старое слово'))
    expect((screen.getByPlaceholderText('Слово на рунном языке') as HTMLTextAreaElement).value).toBe('Новое слово')
    expect(screen.getByRole('button', { name: 'Обновить' })).toBeInTheDocument()
  })
})
