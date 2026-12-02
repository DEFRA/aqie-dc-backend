/**
 * Entity Configuration
 * Defines all importable entities and their schemas
 */

import { generateNextId, generateSecureId } from './data-transformer.js'
import { actionWording } from '../schemas/action-schema.js'
import { resolveStatusUpdate } from './item-status.js'
import { recordMigrationIssue } from './migration-issues.js'

export const ENTITY_TYPES = {
  APPLIANCES: 'appliances',
  FUELS: 'fuels'
}

export const ENTITY_CONFIG = {
  [ENTITY_TYPES.APPLIANCES]: {
    collectionName: 'Appliances',
    defaultSheetName: 'Appliances',
    uniqueKey: 'id',
    // The importer assigns id in sheet order, continuing the sequence from the last existing id
    generateId: generateNextId,
    idPattern: /^\d{4}-\d+$/,
    compareRows: compareByApplianceId,
    transform: transformToAppliance,
    buildActions: buildApplianceActions,
    sampleData: getSampleAppliance
  },
  [ENTITY_TYPES.FUELS]: {
    collectionName: 'Fuels',
    defaultSheetName: 'Fuels',
    uniqueKey: 'id',
    // For fuels: extract numeric part from Excel fuel ID, subtract 1, then generateNextId increments it back
    generateId: (lastId, row) => {
      const excelId = row?.['Fuel ID']
      if (!excelId) return null
      const numeric = Number.parseInt(String(excelId).replace(/\D/g, ''), 10) || 0
      const prior = Math.max(0, numeric - 1)
      return generateNextId(`0000-${prior}`)
    },
    idPattern: /^\d{4}-\d+$/,
    transform: transformToFuel,
    buildActions: buildFuelActions,
    sampleData: getSampleFuel
  }
}

/**
 * Helper functions
 */

// Helper to get first non-empty value
function getValueOrDefault(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') {
      return value
    }
  }
  return values[values.length - 1] // Return last value as default
}

function parseBoolean(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return false
    return trimmed.toLowerCase() === 'yes' || trimmed.toLowerCase() === 'true'
  }
  return false
}

// Day-first (UK) formats; each entry lists the capture-group order [year, month, day]
const DATE_PATTERNS = [
  { regex: /^(\d{4})(\d{2})(\d{2})$/, order: [1, 2, 3] },
  {
    regex: /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/,
    order: [1, 2, 3]
  },
  {
    regex: /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/,
    order: [3, 2, 1]
  }
]

const JS_DATE_STRING =
  /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4}/

// Agreed takeover date; legacy dates in 1900 or earlier are replaced with it.
// Excel shows 1900-01-01 for an empty-ish date cell and the reader returns it as 1899-12-31.
const TAKEOVER_DATE_ISO = '2018-11-21T00:00:00.000Z'
const FIRST_VALID_DATE_MS = Date.UTC(1901, 0, 1)

const toDateResult = (date) =>
  date.getTime() < FIRST_VALID_DATE_MS
    ? { iso: TAKEOVER_DATE_ISO, replaced: true }
    : { iso: date.toISOString(), replaced: false }

// Returns { iso, replaced }: iso is an ISO 8601 UTC string (e.g. 2015-10-21T00:00:00.000Z) or
// null if unparseable; replaced is true when a date in 1900 or earlier became 2018-11-21
function parseDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? { iso: null, replaced: false }
      : toDateResult(value)
  }

  const text = String(value ?? '').trim()

  // JS Date.toString() text, e.g. "Sun Jun 01 2025 01:00:00 GMT+0100 (British Summer Time)"
  if (JS_DATE_STRING.test(text)) {
    const parsed = new Date(text)
    return Number.isNaN(parsed.getTime())
      ? { iso: null, replaced: false }
      : toDateResult(parsed)
  }

  for (const { regex, order } of DATE_PATTERNS) {
    const match = regex.exec(text)
    if (!match) {
      continue
    }

    const [year, month, day] = order.map((index) => Number(match[index]))

    // Years such as 0016 or 0203 are typos: left unrecognised (Date.UTC would also map 0-99 to 19xx)
    if (year < 1000) {
      return { iso: null, replaced: false }
    }

    const date = new Date(Date.UTC(year, month - 1, day))

    // Reject overflowed dates such as 31/02/2015
    const isRealDate =
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day

    return isRealDate ? toDateResult(date) : { iso: null, replaced: false }
  }

  return { iso: null, replaced: false }
}

function parseDateColumn(row, column) {
  const raw = row[column]
  const { iso, replaced } = parseDate(raw)
  const id = row['Appliance ID'] ?? row['Fuel ID']
  if (raw && !iso) {
    console.warn(`Unrecognised ${column}: "${raw}"`)
    recordMigrationIssue(`Unrecognised date in "${column}"`, id)
  }
  if (replaced) {
    console.log(
      `Replaced date in 1900 or earlier in ${column} (legacy ${id}) with 2018-11-21 (agreed takeover date)`
    )
    recordMigrationIssue(
      `Date in 1900 or earlier in "${column}" replaced with 2018-11-21 (agreed takeover date)`,
      id
    )
  }
  return iso
}

// Ascending by Appliance ID; numeric IDs first, then any non-numeric ones as text
function compareByApplianceId(rowA, rowB) {
  const idA = String(rowA['Appliance ID'] ?? '').trim()
  const idB = String(rowB['Appliance ID'] ?? '').trim()
  const numA = Number(idA)
  const numB = Number(idB)
  const isNumA = idA !== '' && !Number.isNaN(numA)
  const isNumB = idB !== '' && !Number.isNaN(numB)

  if (isNumA && isNumB) {
    return numA - numB
  }
  if (isNumA !== isNumB) {
    return isNumA ? -1 : 1
  }
  return idA.localeCompare(idB)
}

// Each comment starts with a bracketed date/time stamp, e.g. [21/10/2015 14:32]
const COMMENT_START = /(?=\[\s*\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}[^\]\n]*\])/

function splitComments(value) {
  return String(value ?? '')
    .split(COMMENT_START)
    .map((comment) => comment.trim())
    .filter(Boolean)
}

/**
 * Transform functions for each entity type
 */
// Splits a cell of IDs separated by commas, semicolons or line breaks
function splitIds(value) {
  return String(value ?? '')
    .split(/[,;\n]/)
    .map((id) => id.trim())
    .filter(Boolean)
}

const SUPERSCRIPT_DIGITS = /[\u00B2\u00B3\u00B9\u2070\u2074-\u2079]/g

// Determine multifuel appliance status based on fuel types
function isMultifuelAppliance(fuelTypes) {
  const normalizedFuel = String(fuelTypes ?? '')
    .trim()
    .toLowerCase()
  return normalizedFuel === 'multifuel'
}

// Determine if appliance is permitted to burn wood
function isPermittedToBurnWood(fuelTypes) {
  const normalizedFuel = String(fuelTypes ?? '')
    .trim()
    .toLowerCase()
  return (
    normalizedFuel === 'wood based' ||
    normalizedFuel === 'wood pellets' ||
    normalizedFuel === 'multifuel'
  )
}

// Determine if fuel meets MSF criteria
// MSF designation is indicated if mention of "Footnote 8" in England Statutory Instruments column
function isMSFAppliance(englandStatutoryInstruments) {
  const text = String(englandStatutoryInstruments ?? '').trim()
  return text.includes('Footnote 8')
}

function transformToAppliance(row) {
  let modelName = row['Appliance Name (Title)']

  // Returning null tells the importer to skip this record
  if (modelName?.trim().toUpperCase() === 'TEST') {
    return null
  }

  const manualPublicationDate = parseDateColumn(row, 'Instructions Manual Date')
  const servicingPublicationDate = parseDateColumn(row, 'Servicing Manual Date')
  const certifications = buildCertifications(row)

  // Determine fuel-related flags
  const fuelTypeValue = row['Fuel Types']
  const isMultifuelFlag = isMultifuelAppliance(fuelTypeValue)
  const isPermittedToBurnWoodFlag = isPermittedToBurnWood(fuelTypeValue)

  const permittedFuelsRaw = row['Permitted Fuels']
  const permittedFuelsClean = permittedFuelsRaw?.replace(SUPERSCRIPT_DIGITS, '')
  if (permittedFuelsRaw !== permittedFuelsClean) {
    console.log(
      `Appliance ${row['Appliance ID']} - Permitted Fuels: ` +
        `before ${JSON.stringify(permittedFuelsRaw)} -> after ${JSON.stringify(permittedFuelsClean)}`
    )
    recordMigrationIssue(
      'Superscript digits removed from Permitted Fuels',
      row['Appliance ID']
    )
  }

  // Add "(Draft)" suffix if any country has draft status
  const hasDraft = COUNTRIES.some(
    (country) =>
      String(row[`${country.prefix} Status`] ?? '').trim() === 'Draft (10)'
  )
  if (hasDraft) {
    modelName = `${modelName} (Draft)`
  }

  const technicalReview = buildTechnicalReview(row, certifications)

  // Countries with no decision (Draft, empty, other): 'awaiting_decision' once the
  // technical review is accepted, otherwise they stay 'new'
  for (const certification of Object.values(certifications)) {
    if (certification.status === null) {
      certification.status =
        technicalReview.status === 'accepted' ? 'awaiting_decision' : 'new'
    }
  }
  const needsSystemReview = systemReviewCache.has(row)

  const appliance = {
    isLegacyRecord: true,
    legacy: {
      applianceId: row['Appliance ID'],
      applicationId: row['Application Number'],
      comments: [
        ...splitComments(row['Comments']),
        row['Additional Comments']?.trim(),
        systemReviewCache.get(row)?.comment ?? null,
        partialPublishTieRows.has(row) ? PARTIAL_PUBLISH_TIE_COMMENT : null
      ].filter(Boolean),
      linkedApplicationIds: splitIds(row['Linked Applications'])
    },
    modelName,
    modelNumber: null,
    companyName: row['Manufacturer Name'],
    companyFullAddress: row['Manufacturer Address'],
    //Need to come back to after collidate the SQS and appliance application chages
    applianceType: row['Appliance Types'],
    nominalOutput:
      parseFloat(row['Output Value']) === 0 ? null : row['Output Value'],
    //'Fuel types in excel can be ignored'
    // TODO: check how the superscript numbers appear in the Excel source (Unicode characters vs rich-text formatting)
    permittedFuels: permittedFuelsClean,
    isMultifuelAppliance: isMultifuelFlag,
    isPermittedToBurnWood: isPermittedToBurnWoodFlag,
    additionalConditions: row['Additional Condition Comments'],
    instructionManual: {
      title: row['Instructions Manual Title'],
      version: row['Instructions Manual Reference'],
      publicationDate: manualPublicationDate,
      additionalInfo: row['Additional Comments']
    },
    servicingManual: {
      title: row['Servicing Manual Title'],
      version: row['Servicing Manual Reference'],
      publicationDate: servicingPublicationDate
    },

    ...certifications,
    technicalReview,
    // Earliest certification date across the countries; omitted when none is certified
    ...(earliestCertifiedDate(certifications) && {
      publishedDate: earliestCertifiedDate(certifications),
      certificationUpdatedAt: earliestCertifiedDate(certifications)
    }),
    updatedAt: new Date(),
    createdAt: new Date()
  }

  // Same rule the app uses after a review or certification change
  Object.assign(
    appliance,
    resolveStatusUpdate(
      appliance,
      'applianceStatus',
      appliance.technicalReview.status
    )
  )

  // The shared rule resets visibility to true when nothing is certified, so apply this last
  // (not for rejected: rejection already keeps it off the public list)
  if (needsSystemReview && appliance.technicalReview.status === 'accepted') {
    appliance.isVisibleToPublic = false
  }

  // Same-day approve/reject clash: visibility follows the publish-date scenario
  if (identicalDateTieCache.has(row)) {
    appliance.isVisibleToPublic = identicalDateTieCache.get(row)
  }

  return appliance
}

const hasValue = (value) => String(value ?? '').trim() !== ''

// Day-level date (time dropped) as a Date at midnight UTC; null if absent or unreadable
function parseActionDate(row, column) {
  const iso = parseDateColumn(row, column)
  return iso ? new Date(iso.slice(0, 10)) : null
}

// Legacy user cell such as "Name <name@example.com>" as { name, email }; null when empty
function parseLegacyUser(value) {
  const text = String(value ?? '').trim()
  if (!text) {
    return null
  }

  const match = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(text)
  if (!match) {
    return { name: text }
  }
  return { name: match[1].trim() || match[2], email: match[2] }
}

// Reviewer, else the submitter; null when neither is given
function legacyActor(row) {
  const user =
    parseLegacyUser(row['Reviewed By (User)']) ??
    parseLegacyUser(row['Submitted By (User)'])

  return user ? { ...user, type: 'user' } : null
}

const COUNTRIES = [
  {
    field: 'englandCertification',
    prefix: 'England',
    slug: 'england',
    label: 'England'
  },
  {
    field: 'scotlandCertification',
    prefix: 'Scotland',
    slug: 'scotland',
    label: 'Scotland'
  },
  {
    field: 'walesCertification',
    prefix: 'Wales',
    slug: 'wales',
    label: 'Wales'
  },
  {
    field: 'nIrelandCertification',
    prefix: 'N Ireland',
    slug: 'northern-ireland',
    label: 'Northern Ireland'
  }
]

// 'Draft (10)', empty and any other status have no mapping (null); transformToAppliance sets
// them once the technical review is known: 'awaiting_decision' if accepted, otherwise 'new'
const COUNTRY_STATUSES = {
  'Published (600)': 'certified',
  'Rejected by DA (80)': 'uncertified',
  'Awaiting Review (20)': 'awaiting_decision'
}

function countryStatus(row, country) {
  return (
    COUNTRY_STATUSES[String(row[`${country.prefix} Status`] ?? '').trim()] ??
    null
  )
}

// Certification object for one country, built from its Status/User/Publish/Approve columns
function buildCertification(row, country) {
  const status = countryStatus(row, country)
  const publishDate = parseActionDate(row, `${country.prefix} Publish Date`)
  const approveDate = parseActionDate(row, `${country.prefix} Approve Date`)
  const certifiedDate = publishDate ?? approveDate
  const isDecided = status === 'certified' || status === 'uncertified'

  return {
    status,
    // Uncertified ('Rejected by DA (80)') has no reject-date column, so decidedAt and the
    // 'Uncertified in X' action date use the country's Publish Date only. No fallback to
    // Approve/Assigned Date; when Publish Date is empty it stays null and
    // buildCountryActions logs the row with those dates so you can choose.
    decidedAt:
      status === 'certified'
        ? certifiedDate
        : status === 'uncertified'
          ? publishDate
          : null,
    decidedBy: isDecided
      ? parseLegacyUser(row[`${country.prefix} User`])
      : null,
    firstCertifiedAt: certifiedDate,
    lastCertifiedAt: certifiedDate
  }
}

// Earliest firstCertifiedAt among the countries that are certified; null when there is none
function earliestCertifiedDate(certifications) {
  const dates = Object.values(certifications)
    .filter((certification) => certification.status === 'certified')
    .map((certification) => certification.firstCertifiedAt)
    .filter(Boolean)

  return dates.length > 0 ? new Date(Math.min(...dates)) : null
}

function buildCertifications(row) {
  return Object.fromEntries(
    COUNTRIES.map((country) => [
      country.field,
      buildCertification(row, country)
    ])
  )
}

function actionEntry(itemId, action, completedBy, completedAt, country, itemType = 'appliance') {
  return {
    id: `ACT-${generateSecureId()}`,
    itemId,
    itemType,
    action,
    description: actionWording[action](country?.label),
    ...(country && { country: country.slug }),
    completedBy,
    completedAt
  }
}

// Raw cell for a console message: dates as YYYY-MM-DD, empty as 'none'
function showCell(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? 'invalid'
      : value.toISOString().slice(0, 10)
  }
  return hasValue(value) ? String(value).trim() : 'none'
}

function countryDatesText(row, country) {
  return (
    `Assigned Date: ${showCell(row[`${country.prefix} Assigned Date`])}, ` +
    `Approve Date: ${showCell(row[`${country.prefix} Approve Date`])}, ` +
    `Publish Date: ${showCell(row[`${country.prefix} Publish Date`])}`
  )
}

// Country actions: sent for certification, then certified or uncertified.
// Draft ('Draft (10)') rows get no certified/uncertified entry; they are saved as 'new' and logged.
function buildCountryActions(row, appliance) {
  const reviewer = legacyActor(row)
  const actions = []

  for (const country of COUNTRIES) {
    const certification = appliance[country.field]

    if (String(row[`${country.prefix} Status`] ?? '').trim() === 'Draft (10)') {
      console.log(
        `${country.label} is a draft for legacy appliance ${row['Appliance ID']}. ${countryDatesText(row, country)}`
      )
      recordMigrationIssue(
        `${country.label} certification is a draft`,
        row['Appliance ID']
      )
    }

    if (hasValue(row[`${country.prefix} Assigned Date`])) {
      actions.push(
        actionEntry(
          appliance.id,
          'sentForCertification',
          reviewer,
          parseActionDate(row, `${country.prefix} Assigned Date`),
          country
        )
      )
    }

    const decidedBy = certification.decidedBy && {
      ...certification.decidedBy,
      type: 'user'
    }

    if (certification.status === 'certified') {
      actions.push(
        actionEntry(
          appliance.id,
          'certified',
          decidedBy,
          certification.firstCertifiedAt,
          country
        )
      )
    }

    if (certification.status === 'uncertified') {
      // Date is the country Publish Date only (see buildCertification); the question below
      // is for you to answer when it is missing. Approve/Assigned Date are shown for reference.
      if (!certification.decidedAt) {
        console.log(
          `${country.label} reject date doesn't exist for legacy appliance ${row['Appliance ID']}: do you mean the approve or assigned date? ` +
            countryDatesText(row, country)
        )
        recordMigrationIssue(
          `${country.label} uncertified with no reject date`,
          row['Appliance ID']
        )
      }
      actions.push(
        actionEntry(
          appliance.id,
          'uncertified',
          decidedBy,
          certification.decidedAt,
          country
        )
      )
    }
  }

  return actions
}

// Action history entries for a migrated appliance, in the order they should be inserted.
// Unreadable dates are kept as null so the appliance and its history still import.
function buildApplianceActions(row, appliance) {
  const { rejected, accepted } = reviewEntries(row)
  const actions = []

  // TODO double check: the spec only asks for 'Rejected at application' when an approve date
  // also exists; it is created for a reject date on its own too.
  if (rejected) {
    actions.push(
      actionEntry(
        appliance.id,
        'rejectedAtApplication',
        rejected.completedBy,
        rejected.completedAt
      )
    )
  }

  if (accepted) {
    actions.push(
      actionEntry(
        appliance.id,
        'acceptedAtApplication',
        accepted.completedBy,
        accepted.completedAt
      )
    )
  }

  const systemReview = systemReviewCache.get(row)
  if (systemReview) {
    actions.push(
      actionEntry(
        appliance.id,
        systemReview.status === 'rejected'
          ? 'rejectedAtApplication'
          : 'acceptedAtApplication',
        systemReview.completedBy,
        systemReview.completedAt
      )
    )
  }
  return sortActionsByDate([...actions, ...buildCountryActions(row, appliance)])
}

// Build country certification actions for a fuel item (similar to appliances)
function buildFuelCountryActions(row, fuel) {
  const reviewer = legacyActor(row)
  const actions = []

  for (const country of COUNTRIES) {
    const certification = fuel[country.field]

    if (String(row[`${country.prefix} Status`] ?? '').trim() === 'Draft (10)') {
      console.log(
        `${country.label} is a draft for legacy fuel ${row['Fuel ID']}. ${countryDatesText(row, country)}`
      )
      recordMigrationIssue(
        `Fuel: ${country.label} certification is a draft`,
        row['Fuel ID']
      )
    }

    if (hasValue(row[`${country.prefix} Assigned Date`])) {
      actions.push(
        actionEntry(
          fuel.id,
          'sentForCertification',
          reviewer,
          parseActionDate(row, `${country.prefix} Assigned Date`),
          country,
          'fuel'
        )
      )
    }

    const decidedBy = certification.decidedBy && {
      ...certification.decidedBy,
      type: 'user'
    }

    if (certification.status === 'certified') {
      actions.push(
        actionEntry(
          fuel.id,
          'certified',
          decidedBy,
          certification.firstCertifiedAt,
          country,
          'fuel'
        )
      )
    }

    if (certification.status === 'uncertified') {
      if (!certification.decidedAt) {
        console.log(
          `${country.label} reject date doesn't exist for legacy fuel ${row['Fuel ID']}: do you mean the approve or assigned date? ` +
            countryDatesText(row, country)
        )
        recordMigrationIssue(
          `Fuel: ${country.label} uncertified with no reject date`,
          row['Fuel ID']
        )
      }
      actions.push(
        actionEntry(
          fuel.id,
          'uncertified',
          decidedBy,
          certification.decidedAt,
          country,
          'fuel'
        )
      )
    }
  }

  return actions
}

// Action history entries for a migrated fuel, in the order they should be inserted.
// Unreadable dates are kept as null so the fuel and its history still import.
function buildFuelActions(row, fuel) {
  const { rejected, accepted } = reviewEntries(row)
  const actions = []

  if (rejected) {
    actions.push(
      actionEntry(
        fuel.id,
        'rejectedAtApplication',
        rejected.completedBy,
        rejected.completedAt,
        undefined,
        'fuel'
      )
    )
  }

  if (accepted) {
    actions.push(
      actionEntry(
        fuel.id,
        'acceptedAtApplication',
        accepted.completedBy,
        accepted.completedAt,
        undefined,
        'fuel'
      )
    )
  }

  const systemReview = systemReviewCache.get(row)
  if (systemReview) {
    actions.push(
      actionEntry(
        fuel.id,
        systemReview.status === 'rejected'
          ? 'rejectedAtApplication'
          : 'acceptedAtApplication',
        systemReview.completedBy,
        systemReview.completedAt,
        undefined,
        'fuel'
      )
    )
  }
  return sortActionsByDate([...actions, ...buildFuelCountryActions(row, fuel)])
}

// Rejected/Accepted at application from the Reviewer columns; parsed once per row so the
// actions and technicalReview agree and date warnings are not repeated.
const reviewCache = new WeakMap()
const identicalDateTieCache = new WeakMap()
const partialPublishTieRows = new WeakSet()
const PARTIAL_PUBLISH_TIE_COMMENT =
  'This record has been hidden and needs review. Some technical review and certification dates may be missing or need correction.'
const systemReviewCache = new WeakMap()
const SYSTEM_ACTOR = { name: 'System', type: 'system' }
const SYSTEM_LOOKS_REJECTED_COMMENT =
  'This record has been set to Accepted by the system but it looks like a rejected record as there are no review dates, no reviewer assigned and no country has a publish date. Please check if this appliance should be accepted, certified in any countries and therefore be live.'
const SYSTEM_REVIEW_COMMENT =
  'This record has been hidden and needs review. Some technical review and certification dates may be missing or need correction.'

function reviewEntries(row) {
  if (reviewCache.has(row)) {
    return reviewCache.get(row)
  }

  const completedBy = legacyActor(row)
  let rejected = null
  let accepted = null

  if (hasValue(row['Reviewer Reject Date'])) {
    rejected = {
      completedBy,
      completedAt: parseActionDate(row, 'Reviewer Reject Date')
    }
  }

  if (hasValue(row['Reviewer Approve Date'])) {
    accepted = {
      completedBy,
      completedAt: parseActionDate(row, 'Reviewer Approve Date')
    }
  } else if (String(row['England Status'] ?? '').trim() === 'Published (600)') {
    accepted = {
      completedBy,
      completedAt: parseActionDate(row, 'England Assigned Date')
    }
  }

  const entries = { rejected, accepted }
  reviewCache.set(row, entries)
  return entries
}

const toReviewedBy = (actor) =>
  actor
    ? { name: actor.name, ...(actor.email && { email: actor.email }) }
    : null

// technicalReview is the latest of the Rejected/Accepted entries, by date.
// Rejected and Accepted on the same day (or with an unreadable date) cannot be told apart:
// 'rejected' is used and the row is logged.
// No review entry: 'accepted' if certified in any country (earliest certification date),
// else 'in_review' when a Reviewer Assign Date exists, else 'new'.
function buildTechnicalReview(row, certifications) {
  const { rejected, accepted } = reviewEntries(row)
  const review = (status, entry) => ({
    status,
    reviewedAt: entry?.completedAt ?? null,
    reviewedBy: toReviewedBy(entry?.completedBy)
  })

  if (rejected && accepted) {
    const isClear =
      rejected.completedAt &&
      accepted.completedAt &&
      +rejected.completedAt !== +accepted.completedAt

    if (!isClear) {
      // Check for country-level publish dates
      const publishDates = {
        england: showCell(row['England Publish Date']),
        scotland: showCell(row['Scotland Publish Date']),
        wales: showCell(row['Wales Publish Date']),
        nireland: showCell(row['N Ireland Publish Date'])
      }
      const publishDateList = Object.entries(publishDates).map(
        ([country, val]) =>
          `${country}: ${val && val !== 'null' ? val : 'none'}`
      )

      const publishInfo = `Country Publish Dates: ${publishDateList.join(', ')}`

      // Count how many countries have publish dates
      const countriesWithDates = Object.values(publishDates).filter(
        (val) => val && val !== 'null' && val !== 'none'
      ).length
      const totalCountries = Object.keys(publishDates).length

      // Determine scenario and set visibility/status accordingly
      let isVisibleToPublic = false
      let finalStatus = 'accepted'

      if (countriesWithDates === 0) {
        // Scenario 3: All countries have NO publish dates
        finalStatus = 'rejected'
      } else if (countriesWithDates === totalCountries) {
        // Scenario 2: All countries HAVE publish dates
        isVisibleToPublic = true
        finalStatus = 'accepted'
      } else {
        // Scenario 1: Some countries missing publish dates
        isVisibleToPublic = false
        finalStatus = 'accepted'
      }

      // Build the Approve Date display string with correct source
      let approveDateDisplay
      if (hasValue(row['Reviewer Approve Date'])) {
        approveDateDisplay = `Reviewer Approve Date: ${showCell(row['Reviewer Approve Date'])}`
      } else {
        approveDateDisplay = `England Assigned Date: ${showCell(row['England Assigned Date'])}`
      }

      // Build status message based on scenario
      let statusMessage
      if (finalStatus === 'rejected') {
        statusMessage = 'using rejected'
      } else if (isVisibleToPublic) {
        statusMessage = 'using accepted with isVisibleToPublic: true'
      } else {
        statusMessage = 'using accepted with isVisibleToPublic: false'
      }

      console.log(
        `Dates are IDENTICAL for legacy appliance ${row['Appliance ID']}: ` +
          `Reject Date: ${showCell(row['Reviewer Reject Date'])} (${rejected.completedAt?.toISOString() ?? 'null'}, ${+rejected.completedAt}ms), ` +
          `${approveDateDisplay} (${accepted.completedAt?.toISOString() ?? 'null'}, ${+accepted.completedAt}ms); ` +
          `no time component to differentiate - ${publishInfo} - ${statusMessage}`
      )
      recordMigrationIssue(
        `Same-day (or unreadable) review dates: ${statusMessage}`,
        row['Appliance ID']
      )

      // Mark scenarios that need review (Scenario 1 and 3)
      if (countriesWithDates === 0 || countriesWithDates < totalCountries) {
        identicalDateTieCache.set(row, isVisibleToPublic)
        if (countriesWithDates > 0) {
          partialPublishTieRows.add(row)
        }
      }

      if (finalStatus === 'rejected') {
        return review('rejected', rejected)
      } else {
        return review('accepted', accepted)
      }
    }

    return rejected.completedAt > accepted.completedAt
      ? review('rejected', rejected)
      : review('accepted', accepted)
  }

  if (rejected) {
    return review('rejected', rejected)
  }
  if (accepted) {
    return review('accepted', accepted)
  }

  const hasCertified = Object.values(certifications).some(
    (certification) => certification.status === 'certified'
  )

  if (hasCertified) {
    return {
      status: 'accepted',
      reviewedAt: earliestCertifiedDate(certifications),
      reviewedBy: null
    }
  }

  // No review dates and not certified anywhere ('in_review' or 'new'): decided by 'System' and
  // hidden from the public until HETAS checks the record. Rejected when there is no reviewer
  // assigned and no country has a publish date: still accepted, but with a comment asking HETAS
  // to check it as it looks like a rejected record.
  const hasReviewer = hasValue(row['Reviewer Assign Date'])
  const hasPublishDate = COUNTRIES.some((country) =>
    hasValue(row[`${country.prefix} Publish Date`])
  )
  const status = 'accepted'
  const reason = hasReviewer
    ? 'no review dates but a reviewer is assigned (was in_review)'
    : 'no review dates and no reviewer assigned (was new)'
  const systemEntry = {
    completedBy: SYSTEM_ACTOR,
    completedAt: new Date(),
    status,
    comment:
      hasReviewer || hasPublishDate
        ? SYSTEM_REVIEW_COMMENT
        : SYSTEM_LOOKS_REJECTED_COMMENT
  }
  systemReviewCache.set(row, systemEntry)
  console.log(
    `Technical review needed for legacy appliance ${row['Appliance ID']}: ${reason}` +
      `${hasPublishDate ? '' : ', no country has a publish date'} - ` +
      `using ${status} by System, isVisibleToPublic: false, note added to legacy.comments`
  )
  recordMigrationIssue(
    `No review dates, accepted by System and hidden (${reason})`,
    row['Appliance ID']
  )

  return review(status, systemEntry)
}

// Same-day entries keep the natural order of the process
const ACTION_ORDER = [
  'rejectedAtApplication',
  'acceptedAtApplication',
  'sentForCertification',
  'certified',
  'uncertified'
]

// Oldest first so insertion order follows the dates; undated entries go last
function sortActionsByDate(actions) {
  return [...actions].sort((a, b) => {
    if (a.completedAt === null || b.completedAt === null) {
      return (a.completedAt === null) - (b.completedAt === null)
    }
    return (
      a.completedAt - b.completedAt ||
      ACTION_ORDER.indexOf(a.action) - ACTION_ORDER.indexOf(b.action)
    )
  })
}

function transformToFuel(row) {
  const certifications = buildCertifications(row)
  const technicalReview = buildTechnicalReview(row, certifications)

  // Countries with no decision (Draft, empty, other): 'awaiting_decision' once the
  // technical review is accepted, otherwise they stay 'new'
  for (const certification of Object.values(certifications)) {
    if (certification.status === null) {
      certification.status =
        technicalReview.status === 'accepted' ? 'awaiting_decision' : 'new'
    }
  }

  const needsSystemReview = systemReviewCache.has(row)

  const fuel = {
    isMSF: isMSFAppliance(row['England Statutory Instruments']),
    // Company details
    companyName: row['Manufacturer Name'],
    isUkBased: undefined, // TODO: add row mapping
    companyFullAddress: row['Manufacturer Address'],
    companyAddress: undefined, // TODO: add row mapping
    companyContact: undefined, // TODO: add row mapping
    responsiblePerson: undefined, // TODO: add row mapping
    // Fuel application fields
    hasCustomerComplaintsSystem: undefined, // TODO: add row mapping
    fuelBagging: undefined, // TODO: add row mapping
    supplierType: undefined, // TODO: add row mapping
    brandName: undefined, // TODO: add row mapping
    additionalBrandNames: undefined, // TODO: add row mapping
    hasAdditionalBrandNames: undefined, // TODO: add row mapping
    originalFuel: undefined, // TODO: add row mapping
    fuelDescription: undefined, // TODO: add row mapping
    manufacturingProcess: undefined, // TODO: add row mapping
    hasQualityControlSystem: undefined, // TODO: add row mapping
    additionalConditions: row['Additional Condition Comments'],
    // Legacy metadata
    isLegacyRecord: true,
    legacy: {
      fuelId: row['Fuel ID'],
      comments: [
        systemReviewCache.get(row)?.comment ?? null,
        partialPublishTieRows.has(row) ? PARTIAL_PUBLISH_TIE_COMMENT : null
      ].filter(Boolean)
    },    
    // Reviews & Certifications
    ...certifications,
    technicalReview,
    // Earliest certification date across the countries; omitted when none is certified
    ...(earliestCertifiedDate(certifications) && {
      publishedDate: earliestCertifiedDate(certifications),
      certificationUpdatedAt: earliestCertifiedDate(certifications)
    }),
    // Status fields
    isVisibleToPublic: undefined, // TODO: add row mapping
    fuelStatus: undefined, // TODO: add row mapping (will be resolved below)
    
    updatedAt: new Date(),
    createdAt: new Date()
  }

  // Same rule the app uses after a review or certification change
  Object.assign(
    fuel,
    resolveStatusUpdate(fuel, 'fuelStatus', fuel.technicalReview.status)
  )

  // The shared rule resets visibility to true when nothing is certified, so apply this last
  // (not for rejected: rejection already keeps it off the public list)
  if (needsSystemReview && fuel.technicalReview.status === 'accepted') {
    fuel.isVisibleToPublic = false
  }

  // Same-day approve/reject clash: visibility follows the publish-date scenario
  if (identicalDateTieCache.has(row)) {
    fuel.isVisibleToPublic = identicalDateTieCache.get(row)
  }

  return fuel
}

/**
 * Sample data generators
 */
function getSampleAppliance() {
  return {
    applianceId: 'APP001',
    manufacturer: 'Stoves LTD',
    manufacturerAddress: '24 Bowerfield Lane Newcastle NE638BO',
    manufacturerContactName: 'Joe Bloggs',
    manufacturerContactEmail: 'Joe.bloggs@gmail.com',
    manufacturerAlternateEmail: 'Joe.bloggs2@gmail.com',
    manufacturerPhone: '7846638263',
    modelName: 'Hot Stove 89',
    modelNumber: 'AHS231',
    applianceType: 'Stove',
    isVariant: 'Yes',
    existingAuthorisedAppliance: 'Hot Stove 88',
    nominalOutput: '12',
    allowedFuels: 'Wood Logs, Wood Pellets',
    permittedFuels: 'FUEL001, FUEL002',
    instructionManualTitle: 'Stove manual instructions',
    instructionManualDate: '01/07/2024',
    instructionManualReference: 'Issue 08',
    additionalConditions:
      'Must be fitted with the supplied secondary air control limiters',
    submittedBy: 'Phil Mitchell',
    approvedBy: 'Bruce Lee',
    publishedDate: '04/02/2025'
  }
}

function getSampleFuel() {
  return {
    fuelId: 'FUEL001',
    manufacturerName: 'Fuels Company Ltd',
    manufacturerAddress: '24 Bowerfield Lane Newcastle NE638BO',
    manufacturerContactName: 'Joe Bloggs',
    manufacturerContactEmail: 'Joe.bloggs@gmail.com',
    manufacturerAlternateEmail: 'Joe.bloggs2@gmail.com',
    manufacturerPhone: '7846638263',
    representativeName: 'Simon Gates',
    representativeEmail: 'Simon.Gates@FuelsLTD.com',
    hasCustomerComplaints: 'No',
    qualityControlSystem: 'ISO 9001 certified',
    certificationScheme: 'Fuel authorisation under the Clean Air Act 1993',
    fuelName: 'Eco Briquettes Premium',
    fuelBagging: 'Bagged',
    isBaggedAtSource: 'Yes',
    appearance: 'Pillow-shaped briquettes with single line indentation',
    weight: 'Average weight of 125 to 135 grams per briquette',
    composition: 'Anthracite fines (60% to 80%)',
    sulphurContent: '20',
    manufacturingProcess:
      'Roll pressing and heat treatment at 300 degrees celsius',
    isRebrandedProduct: 'No',
    hasChangedFromOriginal: 'No',
    brandNames: 'Fuel brand 1, Fuel brand 2'
  }
}
