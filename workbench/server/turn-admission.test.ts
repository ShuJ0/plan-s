import { describe, expect, it } from "vitest";

import {
  approvalSettlingRefusal,
  capabilityTurnRefusal,
  cloudComputerChangingOutcome,
  hostedModelRefusal,
  managedPolicyTurnRefusal,
  missingProviderOutcome,
  pausedTurnRefusal,
  providerAccountChangingRefusal,
  providerTransitionOutcome,
  roomTurnRefusal,
  threadBusyRefusal,
  threadLimitRefusal,
  turnRefusalError,
} from "./turn-admission.ts";

describe("turn admission decisions", () => {
  it("refuses a paused bot with the person's pause code before the Starter plan's", () => {
    expect(pausedTurnRefusal({ held: true, heldWords: "Ada is paused by the person.", pausedWords: null }))
      .toEqual({ status: 409, code: "bot_held", message: "Ada is paused by the person." });
    expect(pausedTurnRefusal({ held: false, heldWords: null, pausedWords: "Open this bot to keep it awake." }))
      .toEqual({ status: 409, code: "bot_paused", message: "Open this bot to keep it awake." });
    expect(pausedTurnRefusal({ held: true, heldWords: "Person pause", pausedWords: "Starter pause" }))
      .toEqual({ status: 409, code: "bot_held", message: "Person pause" });
    expect(pausedTurnRefusal({ held: false, heldWords: null, pausedWords: null })).toBeNull();
  });

  it("refuses a bot whose approval level is still being confirmed", () => {
    expect(approvalSettlingRefusal(true))
      .toEqual({ status: 409, code: "settling", message: "this bot's approval level is still being confirmed — try again" });
    expect(approvalSettlingRefusal(false)).toBeNull();
  });

  it("refuses a turn while its provider is transitioning, but an incident turn keeps going without a computer", () => {
    expect(providerTransitionOutcome("Claude is changing providers", false))
      .toEqual({ refusal: { status: 409, message: "Claude is changing providers" } });
    expect(providerTransitionOutcome("Claude is changing providers", true))
      .toEqual({ refusal: null, computerSkipped: "Claude is changing providers" });
    expect(providerTransitionOutcome(null, false)).toEqual({ refusal: null, computerSkipped: undefined });
  });

  it("refuses a turn while its provider account is being updated", () => {
    expect(providerAccountChangingRefusal(true))
      .toEqual({ status: 409, code: "settling", message: "this provider account is being updated — try again shortly" });
    expect(providerAccountChangingRefusal(false)).toBeNull();
  });

  it("refuses a turn while the bot's cloud computer is changing, but an incident turn keeps going without it", () => {
    expect(cloudComputerChangingOutcome(true, false)).toEqual({ refusal: { status: 409, code: "settling", message: "this bot's cloud computer is being changed — wait for it to finish" } });
    expect(cloudComputerChangingOutcome(true, true)).toEqual({ refusal: null, computerSkipped: "this bot's cloud computer is being changed — wait for it to finish" });
    expect(cloudComputerChangingOutcome(false, true)).toEqual({ refusal: null, computerSkipped: undefined });
  });

  it("refuses a thread that is already working, and a bot working in a channel", () => {
    expect(threadBusyRefusal(true)).toEqual({ status: 409, code: "thread_busy", message: "this thread is already working — interrupt it first" });
    expect(threadBusyRefusal(false)).toBeNull();
    expect(roomTurnRefusal(true)).toEqual({ status: 409, code: "thread_busy", message: "the bot is already working in a channel — wait for it to finish" });
    expect(roomTurnRefusal(false)).toBeNull();
  });

  it("refuses a bot at its thread limit with the limit's own words", () => {
    expect(threadLimitRefusal(true, "Ada is already running 4 of 4 threads."))
      .toEqual({ status: 409, code: "thread_limit", message: "Ada is already running 4 of 4 threads." });
    expect(threadLimitRefusal(false, "unused")).toBeNull();
  });

  it("refuses a hosted plan's model and a managed policy's model with their own words", () => {
    expect(hostedModelRefusal("this hosted plan does not include that model")).toEqual({ status: 409, message: "this hosted plan does not include that model" });
    expect(hostedModelRefusal(null)).toBeNull();
    expect(managedPolicyTurnRefusal("your organisation does not allow that model")).toEqual({ status: 409, code: "managed_policy", message: "your organisation does not allow that model" });
    expect(managedPolicyTurnRefusal(undefined)).toBeNull();
  });

  it("refuses a model whose provider is gone, and retries a removed computer's move on the way out", () => {
    expect(missingProviderOutcome({ missing: true, instanceId: "claude", removedComputerInstance: false })).toEqual({
      retryMove: false,
      refusal: { status: 409, message: 'provider instance "claude" is unavailable — pick another model in settings' },
    });
    expect(missingProviderOutcome({ missing: true, instanceId: "removed", removedComputerInstance: true })).toEqual({
      retryMove: true,
      refusal: { status: 409, message: 'provider instance "removed" is unavailable — pick another model in settings' },
    });
    expect(missingProviderOutcome({ missing: false, instanceId: "claude", removedComputerInstance: true })).toEqual({ retryMove: false, refusal: null });
  });

  it("refuses an outside conversation on an AI that cannot be confined, naming the bot API in its own words", () => {
    const facts = { guestConfined: true, botApi: false, guestTurns: "separate", linkLimited: false, guestWords: () => "this AI cannot be confined", botApiWords: () => "the bot API needs a confined AI", linkWords: "this AI cannot run work from My Cloud" };
    expect(capabilityTurnRefusal(facts)).toEqual({ status: 409, code: "guest_engine", message: "this AI cannot be confined" });
    expect(capabilityTurnRefusal({ ...facts, botApi: true })).toEqual({ status: 409, code: "guest_engine", message: "the bot API needs a confined AI" });
    expect(capabilityTurnRefusal({ ...facts, guestTurns: "confined" })).toBeNull();
    expect(capabilityTurnRefusal({ ...facts, guestConfined: false, linkLimited: true }))
      .toEqual({ status: 409, code: "link_engine", message: "this AI cannot run work from My Cloud" });
    expect(capabilityTurnRefusal({ ...facts, guestConfined: false, linkLimited: true, guestTurns: "confined" })).toBeNull();
  });

  it("throws the same error shape the turn start used to build by hand", () => {
    const error = turnRefusalError({ status: 409, code: "settling", message: "wait" });
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: "wait", status: 409, code: "settling" });
    expect(turnRefusalError({ status: 404, message: "no such bot" })).toMatchObject({ message: "no such bot", status: 404 });
    expect(Object.keys(turnRefusalError({ status: 404, message: "x" }))).not.toContain("code");
  });
});
