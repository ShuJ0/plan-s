import type { LocaleKey } from "@/locales";

/** The first task is always a one-shot request: run it once in this conversation, never create a routine. */
export type StartTaskType = "once";

export type StartTaskField = {
  id: string;
  labelKey: LocaleKey;
  defaultValueKey: LocaleKey;
  multiline?: boolean;
};

export type StartSampleTask = {
  id: string;
  type: StartTaskType;
  titleKey: LocaleKey;
  descriptionKey: LocaleKey;
  promptKey: LocaleKey;
  fields: readonly StartTaskField[];
};

export const DEFAULT_START_TASK = {
  id: "weekly-page",
  type: "once",
  titleKey: "start.default.title",
  promptKey: "start.default.prompt",
  hintKey: "start.default.hint",
} as const satisfies {
  id: string;
  type: StartTaskType;
  titleKey: LocaleKey;
  promptKey: LocaleKey;
  hintKey: LocaleKey;
};

export const SAMPLE_START_TASKS = [
  {
    id: "email",
    type: "once",
    titleKey: "start.sample.email.title",
    descriptionKey: "start.sample.email.description",
    promptKey: "start.sample.email.prompt",
    fields: [
      { id: "recipient", labelKey: "start.sample.email.recipient.label", defaultValueKey: "start.sample.email.recipient.default" },
      { id: "subject", labelKey: "start.sample.email.subject.label", defaultValueKey: "start.sample.email.subject.default" },
      { id: "tone", labelKey: "start.sample.email.tone.label", defaultValueKey: "start.sample.email.tone.default" },
    ],
  },
  {
    id: "rewrite",
    type: "once",
    titleKey: "start.sample.rewrite.title",
    descriptionKey: "start.sample.rewrite.description",
    promptKey: "start.sample.rewrite.prompt",
    fields: [
      { id: "source", labelKey: "start.sample.rewrite.source.label", defaultValueKey: "start.sample.rewrite.source.default", multiline: true },
      { id: "length", labelKey: "start.sample.rewrite.length.label", defaultValueKey: "start.sample.rewrite.length.default" },
      { id: "tone", labelKey: "start.sample.rewrite.tone.label", defaultValueKey: "start.sample.rewrite.tone.default" },
    ],
  },
  {
    id: "day",
    type: "once",
    titleKey: "start.sample.day.title",
    descriptionKey: "start.sample.day.description",
    promptKey: "start.sample.day.prompt",
    fields: [
      { id: "day", labelKey: "start.sample.day.day.label", defaultValueKey: "start.sample.day.day.default" },
      { id: "items", labelKey: "start.sample.day.items.label", defaultValueKey: "start.sample.day.items.default" },
      { id: "available", labelKey: "start.sample.day.available.label", defaultValueKey: "start.sample.day.available.default" },
    ],
  },
] as const satisfies readonly StartSampleTask[];
