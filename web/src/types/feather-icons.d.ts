/**
 * Minimal ambient types for `feather-icons@4`, which ships JavaScript only.
 *
 * We use the `toSvg()` API to inline the SVG at render time; the package's
 * browser runtime (`feather.replace()`) is never needed.
 */
declare module 'feather-icons' {
  export interface FeatherIcon {
    readonly name: string
    readonly contents: string
    /** Serialised `<svg>` marked up with the icon's default attributes. */
    toSvg(attrs?: Record<string, string>): string
  }

  export interface FeatherStatic {
    /** Icon registry keyed by kebab-case name (`sliders`, `edit-2`, …). */
    readonly icons: Record<string, FeatherIcon>
    toSvg(attrs?: Record<string, string>): string
    replace(attrs?: Record<string, string>): void
  }

  const feather: FeatherStatic
  export default feather
}
