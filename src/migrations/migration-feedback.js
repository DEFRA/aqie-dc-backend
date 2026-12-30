/**
 * TEMPORARY - console feedback for local (dry-run) migrations.
 *
 * Every console message and migration-issue record produced while mapping Excel
 * rows lives here, so the mapping code under ../mapping stays free of logging.
 * Once the mapping is final, delete this folder and the calls to these functions
 * (search for "migration-feedback" imports), or replace the bodies with no-ops.
 *
 * Message wording is asserted by tests in common/helpers/entity-config.test.js.
 */

import { applianceSchema } from '../common/schemas/appliance-schema.js'

// ---- Rerun guard ----

// Reruns match existing records on this column, so duplicates would overwrite
// each other; cancel before anything is written.
export function assertUniqueColumn(rows, column) {
  const seen = new Set()
  for (const { row } of rows) {
    const value = String(row[column] ?? '').trim()
    if (!value) {
      continue
    }
    if (seen.has(value)) {
      throw new Error(
        `Migration cancelled: "${column}" is not unique in the sheet`
      )
    }
    seen.add(value)
  }
}

// ---- Issue tracking (summary printed at the end of the run) ----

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

const TAKEOVER_DATE = '2018-11-21'

// Draft/uncertified messages differ per item type only by the name and an issue prefix
const itemName = (itemType) => (itemType === 'fuel' ? 'fuel' : 'appliance')
const issuePrefix = (itemType) => (itemType === 'fuel' ? 'Fuel: ' : '')

// Raw cell for a console message: dates as YYYY-MM-DD, empty as 'none'
function showCell(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? 'invalid'
      : value.toISOString().slice(0, 10)
  }
  const text = String(value ?? '').trim()
  return text === '' ? 'none' : text
}

function countryDatesText(row, country) {
  return (
    `Assigned Date: ${showCell(row[`${country.prefix} Assigned Date`])}, ` +
    `Approve Date: ${showCell(row[`${country.prefix} Approve Date`])}, ` +
    `Publish Date: ${showCell(row[`${country.prefix} Publish Date`])}`
  )
}

// ---- Both appliances and fuels ----

export function reportUnrecognisedDate(column, raw, legacyId) {
  console.warn(`Unrecognised ${column}: "${raw}"`)
  recordMigrationIssue(`Unrecognised date in "${column}"`, legacyId)
}

export function reportReplacedDate(column, legacyId) {
  console.log(
    `Replaced date in 1900 or earlier in ${column} (legacy ${legacyId}) with ${TAKEOVER_DATE} (agreed takeover date)`
  )
  recordMigrationIssue(
    `Date in 1900 or earlier in "${column}" replaced with ${TAKEOVER_DATE} (agreed takeover date)`,
    legacyId
  )
}

export function reportDraftCountry(itemType, row, country, legacyId) {
  console.log(
    `${country.label} is a draft for legacy ${itemName(itemType)} ${legacyId}. ${countryDatesText(row, country)}`
  )
  recordMigrationIssue(
    `${issuePrefix(itemType)}${country.label} certification is a draft`,
    legacyId
  )
}

export function reportUncertifiedWithoutRejectDate(
  itemType,
  row,
  country,
  legacyId
) {
  console.log(
    `${country.label} reject date doesn't exist for legacy ${itemName(itemType)} ${legacyId}: do you mean the approve or assigned date? ` +
      countryDatesText(row, country)
  )
  recordMigrationIssue(
    `${issuePrefix(itemType)}${country.label} uncertified with no reject date`,
    legacyId
  )
}

// Approve and reject on the same day (or unreadable): says which outcome was chosen
export function reportIdenticalReviewDates({
  row,
  rejected,
  accepted,
  countries,
  isVisibleToPublic,
  finalStatus
}) {
  const publishList = countries.map(
    (country) =>
      `${country.prefix.replace(' ', '').toLowerCase()}: ${showCell(row[`${country.prefix} Publish Date`])}`
  )
  const approveDateDisplay =
    String(row['Reviewer Approve Date'] ?? '').trim() === ''
      ? `England Assigned Date: ${showCell(row['England Assigned Date'])}`
      : `Reviewer Approve Date: ${showCell(row['Reviewer Approve Date'])}`

  let statusMessage = 'using accepted with isVisibleToPublic: false'
  if (finalStatus === 'rejected') {
    statusMessage = 'using rejected'
  } else if (isVisibleToPublic) {
    statusMessage = 'using accepted with isVisibleToPublic: true'
  }

  console.log(
    `Dates are IDENTICAL for legacy appliance ${row['Appliance ID']}: ` +
      `Reject Date: ${showCell(row['Reviewer Reject Date'])} (${rejected.completedAt?.toISOString() ?? 'null'}, ${+rejected.completedAt}ms), ` +
      `${approveDateDisplay} (${accepted.completedAt?.toISOString() ?? 'null'}, ${+accepted.completedAt}ms); ` +
      `no time component to differentiate - Country Publish Dates: ${publishList.join(', ')} - ${statusMessage}`
  )
  recordMigrationIssue(
    `Same-day (or unreadable) review dates: ${statusMessage}`,
    row['Appliance ID']
  )
}

// No review dates and not certified anywhere: decided by System and hidden
export function reportSystemReview({ row, reason, hasPublishDate, status }) {
  console.log(
    `Technical review needed for legacy appliance ${row['Appliance ID']}: ${reason}` +
      `${hasPublishDate ? '' : ', no country has a publish date'} - ` +
      `using ${status} by System, isVisibleToPublic: false, note added to legacy.comments`
  )
  recordMigrationIssue(
    `No review dates, accepted by System and hidden (${reason})`,
    row['Appliance ID']
  )
}

// ---- Appliances only ----

export function reportSuperscriptRemoved(legacyId, before, after) {
  console.log(
    `Appliance ${legacyId} - Permitted Fuels: ` +
      `before ${JSON.stringify(before)} -> after ${JSON.stringify(after)}`
  )
  recordMigrationIssue(
    'Superscript digits removed from Permitted Fuels',
    legacyId
  )
}

// ---- Importer progress (excel-importer.js) ----

export const reportSheetRows = (collectionName, count, sheetName) =>
  console.log(`\n${collectionName}: ${count} rows in "${sheetName}"`)

export const reportSkippedTestRecord = (rowNumber) =>
  console.log(`Skipping TEST record at Excel row ${rowNumber}`)

export const reportImportedRow = (rowNumber, id) =>
  console.log(`   row ${rowNumber}: ${id}`)

export const reportValidationError = (collectionName, rowNumber, details) =>
  console.log(
    `Validation error for ${collectionName} row ${rowNumber}:`,
    JSON.stringify(details, null, 2)
  )

export const printMigrationIssueSummary = () =>
  process.stdout.write(`${formatMigrationIssueSummary()}\n`)

// ---- Mapping report (appliances) ----

// Dotted paths of every leaf in the Joi schema (objects are walked, arrays are leaves)
function schemaPaths(description, prefix = '') {
  return Object.entries(description.keys ?? {}).flatMap(([key, node]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return node.type === 'object' && node.keys
      ? schemaPaths(node, path)
      : [path]
  })
}

// path -> true when the value was ever non-empty
function collectPaths(value, path, found) {
  const isPlainObject =
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date)

  if (isPlainObject && Object.keys(value).length > 0) {
    for (const [key, child] of Object.entries(value)) {
      collectPaths(child, path ? `${path}.${key}` : key, found)
    }
    return
  }

  const hasValue =
    value !== null &&
    value !== undefined &&
    !(Array.isArray(value) && value.length === 0) &&
    !isPlainObject
  found.set(path, found.get(path) || hasValue)
}

// Excel column(s) -> Appliances field, plus any processing applied. Keep in sync with
// transformToAppliance / buildApplianceActions in entity-config.js
const COUNTRY_COLUMNS =
  '<Country> Status/User/Assigned Date/Approve Date/Publish Date'
const APPLIANCE_FIELD_MAPPING = [
  [
    'Appliance ID',
    'legacy.applianceId',
    'copied; the new `id` is generated (YYYY-n sequence) in Appliance ID order'
  ],
  ['Application Number', 'legacy.applicationId', 'copied'],
  [
    'Comments, Additional Comments',
    'legacy.comments',
    'Comments split on "[dd/mm/yyyy ...]" stamps into separate entries; Additional Comments appended (trimmed); empties dropped'
  ],
  [
    'Linked Applications',
    'legacy.linkedApplicationIds',
    'split on comma, semicolon or line break; trimmed; empties dropped'
  ],
  [
    'Appliance Name (Title)',
    'modelName',
    'rows named "TEST" are skipped; "(Draft)" appended if any country status is "Draft (10)"'
  ],
  ['(none)', 'modelNumber', 'always null'],
  ['Manufacturer Name', 'companyName', 'copied'],
  ['Manufacturer Address', 'companyFullAddress', 'copied'],
  ['Appliance Types', 'applianceType', 'copied'],
  ['Output Value', 'nominalOutput', 'null when the value is 0'],
  [
    'Permitted Fuels',
    'permittedFuels',
    'superscript digits (e.g. \u00B2) removed'
  ],
  [
    'Fuel Types',
    '(not stored)',
    'read to calculate isMultifuelAppliance and isPermittedToBurnWood'
  ],
  ['Additional Condition Comments', 'additionalConditions', 'copied'],
  ['Instructions Manual Title', 'instructionManual.title', 'copied'],
  ['Instructions Manual Reference', 'instructionManual.version', 'copied'],
  [
    'Instructions Manual Date',
    'instructionManual.publicationDate',
    'date parsed (day-first UK formats) and stored as ISO 8601 UTC; null + warning if unreadable'
  ],
  ['Additional Comments', 'instructionManual.additionalInfo', 'copied'],
  ['Servicing Manual Title', 'servicingManual.title', 'copied'],
  ['Servicing Manual Reference', 'servicingManual.version', 'copied'],
  [
    'Servicing Manual Date',
    'servicingManual.publicationDate',
    'date parsed (day-first UK formats) and stored as ISO 8601 UTC; null + warning if unreadable'
  ],
  [
    COUNTRY_COLUMNS + ' (England, Scotland, Wales, N Ireland)',
    '<country>Certification.{status, decidedAt, decidedBy, firstCertifiedAt, lastCertifiedAt}',
    'Status mapped: Published (600)=certified, Rejected by DA (80)=uncertified, Awaiting Review (20)=awaiting_decision, anything else=awaiting_decision if technicalReview is accepted, new if rejected; dates are day-level; Publish Date preferred, Approve Date as fallback for certified; "Name <email>" user split into name/email'
  ],
  [
    'Reviewer Reject/Approve/Assign Date, Reviewed By (User), Submitted By (User)',
    'technicalReview.{status, reviewedAt, reviewedBy}',
    'latest of reject/approve date wins (same-day tie or unreadable: decided by country publish dates, logged; see docs/appliance-migration-actions-mapping.md); no review = accepted if certified anywhere, else accepted by System (reviewedAt = import date); always hidden from the public with a legacy.comments note, which flags it for a check when no reviewer is assigned and no country has a Publish Date (logged)'
  ],
  [
    '(derived)',
    'publishedDate',
    'earliest certified date across countries; omitted if none certified'
  ],
  [
    '(derived)',
    'applianceStatus (+ related status fields)',
    'resolved from technicalReview and country certifications using the same rule as the app'
  ],
  [
    '(derived)',
    'isLegacyRecord, createdAt, updatedAt',
    'true / import time / import time'
  ],
  [
    'Reviewer and country columns above',
    'Actions collection',
    'history entries created: rejectedAtApplication, acceptedAtApplication, sentForCertification, certified, uncertified; sorted oldest first'
  ]
]

function printFieldMapping(print) {
  print('\n0. Excel column -> DB field mapping (Appliances):')
  for (const [column, field, note] of APPLIANCE_FIELD_MAPPING) {
    print(`   ${column}  ->  ${field}`)
    print(`      ${note}`)
  }
}

export function printMappingReport(rows, { transform, buildActions }) {
  const headers = Object.keys(rows[0]?.row ?? {})

  const readColumns = new Set()
  const produced = new Map()
  const nonEmptyByColumn = Object.fromEntries(headers.map((h) => [h, 0]))
  let mapped = 0

  // The mapping logs per-row messages; keep the report readable
  const { log, warn } = console
  console.log = () => {}
  console.warn = () => {}
  setMigrationIssueRecording(false)
  try {
    for (const { row } of rows) {
      for (const header of headers) {
        if (row[header] !== null && String(row[header]).trim() !== '') {
          nonEmptyByColumn[header]++
        }
      }

      // Records every column the mapping reads
      const spy = new Proxy(row, {
        get(target, property) {
          if (typeof property === 'string') {
            readColumns.add(property)
          }
          return target[property]
        }
      })

      const document = transform(spy)
      if (document === null) {
        continue
      }

      mapped++
      // The importer assigns id, so add one here to avoid reporting it as missing
      const withId = { ...document, id: 'assigned-by-importer' }
      buildActions?.(spy, withId)
      collectPaths(withId, '', produced)
    }
  } finally {
    console.log = log
    console.warn = warn
    setMigrationIssueRecording(true)
  }

  const allPaths = schemaPaths(applianceSchema.describe())
  const notProduced = allPaths.filter((path) => !produced.has(path))
  const alwaysEmpty = allPaths.filter(
    (path) => produced.has(path) && !produced.get(path)
  )
  const unmapped = headers.filter((header) => !readColumns.has(header))
  // Columns the code asks for that are not in the sheet (typo or renamed header)
  const missingFromSheet = [...readColumns].filter(
    (column) => !headers.includes(column)
  )
  const print = (line = '') => process.stdout.write(`${line}\n`)

  print(`\n=== Mapping report (${mapped} appliances mapped) ===`)
  printFieldMapping(print)
  print(
    `\n1. Schema fields never produced by the mapping (${notProduced.length}):`
  )
  notProduced.forEach((path) => print(`   ${path}`))
  print(
    `\n2. Schema fields only ever set to null/empty (${alwaysEmpty.length}):`
  )
  alwaysEmpty.forEach((path) => print(`   ${path}`))
  print(`\n3. Excel columns never read by the mapping (${unmapped.length}):`)
  unmapped.forEach((header) =>
    print(`   ${header}  (${nonEmptyByColumn[header]} rows have a value)`)
  )
  print(
    `\n4. Columns the mapping reads that do NOT exist in the sheet (${missingFromSheet.length}):`
  )
  missingFromSheet.forEach((column) => print(`   ${column}`))
  print()
}
