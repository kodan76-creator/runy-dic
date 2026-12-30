// src/pages/Home.test.tsx
// Тесты шапки главного экрана: логотип run_r виден везде, кроме «Рунной
// раскладки» и «Рунного алфавита». Подрежим «Новых Рун» хранится в localStorage
// и остаётся 'layout'/'alphabet' после возврата в «Словарь» — из-за этого
// логотип раньше пропадал в Словаре.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import Home from './Home'
import { getCategories, getDictionary, getFavoritesForUser, getRunes, updateFavoritesForUser } from '../githubApi'

// ── Моки: компонент не должен ходить в сеть, к аудио и в IndexedDB ──────────
vi.mock('../githubApi', () => ({
  logoutUser: vi.fn(async () => true),
  getDictionary: vi.fn(async () => ({ data: [], ok: true })),
  logSearch: vi.fn(async () => ({})),
  getCategories: vi.fn(async () => ({ data: [], ok: true })),
  getFavoritesForUser: vi.fn(async () => []),
  updateFavoritesForUser: vi.fn(async () => true),
  collectAudioUrls: vi.fn(() => []),
  collectImageUrls: vi.fn(() => []),
  getRunes: vi.fn(async () => ({ data: [], ok: true })),
  precacheUrls: vi.fn(),
  emailToFolderName: vi.fn((email: string) => String(email).replace(/[@.]/g, '_')),
  getCachedCategories: vi.fn(() => []),
  getCachedRunes: vi.fn(() => []),
  cacheRunesForOffline: vi.fn(),
  flushOfflineChanges: vi.fn(async () => true),
}))

vi.mock('../hooks/useAudioPlayback', () => ({
  useAudioPlayback: () => ({
    isPlaying: false,
    handleListenAll: vi.fn(),
    handleSingleAudio: vi.fn(),
    stopAudio: vi.fn(),
  }),
}))

vi.mock('../hooks/useScrollRestoration', () => ({ useScrollRestoration: vi.fn() }))

// Рунная раскладка и алфавит в этих тестах не нужны — достаточно заглушек.
vi.mock('../components/RuneLayout', () => ({
  default: () => <div data-testid="rune-layout-stub">Рунная раскладка</div>,
}))

vi.mock('../components/RuneAlphabet', () => ({
  default: () => <div className="rune-alphabet">Рунный алфавит</div>,
}))

const PAID_USER = { email: 'test8@ya.ru', role: 'user', runesPaid: true }

// Ждём, когда закончится загрузка словаря и отрисуется шапка
async function renderHome() {
  render(<Home user={PAID_USER} onLogout={vi.fn()} onUserUpdate={vi.fn()} />)
  await waitFor(() => expect(document.querySelector('.header')).toBeTruthy())
  return document.querySelector('.header') as HTMLElement
}

beforeEach(() => {
  localStorage.clear()
})

describe('Шапка Home: логотип run_r', () => {
  it('виден в Словаре, если в localStorage остался подрежим layout', async () => {
    localStorage.setItem('home_runes_submode', 'layout')

    const header = await renderHome()

    const logo = screen.getByAltText('Логотип')
    expect(logo).toBeInTheDocument()
    expect(logo.getAttribute('src')).toContain('images/run_r.png')
    expect(header.className).not.toContain('header-layout-mode')
  })

  it('виден в Словаре по умолчанию', async () => {
    await renderHome()
    expect(screen.getByAltText('Логотип')).toBeInTheDocument()
  })

  it('скрыт только в «Новых Рунах» → «Рунная раскладка»', async () => {
    localStorage.setItem('home_view_mode', 'runes')
    localStorage.setItem('home_runes_submode', 'layout')

    const header = await renderHome()

    await waitFor(() => expect(screen.getByTestId('rune-layout-stub')).toBeInTheDocument())
    expect(screen.queryByAltText('Логотип')).toBeNull()
    expect(header.className).toContain('header-layout-mode')
  })

  it('скрыт в «Новых Рунах» → «Рунный алфавит»', async () => {
    localStorage.setItem('home_view_mode', 'runes')
    localStorage.setItem('home_runes_submode', 'alphabet')

    const header = await renderHome()

    await waitFor(() => expect(document.querySelector('.rune-alphabet')).toBeTruthy())
    expect(screen.queryByAltText('Логотип')).toBeNull()
    expect(header.className).toContain('header-layout-mode')
  })

  it('виден в «Новых Рунах» со списком рун', async () => {
    localStorage.setItem('home_view_mode', 'runes')
    localStorage.setItem('home_runes_submode', 'cards')

    await renderHome()

    expect(screen.getByAltText('Логотип')).toBeInTheDocument()
  })
})

describe('Подразделы «Новых Рун»: иконки с текстовыми подписями', () => {
  it('переключатель — иконки 36_ЦЭРЭ, Аза и голубя с текстовыми подписями', async () => {
    localStorage.setItem('home_view_mode', 'runes')
    localStorage.setItem('home_runes_submode', 'cards')

    await renderHome()

    // Кнопки-иконки ищем внутри переключателя подразделов, а не по всему
    // экрану: в шапке есть таб с тем же доступным именем «Новые Руны».
    const toggle = document.querySelector('.runes-sub-toggle')
    expect(toggle).toBeInTheDocument()
    const buttons = toggle ? Array.from(toggle.querySelectorAll('button')) : []
    expect(buttons).toHaveLength(3)
    const [cardsBtn, alphabetBtn, layoutBtn] = buttons
    expect(cardsBtn.getAttribute('aria-label')).toBe('Новые Руны')
    expect(alphabetBtn.getAttribute('aria-label')).toBe('Рунный алфавит')
    expect(layoutBtn.getAttribute('aria-label')).toBe('Рунная раскладка')
    expect(cardsBtn.querySelector('img')?.getAttribute('src')).toContain('36_ЦЭРЭ.png')
    expect(alphabetBtn.querySelector('img')?.getAttribute('src')).toContain('6_АЗ.png')
    expect(layoutBtn.querySelector('img')?.getAttribute('src')).toContain('icon-192.png')
    // У каждой кнопки: иконка + видимая текстовая подпись
    expect(cardsBtn.textContent?.trim()).toBe('Новые Руны')
    expect(layoutBtn.textContent?.trim()).toBe('Рунная раскладка')
    expect(alphabetBtn.textContent?.trim()).toBe('Алфавит')
  })

  it('клик по «Алфавит» открывает «Рунный алфавит» и запоминает выбор', async () => {
    localStorage.setItem('home_view_mode', 'runes')
    localStorage.setItem('home_runes_submode', 'cards')

    await renderHome()

    const toggle = document.querySelector('.runes-sub-toggle')
    const alphabetBtn = toggle
      ? Array.from(toggle.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Рунный алфавит')
      : null
    expect(alphabetBtn).toBeTruthy()
    fireEvent.click(alphabetBtn as HTMLElement)

    expect(document.querySelector('.rune-alphabet')).toBeTruthy()
    expect(localStorage.getItem('home_runes_submode')).toBe('alphabet')
  })

  it('внизу списка «Новые Руны» — кнопка «Наверх» (появляется при прокрутке)', async () => {
    localStorage.setItem('home_view_mode', 'runes')
    localStorage.setItem('home_runes_submode', 'cards')
    vi.mocked(getRunes).mockResolvedValueOnce({
      data: [{ id: 'r1', name: 'ЭЛЬ', image: '23_ЭЛЬ.png' }],
      ok: true,
    } as never)

    await renderHome()
    await waitFor(() =>
      expect(document.querySelector('.runes-dictionary-section')).not.toBeNull(),
    )

    // Плавающая кнопка скрыта вверху — показываем её прокруткой раздела
    const section = document.querySelector('.runes-dictionary-section') as HTMLElement
    Object.defineProperty(section, 'scrollTop', { value: 400, configurable: true })
    fireEvent.scroll(section)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Вернуться наверх страницы' })).toBeInTheDocument(),
    )
  })
})

// ── Лента категорий под шапкой ──────────────────────────────────────────────
// Регресс: в attachCategoryDrag (Home) захват указателя брался сразу на
// pointerdown, поэтому браузер отправлял pointerup в ленту, а click — в
// ближайшего общего предка целей pointerdown/pointerup (Chrome, Яндекс
// Браузер, Safari), т.е. в саму ленту вместо чипа: нажатие на категорию не
// срабатывало. Здесь проверяем, что обычный тап по чипу фильтр включает.
describe('Лента категорий под шапкой: клик по чипу', () => {
  const WORDS: any[] = [
    { id: 1, word: 'Ас', translation: 'бог', category: ['c1'], __dictionarySource: 'shared' },
    { id: 2, word: 'Берёза', translation: 'дерево', category: ['c2'], __dictionarySource: 'shared' },
  ]
  const CATEGORIES: any[] = [
    { id: 'c1', name: 'Боги' },
    { id: 'c2', name: 'Природа' },
  ]

  async function renderCategoryStrip() {
    vi.mocked(getDictionary).mockResolvedValueOnce({ data: WORDS, sha: null, ok: true, exists: true })
    vi.mocked(getCategories).mockResolvedValueOnce({ data: CATEGORIES, sha: null, ok: true, exists: true })

    render(<Home user={PAID_USER} onLogout={vi.fn()} onUserUpdate={vi.fn()} />)
    await waitFor(() => expect(document.querySelector('.category-stats-scroll')).toBeTruthy())
  }

  // Чип ищем по классу и тексту: role="listitem" переопределён у кнопки,
  // поэтому доступное имя из содержимого не вычисляется.
  function findChip(name: string) {
    const chip = Array.from(document.querySelectorAll('.category-stat-chip'))
      .find(el => el.textContent?.includes(name))
    expect(chip).toBeTruthy()
    return chip as HTMLButtonElement
  }

  it('тап по чипу (pointerdown + click без движения) включает фильтр категории', async () => {
    await renderCategoryStrip()

    const chip = findChip('Боги')
    // Тап как в браузере: сначала pointerdown, затем click. Клик не должен
    // «съедаться» подавлением клика после перетаскивания (флаг moved).
    fireEvent.pointerDown(chip, { pointerId: 1, pointerType: 'touch' })
    fireEvent.click(chip)

    expect(chip.className).toContain('active')
    expect(chip.getAttribute('aria-pressed')).toBe('true')

    const results = document.querySelector('.results') as HTMLElement
    expect(results.textContent).toContain('Ас')
    expect(results.textContent).not.toContain('Берёза')
  })

  it('повторный тап по тому же чипу снимает фильтр', async () => {
    await renderCategoryStrip()

    const chip = findChip('Боги')
    fireEvent.pointerDown(chip, { pointerId: 1, pointerType: 'touch' })
    fireEvent.click(chip)
    fireEvent.pointerDown(chip, { pointerId: 2, pointerType: 'touch' })
    fireEvent.click(chip)

    expect(chip.className).not.toContain('active')
    const results = document.querySelector('.results') as HTMLElement
    expect(results.textContent).toContain('Ас')
    expect(results.textContent).toContain('Берёза')
  })
})

// ── Синхронизация избранного между устройствами ─────────────────────────────
// Регресс: несохранённая локальная копия (favorites:<email>) раньше применялась
// «вслепую» при загрузке и навсегда блокировала чтение с сервера — второе
// устройство/браузер не видело изменений, сделанных на первом. Теперь копия
// отправляется на сервер при загрузке, удачное сохранение её очищает, а фокус
// вкладки подтягивает свежий список с сервера.
describe('Синхронизация избранного между устройствами', () => {
  const WORDS: any[] = [
    { id: 1, word: 'Ас', translation: 'бог', category: [], __dictionarySource: 'shared' },
  ]
  const KEY = `favorites:${PAID_USER.email}`

  async function renderWithWords() {
    vi.mocked(getDictionary).mockResolvedValueOnce({ data: WORDS, sha: null, ok: true, exists: true } as any)
    render(<Home user={PAID_USER} onLogout={vi.fn()} onUserUpdate={vi.fn()} />)
    await waitFor(() => expect(document.querySelector('.results')).toBeTruthy())
  }

  it('локальная копия несохранённых изменений отправляется на сервер при загрузке и очищается', async () => {
    vi.mocked(getFavoritesForUser).mockClear()
    vi.mocked(updateFavoritesForUser).mockClear()
    vi.mocked(updateFavoritesForUser).mockResolvedValueOnce(true)
    localStorage.setItem(KEY, JSON.stringify(['7']))

    await renderWithWords()

    await waitFor(() => expect(vi.mocked(updateFavoritesForUser)).toHaveBeenCalledWith(
      PAID_USER.email,
      ['7'],
      expect.any(String),
    ))
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
    // пока локальная копия не отправлена — сервер не читаем (иначе затёрли бы изменения)
    expect(vi.mocked(getFavoritesForUser)).not.toHaveBeenCalled()
  })

  it('если сервер недоступен, локальная копия сохраняется до следующей попытки', async () => {
    vi.mocked(updateFavoritesForUser).mockClear()
    vi.mocked(updateFavoritesForUser).mockResolvedValueOnce(false)
    localStorage.setItem(KEY, JSON.stringify(['7']))

    await renderWithWords()

    await waitFor(() => expect(vi.mocked(updateFavoritesForUser)).toHaveBeenCalled())
    await waitFor(() => expect(localStorage.getItem(KEY)).toBe(JSON.stringify(['7'])))
  })

  it('фокус вкладки подтягивает избранное с сервера (изменения другого устройства)', async () => {
    vi.mocked(getFavoritesForUser).mockClear()
    vi.mocked(updateFavoritesForUser).mockClear()

    await renderWithWords()
    await waitFor(() => expect(vi.mocked(getFavoritesForUser)).toHaveBeenCalledTimes(1))

    // на сервере пока пусто — карточка не в избранном
    expect(screen.getByLabelText('Добавить в избранное')).toBeInTheDocument()

    // другое устройство добавило слово 1 в избранное
    vi.mocked(getFavoritesForUser).mockResolvedValueOnce(['1'])
    fireEvent(window, new Event('focus'))

    await waitFor(() => expect(screen.getByLabelText('Убрать из избранного')).toBeInTheDocument())
    // применение серверного списка не является изменением — на сервер ничего не пишем
    expect(vi.mocked(updateFavoritesForUser)).not.toHaveBeenCalled()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('удачное сохранение очищает локальную копию, чтобы она не «заморозила» избранное', async () => {
    vi.mocked(updateFavoritesForUser).mockClear()
    vi.mocked(updateFavoritesForUser).mockResolvedValueOnce(true)

    await renderWithWords()
    const star = await screen.findByLabelText('Добавить в избранное')

    // копия от предыдущей неудачной попытки сохранения
    localStorage.setItem(KEY, JSON.stringify(['7']))
    fireEvent.click(star)

    await waitFor(() => expect(vi.mocked(updateFavoritesForUser)).toHaveBeenCalledWith(
      PAID_USER.email,
      ['1'],
      expect.any(String),
    ))
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
  })
})

// 🏷 Чипы «Категории:» под шапкой: висячий id удалённой категории не показывается
// цифрами (та же логика categoryLabel, что в карточках слов)
describe('Чипы «Категории:» и осиротевшие id категорий', () => {
  const CATS = [{ id: '1778594679982', name: 'имя существования' }]
  const WORDS: any[] = [
    // живая категория — чип с названием
    { id: 1, word: 'Ас', translation: 'бог', category: ['1778594679982'], __dictionarySource: 'shared' },
    // осиротевший числовой id удалённой категории — чипа с цифрами быть не должно
    { id: 2, word: 'Велес', translation: 'бог', category: ['1785027725930'], __dictionarySource: 'shared' },
    // легальное имя категории из старых данных — чип с именем остаётся
    { id: 3, word: 'Гром', translation: 'звук', category: ['частица'], __dictionarySource: 'shared' },
  ]

  it('показывает живую категорию и легальное имя, но скрывает осиротевший числовой id', async () => {
    vi.mocked(getDictionary).mockResolvedValueOnce({ data: WORDS, sha: null, ok: true, exists: true } as any)
    vi.mocked(getCategories).mockResolvedValueOnce({ data: CATS, sha: null, ok: true, exists: true } as any)

    render(<Home user={PAID_USER} onLogout={vi.fn()} onUserUpdate={vi.fn()} />)
    await waitFor(() => expect(document.querySelector('.category-stats')).toBeTruthy())

    const stats = document.querySelector('.category-stats') as HTMLElement
    expect(stats.textContent).toContain('имя существования')
    expect(stats.textContent).toContain('частица')
    expect(stats.textContent).not.toContain('1785027725930')
  })
})

// ── Расширенный поиск в словаре пользователя ─────────────────────────────────
describe('Расширенный поиск на главном экране', () => {
  const WORDS: any[] = [
    { id: '1', word: 'Ас', translation: 'бог, владыка', example: 'Ас стоит у врат', audio: 'as.mp3', __dictionarySource: 'shared' },
    { id: '2', word: 'Берёза', translation: 'дерево белое', audio: 'ber.mp3', __dictionarySource: 'personal' },
    { id: '3', word: 'Бог', translation: 'высшая сила', example: 'Един бог', __dictionarySource: 'personal' },
    { id: '4', word: 'Богатырь', translation: 'воин', __dictionarySource: 'personal' },
  ]

  const searchInput = () => screen.getByLabelText('Поиск по словарю') as HTMLInputElement
  const resultsEl = () => document.querySelector('.results') as HTMLElement
  const cardWords = () => Array.from(resultsEl().querySelectorAll('.card .word')).map(el => el.textContent)
  const typeQuery = (value: string) => fireEvent.change(searchInput(), { target: { value } })
  const openOptions = () => fireEvent.click(screen.getByRole('button', { name: 'Расширенный поиск' }))
  const optionChip = (group: string, label: string) => {
    const el = Array.from(document.querySelectorAll(`[aria-label="${group}"] button`))
      .find(b => b.textContent === label)
    expect(el).toBeTruthy()
    return el as HTMLButtonElement
  }
  const checkbox = (label: string) => {
    const el = Array.from(document.querySelectorAll('.search-option-check'))
      .find(l => l.textContent?.includes(label))?.querySelector('input')
    expect(el).toBeTruthy()
    return el as HTMLInputElement
  }

  async function renderWithWords() {
    vi.mocked(getDictionary).mockResolvedValueOnce({ data: WORDS, sha: null, ok: true, exists: true } as any)
    vi.mocked(getCategories).mockResolvedValueOnce({ data: [], sha: null, ok: true, exists: true } as any)
    render(<Home user={PAID_USER} onLogout={vi.fn()} onUserUpdate={vi.fn()} />)
    await waitFor(() => expect(document.querySelector('.results')).toBeTruthy())
  }

  it('открывает и закрывает панель расширенного поиска', async () => {
    await renderWithWords()
    expect(document.querySelector('.search-options-panel')).toBeNull()

    openOptions()
    expect(document.querySelector('.search-options-panel')).toBeInTheDocument()
    expect(optionChip('Область поиска', 'Везде').getAttribute('aria-pressed')).toBe('true')
    expect(optionChip('Режим поиска', 'Все слова').getAttribute('aria-pressed')).toBe('true')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.querySelector('.search-options-panel')).toBeNull()
  })

  it('поиск по выбранному полю: «Перевод» не находит совпадения в слове', async () => {
    await renderWithWords()
    typeQuery('бог')
    await waitFor(() => expect(cardWords()).toEqual(['Ас', 'Бог', 'Богатырь']))

    openOptions()
    fireEvent.click(optionChip('Область поиска', 'Перевод'))
    await waitFor(() => expect(cardWords()).toEqual(['Ас']))
  })

  it('режимы «Все слова», «Любое слово» и «Точная фраза»', async () => {
    await renderWithWords()
    openOptions()

    typeQuery('владыка дерево')
    await waitFor(() => expect(cardWords()).toEqual([]))
    fireEvent.click(optionChip('Режим поиска', 'Любое слово'))
    await waitFor(() => expect(cardWords()).toEqual(['Ас', 'Берёза']))

    fireEvent.click(optionChip('Режим поиска', 'Точная фраза'))
    typeQuery('бог, владыка')
    await waitFor(() => expect(cardWords()).toEqual(['Ас']))
  })

  it('«Целые слова» отсекает совпадения внутри слова', async () => {
    await renderWithWords()
    openOptions()
    fireEvent.click(optionChip('Область поиска', 'Слово'))
    typeQuery('бог')
    await waitFor(() => expect(cardWords()).toEqual(['Бог', 'Богатырь']))

    fireEvent.click(checkbox('Целые слова'))
    await waitFor(() => expect(cardWords()).toEqual(['Бог']))
  })

  it('«Не различать ё/е» можно отключить', async () => {
    await renderWithWords()
    typeQuery('береза')
    await waitFor(() => expect(cardWords()).toEqual(['Берёза']))

    openOptions()
    fireEvent.click(checkbox('Не различать ё/е'))
    await waitFor(() => expect(cardWords()).toEqual([]))

    typeQuery('берёза')
    await waitFor(() => expect(cardWords()).toEqual(['Берёза']))
  })

  it('«Только с аудио» работает даже без поискового запроса и показывает сводку', async () => {
    await renderWithWords()
    openOptions()
    fireEvent.click(checkbox('Только с аудио'))
    await waitFor(() => expect(cardWords()).toEqual(['Ас', 'Берёза']))
    expect(document.querySelector('.search-summary')?.textContent).toContain('Найдено: 2 из 4')
  })

  it('сортировка «совпадение» ставит точное совпадение в слове первым', async () => {
    await renderWithWords()
    typeQuery('бог')
    await waitFor(() => expect(cardWords()).toEqual(['Ас', 'Бог', 'Богатырь']))

    const relevance = Array.from(document.querySelectorAll('input[name="sortMode"]'))
      .find(i => (i as HTMLInputElement).value === 'relevance') as HTMLInputElement
    fireEvent.click(relevance)
    await waitFor(() => expect(cardWords()[0]).toBe('Бог'))
  })

  it('Enter сохраняет запрос в историю, клик по нему повторяет поиск, очистка убирает историю', async () => {
    await renderWithWords()
    typeQuery('владыка')
    fireEvent.keyDown(searchInput(), { key: 'Enter' })
    typeQuery('')

    openOptions()
    const historyChip = Array.from(document.querySelectorAll('.search-history-chip'))
      .find(b => b.textContent === 'владыка') as HTMLButtonElement | undefined
    expect(historyChip).toBeTruthy()

    fireEvent.click(historyChip!)
    await waitFor(() => expect(searchInput().value).toBe('владыка'))
    await waitFor(() => expect(cardWords()).toEqual(['Ас']))

    openOptions()
    fireEvent.click(screen.getByText('Очистить'))
    expect(document.querySelector('.search-history-chip')).toBeNull()
  })

  it('настройки поиска сохраняются в localStorage и подсвечиваются все слова запроса', async () => {
    await renderWithWords()
    openOptions()
    fireEvent.click(optionChip('Область поиска', 'Примеры'))
    fireEvent.click(checkbox('Целые слова'))

    const saved = JSON.parse(localStorage.getItem(`settings:${PAID_USER.email}`) || '{}')
    expect(saved.searchOptions.scope).toBe('examples')
    expect(saved.searchOptions.wholeWords).toBe(true)

    typeQuery('ас врат')
    await waitFor(() => expect(cardWords()).toEqual(['Ас']))
    const marks = Array.from(document.querySelectorAll('.card .search-hit')).map(m => m.textContent)
    expect(marks).toContain('Ас')
    expect(marks).toContain('врат')
  })
})
