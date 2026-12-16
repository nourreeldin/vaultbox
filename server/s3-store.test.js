import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createS3Store } from './s3-store.js'
import { getConfig } from './config.js'

const config = getConfig({
  STORAGE_MODE: 's3',
  S3_BUCKET: 'test-bucket',
  S3_PREFIX: 'backups/',
})
const item = (key, id, latest, size = 10, day = 17) => ({
  Key: `backups/${key}`,
  VersionId: id,
  IsLatest: latest,
  Size: size,
  LastModified: new Date(`2026-11-${day}T10:00:00Z`),
})
function mock(handler) {
  const calls = []
  const client = {
    send: async (command) => {
      calls.push(command)
      if (command.constructor.name === 'GetBucketVersioningCommand')
        return { Status: 'Enabled' }
      return handler(command.constructor.name, command.input)
    },
  }
  return { store: createS3Store(config, client), calls }
}
test('S3 paginates inventory and counts deleted retained bytes', async () => {
  const { store, calls } = mock((name, input) => {
    assert.equal(name, 'ListObjectVersionsCommand')
    if (!input.KeyMarker)
      return {
        Versions: [
          item('file.txt', 'current', true, 20),
          item('file.txt', 'old', false, 10, 16),
        ],
        IsTruncated: true,
        NextKeyMarker: 'backups/file.txt',
        NextVersionIdMarker: 'old',
      }
    assert.equal(input.VersionIdMarker, 'old')
    return {
      Versions: [item('deleted.txt', 'retained', false, 30, 15)],
      DeleteMarkers: [item('deleted.txt', 'marker', true)],
    }
  })
  const snapshot = await store.snapshot()
  assert.equal(snapshot.files.length, 1)
  assert.equal(snapshot.files[0].versionCount, 2)
  assert.equal(snapshot.deleted[0].markerId, 'marker')
  assert.deepEqual(
    [
      snapshot.usage.current,
      snapshot.usage.old,
      snapshot.usage.deleted,
      snapshot.usage.total,
    ],
    [20, 10, 30, 60],
  )
  assert.equal(
    calls.filter((c) => c.constructor.name === 'ListObjectVersionsCommand')
      .length,
    2,
  )
})
test('history filters exact keys despite prefix collisions and copy encodes names/version IDs', async () => {
  const key = 'résumé #1.txt'
  const { store, calls } = mock((name) =>
    name === 'ListObjectVersionsCommand'
      ? {
          Versions: [
            item(key, 'old+/=', false),
            item(`${key}.bak`, 'other', true),
          ],
        }
      : {},
  )
  assert.equal((await store.versions(key)).length, 1)
  await store.restore(key, { versionId: 'old+/=' })
  const copy = calls.find((c) => c.constructor.name === 'CopyObjectCommand')
  assert.equal(copy.input.Key, `backups/${key}`)
  assert.equal(
    copy.input.CopySource,
    'test-bucket/backups/r%C3%A9sum%C3%A9%20%231.txt?versionId=old%2B%2F%3D',
  )
})
test('S3 soft deletion omits VersionId and deleted recovery removes only leading markers', async () => {
  let deleted = false
  const { store, calls } = mock((name) => {
    if (name === 'ListObjectVersionsCommand')
      return deleted
        ? {
            Versions: [item('file', 'data', false, 10, 15)],
            DeleteMarkers: [
              item('file', 'latest-marker', true),
              item('file', 'prior-marker', false, 0, 16),
            ],
          }
        : { Versions: [item('file', 'data', true)] }
    return {}
  })
  await store.delete('file')
  assert.equal(
    calls.find((c) => c.constructor.name === 'DeleteObjectCommand').input
      .VersionId,
    undefined,
  )
  deleted = true
  await assert.rejects(store.restore('file', { markerId: 'stale' }), /changed/)
  await store.restore('file', { markerId: 'latest-marker' })
  assert.deepEqual(
    calls
      .filter((c) => c.constructor.name === 'DeleteObjectCommand')
      .map((c) => c.input.VersionId),
    [undefined, 'latest-marker', 'prior-marker'],
  )
})
test('S3 permanent deletion targets only deleted keys and surfaces partial failures', async () => {
  const { store, calls } = mock((name) => {
    if (name === 'ListObjectVersionsCommand')
      return {
        Versions: [item('keep', 'active', true), item('remove', 'data', false)],
        DeleteMarkers: [item('remove', 'marker', true)],
      }
    if (name === 'DeleteObjectsCommand')
      return { Errors: [{ Code: 'AccessDenied' }] }
    return {}
  })
  await assert.rejects(store.emptyTrash(), /could not be permanently deleted/)
  const batches = calls.filter(
    (c) => c.constructor.name === 'DeleteObjectsCommand',
  )
  assert.equal(batches.length, 1)
  assert.deepEqual(batches[0].input.Delete.Objects, [
    { Key: 'backups/remove', VersionId: 'data' },
  ])
})
test('S3 empty trash batches 1000 versions and removes markers last', async () => {
  const { store, calls } = mock((name) =>
    name === 'ListObjectVersionsCommand'
      ? {
          Versions: Array.from({ length: 1001 }, (_, i) =>
            item('remove', `v${i}`, false),
          ),
          DeleteMarkers: [item('remove', 'marker', true)],
        }
      : {},
  )
  await store.emptyTrash()
  const batches = calls.filter(
    (c) => c.constructor.name === 'DeleteObjectsCommand',
  )
  assert.deepEqual(
    batches.map((c) => c.input.Delete.Objects.length),
    [1000, 1, 1],
  )
  assert.equal(batches[2].input.Delete.Objects[0].VersionId, 'marker')
})
test('S3 refuses all mutations when bucket versioning is suspended', async () => {
  const store = createS3Store(config, {
    send: async () => ({ Status: 'Suspended' }),
  })
  await assert.rejects(store.delete('file'), /Enable versioning/)
  await assert.rejects(
    store.restore('file', { versionId: 'v1' }),
    /Enable versioning/,
  )
  await assert.rejects(store.emptyTrash(), /Enable versioning/)
})
test('large S3 versions use ranged multipart copy and abort on failure', async () => {
  let failPart = false
  const { store, calls } = mock((name, input) => {
    if (name === 'ListObjectVersionsCommand')
      return { Versions: [item('large', 'old', false, 5.1e9)] }
    if (name === 'HeadObjectCommand')
      return {
        ContentType: 'application/zip',
        Metadata: { example: 'preserved' },
      }
    if (name === 'CreateMultipartUploadCommand')
      return { UploadId: 'multipart-id' }
    if (name === 'UploadPartCopyCommand') {
      if (failPart) throw new Error('Copy failed')
      return { CopyPartResult: { ETag: `part-${input.PartNumber}` } }
    }
    return {}
  })
  await store.restore('large', { versionId: 'old' })
  const parts = calls.filter(
    (c) => c.constructor.name === 'UploadPartCopyCommand',
  )
  assert.equal(parts[0].input.CopySourceRange, 'bytes=0-134217727')
  assert.match(parts.at(-1).input.CopySourceRange, /-5099999999$/)
  assert.equal(
    calls.find((c) => c.constructor.name === 'CompleteMultipartUploadCommand')
      .input.MultipartUpload.Parts.length,
    parts.length,
  )
  failPart = true
  await assert.rejects(
    store.restore('large', { versionId: 'old' }),
    /Copy failed/,
  )
  assert.equal(calls.at(-1).constructor.name, 'AbortMultipartUploadCommand')
})
