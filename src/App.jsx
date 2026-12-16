import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'

const nav = [
  ['Files', 'files'],
  ['Version history', 'versions'],
  ['Deleted files', 'deleted'],
  ['Usage and cost', 'usage'],
]
const money = (n) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    n || 0,
  )
const size = (n = 0) =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`
      : n >= 1000
        ? `${Math.round(n / 1000)} KB`
        : `${n} B`
const date = (value, time = false) =>
  new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  })
async function api(path, options = {}) {
  const response = await fetch(`/api/${path}`, {
    ...options,
    headers: {
      'X-Vaultbox-Request': '1',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok)
    throw new Error(
      data.error || 'The server is unavailable. Please try again.',
    )
  return data
}
function Icon({ name = 'file', ...props }) {
  const paths = {
    file: (
      <>
        <path d="M6 3h8l4 4v14H6z" />
        <path d="M14 3v5h4M9 12h6M9 16h6" />
      </>
    ),
    upload: <path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6" />,
    check: <path d="m5 12 4 4L19 6" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l4 2" />
      </>
    ),
    trash: <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" />,
    chart: <path d="M4 3v18h17M8 16v-5M13 16V6M18 16v-8" />,
    refresh: <path d="M20 8a9 9 0 1 0 1 7M20 3v6h-6" />,
    box: <path d="m3 7 9-5 9 5v11l-9 4-9-4zM3 7l9 5 9-5M12 12v10" />,
  }
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      {...props}
    >
      {paths[name] || paths.file}
    </svg>
  )
}
function Button({ variant = '', className = '', ...props }) {
  return <button className={`button ${variant} ${className}`} {...props} />
}
function Empty({ title, children, icon = 'file' }) {
  return (
    <div className="empty">
      <Icon name={icon} width="30" height="30" />
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  )
}

export default function App() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(null)
  const [active, setActive] = useState('files')
  const [selected, setSelected] = useState('')
  const [versions, setVersions] = useState([])
  const [revision, setRevision] = useState(0)
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [versionsError, setVersionsError] = useState('')
  const [uploads, setUploads] = useState([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [confirmation, setConfirmation] = useState('')
  const input = useRef(null)
  const dialog = useRef(null)
  const requests = useRef(new Set())
  const historyRequest = useRef(0)
  const refresh = useCallback(async () => {
    setError('')
    try {
      const next = await api('dashboard')
      setData(next)
      setRevision((old) => old + 1)
      setSelected((old) =>
        next.files.some((file) => file.key === old)
          ? old
          : next.files.find((file) => file.key === 'brand-assets.fig')?.key ||
            next.files[0]?.key ||
            '',
      )
    } catch (err) {
      setError(err.message)
      throw err
    } finally {
      setLoading(false)
    }
  }, [])
  const loadVersions = useCallback(async (key) => {
    const id = ++historyRequest.current
    setVersionsLoading(true)
    setVersionsError('')
    try {
      const result = await api(`versions?key=${encodeURIComponent(key)}`)
      if (id === historyRequest.current) setVersions(result.versions)
    } catch (err) {
      if (id === historyRequest.current) setVersionsError(err.message)
    } finally {
      if (id === historyRequest.current) setVersionsLoading(false)
    }
  }, [])
  // These effects synchronize with the backend; request functions also reset their loading/error state.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh().catch(() => {})
  }, [refresh])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (selected) loadVersions(selected)
  }, [selected, revision, loadVersions])
  useEffect(() => {
    const pending = requests.current
    return () => pending.forEach((xhr) => xhr.abort())
  }, [])
  useEffect(() => {
    if (confirm) dialog.current?.showModal()
    else dialog.current?.close()
  }, [confirm])
  function navigate(id) {
    setActive(id)
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  function ask(value) {
    setConfirmation('')
    setConfirm(value)
  }
  async function act(action, message) {
    setBusy(true)
    setNotice(null)
    try {
      await action()
      setConfirm(null)
      setNotice({ type: 'success', text: message })
      try {
        await refresh()
      } catch {
        /* Refresh error is displayed separately. */
      }
    } catch (err) {
      setNotice({ type: 'error', text: err.message })
    } finally {
      setBusy(false)
    }
  }
  async function download(key, versionId) {
    setBusy(true)
    try {
      const result = await api(
        `download-ticket?${new URLSearchParams({ key, ...(versionId ? { versionId } : {}) })}`,
      )
      const anchor = document.createElement('a')
      anchor.href = result.url
      anchor.download = key.split('/').pop()
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setNotice({ type: 'success', text: `Download started for ${key}.` })
    } catch (err) {
      setNotice({ type: 'error', text: err.message })
    } finally {
      setBusy(false)
    }
  }
  async function uploadFiles(fileList) {
    const files = Array.from(fileList || [])
    if (
      !files.length ||
      busy ||
      uploads.some((item) => ['uploading', 'queued'].includes(item.status))
    )
      return
    setNotice(null)
    const batch = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      name: file.name,
      percent: 0,
      status: 'queued',
    }))
    setUploads(batch)
    for (const item of batch) {
      const update = (changes) =>
        setUploads((old) =>
          old.map((entry) =>
            entry.id === item.id ? { ...entry, ...changes } : entry,
          ),
        )
      if (item.file.size > 5 * 1024 ** 3) {
        update({ status: 'error', message: 'File exceeds the 5 GB limit.' })
        continue
      }
      await new Promise((resolve) => {
        const xhr = new XMLHttpRequest()
        requests.current.add(xhr)
        const done = () => {
          requests.current.delete(xhr)
          resolve()
        }
        xhr.open('PUT', `/api/files?${new URLSearchParams({ key: item.name })}`)
        xhr.setRequestHeader(
          'Content-Type',
          item.file.type || 'application/octet-stream',
        )
        xhr.setRequestHeader('X-Vaultbox-Request', '1')
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable)
            update({ percent: Math.round((event.loaded / event.total) * 100) })
        }
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300)
            update({ percent: 100, status: 'saved' })
          else {
            let message = 'Upload failed. Try again.'
            try {
              message = JSON.parse(xhr.responseText).error || message
            } catch {
              /* Fallback. */
            }
            update({ status: 'error', message })
          }
          done()
        }
        xhr.onerror = () => {
          update({
            status: 'error',
            message: 'Connection lost. Try uploading again.',
          })
          done()
        }
        xhr.onabort = () => {
          update({ status: 'error', message: 'Upload cancelled.' })
          done()
        }
        update({ status: 'uploading' })
        xhr.send(item.file)
      })
    }
    try {
      await refresh()
    } catch {
      /* Dashboard shows the error. */
    }
    if (input.current) input.current.value = ''
  }
  const usage = data?.usage || {
    current: 0,
    old: 0,
    deleted: 0,
    total: 0,
    capacity: 100e9,
  }
  const used = size(usage.total).split(' ')
  const cost = data?.cost || { storage: 0, requests: 0, downloads: 0, total: 0 }
  const uploadBusy = uploads.some((item) =>
    ['uploading', 'queued'].includes(item.status),
  )
  const disabled = busy || !data || !data.versioning

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to dashboard
      </a>
      <aside className="sidebar" aria-label="Main navigation">
        <a
          className="brand"
          href="#files"
          onClick={(event) => {
            event.preventDefault()
            navigate('files')
          }}
        >
          Vaultbox<span>.</span>
        </a>
        <p className="brand-caption">Your files. Always recoverable.</p>
        <nav>
          {nav.map(([label, id], index) => (
            <button
              key={id}
              className={`nav-item ${active === id ? 'active' : ''}`}
              aria-current={active === id ? 'page' : undefined}
              onClick={() => navigate(id)}
            >
              <Icon name={['file', 'clock', 'trash', 'chart'][index]} />
              <span>{label}</span>
              <span className="nav-arrow">↗</span>
            </button>
          ))}
        </nav>
        <div className="bucket-info">
          <div className="info-title">
            <Icon name="box" />
            Connected bucket
          </div>
          <dl>
            <dt>Bucket</dt>
            <dd>{data?.bucket || 'Connecting…'}</dd>
            <dt>Region</dt>
            <dd>{data?.region || '—'}</dd>
            <dt>Versioning</dt>
            <dd className="versioning-label">
              <i className={`status-square ${data?.versioning ? 'on' : ''}`} />
              {data
                ? data.versioning
                  ? 'On · files protected'
                  : 'Off · enable in AWS'
                : 'Checking…'}
            </dd>
            <dt>Last backup</dt>
            <dd>
              {data?.lastBackup
                ? date(data.lastBackup, true)
                : 'No backups yet'}
            </dd>
          </dl>
        </div>
        <div className="sidebar-bottom">
          <span className="mini-mark">V.</span>
          <span>
            Built for peace of mind.
            <br />
            <span className="muted">Powered by Amazon S3</span>
          </span>
        </div>
      </aside>
      <main id="main">
        <header className="page-header" id="files">
          <div>
            <div className="eyebrow">A safe place for everything</div>
            <h1>
              Files<span>.</span>
            </h1>
          </div>
          <div className="header-tags">
            <span className={`tag ${data?.versioning ? 'primary' : ''}`}>
              <i className="tag-square" />
              {data
                ? data.versioning
                  ? 'Versioning on'
                  : 'Versioning off'
                : 'Connecting'}
            </span>
            <span className="tag bucket-tag">
              <Icon name="box" />
              s3://{data?.bucket || 'your-bucket'}
            </span>
          </div>
        </header>
        {data?.mode === 'demo' && (
          <div className="demo-banner">
            <span>
              <strong>Demo workspace.</strong> Try every workflow locally.
              Sample file sizes are illustrative.
            </span>
            <a href="/api/setup" target="_blank" rel="noreferrer">
              Connect your S3 bucket ↗
            </a>
          </div>
        )}
        {error && (
          <div className="notice error" role="alert">
            <span>
              <strong>Couldn’t load your bucket.</strong> {error}
            </span>
            <Button
              onClick={() => {
                setLoading(true)
                refresh().catch(() => {})
              }}
            >
              Try again
            </Button>
          </div>
        )}
        {data && !data.versioning && (
          <div className="notice error" role="alert">
            Enable bucket versioning in AWS to safely upload, delete, and
            restore files.
          </div>
        )}
        {notice && (
          <div
            className={`notice ${notice.type}`}
            role={notice.type === 'error' ? 'alert' : 'status'}
          >
            <span>
              <Icon name={notice.type === 'success' ? 'check' : 'clock'} />
              {notice.text}
            </span>
            <button className="text-button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}
        <section
          className={`summary-grid ${loading ? 'is-loading' : ''}`}
          id="usage"
          aria-label="Storage and recovery overview"
          aria-busy={loading}
        >
          <article className="card storage-card">
            <div className="stat-heading">
              Storage used <Icon name="chart" />
            </div>
            <div className="big-number">
              {loading ? '—' : used[0]}
              <span className="unit">{loading ? 'GB' : used[1]}</span>
            </div>
            <div
              className="storage-bar"
              role="img"
              aria-label={`${size(usage.current)} current, ${size(usage.old)} old versions, ${size(usage.deleted)} deleted, ${size(Math.max(0, usage.capacity - usage.total))} free`}
            >
              {['current', 'old', 'deleted'].map((part) => (
                <span
                  key={part}
                  className={`segment ${part}`}
                  style={{
                    width: `${(usage[part] / Math.max(usage.capacity, usage.total)) * 100}%`,
                  }}
                />
              ))}
              <span className="segment free" />
            </div>
            <div className="storage-legend">
              <span>
                <i className="blue" />
                Current <b>{size(usage.current)}</b>
              </span>
              <span>
                <i className="orange" />
                Old versions <b>{size(usage.old)}</b>
              </span>
              <span>
                <i className="black" />
                Deleted <b>{size(usage.deleted)}</b>
              </span>
            </div>
            <p className="storage-caption">
              {usage.total > usage.capacity
                ? `${size(usage.total - usage.capacity)} over planning target`
                : `${size(Math.max(0, usage.capacity - usage.total))} left of ${size(usage.capacity)}`}
              <span className="muted"> · planning target</span>
            </p>
          </article>
          <article className="card cost-card">
            <div className="stat-heading">
              Estimated cost this month{' '}
              <span className="currency-label">USD</span>
            </div>
            <div className="big-number cost-number">
              {loading ? '—' : money(cost.total)}
            </div>
            <dl className="cost-breakdown">
              {[
                ['Storage', cost.storage],
                ['Requests', cost.requests],
                ['Downloads', cost.downloads],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>
                    {label}
                    {label !== 'Storage' && <span> (estimate)</span>}
                  </dt>
                  <dd>{money(value)}</dd>
                </div>
              ))}
            </dl>
            <p className="small-note">
              S3 Standard · forecast, not an AWS bill
            </p>
          </article>
          <article className="card recovery-card">
            <div className="stat-heading">
              Restorable <Icon name="clock" />
            </div>
            <div className="big-number">
              {loading ? '—' : data?.oldVersionCount || 0}
            </div>
            <p className="restorable-label">
              old versions <span className="safe-label">Ready to recover</span>
            </p>
            <div className="restorable-divider" />
            <div className="secondary-number">
              {loading ? '—' : data?.deleted.length || 0}
              <Icon name="trash" />
            </div>
            <p className="restorable-label">deleted files in trash</p>
          </article>
        </section>
        <section className="work-grid" aria-label="Upload and files">
          <article className="card upload-card">
            <div className="card-heading">
              <h2>Upload</h2>
              <Icon name="upload" />
            </div>
            <div
              className={`dropzone ${dragging ? 'dragging' : ''}`}
              onDragOver={(event) => {
                event.preventDefault()
                if (!disabled && !uploadBusy) setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                if (!disabled && !uploadBusy)
                  uploadFiles(event.dataTransfer.files)
              }}
            >
              <div className="upload-symbol">
                <Icon name="upload" width="30" height="30" />
              </div>
              <h3>{dragging ? 'Drop to back up' : 'Drop files here'}</h3>
              <p>Up to 5 GB per file</p>
              <Button
                variant="primary"
                disabled={disabled || uploadBusy}
                onClick={() => input.current?.click()}
              >
                {uploadBusy ? 'Uploading…' : 'Choose files'}
                <span aria-hidden="true">+</span>
              </Button>
              <input
                ref={input}
                type="file"
                multiple
                className="visually-hidden"
                aria-label="Choose files to back up"
                onChange={(event) => uploadFiles(event.target.files)}
              />
            </div>
            <p className="upload-hint">
              <Icon name="check" width="15" height="15" />
              Same name? A new version. Always.
            </p>
            <div className="upload-list" aria-live="polite">
              {uploads.map((item) => (
                <div
                  className={`upload-item ${item.status === 'error' ? 'upload-error' : ''}`}
                  key={item.id}
                >
                  <div className="upload-item-title">
                    <strong title={item.name}>{item.name}</strong>
                    <span>
                      {item.status === 'saved'
                        ? 'Saved ✓'
                        : item.status === 'error'
                          ? 'Failed'
                          : item.status === 'queued'
                            ? 'Queued'
                            : item.percent === 100
                              ? 'Saving…'
                              : `${item.percent}%`}
                    </span>
                  </div>
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-label={`Upload ${item.name}`}
                    aria-valuenow={item.percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <span style={{ width: `${item.percent}%` }} />
                  </div>
                  {item.message && <p role="alert">{item.message}</p>}
                </div>
              ))}
            </div>
            {uploads.length === 0 && (
              <div className="upload-ready">
                <i className="status-square on" />
                <span>
                  Ready when you are.
                  <br />
                  <span className="muted">Your next backup starts here.</span>
                </span>
              </div>
            )}
            <div className="upload-footer">
              <Icon name="box" width="15" height="15" />
              <span>
                {data?.mode === 'demo'
                  ? 'Saved to your local demo workspace'
                  : 'Sent securely to your S3 bucket'}
              </span>
            </div>
          </article>
          <article className="card files-card">
            <div className="card-heading">
              <div className="title-with-count">
                <h2>Your files</h2>
                <span className="count-tag">{data?.files.length || 0}</span>
              </div>
              <button
                className="text-button refresh-button"
                disabled={loading || busy}
                onClick={() => {
                  setLoading(true)
                  refresh().catch(() => {})
                }}
              >
                <Icon name="refresh" width="15" height="15" />
                Refresh
              </button>
            </div>
            <div className="table-wrap">
              <table className="files-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th className="numeric">Size</th>
                    <th>Last saved</th>
                    <th className="numeric">Versions</th>
                    <th className="actions-heading">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && !data
                    ? Array.from({ length: 6 }, (_, i) => (
                        <tr className="skeleton-row" key={i}>
                          <td colSpan="5">
                            <span />
                          </td>
                        </tr>
                      ))
                    : data?.files.map((file) => (
                        <tr
                          key={file.key}
                          className={selected === file.key ? 'selected' : ''}
                        >
                          <td>
                            <button
                              className="file-select"
                              aria-pressed={selected === file.key}
                              title={`Show version history for ${file.key}`}
                              onClick={() => setSelected(file.key)}
                            >
                              <Icon width="17" height="20" />
                              <span>{file.key}</span>
                              {selected === file.key && (
                                <span className="visually-hidden">
                                  (selected)
                                </span>
                              )}
                            </button>
                          </td>
                          <td className="numeric nowrap">{size(file.size)}</td>
                          <td className="nowrap">{date(file.lastModified)}</td>
                          <td className="numeric">{file.versionCount}</td>
                          <td>
                            <div className="row-actions">
                              <Button
                                disabled={busy}
                                onClick={() => download(file.key)}
                              >
                                Download
                              </Button>
                              <Button
                                variant="destructive"
                                disabled={disabled || uploadBusy}
                                onClick={() =>
                                  ask({ type: 'delete', key: file.key })
                                }
                              >
                                Delete
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
            {!loading && !data?.files.length && (
              <Empty
                title={
                  error
                    ? 'Your files couldn’t load'
                    : 'A clean slate. A safe start.'
                }
              >
                {error
                  ? 'Check the connection and try again.'
                  : 'Drop your first file into Upload to create a backup.'}
              </Empty>
            )}
            <div className="table-footer">
              <span>Select a file to explore its version history below.</span>
              <span>{data?.files.length || 0} files</span>
            </div>
          </article>
        </section>
        <section className="recovery-grid" aria-label="Recover files">
          <article
            className="card versions-card"
            id="versions"
            aria-busy={versionsLoading}
          >
            <div className="card-heading">
              <h2>
                Version history
                <span className="history-filename">
                  {selected ? `: ${selected}` : ''}
                </span>
              </h2>
              <Icon name="clock" />
            </div>
            {selected ? (
              <>
                <div className="table-wrap version-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Version</th>
                        <th>Saved</th>
                        <th className="numeric">Size</th>
                        <th className="actions-heading">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {versionsLoading ? (
                        <tr>
                          <td colSpan="4" className="table-status">
                            Loading version history…
                          </td>
                        </tr>
                      ) : versionsError ? (
                        <tr>
                          <td colSpan="4" className="table-status">
                            <span role="alert">{versionsError}</span>{' '}
                            <Button onClick={() => loadVersions(selected)}>
                              Try again
                            </Button>
                          </td>
                        </tr>
                      ) : (
                        versions.map((version, index) => (
                          <tr
                            key={version.id}
                            className={version.isLatest ? 'selected' : ''}
                          >
                            <td title={version.id}>
                              v{versions.length - index}
                            </td>
                            <td className="nowrap">
                              {date(version.lastModified, true)}
                              {version.isLatest && (
                                <span className="current-label">
                                  {' '}
                                  (current)
                                </span>
                              )}
                            </td>
                            <td className="numeric nowrap">
                              {size(version.size)}
                            </td>
                            <td>
                              <div className="row-actions">
                                {version.isLatest ? (
                                  <span className="in-use">
                                    <Icon name="check" width="13" height="13" />
                                    In use
                                  </span>
                                ) : (
                                  <>
                                    <Button
                                      disabled={busy}
                                      onClick={() =>
                                        download(selected, version.id)
                                      }
                                    >
                                      Download
                                    </Button>
                                    <Button
                                      variant="primary"
                                      disabled={disabled || uploadBusy}
                                      onClick={() =>
                                        ask({
                                          type: 'version',
                                          key: selected,
                                          versionId: version.id,
                                          label: `v${versions.length - index}`,
                                        })
                                      }
                                    >
                                      Restore
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="card-footnote">
                  <Icon name="clock" width="14" height="14" />
                  Restoring creates a new version. Your history stays intact.
                </p>
              </>
            ) : (
              <Empty title="Every version has a way back" icon="clock">
                Select a file above to see its saved versions.
              </Empty>
            )}
          </article>
          <article className="card deleted-card" id="deleted">
            <div className="card-heading">
              <div className="title-with-count">
                <h2>Deleted files</h2>
                <span className="count-tag orange">
                  {data?.deleted.length || 0}
                </span>
              </div>
              <Icon name="trash" />
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Deleted</th>
                    <th className="actions-heading">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.deleted.map((file) => (
                    <tr key={file.key}>
                      <td className="deleted-name">{file.key}</td>
                      <td className="nowrap">{date(file.deletedAt)}</td>
                      <td>
                        <div className="row-actions">
                          <Button
                            variant="primary"
                            disabled={disabled || uploadBusy}
                            onClick={() =>
                              act(
                                () =>
                                  api('restore', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      key: file.key,
                                      markerId: file.markerId,
                                    }),
                                  }),
                                `Restored ${file.key}. It’s back in your files.`,
                              )
                            }
                          >
                            Restore
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!data?.deleted.length && (
              <Empty title="Nothing left behind" icon="trash">
                Deleted files will appear here, ready to recover.
              </Empty>
            )}
            <div className="deleted-footer">
              <p>
                {data?.mode === 'demo'
                  ? 'Deleted files stay restorable until you empty trash.'
                  : 'Recovery lasts until your bucket’s lifecycle expires versions.'}
              </p>
              <button
                className="text-button empty-trash"
                disabled={disabled || !data?.deleted.length || uploadBusy}
                onClick={() => ask({ type: 'empty' })}
              >
                Empty trash <span aria-hidden="true">↗</span>
              </button>
            </div>
          </article>
        </section>
        <footer className="page-footer">
          <span>
            <i className="status-square on" />
            {data?.mode === 'demo'
              ? 'Local demo · no AWS connection'
              : data
                ? 'Connected to Amazon S3'
                : 'Waiting for connection'}
          </span>
          <span>Your backup. Your bucket. Your control.</span>
        </footer>
      </main>
      <dialog
        ref={dialog}
        className="confirm-dialog"
        onCancel={(event) => {
          if (busy) event.preventDefault()
          else setConfirm(null)
        }}
        onClose={() => {
          if (!busy) setConfirm(null)
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (busy || !confirm) return
            if (confirm.type === 'delete')
              act(
                () =>
                  api(`files?key=${encodeURIComponent(confirm.key)}`, {
                    method: 'DELETE',
                  }),
                `Deleted ${confirm.key}. You can restore it from Deleted files.`,
              )
            else if (confirm.type === 'version')
              act(
                () =>
                  api('restore', {
                    method: 'POST',
                    body: JSON.stringify({
                      key: confirm.key,
                      versionId: confirm.versionId,
                    }),
                  }),
                `Restored ${confirm.label} of ${confirm.key} as a new current version.`,
              )
            else
              act(
                () =>
                  api('trash', {
                    method: 'DELETE',
                    body: JSON.stringify({ confirmation }),
                  }),
                'Trash emptied. Retained versions of deleted files were permanently removed.',
              )
          }}
        >
          <div className="dialog-eyebrow">
            {confirm?.type === 'empty'
              ? 'Permanent deletion'
              : confirm?.type === 'delete'
                ? 'Move to deleted files'
                : 'Bring a version back'}
          </div>
          <h2>
            {confirm?.type === 'empty'
              ? 'Empty trash?'
              : confirm?.type === 'delete'
                ? 'Delete this file?'
                : `Restore ${confirm?.label || 'this version'}?`}
          </h2>
          {confirm?.key && <p className="dialog-filename">{confirm.key}</p>}
          <p>
            {confirm?.type === 'empty'
              ? 'This permanently removes every retained version of the files in trash. This action cannot be undone.'
              : confirm?.type === 'delete'
                ? 'Your file will move to Deleted files. Its versions stay saved and can be restored.'
                : 'This version becomes a new current version. All other versions remain in your history.'}
          </p>
          {confirm?.type === 'empty' && (
            <label className="confirmation-label">
              Type <strong>Delete all retained versions</strong> to confirm
              <input
                autoComplete="off"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
          )}
          <div className="dialog-actions">
            <Button
              type="button"
              disabled={busy}
              onClick={() => setConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={confirm?.type === 'version' ? 'primary' : 'destructive'}
              disabled={
                busy ||
                (confirm?.type === 'empty' &&
                  confirmation !== 'Delete all retained versions')
              }
            >
              {busy
                ? 'Working…'
                : confirm?.type === 'empty'
                  ? 'Empty trash'
                  : confirm?.type === 'delete'
                    ? 'Delete'
                    : 'Restore'}
            </Button>
          </div>
          {notice?.type === 'error' && (
            <p className="dialog-error" role="alert">
              {notice.text}
            </p>
          )}
        </form>
      </dialog>
    </div>
  )
}
