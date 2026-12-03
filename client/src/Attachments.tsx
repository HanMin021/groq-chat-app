import { useEffect, useState } from 'react';
import { downloadAttachment, type Attachment } from './api';
import { fileIcon, formatSize } from './files';

// Files attached to a case message: pictures as small previews, other
// files as a chip that downloads the file.

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function ImagePreview({ token, file, mine }: { token: string; file: Attachment; mine: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    downloadAttachment(token, file.id)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, file.id]);

  if (failed) return <FileChip token={token} file={file} mine={mine} />;
  return (
    <a
      href={url ?? undefined}
      target="_blank"
      rel="noreferrer"
      title={`${file.file_name} (${formatSize(file.size_bytes)}). Click to open.`}
      className="block overflow-hidden rounded-xl border border-black/10 bg-slate-100 dark:border-white/10 dark:bg-slate-800"
    >
      {url ? (
        <img src={url} alt={file.file_name} className="max-h-48 max-w-full object-contain" />
      ) : (
        <span className="block h-24 w-32 animate-pulse" aria-label={`Loading ${file.file_name}`} />
      )}
    </a>
  );
}

function FileChip({ token, file, mine }: { token: string; file: Attachment; mine: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      saveBlob(await downloadAttachment(token, file.id), file.file_name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the file');
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        onClick={save}
        title={`Download ${file.file_name}`}
        className={`inline-flex max-w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition ${
          mine
            ? 'border-white/30 bg-white/15 text-white hover:bg-white/25'
            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10'
        }`}
      >
        <span aria-hidden="true">{busy ? '⏳' : fileIcon(file.content_type)}</span>
        <span className="min-w-0 truncate font-medium">{file.file_name}</span>
        <span className={mine ? 'text-white/70' : 'text-slate-400'}>{formatSize(file.size_bytes)}</span>
        <span aria-hidden="true">⬇</span>
      </button>
      {error && <span className="mt-1 text-xs text-red-500">{error}</span>}
    </span>
  );
}

export default function MessageAttachments({
  token,
  files,
  mine,
}: {
  token: string;
  files: Attachment[];
  mine: boolean;
}) {
  if (files.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {files.map((f) =>
        f.content_type.startsWith('image/') ? (
          <ImagePreview key={f.id} token={token} file={f} mine={mine} />
        ) : (
          <FileChip key={f.id} token={token} file={f} mine={mine} />
        )
      )}
    </div>
  );
}
