# Vaultbox

A cloud backup and recovery dashboard built with the existing React 19 + Vite stack and a Node.js / Express backend. The UI follows `DESIGN.md` and `src/assets/imgs/vaultbox-dashboard-blue-orange.png`: Archivo Black + Inter, square containers, blue/orange accents, thick black borders, and hard shadows. Fonts are served locally, with no third-party font requests.

## Run locally

Requires Node.js 22.13+ (or 24/26) and npm.

```powershell
cd "Cloud Backup and Recovery System"
npm.cmd install
npm.cmd run dev
```

Open **http://127.0.0.1:5173**. One command starts Vite and the API on port 3001. Use `npm` instead of `npm.cmd` on macOS/Linux. The `.cmd` spelling also works when PowerShell execution policy blocks npm.ps1.

If port 5173 already hosts this project's Vite server, keep it running and start only `npm.cmd run dev:server`. Otherwise stop your existing development servers before starting `npm.cmd run dev`.

No configuration is required for **demo mode**. It creates `.data/metadata.json` and stores uploaded bytes in `.data/`, both ignored by Git. Demo uploads, overwrites, downloads, version restoration, soft deletion, and deleted-file recovery persist across restarts. Only run one backend process against a demo directory; its mutation queue is process-local. Start a clean empty workspace with `DEMO_SEED=false` and a new `DEMO_DATA_DIR`.

The provided demo files are **synthetic fixtures** with illustrative sizes, not actual personal files. Downloading one returns a clearly named `.demo.txt` description. Files you upload are preserved byte for byte. Summary values are calculated from the listed versions rather than copied from the image; the design's sample totals and per-file version counts do not agree. The demo banner makes this distinction visible.

## Connect Amazon S3

1. Choose an existing private, general-purpose S3 bucket. Keep S3 Block Public Access enabled and use bucket default encryption. The backend requires versioning and refuses mutations if versioning is disabled or suspended. This app does not change bucket configuration.
2. Enable versioning yourself in the S3 console, or with the AWS CLI:

   ```powershell
   aws s3api put-bucket-versioning --bucket YOUR_BUCKET --versioning-configuration Status=Enabled
   ```

   AWS recommends allowing up to 15 minutes after initially enabling versioning before writing objects.
3. Copy the example and edit the server settings:

   ```powershell
   Copy-Item .env.example .env
   ```

   ```dotenv
   STORAGE_MODE=s3
   AWS_REGION=eu-central-1
   S3_BUCKET=your-versioned-backup-bucket
   S3_PREFIX=vaultbox/
   AWS_PROFILE=vaultbox
   ```

   `S3_PREFIX` is optional and must include a trailing slash when used. Only objects in that namespace are listed or modified. With an empty prefix, the dashboard manages the whole bucket. Folder placeholders ending in `/` are omitted. Choose a dedicated bucket or prefix for backups.
4. Configure the **backend** AWS SDK credential chain. Locally use an AWS CLI profile / IAM Identity Center session, for example `aws configure --profile vaultbox` or `aws sso login --profile vaultbox`. On AWS use an attached IAM role with temporary credentials. The SDK also supports server environment variables `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and optional `AWS_SESSION_TOKEN`; prefer roles/profiles.
5. Grant the backend role/user the permissions in `docs/iam-policy.example.json`, replacing `YOUR_BUCKET`. With a prefix, restrict the object ARN to `arn:aws:s3:::YOUR_BUCKET/vaultbox/*` and apply an `s3:prefix` condition to a separate `s3:ListBucketVersions` statement. The sample permits permanent version deletion because Empty trash requires it. For SSE-KMS buckets, also grant the appropriate KMS key permissions, including `kms:Decrypt` and `kms:GenerateDataKey`, in both IAM and key policy.
6. Restart `npm.cmd run dev`. The demo banner disappears only in configured S3 mode; S3 errors are displayed instead of silently switching back to demo.

AWS credentials are never returned by the API, embedded in browser code, written into client storage, or sent in a URL. Vite exposes only `VITE_PUBLIC_` variables; do not use that prefix for secrets. `.env` and runtime data are ignored by Git. There is no need for an S3 CORS configuration: file transfers are streamed through the same-origin backend, using bounded-memory multipart uploads.

## Workflows

- **Upload:** choose or drop multiple files; each has progress, queued/saving/saved/error states. The limit is 5 GiB per file, including zero-byte files. Saving a repeated name creates a new version. Uploads are sequential in the UI; S3 multipart uploads use two concurrent 8 MiB parts and abort failed uploads.
- **List / history:** select a filename to inspect its full version history. Current versions are labeled. S3 listings follow both key and version pagination markers. Tables scroll independently on narrow screens.
- **Download:** the backend verifies the selected object/version, issues a single-use 60-second local download ticket, and streams the immutable version as an attachment. Large downloads do not buffer in React or execute uploaded HTML on the application origin.
- **Delete:** confirmation adds a delete marker; it never permanently removes object bytes. Retained versions move to Deleted files and still count toward usage.
- **Restore a version:** confirmation copies that exact version into a new current version, preserving history. Large existing versions are restored with multipart copy.
- **Restore a deleted file:** removes the latest delete marker(s) ahead of the newest retained data version. A stale marker is rejected so the user can refresh. Restore does not alter other files.
- **Empty trash:** requires typing `Delete all retained versions`. Only versions belonging to currently deleted keys are permanently removed, in batches of at most 1,000. Data is deleted before markers, and partial S3 deletion failures are reported. This cannot be undone.

**Retention:** S3 does not guarantee a 30-day trash window automatically. Recovery is available only while versions remain under your bucket's lifecycle and Object Lock policy. The UI states the actual policy dependency instead of promising the reference image's unconfigured 30 days. Review lifecycle rules before applying them: expiring noncurrent versions affects ordinary file history too. Configure S3's `AbortIncompleteMultipartUpload` lifecycle action to clean orphaned multipart uploads after process termination.

## Storage and cost estimates

Usage adds all retained data bytes: current objects, old versions, and versions behind current delete markers. `STORAGE_TARGET_GB` is a **planning target**, not an S3 quota. S3 does not have a 100 GB bucket limit. Above the target, the dashboard shows the overage.

Monthly storage forecast = retained decimal GB × `S3_STORAGE_USD_PER_GB`. The example rate `$0.023` is illustrative and configurable, not a live regional pricing quote. `ESTIMATED_REQUESTS_USD` and `ESTIMATED_DOWNLOADS_USD` are user-configured monthly forecasts, initially zero. The UI labels the result as an estimate, not an AWS bill. It excludes taxes, free-tier adjustments, storage-class minimum durations, retrieval fees, replication, multipart parts in flight, and delete-marker metadata overhead. Adjust the rate for your region and storage class; use AWS Cost Explorer for actual billed usage.

## Build and production

```powershell
npm.cmd run build
npm.cmd start
```

Open **http://127.0.0.1:3001**. Express serves both the built frontend and API. `npm.cmd run preview` previews only the built frontend on port 4173 and needs a separately running API (`npm.cmd run dev:server`). `npm.cmd run dev:client` also requires a separate API. Backend changes require restarting `npm.cmd run dev`; `dev:server` has Node watch enabled.

No sign-up or sign-in is implemented, as requested. The backend binds to **127.0.0.1** by default. Treat the entire app/API as a trusted local tool: anyone who can reach an intentionally exposed server can manage its configured bucket. For a team deployment, put it behind a private VPN/network or an access-controlled reverse proxy with HTTPS. Never expose an unauthenticated bucket-management API to the public internet. Set `HOST` and `APP_ORIGINS` to your private deployment values and configure proxy upload/time limits to support large backups. Do not enable wildcard CORS. The API checks Host/Origin, rejects cross-site requests, requires a custom mutation header, rate-limits requests, validates names, restricts sizes, and forces downloads as attachments. These protections do not replace network access control.

S3 inventory is fully paginated and accumulated per dashboard request; this is appropriate for a personal/small-team bucket. Large buckets should use a paginated UI and an indexed S3 Inventory pipeline. External writers can change a bucket concurrently; restore rejects stale delete markers, but operations are not a multi-object transaction. Refresh after an external change or partial failure.

## Verify

```powershell
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

Tests use temporary isolated demo directories and a mocked S3 command boundary. They cover byte-preserving uploads/downloads (including JSON, empty and Unicode files), repeated-name versioning, recovery of old and deleted versions, immutable download tickets, persistent storage, usage, permanent deletion, confirmation and origin defenses, error handling, paginated S3 inventory, copying, delete markers, and partial batch failures. They never contact AWS or change a real bucket. Live AWS verification requires your configured bucket and credentials.

AWS references: [versioning behavior](https://docs.aws.amazon.com/AmazonS3/latest/userguide/versioning-workflows.html), [restoring previous versions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/RestoringPreviousVersions.html), [Node.js credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html).
