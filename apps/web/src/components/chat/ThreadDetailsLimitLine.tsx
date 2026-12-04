import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Children, createContext, use, type ComponentProps, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { UsageRow, UsageTone } from "./ThreadDetailsUsage";
import { shortLimitLabels } from "./usageLimitLabels.logic";

export const toneText = (tone: UsageTone, fallback: string) =>
  tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : fallback;

const ShortLabels = createContext<ReadonlyMap<string, string>>(new Map());

const HOVER_TARGET =
  "cursor-default rounded-lg outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]";

/** Items spread across the line with middots centred between them. */
export function LimitLine({
  windows = [],
  children,
}: {
  readonly windows?: readonly { readonly label: string }[];
  readonly children: ReactNode;
}) {
  const labels = shortLimitLabels(windows.map((window) => window.label));
  const shortLabels = new Map(
    windows.map((window, index) => [window.label, labels[index] ?? window.label]),
  );
  return (
    <ShortLabels value={shortLabels}>
      <div className="col-span-3 flex min-w-0 items-center justify-between px-1.5">
        {Children.map(children, (child, index) => (
          <>
            {index > 0 ? (
              <span aria-hidden className="text-muted-foreground/60">
                ·
              </span>
            ) : null}
            {child}
          </>
        ))}
      </div>
    </ShortLabels>
  );
}

export function CompactUsageRow({
  label,
  tone,
  value,
  ariaValue = value,
  tooltip,
}: ComponentProps<typeof UsageRow>) {
  const gt = useGT();
  const shortLabel = use(ShortLabels).get(label) ?? label;
  return (
    <LimitItem
      label={shortLabel}
      tone={tone}
      value={value}
      ariaLabel={gt`${{ label }}: ${{ value: ariaValue }}`}
      tooltip={tooltip}
    />
  );
}

export function LimitItem({
  label,
  tone,
  value,
  ariaLabel,
  tooltip,
}: {
  readonly label: string;
  readonly tone: UsageTone;
  readonly value: string | null;
  readonly ariaLabel: string;
  readonly tooltip: ReactNode;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            aria-label={ariaLabel}
            className={cn(
              "flex h-6 min-w-0 items-center gap-1 px-1",
              HOVER_TARGET,
              "cursor-pointer",
            )}
          />
        }
      >
        <span className="truncate text-muted-foreground">{label}</span>
        {value !== null ? (
          <span className={cn("font-medium tabular-nums", toneText(tone, "text-foreground/80"))}>
            {value}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="top">
        <div className="flex flex-col gap-0.5">
          {tooltip}
          <span className="text-muted-foreground">{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
