// Convex env vars, read at call time so tests can stub them. The app's
// typecheck has no Node types, so read process.env without naming the global.
export function env(): Record<string, string | undefined> {
  return (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
}
