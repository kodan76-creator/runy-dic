// src/utils/dictionarySearch.test.ts
// Тесты расширенного поиска по словарю пользователя.
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_SEARCH_OPTIONS,
  containsTerm,
  indexWords,
  normalizeSearchOptions,
  normalizeSearchQuery,
  scoreDictionaryWord,
  type SearchOptions,
} from './dictionarySearch'

const CATS = new Map<string, string>([['боги', 'c1'], ['природа', 'c2']])

const WORDS: any[] = [
  {
    id: '1',
    word: 'Ас',
    translation: 'бог, владыка',
    transcription: 'as',
    example: 'Ас стоит у врат',
    example2: 'Æsir',
    category: ['c1'],
    audio: 'as.mp3',
  },
  {
    id: '2',
    word: 'Берёза',
    translation: 'дерево',
    transcription: 'berezа',
    example: 'Берёза белая',
    category: 'Природа',
    audio2: 'bereza2.mp3',
  },
  {
    id: '3',
    word: 'Бог',
    translation: 'высшая сила',
    example: 'Един бог',
    category: [],
  },
  {
    id: '4',
    word: 'Богатырь',
    translation: 'сильный воин',
    example: 'Богатырь в пути',
    category: ['c1'],
  },
]

const index = indexWords(WORDS, CATS)
const byId = (id: string) => index.find(e => String(e.word.id) === id)!

const opts = (over: Partial<SearchOptions> = {}): SearchOptions => ({
  ...DEFAULT_SEARCH_OPTIONS,
  ...over,
})

const matches = (query: string, over: Partial<SearchOptions> = {}) =>
  index
    .filter(e => scoreDictionaryWord(e, query, opts(over)) > 0)
    .map(e => String(e.word.id))

describe('dictionarySearch: нормализация', () => {
  it('по умолчанию приравнивает ё и е', () => {
    expect(normalizeSearchQuery('  БЕРЁЗа  ')).toBe('береза')
    expect(matches('береза')).toEqual(['2'])
    expect(matches('берёза')).toEqual(['2'])
  })

  it('при ignoreYo:false различает ё и е', () => {
    expect(matches('береза', { ignoreYo: false })).toEqual([])
    expect(matches('берёза', { ignoreYo: false })).toEqual(['2'])
  })

  it('схлопывает лишние пробелы в запросе', () => {
    expect(normalizeSearchQuery('  Ас   стоит ')).toBe('ас стоит')
    expect(matches('  Ас   стоит ', { mode: 'phrase' })).toEqual(['1'])
  })

  it('containsTerm с целыми словами не матчит внутри слова', () => {
    expect(containsTerm('богатырь', 'бог', true)).toBe(false)
    expect(containsTerm('бог, меч', 'бог', true)).toBe(true)
    expect(containsTerm('бог', 'бог', true)).toBe(true)
    expect(containsTerm('богатырь', 'бог', false)).toBe(true)
  })

  it('normalizeSearchOptions отбрасывает некорректные значения', () => {
    expect(normalizeSearchOptions({ scope: 'unknown', mode: 42, wholeWords: 'да' }))
      .toEqual(DEFAULT_SEARCH_OPTIONS)
    expect(normalizeSearchOptions({ scope: 'word', mode: 'any', onlyWithAudio: true }))
      .toEqual({ ...DEFAULT_SEARCH_OPTIONS, scope: 'word', mode: 'any', onlyWithAudio: true })
  })
})

describe('dictionarySearch: область поиска', () => {
  it('везде ищет по всем полям, включая имя аудиофайла', () => {
    expect(matches('as.mp3')).toEqual(['1'])
    expect(matches('Æsir')).toEqual(['1'])
  })

  it('слово — только по полю word', () => {
    expect(matches('бог', { scope: 'word' })).toEqual(['3', '4'])
    expect(matches('владыка', { scope: 'word' })).toEqual([])
  })

  it('перевод — только по полю translation', () => {
    expect(matches('владыка', { scope: 'translation' })).toEqual(['1'])
    expect(matches('Ас', { scope: 'translation' })).toEqual([])
  })

  it('транскрипция — по transcription и transcription2', () => {
    expect(matches('as', { scope: 'transcription' })).toEqual(['1'])
  })

  it('примеры — по example и example2', () => {
    expect(matches('Æsir', { scope: 'examples' })).toEqual(['1'])
    expect(matches('врат', { scope: 'examples' })).toEqual(['1'])
    expect(matches('бог', { scope: 'examples', wholeWords: true })).toEqual(['3'])
  })
})

describe('dictionarySearch: логика нескольких слов', () => {
  it('все слова (И) — каждое слово где-то в карточке, в любом поле и порядке', () => {
    expect(matches('владыка Ас', { mode: 'all' })).toEqual(['1'])
    expect(matches('бог владыка', { mode: 'all' })).toEqual(['1'])
    expect(matches('бог несуществующее', { mode: 'all' })).toEqual([])
  })

  it('любое слово (ИЛИ) — хотя бы одно из слов', () => {
    expect(matches('дерево владыка', { mode: 'any' })).toEqual(['1', '2'])
  })

  it('точная фраза — непрерывное вхождение', () => {
    expect(matches('бог, владыка', { mode: 'phrase' })).toEqual(['1'])
    expect(matches('владыка бог', { mode: 'phrase' })).toEqual([])
    expect(matches('Ас стоит', { mode: 'phrase' })).toEqual(['1'])
  })

  it('целые слова применяются ко всем словам запроса', () => {
    expect(matches('бог', { scope: 'word', wholeWords: true })).toEqual(['3'])
    expect(matches('бог', { scope: 'word', wholeWords: false })).toEqual(['3', '4'])
  })
})

describe('dictionarySearch: фильтр аудио и релевантность', () => {
  it('только с аудио отсеивает карточки без audio/audio2', () => {
    expect(matches('бог', { scope: 'all' })).toEqual(['1', '3', '4'])
    expect(matches('бог', { onlyWithAudio: true })).toEqual(['1'])
    expect(scoreDictionaryWord(byId('3'), 'бог', opts({ onlyWithAudio: true }))).toBe(0)
  })

  it('точное совпадение в слове оценивается выше совпадения в переводе и примере', () => {
    const ranked = index
      .map(e => ({ id: String(e.word.id), score: scoreDictionaryWord(e, 'бог', opts()) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(x => x.id)
    expect(ranked[0]).toBe('3') // слово === «бог»
    expect(ranked).toContain('1') // перевод «бог, владыка»
    expect(ranked).toContain('4') // часть слова «Богатырь»
  })

  it('пустой запрос не даёт совпадений по оценке', () => {
    expect(scoreDictionaryWord(byId('1'), '   ', opts())).toBe(0)
  })

  it('индекс резолвит категории из массива id и из имени (старые данные)', () => {
    expect(byId('1').categoryIds).toEqual(['c1'])
    expect(byId('2').categoryIds).toEqual(['c2'])
    expect(byId('3').categoryIds).toEqual([])
  })
})
