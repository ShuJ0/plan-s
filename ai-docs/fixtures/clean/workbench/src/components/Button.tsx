import { type ReactNode } from "react";

/** The person's primary action: one per view, at most. */
export function Button({ children }: { children: ReactNode }) {
  return <button className="rounded-lg bg-panel px-4 text-ink">{children}</button>;
}
