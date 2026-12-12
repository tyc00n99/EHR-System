/**
 * EVVora AI's smart routing (Dec 10, 2026): lookups go to the fast model, structured clinical
 * writing and appeals to the careful one, and nothing a request names can pick a model unless it
 * is on the debug list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLINICAL_MODEL, FAST_MODEL, effortFor, routeModel } from "@/lib/ai/assistant/models";

test("lookups and briefings take the fast path", () => {
  for (const q of ["Run my morning briefing", "How many units does Hal have left?", "Who is on shift now?", "Which claim lines are ready to bill?"]) {
    const r = routeModel(q);
    assert.equal(r.id, FAST_MODEL, q);
    assert.equal(r.route, "fast");
  }
});

test("clinical summaries and appeals escalate", () => {
  for (const q of ["Draft a 245D progress review for Hal Lindqvist covering last month", "Write an incident summary for yesterday's fall", "Draft an appeal for the CO-197 denial", "Prepare Maren's quarterly review"]) {
    const r = routeModel(q);
    assert.equal(r.id, CLINICAL_MODEL, q);
    assert.equal(r.effort, "medium");
  }
});

test("effort follows the model: low for Haiku and Sonnet, medium for Opus and Fable", () => {
  assert.equal(effortFor("claude-haiku-5-5"), "low");
  assert.equal(effortFor("claude-sonnet-5-5"), "low");
  assert.equal(effortFor("claude-opus-5-5"), "medium");
  assert.equal(effortFor("claude-fable-5-2"), "medium");
  assert.equal(routeModel("Who is on shift now?").effort, "low");
});

test("EVVORA_AI_MODE=opus sends everything to Opus", () => {
  assert.equal(routeModel("Who is on shift?", { mode: "opus" }).id, CLINICAL_MODEL);
});

test("a debug model off the list is ignored", () => {
  assert.equal(routeModel("hi", { debugModel: "gpt-x" }).id, FAST_MODEL);
  assert.equal(routeModel("hi", { debugModel: "claude-haiku-5-5" }).route, "debug");
});
