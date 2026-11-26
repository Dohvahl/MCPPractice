/**
 * Where build logs come from. Local files for Phase 1; a TeamCity adapter
 * implements the same interface in Phase 2.
 *
 * Log text is untrusted input: it may contain anything a build printed.
 */
export interface BuildLogSource {
  getLog(buildId: string): Promise<string>;
}
