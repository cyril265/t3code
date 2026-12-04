import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

// The proxy stamps an account each time an upstream response for it carries quota headers.
export const lastServedAt = (account: {
  readonly quota?: { readonly observed_at?: string | undefined } | undefined;
}) => {
  const at = Option.getOrUndefined(DateTime.make(account.quota?.observed_at ?? ""));
  return at ? { lastServedAt: DateTime.formatIso(at) } : {};
};
