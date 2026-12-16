import {
  mkdir,
  readFile,
  writeFile,
  rename,
  unlink,
  copyFile,
} from 'node:fs/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dashboard, fail, MAX_FILE_SIZE } from './config.js'

function seed() {
  const entries = Object.create(null)
  const samples = [
    ['quarterly-report.xlsx', 4.2e6, 5, '2026-11-17T12:02:00Z'],
    ['family-photos-2026.zip', 18.6e9, 2, '2026-11-16T08:30:00Z'],
    ['website-db-dump.sql', 2.4e9, 14, '2026-11-18T07:15:00Z'],
    ['brand-assets.fig', 312e6, 8, '2026-11-17T12:02:00Z'],
    ['lease-signed.pdf', 1.8e6, 3, '2026-10-29T09:00:00Z'],
    ['notes-archive.md', 84e3, 21, '2026-11-18T06:00:00Z'],
  ]
  for (const [key, bytes, count, last] of samples) {
    entries[key] = Array.from({ length: count }, (_, i) => ({
      id: randomUUID(),
      size: i === 0 ? bytes : Math.round(12.3e9 / 47),
      lastModified: new Date(
        new Date(last).getTime() - i * 5 * 864e5,
      ).toISOString(),
      isLatest: i === 0,
      fixture: true,
      contentType: 'text/plain',
    }))
  }
  for (const [i, key] of [
    'tax-2025-final.pdf',
    'old-logo-pack.zip',
    'client-notes.docx',
  ].entries()) {
    const lastModified = new Date(
      `2026-11-${String([15, 9, 2][i]).padStart(2, '0')}T10:00:00Z`,
    ).toISOString()
    entries[key] = [
      { id: randomUUID(), deleted: true, isLatest: true, lastModified },
      {
        id: randomUUID(),
        size: Math.round(4e9 / 3),
        lastModified: '2026-10-01T10:00:00.000Z',
        isLatest: false,
        fixture: true,
        contentType: 'text/plain',
      },
    ]
  }
  return entries
}
export async function createDemoStore(config) {
  await mkdir(config.dataDir, { recursive: true })
  const metadataPath = join(config.dataDir, 'metadata.json')
  let entries
  try {
    entries = Object.assign(
      Object.create(null),
      JSON.parse(await readFile(metadataPath, 'utf8')),
    )
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    entries = config.seed ? seed() : Object.create(null)
    await writeFile(metadataPath, JSON.stringify(entries))
  }
  let queue = Promise.resolve()
  const persist = async () => {
    const temp = `${metadataPath}.tmp`
    await writeFile(temp, JSON.stringify(entries))
    await rename(temp, metadataPath)
  }
  const mutate = (operation) => {
    const pending = queue.then(async () => {
      const previous = entries
      entries = Object.assign(Object.create(null), structuredClone(entries))
      try {
        const result = await operation()
        await persist()
        return result
      } catch (err) {
        entries = previous
        throw err
      }
    })
    queue = pending.catch(() => {})
    return pending
  }
  const history = (key) => entries[key] || []
  const find = (key, id) => {
    const version = id
      ? history(key).find((item) => item.id === id)
      : history(key)[0]
    if (!version || version.deleted)
      throw fail('This file or version no longer exists.', 404)
    return version
  }
  const append = (key, value) => {
    for (const item of history(key)) item.isLatest = false
    entries[key] = [{ ...value, isLatest: true }, ...history(key)]
  }
  return {
    snapshot: async () => {
      await queue
      return dashboard(config, entries)
    },
    versions: async (key) => {
      await queue
      return history(key)
        .filter((v) => !v.deleted)
        .map(({ id, size, lastModified, isLatest }) => ({
          id,
          size,
          lastModified,
          isLatest,
        }))
    },
    upload: async (key, body, contentType) => {
      const id = randomUUID(),
        path = join(config.dataDir, `${id}.bin`)
      let bytes = 0
      try {
        await pipeline(
          body,
          new Transform({
            transform(chunk, encoding, callback) {
              bytes += chunk.length
              callback(
                bytes > MAX_FILE_SIZE
                  ? fail('File exceeds the 5 GB limit.', 413)
                  : null,
                chunk,
              )
            },
          }),
          createWriteStream(path, { flags: 'wx' }),
        )
        await mutate(async () =>
          append(key, {
            id,
            size: bytes,
            contentType,
            lastModified: new Date().toISOString(),
          }),
        )
      } catch (err) {
        await unlink(path).catch(() => {})
        throw err
      }
      return { id }
    },
    head: async (key, id) => {
      await queue
      return { ...find(key, id) }
    },
    download: async (key, id) => {
      await queue
      const version = find(key, id)
      if (version.fixture) {
        const text = `Vaultbox demo fixture\nFile: ${key}\nVersion: ${version.id}\n\nThis is illustrative sample content, not an actual ${key.split('.').pop()} file.\nUpload a real file to test exact byte-for-byte downloads and recovery.\n`
        return {
          body: Readable.from([text]),
          size: Buffer.byteLength(text),
          contentType: 'text/plain',
          filename: `${key.split('/').pop()}.demo.txt`,
        }
      }
      return {
        body: createReadStream(join(config.dataDir, `${version.id}.bin`)),
        size: version.size,
        contentType: version.contentType,
        filename: key.split('/').pop(),
      }
    },
    delete: (key) =>
      mutate(async () => {
        find(key)
        append(key, {
          id: randomUUID(),
          deleted: true,
          lastModified: new Date().toISOString(),
        })
      }),
    restore: (key, { versionId, markerId }) =>
      mutate(async () => {
        if (markerId) {
          const current = history(key)[0]
          if (!current?.deleted || current.id !== markerId)
            throw fail('This deleted file changed. Refresh and try again.', 409)
          const firstData = history(key).findIndex((v) => !v.deleted)
          if (firstData < 0)
            throw fail('No retained version is available to restore.', 404)
          entries[key] = history(key).slice(firstData)
          entries[key][0].isLatest = true
        } else {
          const version = find(key, versionId),
            id = randomUUID()
          if (!version.fixture)
            await copyFile(
              join(config.dataDir, `${version.id}.bin`),
              join(config.dataDir, `${id}.bin`),
            )
          append(key, {
            ...version,
            id,
            lastModified: new Date().toISOString(),
          })
        }
      }),
    emptyTrash: () =>
      mutate(async () => {
        for (const key of Object.keys(entries))
          if (entries[key][0]?.deleted) {
            for (const version of entries[key])
              if (!version.deleted && !version.fixture)
                await unlink(join(config.dataDir, `${version.id}.bin`)).catch(
                  (err) => {
                    if (err.code !== 'ENOENT') throw err
                  },
                )
            delete entries[key]
          }
      }),
  }
}
