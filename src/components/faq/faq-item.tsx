import { ChevronDownIcon } from "@/components/icons";

export function FaqItem({ q, a }: { q: string; a: React.ReactNode }) {
  return (
    <details className="card-t group overflow-hidden p-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-4 text-[14.5px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
        {q}
        <ChevronDownIcon
          size={16}
          className="shrink-0 text-ink-muted transition-transform duration-200 group-open:rotate-180"
        />
      </summary>
      <div className="px-4 pb-4 text-[14px] leading-relaxed text-ink-soft">{a}</div>
    </details>
  );
}
