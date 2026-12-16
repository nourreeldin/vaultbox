import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as httpRequest } from 'node:http'
import { createApp } from './app.js'
import { getConfig, MAX_FILE_SIZE, validateKey } from './config.js'
import { createDemoStore } from './demo-store.js'

async function workspace(t, seed = false) {
  const dataDir = await mkdtemp(join(tmpdir(), 'vaultbox-test-'))
  const config = getConfig({ DEMO_DATA_DIR: dataDir, DEMO_SEED: String(seed) })
  const store = await createDemoStore(config)
  const app = createApp({ config, store })
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await rm(dataDir, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const request = (path, options = {}) =>
    fetch(`${base}/api/${path}`, {
      ...options,
      headers: { 'X-Vaultbox-Request': '1', ...options.headers },
    })
  const json = async (path, options) => {
    const response = await request(path, options)
    const body = await response.json()
    assert.ok(response.ok, JSON.stringify(body))
    return body
  }
  const put = (key, value, type = 'application/octet-stream') =>
    json(`files?key=${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: value,
      headers: { 'Content-Type': type },
    })
  const restore = (body) =>
    json('restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const download = async (key, versionId) => {
    const ticket = await json(
      `download-ticket?${new URLSearchParams({ key, ...(versionId ? { versionId } : {}) })}`,
    )
    const response = await fetch(base + ticket.url)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-disposition'), /^attachment/)
    return Buffer.from(await response.arrayBuffer())
  }
  return { config, store, base, request, json, put, restore, download }
}
test('complete backup lifecycle preserves bytes, versions, costs, and persistence', async (t) => {
  const w = await workspace(t)
  assert.equal((await w.json('dashboard')).files.length, 0)
  const key = 'client résumé #1.json'
  const original = Buffer.from('{"message":"hello 🌍", "exact": true}\r\n')
  const first = await w.put(key, original, 'application/json')
  assert.deepEqual(await w.download(key), original)
  const second = await w.put(key, 'new content', 'text/plain')
  assert.notEqual(first.id, second.id)
  let snapshot = await w.json('dashboard')
  assert.equal(snapshot.files[0].versionCount, 2)
  assert.equal(snapshot.usage.current, 11)
  assert.equal(snapshot.usage.old, original.length)
  assert.equal(snapshot.usage.total, 11 + original.length)
  assert.equal(
    snapshot.cost.storage,
    (snapshot.usage.total / 1e9) * w.config.storageRate,
  )
  assert.deepEqual(await w.download(key, first.id), original)
  await w.restore({ key, versionId: first.id })
  assert.deepEqual(await w.download(key), original)
  let versions = (await w.json(`versions?key=${encodeURIComponent(key)}`))
    .versions
  assert.equal(versions.length, 3)
  assert.equal(versions.filter((v) => v.isLatest).length, 1)
  await w.json(`files?key=${encodeURIComponent(key)}`, { method: 'DELETE' })
  snapshot = await w.json('dashboard')
  assert.equal(snapshot.files.length, 0)
  assert.equal(snapshot.deleted.length, 1)
  assert.equal(snapshot.usage.current, 0)
  assert.equal(snapshot.usage.deleted, original.length * 2 + 11)
  const markerId = snapshot.deleted[0].markerId
  await w.restore({ key, markerId })
  assert.deepEqual(await w.download(key), original)
  const stale = await w.request('restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, markerId }),
  })
  assert.equal(stale.status, 409)
  const reopened = await createDemoStore(w.config)
  assert.equal((await reopened.snapshot()).files[0].versionCount, 3)
  assert.equal((await reopened.versions(key)).length, 3)
  versions = (await w.json(`versions?key=${encodeURIComponent(key)}`)).versions
  assert.ok(versions.some((v) => v.id === first.id))
})
test('immutable, one-use download tickets and binary / zero-byte files', async (t) => {
  const w = await workspace(t)
  const bytes = Buffer.from([0, 1, 2, 128, 255, 10])
  await w.put('bytes.bin', bytes)
  const ticket = await w.json('download-ticket?key=bytes.bin')
  await w.put('bytes.bin', 'overwritten')
  const response = await fetch(w.base + ticket.url)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
  assert.equal((await fetch(w.base + ticket.url)).status, 410)
  await w.put('empty.txt', '')
  assert.equal((await w.download('empty.txt')).length, 0)
  await w.put('__proto__', 'safe object key')
  assert.equal((await w.download('__proto__')).toString(), 'safe object key')
})
test('empty trash requires confirmation and preserves active file versions', async (t) => {
  const w = await workspace(t)
  await w.put('keep.txt', 'one')
  await w.put('keep.txt', 'two')
  await w.put('remove.txt', 'old')
  await w.put('remove.txt', 'new')
  await w.json('files?key=remove.txt', { method: 'DELETE' })
  assert.equal((await w.request('trash', { method: 'DELETE' })).status, 400)
  await w.json('trash', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmation: 'Delete all retained versions' }),
  })
  const snapshot = await w.json('dashboard')
  assert.equal(snapshot.deleted.length, 0)
  assert.equal(snapshot.files[0].key, 'keep.txt')
  assert.equal(snapshot.files[0].versionCount, 2)
  assert.equal(snapshot.usage.total, 6)
  assert.equal((await w.request('download-ticket?key=remove.txt')).status, 404)
})
test('rejects cross-origin mutations, unsafe paths, malformed requests, and oversized uploads', async (t) => {
  const w = await workspace(t)
  assert.equal(
    (
      await w.request('files?key=test', {
        method: 'PUT',
        body: 'x',
        headers: { Origin: 'https://untrusted.example' },
      })
    ).status,
    403,
  )
  assert.equal(
    (await fetch(`${w.base}/api/files?key=test`, { method: 'PUT', body: 'x' }))
      .status,
    403,
  )
  const hostStatus = await new Promise((resolve, reject) => {
    const req = httpRequest(
      `${w.base}/api/dashboard`,
      { headers: { Host: 'evil.example' } },
      (res) => {
        resolve(res.statusCode)
        res.resume()
      },
    )
    req.on('error', reject)
    req.end()
  })
  assert.equal(hostStatus, 403)
  for (const key of [
    '../escape',
    '/absolute',
    'a\\b',
    'x\nname',
    'x'.repeat(1025),
  ])
    assert.throws(() => validateKey(key))
  assert.equal(
    (await w.request('files?key=..%2Fescape', { method: 'PUT', body: 'x' }))
      .status,
    400,
  )
  assert.equal(
    (
      await w.request('restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid',
      })
    ).status,
    400,
  )
  assert.equal(
    (
      await w.request('restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'x', markerId: 'a', versionId: 'b' }),
      })
    ).status,
    400,
  )
  // Exercise the preflight size check without allocating or transmitting 5 GB.
  const { request } = await import('node:http')
  const status = await new Promise((resolve, reject) => {
    const req = request(
      `${w.base}/api/files?key=too-big`,
      {
        method: 'PUT',
        headers: {
          'X-Vaultbox-Request': '1',
          'Content-Length': String(MAX_FILE_SIZE + 1),
        },
      },
      (res) => {
        resolve(res.statusCode)
        res.resume()
        req.destroy()
      },
    )
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') reject(err)
    })
    req.flushHeaders()
  })
  assert.equal(status, 413)
})
test('seeded demo derives its summaries and labels fixture downloads', async (t) => {
  const w = await workspace(t, true)
  const snapshot = await w.json('dashboard')
  assert.equal(snapshot.mode, 'demo')
  assert.equal(snapshot.files.length, 6)
  assert.equal(snapshot.deleted.length, 3)
  assert.equal(
    snapshot.usage.current,
    snapshot.files.reduce((sum, file) => sum + file.size, 0),
  )
  assert.equal(
    snapshot.usage.total,
    snapshot.usage.current + snapshot.usage.old + snapshot.usage.deleted,
  )
  const ticket = await w.json('download-ticket?key=brand-assets.fig')
  const fixture = await fetch(w.base + ticket.url)
  assert.match(fixture.headers.get('content-disposition'), /\.demo\.txt/)
  assert.match(await fixture.text(), /illustrative sample content/)
})
test('AWS failures are actionable and internal exception details stay private', async (t) => {
  const w = await workspace(t)
  w.store.snapshot = async () => {
    throw Object.assign(new Error('secret credential contents'), {
      name: 'CredentialsProviderError',
    })
  }
  let response = await w.request('dashboard')
  assert.equal(response.status, 503)
  assert.match(
    (await response.json()).error,
    /credentials are missing or expired/,
  )
  w.store.snapshot = async () => {
    throw new Error('private internal details')
  }
  response = await w.request('dashboard')
  assert.equal(response.status, 500)
  assert.doesNotMatch(JSON.stringify(await response.json()), /private internal/)
})
