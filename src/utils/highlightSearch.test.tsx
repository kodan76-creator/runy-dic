// src/utils/highlightSearch.test.tsx
import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { highlightSearch } from './highlightSearch'

const marks = (node: React.ReactNode) =>
  Array.from(render(<>{node}</>).container.querySelectorAll('mark.search-hit'))
    .map(m => m.textContent)

describe('highlightSearch', () => {
  it('без опций подсвечивает точную фразу без учёта регистра (совместимость с админкой)', () => {
    expect(marks(highlightSearch('БОГ и бог', 'бог'))).toEqual(['БОГ', 'бог'])
    expect(marks(highlightSearch('БОГ', ''))).toEqual([])
  })

  it('экранирует специальные символы запроса', () => {
    expect(marks(highlightSearch('а.б (тест)', 'а.б'))).toEqual(['а.б'])
  })

  it('в режиме all/any подсвечивает каждое слово запроса', () => {
    expect(marks(highlightSearch('Ас — бог, владыка', 'ас владыка', { mode: 'all' })))
      .toEqual(['Ас', 'владыка'])
  })

  it('в режиме phrase подсвечивает только непрерывную фразу', () => {
    expect(marks(highlightSearch('бог, владыка неба', 'бог владыка', { mode: 'phrase' })))
      .toEqual([])
    expect(marks(highlightSearch('бог владыка неба', 'бог владыка', { mode: 'phrase' })))
      .toEqual(['бог владыка'])
  })

  it('целые слова не подсвечивают часть слова', () => {
    expect(marks(highlightSearch('Богатырь и бог', 'бог', { wholeWords: true })))
      .toEqual(['бог'])
    expect(marks(highlightSearch('Богатырь и бог', 'бог', { wholeWords: false })))
      .toEqual(['Бог', 'бог'])
  })

  it('ignoreYo подсвечивает и ё, и е', () => {
    expect(marks(highlightSearch('Берёза береза', 'береза', { ignoreYo: true })))
      .toEqual(['Берёза', 'береза'])
    expect(marks(highlightSearch('Берёза береза', 'берёза', { ignoreYo: true })))
      .toEqual(['Берёза', 'береза'])
    expect(marks(highlightSearch('Берёза береза', 'береза', { ignoreYo: false })))
      .toEqual(['береза'])
  })
})
