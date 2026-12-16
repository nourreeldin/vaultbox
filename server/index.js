import { pathToFileURL } from 'node:url'
import { getConfig } from './config.js'
import { createDemoStore } from './demo-store.js'
import { createS3Store } from './s3-store.js'
import { createApp } from './app.js'

export async function startServer({ production = false } = {}) {
  const config = getConfig()
  const store =
    config.mode === 's3' ? createS3Store(config) : await createDemoStore(config)
  const app = createApp({ config, store, production })
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(config.port, config.host, () =>
      resolve(listener),
    )
    listener.on('error', reject)
  })
  // Permit large, streamed backups over slower local connections.
  server.requestTimeout = 60 * 60 * 1000
  console.log(
    `Vaultbox API: http://${config.host}:${config.port} (${config.mode} storage)`,
  )
  return server
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startServer({ production: true }).catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
}
