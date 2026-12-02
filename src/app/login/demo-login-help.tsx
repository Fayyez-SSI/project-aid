"use client";

export interface JudgeLoginAccount {
  name: string;
  email: string;
  role: string;
}

/** Quick-reference table so judges can copy test account credentials. */
export function DemoLoginHelp({
  accounts,
  password,
  onSelect,
}: {
  accounts: JudgeLoginAccount[];
  password?: string;
  onSelect?: (email: string, password: string) => void;
}) {
  if (accounts.length === 0) return null;
  return (
    <div className="border-t border-line pt-3">
      <p className="mb-2 text-[12px] font-medium text-fg">Test accounts for judges</p>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full min-w-[340px] border-collapse text-left text-[11px]">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-1.5 py-1.5 font-medium">Name</th>
              <th className="px-1.5 py-1.5 font-medium">Email</th>
              <th className="px-1.5 py-1.5 font-medium">Role</th>
              <th className="px-1.5 py-1.5 font-medium">Password</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((account) => {
              const selectable = Boolean(onSelect && password);
              return (
                <tr
                  key={account.email}
                  className={selectable ? "cursor-pointer border-b border-line/60 transition-colors hover:bg-surface-2" : "border-b border-line/60"}
                  onClick={selectable ? () => onSelect!(account.email, password!) : undefined}
                >
                  <td className="px-1.5 py-2 font-medium text-fg">{account.name}</td>
                  <td className="px-1.5 py-2 text-muted">{account.email}</td>
                  <td className="px-1.5 py-2 text-muted">{account.role}</td>
                  <td className="px-1.5 py-2 font-mono text-fg">{password ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onSelect && password ? <p className="mt-2 text-[11px] text-muted">Click a row to fill the sign-in form.</p> : null}
    </div>
  );
}