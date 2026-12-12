/** Paths that the React app owns: the home page and everything under /turnamen. */
export function isReactOwnedPath(pathname: string): boolean {
  return pathname === '/' || pathname === '/turnamen' || pathname.startsWith('/turnamen/')
}
