import type { ReactNode } from "react";
import { Card, CardBody } from "@/components/ui";

/** The centred card shared by sign-in, sign-up and password recovery. */
export function AuthShell({ subtitle, children, footer }: { subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <div className="w-full max-w-[480px]">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-[15px] font-semibold text-accent-fg">PA</div>
          <h1 className="text-xl font-semibold text-fg">Project Aid</h1>
          <p className="mt-1 text-[13px] text-muted">{subtitle ?? "One place to see every project you direct."}</p>
        </div>
        <Card>
          <CardBody className="space-y-4">{children}</CardBody>
        </Card>
        {footer ? <div className="mt-4 text-center text-[13px] text-muted">{footer}</div> : null}
        <p className="mt-4 text-center text-[12px] text-subtle">Every action is recorded in the audit log.</p>
      </div>
    </main>
  );
}
