import { useState, type KeyboardEvent } from 'react';
import { listTags, setCaseTags, type TagCount } from './api';

// The tags on a case, with ✕ to remove one and a box to add more.
// Tags are tidied by the server (lower case, spaces become "-").

const MAX_TAGS = 10;

export default function CaseTags({
  token,
  caseId,
  tags,
  disabled,
  onSaved,
}: {
  token: string;
  caseId: number;
  tags: string[];
  disabled?: boolean;
  onSaved: (tags: string[]) => void;
}) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Tags already used on other cases, suggested while typing.
  const [known, setKnown] = useState<TagCount[] | null>(null);

  function loadSuggestions() {
    if (known !== null) return;
    listTags(token)
      .then(setKnown)
      .catch(() => setKnown([]));
  }

  async function save(next: string[]) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await setCaseTags(token, caseId, next);
      onSaved(result.tags);
      setText('');
      setKnown(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the tags');
    } finally {
      setSaving(false);
    }
  }

  function add() {
    const tag = text.trim();
    if (!tag) return;
    if (tags.length >= MAX_TAGS) {
      setError(`A case can have up to ${MAX_TAGS} tags.`);
      return;
    }
    void save([...tags, tag]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add();
    }
  }

  const suggestions = (known ?? []).filter((k) => !tags.includes(k.tag));
  const listId = `case-tags-${caseId}`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.length === 0 && (
          <span className="text-xs text-slate-400 dark:text-slate-500">No tags yet.</span>
        )}
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-full border border-indigo-300/60 bg-indigo-500/10 py-0.5 pr-1 pl-2.5 text-xs font-medium text-indigo-700 dark:text-indigo-200"
          >
            #{tag}
            <button
              type="button"
              disabled={disabled || saving}
              onClick={() => void save(tags.filter((t) => t !== tag))}
              aria-label={`Remove tag ${tag}`}
              className="rounded-full px-1 text-indigo-500 transition hover:bg-indigo-500/20 hover:text-indigo-800 disabled:opacity-50 dark:hover:text-white"
            >
              ✕
            </button>
          </span>
        ))}
        {tags.length < MAX_TAGS && (
          <span className="inline-flex items-center gap-1">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              onFocus={loadSuggestions}
              disabled={disabled || saving}
              maxLength={24}
              list={listId}
              placeholder="Add a tag"
              aria-label="Add a tag"
              className="w-28 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-800 outline-none transition focus:w-36 focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 disabled:opacity-60 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100"
            />
            {text.trim() && (
              <button
                type="button"
                onClick={add}
                disabled={disabled || saving}
                className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {saving ? '...' : 'Add'}
              </button>
            )}
            <datalist id={listId}>
              {suggestions.map((k) => (
                <option key={k.tag} value={k.tag} />
              ))}
            </datalist>
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
