export type AppRouteName = 'main' | 'overlay' | 'riven'

export function routeForPath(pathname: string): AppRouteName {
  if (pathname === '/overlay') return 'overlay'
  if (pathname === '/riven') return 'riven'
  return 'main'
}
