import feather from 'feather-icons'

interface FeatherProps {
  name: string
  className?: string
}

export function Feather({ name, className = 'align-middle' }: FeatherProps) {
  const icon = feather.icons[name]
  if (!icon) return null

  return <span dangerouslySetInnerHTML={{ __html: icon.toSvg({ class: className }) }} />
}
