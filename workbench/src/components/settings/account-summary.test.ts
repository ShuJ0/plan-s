// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { accountLine, type AccountSummary } from "./account-summary";

beforeEach(() => setLocale("en"));
afterEach(() => vi.unstubAllGlobals());

const line = (summary: Partial<AccountSummary>) =>
  accountLine({ signedIn: null, email: null, plan: null, paid: false, ...summary }, { browser: false, place: "croissant.home.arpa", openSource: false });

it("never says Signed in for an account this page could not read", () => {
  expect(line({})).toBe("Workbench account");
  expect(line({ signedIn: true, email: "ada@example.com" })).toBe("ada@example.com");
  expect(line({ signedIn: false })).toBe("Not signed in");
});
