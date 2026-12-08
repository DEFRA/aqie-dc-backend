// Collects the data issues found while migrating, so a summary can be printed at the end.
// Ids are kept in a Set per issue, so a record hit twice is only counted once.
const issues = new Map()
let recording = true

export function resetMigrationIssues() {
  issues.clear()
}

// The mapping report re-runs the transform; it must not add to the counts
export function setMigrationIssueRecording(enabled) {
  recording = enabled
}

export function recordMigrationIssue(issue, legacyId) {
  if (!recording) {
    return
  }
  if (!issues.has(issue)) {
    issues.set(issue, new Set())
  }
  issues.get(issue).add(String(legacyId))
}

export function formatMigrationIssueSummary() {
  if (issues.size === 0) {
    return '\n=== Migration issues summary ===\nNo issues found'
  }
  const lines = ['\n=== Migration issues summary ===']
  for (const [issue, ids] of [...issues].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    lines.push(`${issue}: ${ids.size} record(s)`)
    lines.push(`   legacy IDs: ${[...ids].join(', ')}`)
  }
  return lines.join('\n')
}
