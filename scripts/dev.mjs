import { createServer } from 'vite'
import { startServer } from '../server/index.js'

const api = await startServer()
let vite
try {
  vite = await createServer()
  await vite.listen()
  vite.printUrls()
} catch (err) {
  api.close()
  throw err
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    await vite.close()
    api.close()
    process.exit(0)
  })
