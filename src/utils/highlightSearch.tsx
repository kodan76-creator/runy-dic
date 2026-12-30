// src/utils/highlightSearch.tsx
// Подсветка совпадений поиска в карточках слов — общая для главной страницы
// (WordCard) и сетки админ-панели (WordItem), чтобы подсветка была одинаковой.
import type { ReactNode } from 'react'
import type { SearchMode } from './dictionarySearch'

export interface HighlightOptions {
  /** all/any — подсветить каждое слово запроса, phrase — всю фразу целиком */
  mode?: SearchMode
  wholeWords?: boolean
  /** «ё» в запросе подсвечивает и «е» в тексте, и наоборот */
  ignoreYo?: boolean
}

// Один и тот же запрос применяется к шести полям каждой карточки. Компиляция
// RegExp на каждое поле (900+ карточек) заметно грузит CPU при вводе — кэшируем
// регулярку по запросу + опциям. String.matchAll не меняет lastIndex исходного RegExp.
const regexCache = new Map<string, RegExp>()
const REGEX_CACHE_LIMIT = 100

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Для опции «не различать ё/е»: буква е/Е в запросе матчит и е, и ё. */
const escapeWithYo = (s: string, ignoreYo: boolean): string => {
  const escaped = escapeRegExp(s)
  return ignoreYo
    ? escaped.replace(/[её]/g, '[её]').replace(/[ЕЁ]/g, '[ЕЁ]')
    : escaped
}

const getSearchRegex = (term: string, options?: HighlightOptions): RegExp => {
  const mode = options?.mode ?? 'phrase'
  const wholeWords = Boolean(options?.wholeWords)
  const ignoreYo = options?.ignoreYo ?? false
  const key = `${mode}|${wholeWords ? 1 : 0}|${ignoreYo ? 1 : 0}|${term}`
  const cached = regexCache.get(key)
  if (cached) return cached

  const trimmed = term.trim()
  const terms = mode === 'phrase'
    ? [trimmed]
    : trimmed.split(/\s+/).filter(Boolean)
  // Длинные совпадения первыми, чтобы не разбивать фразу на отдельные слова.
  const pattern = terms
    .map(t => escapeWithYo(t, ignoreYo))
    .sort((a, b) => b.length - a.length)
    .join('|')
  const regex = new RegExp(
    wholeWords ? `(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])` : `(?:${pattern})`,
    wholeWords ? 'giu' : 'gi',
  )
  if (regexCache.size >= REGEX_CACHE_LIMIT) regexCache.clear()
  regexCache.set(key, regex)
  return regex
}

export const highlightSearch = (
  text: unknown,
  searchTerm?: string,
  options?: HighlightOptions,
): ReactNode => {
  if (text == null || !searchTerm?.trim()) return text as ReactNode

  const source = String(text)
  const regex = getSearchRegex(searchTerm, options)
  const parts: ReactNode[] = []
  let last = 0
  for (const match of source.matchAll(regex)) {
    const index = match.index ?? 0
    if (index > last) parts.push(source.slice(last, index))
    parts.push(<mark key={index} className="search-hit">{match[0]}</mark>)
    last = index + match[0].length
  }
  if (last < source.length) parts.push(source.slice(last))
  return parts.length > 0 ? parts : text as ReactNode
}
