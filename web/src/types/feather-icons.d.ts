declare module 'feather-icons' {
  export interface FeatherIcon {
    readonly name: string
    readonly contents: string
    toSvg(attrs?: Record<string, string>): string
  }

  export interface FeatherStatic {
    readonly icons: Record<string, FeatherIcon>
    toSvg(attrs?: Record<string, string>): string
    replace(attrs?: Record<string, string>): void
  }

  const feather: FeatherStatic
  export default feather
}
