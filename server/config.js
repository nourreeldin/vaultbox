import { resolve } from 'node:path'

export const MAX_FILE_SIZE = 5 * 1024 ** 3
export function getConfig(env = process.env) {
  const number = (key, fallback) => {
    const value = Number(env[key] ?? fallback)
    if (!Number.isFinite(value) || value < 0)
      throw new Error(`${key} must be a nonnegative number.`)
    return value
  }
  const mode = env.STORAGE_MODE || (env.S3_BUCKET ? 's3' : 'demo')
  if (!['s3', 'demo'].includes(mode))
    throw new Error('STORAGE_MODE must be s3 or demo.')
  if (mode === 's3' && !env.S3_BUCKET)
    throw new Error('S3_BUCKET is required in S3 mode.')
  if (env.S3_PREFIX && !env.S3_PREFIX.endsWith('/'))
    throw new Error('S3_PREFIX must end with a slash.')
  return {
    mode,
    bucket: env.S3_BUCKET || 'acme-backups',
    region: env.AWS_REGION || 'eu-central-1',
    prefix: env.S3_PREFIX || '',
    port: number('PORT', 3001),
    host: env.HOST || '127.0.0.1',
    origins: (
      env.APP_ORIGINS ||
      'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173,http://localhost:3001,http://127.0.0.1:3001'
    )
      .split(',')
      .map((s) => s.trim()),
    dataDir: resolve(env.DEMO_DATA_DIR || '.data'),
    seed: env.DEMO_SEED !== 'false',
    capacity: number('STORAGE_TARGET_GB', 100) * 1e9 || 100e9,
    storageRate: number('S3_STORAGE_USD_PER_GB', 0.023),
    requestsCost: number('ESTIMATED_REQUESTS_USD', 0),
    downloadsCost: number('ESTIMATED_DOWNLOADS_USD', 0),
  }
}
export function fail(message, status = 400) {
  return Object.assign(new Error(message), { status })
}
export function validateKey(value) {
  const unsafe =
    typeof value === 'string' &&
    Array.from(value).some(
      (char) =>
        char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || char === '\\',
    )
  if (
    typeof value !== 'string' ||
    !value ||
    Buffer.byteLength(value) > 1024 ||
    unsafe ||
    value.startsWith('/') ||
    value.split('/').some((s) => !s || s === '..' || s === '.')
  )
    throw fail('Choose a valid file name (up to 1,024 UTF-8 bytes).')
  return value
}
export function dashboard(config, entries, versioning = true) {
  const files = [],
    deleted = []
  const usage = {
    current: 0,
    old: 0,
    deleted: 0,
    total: 0,
    capacity: config.capacity,
  }
  let oldVersionCount = 0,
    lastBackup = null
  for (const [key, history] of Object.entries(entries)) {
    const versions = history.filter((item) => !item.deleted)
    const latest = history.find((item) => item.isLatest) || history[0]
    if (!latest) continue
    if (latest.deleted) {
      if (versions.length)
        deleted.push({
          key,
          markerId: latest.id,
          deletedAt: latest.lastModified,
        })
      usage.deleted += versions.reduce((sum, version) => sum + version.size, 0)
    } else {
      files.push({
        key,
        size: latest.size,
        lastModified: latest.lastModified,
        versionCount: versions.length,
      })
      usage.current += latest.size
      usage.old += versions
        .filter((item) => item.id !== latest.id)
        .reduce((sum, version) => sum + version.size, 0)
    }
    oldVersionCount += versions.filter((item) => item.id !== latest.id).length
    for (const version of versions)
      if (!lastBackup || version.lastModified > lastBackup)
        lastBackup = version.lastModified
  }
  usage.total = usage.current + usage.old + usage.deleted
  const cost = {
    storage: (usage.total / 1e9) * config.storageRate,
    requests: config.requestsCost,
    downloads: config.downloadsCost,
  }
  cost.total = cost.storage + cost.requests + cost.downloads
  return {
    mode: config.mode,
    bucket: config.bucket,
    region: config.region,
    versioning,
    files,
    deleted,
    usage,
    oldVersionCount,
    lastBackup,
    cost,
  }
}
