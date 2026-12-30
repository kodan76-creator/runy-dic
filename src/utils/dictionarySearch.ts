// src/utils/dictionarySearch.ts
// Расширенный поиск по словарю пользователя: выбор полей, логика нескольких
// слов, целые слова, нормализация ё/е, только с аудио и релевантность.
// Чистые функции без React — индекс строится один раз на загрузку словаря,
// а на каждый символ ввода пересчитывается только оценка совпадений.
import type { DictionaryWord } from '../types'

export type SearchScope = 'all' | 'word' | 'translation' | 'transcription' | 'examples'
export type SearchMode = 'all' | 'any' | 'phrase'
export type SortMode = 'order' | 'translation' | 'runes' | 'relevance'

export interface SearchOptions {
  scope: SearchScope
  mode: SearchMode
  wholeWords: boolean
  /** true — «ё» и «е» считаются одной буквой (по умолчанию) */
  ignoreYo: boolean
  onlyWithAudio: boolean
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  scope: 'all',
  mode: 'all',
  wholeWords: false,
  ignoreYo: true,
  onlyWithAudio: false,
}

/** Привести опции из localStorage к валидному виду (старые/повреждённые данные). */
export const normalizeSearchOptions = (raw: unknown): SearchOptions => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SEARCH_OPTIONS }
  const o = raw as Record<string, unknown>
  const scopes: SearchScope[] = ['all', 'word', 'translation', 'transcription', 'examples']
  const modes: SearchMode[] = ['all', 'any', 'phrase']
  return {
    scope: scopes.includes(o.scope as SearchScope) ? o.scope as SearchScope : DEFAULT_SEARCH_OPTIONS.scope,
    mode: modes.includes(o.mode as SearchMode) ? o.mode as SearchMode : DEFAULT_SEARCH_OPTIONS.mode,
    wholeWords: typeof o.wholeWords === 'boolean' ? o.wholeWords : DEFAULT_SEARCH_OPTIONS.wholeWords,
    ignoreYo: typeof o.ignoreYo === 'boolean' ? o.ignoreYo : DEFAULT_SEARCH_OPTIONS.ignoreYo,
    onlyWithAudio: typeof o.onlyWithAudio === 'boolean' ? o.onlyWithAudio : DEFAULT_SEARCH_OPTIONS.onlyWithAudio,
  }
}

export interface SearchableFields {
  word: string
  transcription: string
  translation: string
  examples: string
  audio: string
}

export interface IndexedDictionaryWord {
  word: DictionaryWord
  categoryIds: string[]
  /** поля в нижнем регистре, ё → е (быстрый поиск по умолчанию) */
  fields: SearchableFields
  /** поля в нижнем регистре без замены ё (для опции «различать ё/е») */
  fieldsExactYo: SearchableFields
}

const toText = (v: unknown): string => (v == null ? '' : String(v))

const joinFields = (...values: unknown[]): string =>
  values.filter(v => v != null && v !== '').map(toText).join('\n')

const normalizeFields = (f: SearchableFields, ignoreYo: boolean): SearchableFields => {
  const norm = (v: string) => {
    const lower = v.toLowerCase()
    return ignoreYo ? lower.replace(/ё/g, 'е') : lower
  }
  return {
    word: norm(f.word),
    transcription: norm(f.transcription),
    translation: norm(f.translation),
    examples: norm(f.examples),
    audio: norm(f.audio),
  }
}

/** Подготовить индекс всех слов один раз (категории: массив id или имя из старых данных). */
export const indexWords = (
  words: any[],
  categoryNameToId: Map<string, string>,
): IndexedDictionaryWord[] =>
  (words as DictionaryWord[]).map(w => {
    let categoryIds: string[] = []
    if (Array.isArray(w.category)) {
      categoryIds = w.category.map((v: any) => String(v)).filter(Boolean)
    } else if (typeof w.category === 'string' && w.category.trim().length > 0) {
      const mapped = categoryNameToId.get(w.category.trim().toLowerCase())
      if (mapped) categoryIds = [mapped]
    }
    const raw: SearchableFields = {
      word: toText(w.word),
      transcription: joinFields(w.transcription, w.transcription2),
      translation: toText(w.translation),
      examples: joinFields(w.example, w.example2),
      audio: joinFields(w.audio, w.audio2),
    }
    return {
      word: w,
      categoryIds,
      fields: normalizeFields(raw, true),
      fieldsExactYo: normalizeFields(raw, false),
    }
  })

export const normalizeSearchQuery = (query: string, ignoreYo = true): string => {
  const lower = query.toLowerCase().replace(/\s+/g, ' ').trim()
  return ignoreYo ? lower.replace(/ё/g, 'е') : lower
}

const isWordChar = (ch: string): boolean => /[\p{L}\p{N}]/u.test(ch)

/** Проверка вхождения с опцией «целые слова» без lookbehind (совместимость браузеров). */
export const containsTerm = (text: string, needle: string, wholeWords: boolean): boolean => {
  if (!needle) return true
  if (!wholeWords) return text.includes(needle)
  let from = 0
  while (from <= text.length - needle.length) {
    const idx = text.indexOf(needle, from)
    if (idx === -1) return false
    const before = idx > 0 ? text[idx - 1] : ''
    const afterIdx = idx + needle.length
    const after = afterIdx < text.length ? text[afterIdx] : ''
    if (!isWordChar(before) && !isWordChar(after)) return true
    from = idx + 1
  }
  return false
}

const scopeValues = (fields: SearchableFields, scope: SearchScope): string[] => {
  switch (scope) {
    case 'word': return [fields.word]
    case 'translation': return [fields.translation]
    case 'transcription': return [fields.transcription]
    case 'examples': return [fields.examples]
    default: return [fields.word, fields.transcription, fields.translation, fields.examples, fields.audio]
  }
}

/**
 * Оценить совпадение карточки с запросом.
 * 0 — не подходит; >0 — подходит, чем больше число, тем выше релевантность.
 */
export const scoreDictionaryWord = (
  entry: IndexedDictionaryWord,
  rawQuery: string,
  options: SearchOptions,
): number => {
  const query = normalizeSearchQuery(rawQuery, options.ignoreYo)
  if (!query) return 0
  const fields = options.ignoreYo ? entry.fields : entry.fieldsExactYo
  if (options.onlyWithAudio && !fields.audio.trim()) return 0

  const values = scopeValues(fields, options.scope)
  const tokens = query.split(' ')

  let matches: boolean
  if (options.mode === 'phrase') {
    // Фраза может переходить из поля в поле (как раньше по общему haystack),
    // но для режимов с выбором поля ищем внутри выбранных полей.
    const haystack = values.join('\n')
    matches = containsTerm(haystack, query, options.wholeWords)
  } else if (options.mode === 'any') {
    matches = tokens.some(t => values.some(v => containsTerm(v, t, options.wholeWords)))
  } else {
    matches = tokens.every(t => values.some(v => containsTerm(v, t, options.wholeWords)))
  }
  if (!matches) return 0

  // Совпадение в самом слове/переводе важнее совпадения в примере или имени файла.
  let score = 1
  const word = fields.word.trim()
  const translation = fields.translation.trim()
  const fullNeedle = options.mode === 'phrase' ? query : (word.includes(query) ? query : tokens[0])

  if (word === query) score += 120
  else if (word.startsWith(query)) score += 60
  else if (containsTerm(word, fullNeedle, options.wholeWords)) score += 40

  if (translation === query) score += 50
  else if (translation.startsWith(query)) score += 25
  else if (containsTerm(translation, fullNeedle, options.wholeWords)) score += 15

  for (const token of tokens) {
    if (containsTerm(word, token, options.wholeWords)) score += 10
    if (containsTerm(translation, token, options.wholeWords)) score += 6
    if (containsTerm(fields.transcription, token, options.wholeWords)
      || containsTerm(fields.examples, token, options.wholeWords)) score += 2
  }
  return score
}
