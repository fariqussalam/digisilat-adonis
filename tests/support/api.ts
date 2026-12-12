import { createApiModule } from '../../src/modules/api'
import type { Db } from '../../src/db/client'
export { CSRF_PATH } from '../../src/modules/csrf'

export async function handleApi(request: Request, options: { database?: Db } = {}) {
  const database = options.database
  return createApiModule({ database: database ? () => database : undefined }).fetch(request)
}
