// src/components/WordCard.jsx
// Карточка слова на главном экране пользователя
import '../App.css'
import { categoryLabel } from '../api/categories'
import { highlightSearch as highlight, type HighlightOptions } from '../utils/highlightSearch'

const getDictionarySourceLabel = (item) => (
  item.__dictionarySource === 'shared' ? 'Общий словарь' : 'Личный словарь'
)

export default function WordCard({ item, categories, isFavorite, onToggleFavorite, onPlayAudio, onScrollTop, searchTerm = '', highlightOptions }: {
  item: any
  categories: any
  isFavorite: boolean
  onToggleFavorite: () => void
  onPlayAudio: (audio: string, isPersonal: boolean) => void
  onScrollTop: () => void
  searchTerm?: string
  highlightOptions?: HighlightOptions
}) {
  const mark = (value: unknown) => highlight(value, searchTerm, highlightOptions as HighlightOptions | undefined)
  const renderCategory = (category) => {
    const values = Array.isArray(category) ? category : [category]
    const label = values
      .map(v => categoryLabel(v, categories))
      .filter(Boolean)
      .join('; ')

    return label ? <div className="card-category">({label})</div> : null
  }

  return (
    <div className={`card align-${item.textAlign || 'center'}`}>
      <div className={`dictionary-source ${item.__dictionarySource === 'shared' ? 'shared' : 'personal'}`}>
        {getDictionarySourceLabel(item)}
      </div>
      {/* favorite button top-right */}
      <button
        className={`favorite-btn ${isFavorite ? 'active' : ''}`}
        onClick={onToggleFavorite}
        aria-label={isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
        aria-pressed={isFavorite}
        title={isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
      >
        {isFavorite ? '❤️' : '🤍'}
      </button>
      {item.audio && (
        <button className="audio-btn" onClick={() => onPlayAudio(item.audio, item.__dictionarySource === 'personal')} aria-label="Слушать слово" title="Слушать слово">
          🔊
        </button>
      )}
      <div className="word-row">
        <h3 className="word">{mark(item.word)}</h3>
        {item.transcription && <span className="transcription">[{mark(item.transcription)}]</span>}
      </div>
      <p className="translation">{mark(item.translation)}</p>
      {renderCategory(item.category)}
      {(item.example || item.example2 || item.transcription2) && (
        <div className="examples">
          {item.example && <span className="example">{mark(item.example)}</span>}
          {item.example && item.example2 && <span className="dash"> — </span>}
          {item.example2 && <span className="example2">{mark(item.example2)}</span>}
          {item.transcription2 && <span className="transcription2">[{mark(item.transcription2)}]</span>}
        </div>
      )}
      {item.audio2 && (
        <button className="audio-btn-bottom" onClick={() => onPlayAudio(item.audio2, item.__dictionarySource === 'personal')} aria-label="Слушать пример" title="Слушать пример">
          🔊
        </button>
      )}

      {/* Кнопка "вверх" внутри карточки */}
      <button className="card-scroll-top-btn" onClick={onScrollTop} aria-label="Прокрутить список вверх" title="Вверх">⬆</button>
    </div>
  )
}
