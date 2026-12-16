import {
  S3Client,
  GetBucketVersioningCommand,
  ListObjectVersionsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  CopyObjectCommand,
  DeleteObjectsCommand,
  CreateMultipartUploadCommand,
  UploadPartCopyCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { Transform } from 'node:stream'
import { dashboard, fail, MAX_FILE_SIZE } from './config.js'

export function createS3Store(
  config,
  client = new S3Client({ region: config.region }),
) {
  const Bucket = config.bucket
  const awsKey = (key) => config.prefix + key
  const params = (key, versionId) => ({
    Bucket,
    Key: awsKey(key),
    ...(versionId ? { VersionId: versionId } : {}),
  })
  async function versioning() {
    return (
      (await client.send(new GetBucketVersioningCommand({ Bucket }))).Status ===
      'Enabled'
    )
  }
  async function requireVersioning() {
    if (!(await versioning()))
      throw fail(
        'Enable versioning on your S3 bucket before modifying files.',
        409,
      )
  }
  async function inventory(prefix = config.prefix) {
    const entries = Object.create(null)
    let KeyMarker,
      VersionIdMarker,
      more = true
    while (more) {
      const page = await client.send(
        new ListObjectVersionsCommand({
          Bucket,
          Prefix: prefix,
          KeyMarker,
          VersionIdMarker,
        }),
      )
      for (const [items, deleted] of [
        [page.Versions || [], false],
        [page.DeleteMarkers || [], true],
      ])
        for (const item of items) {
          const key = item.Key.slice(config.prefix.length)
          if (!key || item.Key.endsWith('/')) continue
          ;(entries[key] ||= []).push({
            id: item.VersionId,
            size: item.Size || 0,
            lastModified: item.LastModified.toISOString(),
            isLatest: item.IsLatest,
            deleted,
          })
        }
      more = Boolean(page.IsTruncated)
      if (more && !page.NextKeyMarker)
        throw fail('S3 returned an incomplete listing. Try again.', 502)
      KeyMarker = page.NextKeyMarker
      VersionIdMarker = page.NextVersionIdMarker
    }
    for (const history of Object.values(entries))
      history.sort(
        (a, b) =>
          Number(b.isLatest) - Number(a.isLatest) ||
          b.lastModified.localeCompare(a.lastModified),
      )
    return entries
  }
  async function history(key) {
    return (await inventory(awsKey(key)))[key] || []
  }
  return {
    snapshot: async () => {
      const [entries, enabled] = await Promise.all([inventory(), versioning()])
      return dashboard(config, entries, enabled)
    },
    versions: async (key) =>
      (await history(key))
        .filter((v) => !v.deleted)
        .map(({ id, size, lastModified, isLatest }) => ({
          id,
          size,
          lastModified,
          isLatest,
        })),
    upload: async (key, body, contentType) => {
      await requireVersioning()
      let bytes = 0
      const bounded = new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length
          callback(
            bytes > MAX_FILE_SIZE
              ? fail('File exceeds the 5 GB limit.', 413)
              : null,
            chunk,
          )
        },
      })
      const upload = new Upload({
        client,
        params: { ...params(key), Body: bounded, ContentType: contentType },
        queueSize: 2,
        partSize: 8 * 1024 ** 2,
        leavePartsOnError: false,
      })
      const abort = (err) => {
        bounded.destroy(
          err instanceof Error ? err : fail('Upload interrupted.', 400),
        )
        upload.abort().catch(() => {})
      }
      body.on('error', abort)
      body.on('aborted', abort)
      body.pipe(bounded)
      try {
        const result = await upload.done()
        return { id: result.VersionId }
      } finally {
        body.unpipe(bounded)
        body.off('error', abort)
        body.off('aborted', abort)
        bounded.destroy()
      }
    },
    head: async (key, id) => {
      const result = await client.send(new HeadObjectCommand(params(key, id)))
      return { id: result.VersionId, size: result.ContentLength }
    },
    download: async (key, id) => {
      const result = await client.send(new GetObjectCommand(params(key, id)))
      return {
        body: result.Body,
        size: result.ContentLength,
        contentType: result.ContentType,
        filename: key.split('/').pop(),
      }
    },
    delete: async (key) => {
      await requireVersioning()
      const latest = (await history(key)).find((v) => v.isLatest)
      if (!latest || latest.deleted)
        throw fail('This file is already deleted or no longer exists.', 404)
      await client.send(new DeleteObjectCommand(params(key)))
    },
    restore: async (key, { versionId, markerId }) => {
      await requireVersioning()
      const versions = await history(key)
      if (markerId) {
        if (!versions[0]?.deleted || versions[0].id !== markerId)
          throw fail('This deleted file changed. Refresh and try again.', 409)
        const index = versions.findIndex((v) => !v.deleted)
        if (index < 0)
          throw fail('No retained version is available to restore.', 404)
        // Remove consecutive leading delete markers, including repeated deletes by other clients.
        for (const marker of versions.slice(0, index))
          await client.send(new DeleteObjectCommand(params(key, marker.id)))
      } else {
        const version = versions.find((v) => v.id === versionId && !v.deleted)
        if (!version) throw fail('This version no longer exists.', 404)
        const CopySource = `${encodeURIComponent(Bucket)}/${awsKey(key).split('/').map(encodeURIComponent).join('/')}?versionId=${encodeURIComponent(versionId)}`
        if (version.size <= 5e9)
          await client.send(
            new CopyObjectCommand({ ...params(key), CopySource }),
          )
        else {
          const source = await client.send(
            new HeadObjectCommand(params(key, versionId)),
          )
          const result = await client.send(
            new CreateMultipartUploadCommand({
              ...params(key),
              ContentType: source.ContentType,
              Metadata: source.Metadata,
            }),
          )
          const uploadParams = { ...params(key), UploadId: result.UploadId }
          try {
            const Parts = [],
              partSize = Math.max(
                128 * 1024 ** 2,
                Math.ceil(version.size / 9999),
              )
            for (
              let start = 0, PartNumber = 1;
              start < version.size;
              start += partSize, PartNumber++
            ) {
              const part = await client.send(
                new UploadPartCopyCommand({
                  ...uploadParams,
                  PartNumber,
                  CopySource,
                  CopySourceRange: `bytes=${start}-${Math.min(start + partSize - 1, version.size - 1)}`,
                }),
              )
              Parts.push({ PartNumber, ETag: part.CopyPartResult.ETag })
            }
            await client.send(
              new CompleteMultipartUploadCommand({
                ...uploadParams,
                MultipartUpload: { Parts },
              }),
            )
          } catch (err) {
            await client
              .send(new AbortMultipartUploadCommand(uploadParams))
              .catch(() => {})
            throw err
          }
        }
      }
    },
    emptyTrash: async () => {
      await requireVersioning()
      const entries = await inventory()
      for (const [key, versions] of Object.entries(entries))
        if (versions[0]?.deleted) {
          // Delete data versions first. Keep markers if a batch partially fails.
          for (const group of [
            versions.filter((v) => !v.deleted),
            versions.filter((v) => v.deleted),
          ])
            for (let i = 0; i < group.length; i += 1000) {
              const result = await client.send(
                new DeleteObjectsCommand({
                  Bucket,
                  Delete: {
                    Objects: group
                      .slice(i, i + 1000)
                      .map((v) => ({ Key: awsKey(key), VersionId: v.id })),
                    Quiet: true,
                  },
                }),
              )
              if (result.Errors?.length)
                throw fail(
                  'Some versions could not be permanently deleted. Check IAM or Object Lock, then refresh and retry.',
                  502,
                )
            }
        }
    },
  }
}
