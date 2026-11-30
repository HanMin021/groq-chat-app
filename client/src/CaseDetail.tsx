import { useEffect, useState, type FormEvent } from 'react';
import {
  addCaseNote,
  getAgentCase,
  listAgentUsers,
  listCaseNotes,
  updateAgentCase,
  type AgentCaseDetail,
  type AgentUser,
  type CaseNote,
  type CaseStatus,
} from './api';
import CaseConversation from './CaseConversation';
import CaseSummary from './CaseSummary';
import Stars from './Stars';
import { CATEGORIES, CATEGORY_LABELS, type CaseCategory } from './categories';

type Props = { token: string; caseId: number; onChanged: () => void };

const fieldClass =
  'rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200';

export default function CaseDetail({ token, caseId, onChanged }: Props) {
  const [detail, setDetail] = useState<AgentCaseDetail | null>(null);
  const [notes, setNotes] = useState<CaseNote[]>([]);
  const [agents, setAgents] = useState<AgentUser[]>([]);
  const [error, setError] = useState('');
  const [noteText, setNoteText] = useState('');
  const [addingNote, setAddingNote] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getAgentCase(token, caseId),
      listCaseNotes(token, caseId),
      listAgentUsers(token),
    ])
      .then(([d, n, a]) => {
        if (cancelled) return;
        setDetail(d);
        setNotes(n);
        setAgents(a);
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Could not load case');
      });
    return () => {
      cancelled = true;
    };
  }, [token, caseId]);

  async function change(changes: {
    status?: CaseStatus;
    assignedTo?: number | null;
    category?: CaseCategory;
  }) {
    setError('');
    try {
      setDetail(await updateAgentCase(token, caseId, changes));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update case');
    }
  }

  async function handleAddNote(e: FormEvent) {
    e.preventDefault();
    const text = noteText.trim();
    if (!text || addingNote) return;
    setAddingNote(true);
    setError('');
    try {
      setNotes(await addCaseNote(token, caseId, text));
      setNoteText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save note');
    } finally {
      setAddingNote(false);
    }
  }

  if (error && !detail) {
    return (
      <p className="m-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
        {error}
      </p>
    );
  }
  if (!detail) {
    return <p className="p-6 text-sm text-slate-400">Loading case...</p>;
  }

  const c = detail.case;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          #{c.id} {c.title}
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {c.customer_email} · {c.severity} ·{' '}
          {new Date(c.created_at).toLocaleString()}
        </p>
      </div>

      {c.rating !== null && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/30">
          <span className="font-medium text-slate-800 dark:text-slate-100">
            Customer rating:
          </span>{' '}
          <Stars value={c.rating} />
          {c.rating_comment && (
            <p className="mt-1 whitespace-pre-wrap text-slate-600 dark:text-slate-300">
              “{c.rating_comment}”
            </p>
          )}
        </div>
      )}

      <CaseSummary key={c.id} token={token} caseId={c.id} />

      <div className="flex flex-wrap gap-4">
        <label className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <span className="block">Status</span>
          <select
            value={c.status}
            onChange={(e) => change({ status: e.target.value as CaseStatus })}
            className={fieldClass}
          >
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <label className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <span className="block">Category</span>
          <select
            value={c.category}
            onChange={(e) => change({ category: e.target.value as CaseCategory })}
            className={fieldClass}
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <span className="block">Assigned to</span>
          <select
            value={c.assigned_to ?? ''}
            onChange={(e) =>
              change({
                assignedTo: e.target.value === '' ? null : Number(e.target.value),
              })
            }
            className={fieldClass}
          >
            <option value="">Unassigned</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </select>
        </label>
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Description
        </h3>
        <p className="whitespace-pre-wrap rounded-xl bg-white p-4 text-sm text-slate-800 dark:bg-slate-800 dark:text-slate-200">
          {c.description}
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Chat transcript
        </h3>
        {detail.messages.length === 0 ? (
          <p className="text-sm text-slate-400">
            No chat transcript is linked to this case.
          </p>
        ) : (
          <div className="max-h-80 space-y-2 overflow-y-auto rounded-xl bg-white p-4 dark:bg-slate-800">
            {detail.messages.map((m, i) => (
              <div key={i} className="text-sm">
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  {m.role === 'user' ? 'Customer' : 'Assistant'}:
                </span>{' '}
                <span className="whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                  {m.content}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

            <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Customer conversation{' '}
          <span className="font-normal text-slate-400">
            (the customer can see these)
          </span>
        </h3>
        <CaseConversation
          key={c.id}
          token={token}
          caseId={c.id}
          viewer="agent"
          closed={c.status === 'closed'}
        />
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Internal notes{' '}
          <span className="font-normal text-slate-400">
            (customers cannot see these)
          </span>
        </h3>
        {notes.length === 0 && (
          <p className="text-sm text-slate-400">No notes yet.</p>
        )}
        <div className="space-y-2">
          {notes.map((n) => (
            <div
              key={n.id}
              className="rounded-xl bg-amber-50 p-3 text-sm dark:bg-slate-800"
            >
              <p className="whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                {n.note}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {n.author_email} · {new Date(n.created_at).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
        <form onSubmit={handleAddNote} className="space-y-2">
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            rows={3}
            maxLength={5000}
            placeholder="Add an internal note..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:placeholder:text-slate-400"
          />
          <button
            type="submit"
            disabled={addingNote || !noteText.trim()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {addingNote ? 'Saving...' : 'Add note'}
          </button>
        </form>
      </section>
    </div>
  );
}