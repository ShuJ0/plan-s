/** The first-run welcome's version: a record that finished an older one shows the welcome again. */
export declare const WELCOME_VERSION: number;
/** The hints a workspace's `onboarding` record in its config.json keeps, read by main too; anything malformed reads as none. */
export declare function onboardingHints(config: unknown): string[];
