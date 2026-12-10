import feather from 'feather-icons'

interface FeatherProps {
  /** Kebab-case feather icon name, e.g. `sliders` or `trash-2`. */
  name: string
  /** Extra classes merged into the SVG (`feather feather-<name>` is added). */
  className?: string
}

/**
 * Inline feather icon, replacing the legacy `<i data-feather="…">` +
 * `feather.replace()` pair. Rendering the SVG during React's render keeps the
 * app free of jQuery/Bootstrap-JS and works inside the legacy stylesheet
 * (`.sidebar-link svg`, `.btn .feather`, …).
 *
 * The markup comes from the trusted `feather-icons` package and the icon names
 * are literals, so `dangerouslySetInnerHTML` is safe here.
 */
export function Feather({ name, className = 'align-middle' }: FeatherProps) {
  const icon = feather.icons[name]
  if (!icon) return null

  return <span dangerouslySetInnerHTML={{ __html: icon.toSvg({ class: className }) }} />
}
