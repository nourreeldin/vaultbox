import express from 'express'
import helmet from 'helmet'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail, MAX_FILE_SIZE, validateKey } from './config.js'

const root = fileURLToPath(new URL('../', import.meta.url))
export function createApp({ config, store, production = false }) {
  const app = express()
  app.disable('x-powered-by')
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: null,
        },
      },
    }),
  )
  const allowedHosts = new Set(
    config.origins
      .map((origin) => new URL(origin).hostname)
      .concat(['localhost', '127.0.0.1', '[::1]']),
  )
  app.use((req, res, next) => {
    if (!allowedHosts.has(req.hostname))
      return next(fail('Unrecognized host.', 403))
    next()
  })
  const limits = new Map(),
    tickets = new Map()
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const origin = req.get('origin')
    if (
      (origin && !config.origins.includes(origin)) ||
      req.get('sec-fetch-site') === 'cross-site'
    )
      return next(
        fail('Requests must come from your configured dashboard origin.', 403),
      )
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      req.get('X-Vaultbox-Request') !== '1'
    )
      return next(fail('Missing dashboard request header.', 403))
    const now = Date.now(),
      address = req.ip
    for (const [key, value] of limits)
      if (now - value.start > 60000) limits.delete(key)
    const counter = limits.get(address) || { start: now, count: 0 }
    counter.count++
    limits.set(address, counter)
    if (counter.count > 240) {
      res.set('Retry-After', '60')
      return next(fail('Too many requests. Wait a minute and try again.', 429))
    }
    next()
  })
  // Do not parse upload bodies: JSON, text, and binary files must retain their exact bytes.
  app.use('/api', (req, res, next) =>
    ['POST', 'DELETE'].includes(req.method)
      ? express.json({ limit: '8kb' })(req, res, next)
      : next(),
  )
  app.get('/api/dashboard', async (req, res) =>
    res.json(await store.snapshot()),
  )
  app.get('/api/versions', async (req, res) =>
    res.json({ versions: await store.versions(validateKey(req.query.key)) }),
  )
  app.put('/api/files', async (req, res) => {
    const key = validateKey(req.query.key)
    const contentLength = req.get('content-length')
    if (contentLength && Number(contentLength) > MAX_FILE_SIZE)
      throw fail('File exceeds the 5 GB limit.', 413)
    if (Buffer.byteLength(config.prefix + key) > 1024)
      throw fail('File name plus S3_PREFIX exceeds 1,024 UTF-8 bytes.')
    const contentType = req.get('content-type') || 'application/octet-stream'
    res.status(201).json(await store.upload(key, req, contentType))
  })
  app.delete('/api/files', async (req, res) => {
    await store.delete(validateKey(req.query.key))
    res.json({ ok: true })
  })
  app.post('/api/restore', async (req, res) => {
    const { key, versionId, markerId } = req.body || {}
    if (
      Boolean(versionId) === Boolean(markerId) ||
      (versionId && typeof versionId !== 'string') ||
      (markerId && typeof markerId !== 'string')
    )
      throw fail('Choose exactly one version or deleted file to restore.')
    await store.restore(validateKey(key), { versionId, markerId })
    res.json({ ok: true })
  })
  app.delete('/api/trash', async (req, res) => {
    if (req.body?.confirmation !== 'Delete all retained versions')
      throw fail('Type the exact confirmation to permanently empty trash.')
    await store.emptyTrash()
    res.json({ ok: true })
  })
  app.get('/api/download-ticket', async (req, res) => {
    const key = validateKey(req.query.key)
    const versionId =
      typeof req.query.versionId === 'string' ? req.query.versionId : undefined
    const version = await store.head(key, versionId)
    for (const [id, ticket] of tickets)
      if (ticket.expires < Date.now()) tickets.delete(id)
    if (tickets.size >= 1000)
      throw fail('Too many pending downloads. Please try again shortly.', 429)
    const ticket = randomBytes(24).toString('hex')
    tickets.set(ticket, {
      key,
      versionId: version.id,
      expires: Date.now() + 60000,
    })
    res.json({ url: `/api/download/${ticket}` })
  })
  app.get('/api/download/:ticket', async (req, res) => {
    const ticket = tickets.get(req.params.ticket)
    tickets.delete(req.params.ticket)
    if (!ticket || ticket.expires < Date.now())
      throw fail('Download link expired. Click Download again.', 410)
    const file = await store.download(ticket.key, ticket.versionId)
    // Always an attachment, including HTML/SVG files; never execute uploaded content on this origin.
    res.attachment(file.filename)
    res.set('Content-Type', 'application/octet-stream')
    if (file.size !== undefined) res.set('Content-Length', String(file.size))
    try {
      await pipeline(file.body, res)
    } catch (err) {
      if (!res.destroyed) throw err
    }
  })
  app.get('/api/setup', async (req, res) =>
    res
      .type('text/plain')
      .send(await readFile(resolve(root, 'README.md'), 'utf8')),
  )
  app.use('/api', (req, res) =>
    res.status(404).json({ error: 'This API route does not exist.' }),
  )
  if (production) {
    app.use(express.static(resolve(root, 'dist'), { index: false }))
    app.get('/{*path}', (req, res) =>
      res.sendFile(resolve(root, 'dist/index.html')),
    )
  }
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    let status = err.status || err.$metadata?.httpStatusCode || 500
    let error = err.message
    if (err.name === 'AccessDenied' || err.name === 'Forbidden') {
      status = 403
      error =
        'S3 access denied. Check the backend IAM policy and bucket permissions.'
    } else if (
      [
        'CredentialsProviderError',
        'ExpiredToken',
        'InvalidAccessKeyId',
        'SignatureDoesNotMatch',
      ].includes(err.name)
    ) {
      status = 503
      error =
        'AWS credentials are missing or expired. Configure the backend credential provider and restart.'
    } else if (['NoSuchKey', 'NoSuchVersion', 'NotFound'].includes(err.name)) {
      status = 404
      error = 'This file or version no longer exists. Refresh your files.'
    } else if (err.name === 'NoSuchBucket') {
      status = 503
      error = 'The S3 bucket does not exist. Check S3_BUCKET and AWS_REGION.'
    } else if (err.type === 'entity.parse.failed') {
      status = 400
      error = 'The request contains invalid JSON.'
    } else if (status >= 500 && !err.status)
      error =
        'The storage service is unavailable. Check backend configuration and try again.'
    res.status(status >= 400 && status <= 599 ? status : 500).json({ error })
  })
  return app
}
