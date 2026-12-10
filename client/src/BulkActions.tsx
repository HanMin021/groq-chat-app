import { useEffect, useState } from 'react';
import {
  bulkUpdateCases,
  listAgentUsers,
  type AgentUser,
  type BulkChanges,
  type CaseStatus,
} from './api';
import { STATUS_LABEL } from './caseStyles';

// The bar under the case list while cases are picked: change the status,
// the agent and/or add a tag on all of them at once.

const STATUSES: CaseStatus[] = ['open', 'in_progress', 'resolved', 'closed'];

const selectClass =
  'min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 disabled:opacity-60 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-200';

export default function BulkActions({
  token,
  ids,
  onDone,
  onCancel,
}: {
  token: string;
  ids: number[];
  // Called after a change, with a message for the agent.
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [agents, setAgents] = useState<AgentUser[]>([]);
  // '' = leave as it is
  const [status, setStatus] = useState('');
  // '' = leave as it is, 'none' = unassign, otherwise an agent id
  const [assignee, setAssignee] = useState('');
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    listAgentUsers(token)
      .then((a) => {
        if (!cancelled) setAgents(a);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  const changes: BulkChanges = {};
  if (status) changes.status = status as CaseStatus;
  if (assignee) changes.assignedTo = assignee === 'none' ? null : Number(assignee);
  if (tag.trim()) changes.addTag = tag.trim();
  const nothingChosen = Object.keys(changes).length === 0;

  // In words, for the "Are you sure?" line.
  const what = [
    changes.status && `status → ${STATUS_LABEL[changes.status]}`,
    changes.assignedTo !== undefined &&
      (changes.assignedTo === null
        ? 'unassign'
        : `assign → ${agents.find((a) => a.id === changes.assignedTo)?.email ?? 'agent'}`),
    changes.addTag && `add tag #${changes.addTag}`,
  ]
    .filter(Boolean)
    .join(', ');

  async function apply() {
    if (busy || nothingChosen) return;
    setBusy(true);
    setError('');
    try {
      const result = await bulkUpdateCases(token, ids, changes);
      const parts = [
        `Changed ${result.updated.length} ${result.updated.length === 1 ? 'case' : 'cases'}.`,
      ];
      if (result.skipped.length > 0) {
        parts.push(
          `Skipped ${result.skipped
            .map((s) => `#${s.id} (${s.reason})`)
            .join('; ')}.`
        );
      }
      onDone(parts.join(' '));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the cases');
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-t border-cyan-400/40 bg-cyan-50/90 px-3 py-3 backdrop-blur dark:border-cyan-400/20 dark:bg-slate-900/90">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          {ids.length === 0
            ? 'Tap cases to pick them'
            : `${ids.length} ${ids.length === 1 ? 'case' : 'cases'} picked`}
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
        >
          Cancel
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setConfirming(false);
          }}
          disabled={busy}
          aria-label="New status for the picked cases"
          className={selectClass}
        >
          <option value="">Status…</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select
          value={assignee}
          onChange={(e) => {
            setAssignee(e.target.value);
            setConfirming(false);
          }}
          disabled={busy}
          aria-label="Assign the picked cases to"
          className={selectClass}
        >
          <option value="">Assign…</option>
          <option value="none">Unassigned</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.email}
            </option>
          ))}
        </select>
        <input
          value={tag}
          onChange={(e) => {
            setTag(e.target.value);
            setConfirming(false);
          }}
          disabled={busy}
          maxLength={24}
          placeholder="Add tag…"
          aria-label="Tag to add to the picked cases"
          className={selectClass}
        />
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100">
          <span className="min-w-0">
            {what} on {ids.length} {ids.length === 1 ? 'case' : 'cases'}?
            {changes.status ? ' Customers are emailed about the new status.' : ''}
          </span>
          <span className="flex shrink-0 gap-1">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={busy}
              className="rounded-md px-2 py-1 font-medium hover:bg-amber-100 dark:hover:bg-amber-500/20"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => void apply()}
              disabled={busy}
              className="rounded-md bg-amber-500 px-2.5 py-1 font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
            >
              {busy ? 'Changing...' : 'Yes, change'}
            </button>
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={ids.length === 0 || nothingChosen}
          className="w-full rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Apply to {ids.length} {ids.length === 1 ? 'case' : 'cases'}
        </button>
      )}
    </div>
  );
}
