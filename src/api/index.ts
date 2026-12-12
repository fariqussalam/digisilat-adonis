import type { Db } from '../db/client'

export interface ApiRoute {
  readonly path: string
  readonly load: (input: {
    database?: Db
    request: Request
    params: Readonly<Record<string, string>>
  }) => unknown
}
