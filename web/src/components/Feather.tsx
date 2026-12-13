import feather from 'feather-icons'

export function Feather({ name, className = 'align-middle' }: { name: string; className?: string }) {
  const icon = feather.icons[name]
  if (!icon) return null

  return <span dangerouslySetInnerHTML={{ __html: icon.toSvg({ class: className }) }} />
}
