// src/components/admin/WordItem.jsx
// Карточка слова в админ-панели (сетка слов).
import { memo, useEffect, useState } from 'react'
import { categoryLabel } from '../../api/categories'
import { highlightSearch as highlight } from '../../utils/highlightSearch'

type WordItemProps = {
  word: any
  /** Номер в отфильтрованном списке. Необязателен: визуальный номер рисует
   *  CSS-счётчик, а позицию карточка запрашивает через getPosition. */
  idx?: number
  canEdit: boolean
  isFirst: boolean
  isLast: boolean
  // positionValue, actualIndex и onPositionChange оставлены для совместимости
  // со старыми вызывающими; AdminPanel передаёт getPosition.
  positionValue?: number | string
  actualIndex?: number
  wordsLength?: number
  /** Актуальная позиция карточки: читается по требованию, чтобы удаление
   *  соседней карточки не перерисовывало весь список. */
  getPosition?: (id: any) => number
  categories: any[]
  /** Устоявшийся поисковый запрос: совпадения подсвечиваются в тексте карточки. */
  searchTerm?: string
  onMoveToTop: (id: any) => void
  onMoveUp: (id: any) => void
  onMoveDown: (id: any) => void
  onMoveToBottom: (id: any) => void
  onPositionChange?: (id: any, value: string) => void
  onPositionSubmit: (id: any, value: string | number) => void
  onEdit: (word: any) => void
  onDelete: (id: any, owner?: any) => void
  onPlayAudio: (file: string) => void
  onScrollTop: () => void
}

function WordItem({
  word,
  idx,
  canEdit,
  isFirst,
  isLast,
  positionValue,
  actualIndex,
  wordsLength,
  getPosition,
  categories,
  searchTerm,
  onMoveToTop,
  onMoveUp,
  onMoveDown,
  onMoveToBottom,
  onPositionChange,
  onPositionSubmit,
  onEdit,
  onDelete,
  onPlayAudio,
  onScrollTop,
}: WordItemProps) {
  // Номер позиции живёт внутри карточки: раньше он хранился в состоянии
  // AdminPanel, и ввод цифры перерисовывал все 900+ карточек сразу.
  const defaultPosition = getPosition
    ? getPosition(word.id)
    : (actualIndex != null ? actualIndex + 1 : (positionValue ?? (idx ?? 0) + 1))
  const [localPosition, setLocalPosition] = useState(String(defaultPosition))
  useEffect(() => { setLocalPosition(String(defaultPosition)) }, [defaultPosition])
  // Позиция могла сдвинуться после удаления/перемещения соседней карточки.
  // Обновляем поле при фокусе, не перерисовывая весь список заранее.
  const syncPosition = () => {
    if (getPosition) setLocalPosition(String(getPosition(word.id)))
  }

  // Подписи категорий: значения резолвятся по справочнику, id удалённой
  // категории скрывается — он не должен отображаться цифрами
  const categoryLabels = (Array.isArray(word.category) ? word.category : [word.category])
    .map(v => categoryLabel(v, categories))
    .filter(Boolean)

  return (
    <div key={word.id} className={`word-item align-${word.textAlign || 'center'}`}>
      <span className="word-number" aria-hidden="true" />
      <div className="word-content">
        <div className="word-row">
          <h4 className="word-title">{highlight(word.word, searchTerm)}</h4>
          {word.transcription && <span className="word-transcription">[{highlight(word.transcription, searchTerm)}]</span>}
        </div>
        <p className="word-translation">{highlight(word.translation, searchTerm)}</p>
        {categoryLabels.length > 0 && (
          <div className="word-category">({categoryLabels.join('; ')})</div>
        )}
        <div className="examples">
          {word.example && <span className="word-example">{highlight(word.example, searchTerm)}</span>}
          {word.example2 && <><span className="word-dash"> — </span><span className="word-example2">{highlight(word.example2, searchTerm)}</span></>}
          {word.transcription2 && <span className="word-transcription2">[{highlight(word.transcription2, searchTerm)}]</span>}
        </div>
        {word.audio && (
          <p className="word-audio">
            🔊 {word.audio}
            <button type="button" className="audio-play-btn" onClick={() => onPlayAudio(word.audio)} title="Воспроизвести" style={{ marginLeft: '8px', cursor: 'pointer', background: 'none', border: 'none', fontSize: '16px' }}>▶️</button>
          </p>
        )}
        {word.audio2 && (
          <p className="word-audio">
            🔊 {word.audio2}
            <button type="button" className="audio-play-btn" onClick={() => onPlayAudio(word.audio2)} title="Воспроизвести" style={{ marginLeft: '8px', cursor: 'pointer', background: 'none', border: 'none', fontSize: '16px' }}>▶️</button>
          </p>
        )}
      </div>

      {canEdit ? (
        <div className="word-actions">
          <div className="word-order">
            <button onClick={() => onMoveToTop(word.id)} className="move-btn" disabled={isFirst} title="В начало">⏫</button>
            <button onClick={() => onMoveUp(word.id)} className="move-btn" disabled={isFirst} title="Переместить вверх">⬆️</button>
            <button onClick={() => onMoveDown(word.id)} className="move-btn" disabled={isLast} title="Переместить вниз">⬇️</button>
            <button onClick={() => onMoveToBottom(word.id)} className="move-btn" disabled={isLast} title="В конец">⏬</button>
          </div>
          <div className="word-position-set">
            <input
              type="number"
              min="1"
              max={wordsLength}
              className="word-position-input"
              value={localPosition}
              onFocus={syncPosition}
              onChange={(e) => {
                setLocalPosition(e.target.value)
                onPositionChange?.(word.id, e.target.value)
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onPositionSubmit(word.id, localPosition) } }}
              title="Номер позиции"
            />
            <button
              type="button"
              className="word-position-btn"
              onClick={() => onPositionSubmit(word.id, localPosition)}
              title="Установить позицию"
            >№</button>
          </div>
          <button onClick={() => onEdit(word)} className="edit-btn">✏️</button>
          <button onClick={() => onDelete(word.id, word.createdBy)} className="delete-btn">🗑️</button>
        </div>
      ) : null}

      <button className="card-scroll-top-btn admin" onClick={onScrollTop} title="Вверх">⬆</button>
    </div>
  )
}

// Мемоизация: при вводе в форму/поиск неизменившиеся карточки не перерисовываются.
export default memo(WordItem)
