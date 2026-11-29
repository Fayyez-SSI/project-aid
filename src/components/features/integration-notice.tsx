import Link from "next/link";
import { Callout } from "@/components/ui";
import type { Readiness } from "@/lib/integrations/readiness";

/** A feature's readiness notice with its fix link. Renders nothing when there is nothing to say. */
export function IntegrationNotice({ readiness, className }: { readiness?: Readiness; className?: string }) {
  const notice = readiness?.notice;
  if (!notice) return null;
  return (
    <Callout
      tone={notice.tone}
      title={notice.title}
      className={className}
      action={
        notice.fix ? (
          <Link href={notice.fix.href} className="whitespace-nowrap text-[13px] font-medium text-accent hover:underline">
            {notice.fix.label}
          </Link>
        ) : undefined
      }
    >
      {notice.detail}
    </Callout>
  );
}
