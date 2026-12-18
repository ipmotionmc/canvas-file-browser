import { useT } from '../preferences/i18n'
import { useEffect, useState } from 'react'
import { csvTagColor, csvValues, type CsvAttachment, type CsvColumn } from '@core/csvTable'
import { Icon } from '../ui/Icon'
export const defaultWidth = (column: CsvColumn) =>
  column.width ??
  (/^(镜号|镜头号|编号|序号|shot|id)$/i.test(column.name)
    ? 90
    : /^(运镜|镜头运动|景别|机位)$/i.test(column.name)
      ? 125
      : column.type === 'singleSelect'
        ? 112
        : column.type === 'attachment'
          ? 130
          : column.type === 'number'
            ? 94
            : column.type === 'text'
              ? 222
              : 155)
export function Cell({
  value,
  column,
  attachments,
  onImage,
}: {
  value: string
  column: CsvColumn
  attachments: Map<string, CsvAttachment>
  onImage: (image: CsvAttachment) => void
}) {
  if (!value) return <span className="csv-empty-cell">—</span>
  if (column.type === 'singleSelect' || column.type === 'multiSelect')
    return (
      <div className="csv-tags">
        {(column.type === 'singleSelect' ? [value] : csvValues(value)).map((tag, i) => (
          <span key={i} title={tag} style={{ color: csvTagColor(tag), backgroundColor: csvTagColor(tag) + '18' }}>
            {column.type === 'singleSelect' && <i style={{ background: csvTagColor(tag) }} />}
            {tag}
          </span>
        ))}
      </div>
    )
  if (column.type === 'attachment')
    return (
      <div className="csv-attachments">
        {csvValues(value).map((reference, i) => (
          <Attachment key={reference + i} item={attachments.get(reference) ?? { reference }} onImage={onImage} />
        ))}
      </div>
    )
  return (
    <span className="csv-text-value" title={value}>
      {value}
    </span>
  )
}

function Attachment({ item, onImage }: { item: CsvAttachment; onImage: (image: CsvAttachment) => void }) {
  const tr = useT()
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [item.url])
  const label = item.reference.split(/[/\\]/).at(-1) || item.reference
  return item.url && !failed ? (
    <button
      className="csv-attachment"
      title={item.reference}
      aria-label={`预览图片 ${label}`}
      onClick={() => onImage(item)}
    >
      <img src={item.url} alt={label} loading="lazy" onError={() => setFailed(true)} />
      <span>{label}</span>
    </button>
  ) : (
    <span className="csv-attachment-missing" title={item.error ?? (failed ? '浏览器无法解码这张图片' : '正在读取附件')}>
      <Icon name="file" size={16} />
      <span>
        {label}
        <small>{item.error ?? (failed ? '无法显示图片' : tr('读取中…'))}</small>
      </span>
    </span>
  )
}
