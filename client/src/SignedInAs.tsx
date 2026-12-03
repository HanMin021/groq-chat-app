// Who is logged in, next to the Log out button in every screen's header:
// a round initial, the email and whether they are an agent or a customer.

export type Account = { email: string; role: 'customer' | 'agent' };

export default function SignedInAs({
  account,
  onLogout,
}: {
  account: Account;
  onLogout: () => void;
}) {
  const agent = account.role === 'agent';
  const initial = account.email.charAt(0).toUpperCase() || '?';
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {/* Hidden if the server could not say who is logged in. */}
      {account.email && (
        <div
          className="flex min-w-0 items-center gap-2 rounded-full border border-slate-200 bg-white/70 py-0.5 pr-2.5 pl-0.5 dark:border-white/10 dark:bg-white/5"
          title={`Logged in as ${account.email} (${agent ? 'agent' : 'customer'})`}
        >
          <span
            aria-hidden="true"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
              agent
                ? 'bg-gradient-to-br from-cyan-500 to-blue-600'
                : 'bg-gradient-to-br from-violet-500 to-fuchsia-500'
            }`}
          >
            {initial}
          </span>
          <span className="min-w-0 leading-tight">
            <span className="sr-only">Logged in as </span>
            <span className="block max-w-[7.5rem] truncate text-xs font-medium text-slate-700 sm:max-w-[14rem] dark:text-slate-200">
              {account.email}
            </span>
            <span
              className={`block text-[10px] font-semibold tracking-wider uppercase ${
                agent ? 'text-cyan-600 dark:text-cyan-300' : 'text-violet-600 dark:text-violet-300'
              }`}
            >
              {agent ? 'Agent' : 'Customer'}
            </span>
          </span>
        </div>
      )}
      <button
        type="button"
        onClick={onLogout}
        className="px-1.5 text-sm whitespace-nowrap text-slate-500 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
      >
        Log out
      </button>
    </div>
  );
}
