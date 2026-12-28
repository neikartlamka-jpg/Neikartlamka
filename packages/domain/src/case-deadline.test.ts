import { describe, expect, it } from "vitest";
import { caseDeadline, caseSpan, caseStatusLabel } from "./case-deadline";

describe("dispute and ticket deadlines", () => {
  it("rounds spans the way people say them", () => {
    expect(caseSpan(0)).toEqual({ unit: "minutes", count: 1 });
    expect(caseSpan(45)).toEqual({ unit: "minutes", count: 45 });
    expect(caseSpan(-45)).toEqual({ unit: "minutes", count: 45 });
    expect(caseSpan(60)).toEqual({ unit: "hours", count: 1 });
    expect(caseSpan(47 * 60 + 59)).toEqual({ unit: "hours", count: 47 });
    expect(caseSpan(48 * 60)).toEqual({ unit: "days", count: 2 });
    expect(caseSpan(-5 * 24 * 60)).toEqual({ unit: "days", count: 5 });
  });

  it("picks the shop's reply, NEIKart's decision or NEIKart's answer", () => {
    expect(caseDeadline({ kind: "dispute", clock: "ack", minutesLeft: 600 })).toEqual({
      key: "replyDueIn",
      minutes: 600,
      late: false,
      soon: false,
    });
    expect(caseDeadline({ kind: "dispute", clock: "ack", minutesLeft: -5 })?.key).toBe("replyOverdue");
    expect(caseDeadline({ kind: "dispute", clock: "resolve", minutesLeft: 100 })?.key).toBe("decisionDueIn");
    expect(caseDeadline({ kind: "dispute", clock: "resolve", minutesLeft: -1 })?.key).toBe("decisionOverdue");
    expect(caseDeadline({ kind: "help", clock: "ack", minutesLeft: 10 })?.key).toBe("answerDueIn");
    expect(caseDeadline({ kind: "grievance", clock: "resolve", minutesLeft: -10 })?.key).toBe("answerOverdue");
  });

  it("marks under six hours as soon and below zero as late", () => {
    expect(caseDeadline({ kind: "dispute", clock: "ack", minutesLeft: 359 })).toMatchObject({ soon: true, late: false });
    expect(caseDeadline({ kind: "dispute", clock: "ack", minutesLeft: 360 })).toMatchObject({ soon: false, late: false });
    expect(caseDeadline({ kind: "dispute", clock: "ack", minutesLeft: -1 })).toMatchObject({ soon: false, late: true });
  });

  it("has no deadline once decided or closed", () => {
    expect(caseDeadline({ kind: "dispute", clock: null, minutesLeft: null })).toBeNull();
    expect(caseDeadline({ kind: "dispute", clock: "ack", minutesLeft: null })).toBeNull();
  });

  it("labels a decided dispute and an answered question differently", () => {
    expect(caseStatusLabel("dispute", "resolved")).toEqual({ key: "resolved", tone: "success" });
    expect(caseStatusLabel("help", "resolved")).toEqual({ key: "resolvedTicket", tone: "success" });
    expect(caseStatusLabel("dispute", "open")).toEqual({ key: "open", tone: "navy" });
    expect(caseStatusLabel("dispute", "acknowledged")).toEqual({ key: "acknowledged", tone: "info" });
    expect(caseStatusLabel("help", "closed")).toEqual({ key: "closed", tone: "neutral" });
  });
});
