import {
  APPLIANCES_COLLECTION,
  FUELS_COLLECTION
} from '../constants/collections.js'
/**
 * Entity Configuration
 * Excel -> DB mapping for every importable entity.
 *
 * Sections, in order:
 *   1. SHARED          - used by both appliances and fuels
 *   2. APPLIANCES ONLY - transform, row ordering, action history
 *   3. FUELS ONLY      - transform, address, action history
 *   4. ENTITY_CONFIG   - wires the above into the importer
 *
 * No console output lives here: all dry-run feedback is in
 * src/migrations/migration-feedback.js (temporary, safe to delete later).
 */

import { generateNextId, generateSecureId } from './data-transformer.js'
import { actionWording } from '../schemas/action-schema.js'
import { resolveStatusUpdate } from './item-status.js'
import {
  reportDraftCountry,
  reportIdenticalReviewDates,
  reportReplacedDate,
  reportSuperscriptRemoved,
  reportSystemReview,
  reportUncertifiedWithoutRejectDate,
  reportUnrecognisedDate
} from '../../migrations/migration-feedback.js'

export const ENTITY_TYPES = {
  APPLIANCES: 'appliances',
  FUELS: 'fuels'
}

// ============================================================================
// 1. SHARED (appliances + fuels)
// ============================================================================

// ---- Cell parsing ----

const hasValue = (value) => String(value ?? '').trim() !== ''

// Each comment starts with a bracketed date/time stamp, e.g. [21/10/2015 14:32]
const COMMENT_START = /(?=\[\s*\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}[^\]\n]*\])/

function splitComments(value) {
  return String(value ?? '')
    .split(COMMENT_START)
    .map((comment) => comment.trim())
    .filter(Boolean)
}

// Splits a cell of IDs separated by commas, semicolons or line breaks
function splitIds(value) {
  return String(value ?? '')
    .split(/[,;\n]/)
    .map((id) => id.trim())
    .filter(Boolean)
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

// ISO 8601 UTC string for a date column, or null when empty/unreadable
function parseDateColumn(row, column) {
  const raw = row[column]
  const { iso, replaced } = parseDate(raw)
  const legacyId = row['Appliance ID'] ?? row['Fuel ID']
  if (raw && !iso) {
    reportUnrecognisedDate(column, raw, legacyId)
  }
  if (replaced) {
    reportReplacedDate(column, legacyId)
  }
  return iso
}

// Day-level date (time dropped) as a Date at midnight UTC; null if absent or unreadable
function parseActionDate(row, column) {
  const iso = parseDateColumn(row, column)
  return iso ? new Date(iso.slice(0, 10)) : null
}

// ---- Legacy users ----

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

const toReviewedBy = (actor) =>
  actor
    ? { name: actor.name, ...(actor.email && { email: actor.email }) }
    : null

// ---- Country certifications (<Country> Status/User/Assigned/Approve/Publish Date) ----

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

// 'Draft (10)', empty and any other status have no mapping (null); applyDefaultCountryStatuses
// sets them once the technical review is known
const COUNTRY_STATUSES = {
  'Published (600)': 'certified',
  'Rejected by DA (80)': 'uncertified',
  'Awaiting Review (20)': 'awaiting_decision'
}

const isDraft = (row, country) =>
  String(row[`${country.prefix} Status`] ?? '').trim() === 'Draft (10)'

const hasAnyPublishDate = (row) =>
  COUNTRIES.some((country) => hasValue(row[`${country.prefix} Publish Date`]))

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
    // Approve/Assigned Date; when Publish Date is empty it stays null and the console
    // feedback lists the row with those dates so you can choose.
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

function buildCertifications(row) {
  return Object.fromEntries(
    COUNTRIES.map((country) => [
      country.field,
      buildCertification(row, country)
    ])
  )
}

// Countries with no decision: 'awaiting_decision' once the technical review is accepted,
// otherwise they stay 'new'
function applyDefaultCountryStatuses(certifications, technicalReview) {
  for (const certification of Object.values(certifications)) {
    if (certification.status === null) {
      certification.status =
        technicalReview.status === 'accepted' ? 'awaiting_decision' : 'new'
    }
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

// ---- Technical review (Reviewer columns) ----
// Reviewer columns are parsed once per row and cached so the action history and the
// technicalReview agree and date warnings are not repeated. Flags raised while deciding
// (hidden from public, notes for HETAS) are kept per row and read back by the helpers below.

const SYSTEM_ACTOR = { name: 'System', type: 'system' }
const NEEDS_REVIEW_COMMENT =
  'This record has been hidden and needs review. Some technical review and certification dates may be missing or need correction.'
const LOOKS_REJECTED_COMMENT =
  'This record has been set to Accepted by the system but it looks like a rejected record as there are no review dates, no reviewer assigned and no country has a publish date. Please check if this appliance should be accepted, certified in any countries and therefore be live.'

const reviewCache = new WeakMap()
// Same-day approve/reject clash: visibility decided by the publish-date scenario
const sameDayVisibility = new WeakMap()
const partialPublishDateRows = new WeakSet()
// Decided by 'System' because the sheet holds no review at all
const systemReviewCache = new WeakMap()

// Notes added to legacy.comments when the record was hidden for a check
const reviewComments = (row) => [
  systemReviewCache.get(row)?.comment ?? null,
  partialPublishDateRows.has(row) ? NEEDS_REVIEW_COMMENT : null
]

// Rejected/Accepted at application from the Reviewer columns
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

// Rejected and Accepted on the same day (or an unreadable date) cannot be told apart, so the
// country Publish Dates decide: none -> rejected; all -> accepted and visible;
// some -> accepted, hidden and flagged for a check.
function resolveSameDayReview(row, rejected, accepted) {
  const countriesWithDates = COUNTRIES.filter((country) =>
    hasValue(row[`${country.prefix} Publish Date`])
  ).length

  const finalStatus = countriesWithDates === 0 ? 'rejected' : 'accepted'
  const isVisibleToPublic = countriesWithDates === COUNTRIES.length

  reportIdenticalReviewDates({
    row,
    rejected,
    accepted,
    countries: COUNTRIES,
    isVisibleToPublic,
    finalStatus
  })

  if (!isVisibleToPublic) {
    sameDayVisibility.set(row, false)
    if (countriesWithDates > 0) {
      partialPublishDateRows.add(row)
    }
  }

  return finalStatus
}

// No review dates and not certified anywhere ('in_review' or 'new'): decided by 'System' and
// hidden from the public until HETAS checks the record. When no reviewer is assigned and no
// country has a publish date it still counts as accepted, with a comment asking HETAS to
// check it as it looks like a rejected record.
function buildSystemReview(row) {
  const hasReviewer = hasValue(row['Reviewer Assign Date'])
  const hasPublishDate = hasAnyPublishDate(row)
  const status = 'accepted'
  const reason = hasReviewer
    ? 'no review dates but a reviewer is assigned (was in_review)'
    : 'no review dates and no reviewer assigned (was new)'

  const entry = {
    completedBy: SYSTEM_ACTOR,
    completedAt: new Date(),
    status,
    comment:
      hasReviewer || hasPublishDate
        ? NEEDS_REVIEW_COMMENT
        : LOOKS_REJECTED_COMMENT
  }
  systemReviewCache.set(row, entry)
  reportSystemReview({ row, reason, hasPublishDate, status })
  return entry
}

// technicalReview is the latest of the Rejected/Accepted entries, by date. Same-day clashes
// are settled by resolveSameDayReview. No review entry: 'accepted' if certified in any country
// (earliest certification date), otherwise decided by System (buildSystemReview).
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
      return resolveSameDayReview(row, rejected, accepted) === 'rejected'
        ? review('rejected', rejected)
        : review('accepted', accepted)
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

  return review('accepted', buildSystemReview(row))
}

// ---- Parts of the document built the same way for both entities ----

// Certifications, technical review and the fields derived from them
function buildReviewState(row) {
  const certifications = buildCertifications(row)
  const technicalReview = buildTechnicalReview(row, certifications)
  applyDefaultCountryStatuses(certifications, technicalReview)

  const publishedDate = earliestCertifiedDate(certifications)
  return {
    certifications,
    technicalReview,
    // Earliest certification date across the countries; omitted when none is certified
    publishedFields: publishedDate
      ? { publishedDate, certificationUpdatedAt: publishedDate }
      : {}
  }
}

// legacy.applicationId / comments / linkedApplicationIds
function buildLegacyDetails(row) {
  return {
    applicationId: row['Application Number'],
    comments: [
      ...splitComments(row['Comments']),
      row['Additional Comments']?.trim(),
      ...reviewComments(row)
    ].filter(Boolean),
    linkedApplicationIds: splitIds(row['Linked Applications'])
  }
}

// Status fields and public visibility, once the item is otherwise complete.
// statusField is 'applianceStatus' or 'fuelStatus'.
function applyStatusAndVisibility(item, statusField, row) {
  // Same rule the app uses after a review or certification change
  Object.assign(
    item,
    resolveStatusUpdate(item, statusField, item.technicalReview.status)
  )

  // The shared rule resets visibility to true when nothing is certified, so apply this last
  // (not for rejected: rejection already keeps it off the public list)
  if (
    systemReviewCache.has(row) &&
    item.technicalReview.status === 'accepted'
  ) {
    item.isVisibleToPublic = false
  }

  // Same-day approve/reject clash: visibility follows the publish-date scenario
  if (sameDayVisibility.has(row)) {
    item.isVisibleToPublic = sameDayVisibility.get(row)
  }
}

// ---- Action history (Actions collection) ----

const LEGACY_ID_COLUMN = { appliance: 'Appliance ID', fuel: 'Fuel ID' }

// Same-day entries keep the natural order of the process
const ACTION_ORDER = [
  'rejectedAtApplication',
  'acceptedAtApplication',
  'sentForCertification',
  'certified',
  'uncertified'
]

function actionEntry(
  itemId,
  action,
  completedBy,
  completedAt,
  itemType,
  country
) {
  return {
    id: `ACT-${generateSecureId()}`,
    itemId,
    itemType,
    action,
    description: actionWording[action](country?.label),
    ...(country && { country: country.slug }),
    completedBy,
    completedAt,
    isLegacyRecord: true
  }
}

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

// Rejected/accepted at application, from the Reviewer columns or the System review
function buildReviewActions(row, item, itemType) {
  const { rejected, accepted } = reviewEntries(row)
  const actions = []
  const add = (action, entry) =>
    actions.push(
      actionEntry(
        item.id,
        action,
        entry.completedBy,
        entry.completedAt,
        itemType
      )
    )

  // TODO double check: the spec only asks for 'Rejected at application' when an approve date
  // also exists; it is created for a reject date on its own too.
  if (rejected) {
    add('rejectedAtApplication', rejected)
  }
  if (accepted) {
    add('acceptedAtApplication', accepted)
  }

  const systemReview = systemReviewCache.get(row)
  if (systemReview) {
    add(
      systemReview.status === 'rejected'
        ? 'rejectedAtApplication'
        : 'acceptedAtApplication',
      systemReview
    )
  }
  return actions
}

// Country actions: sent for certification, then certified or uncertified.
// Draft ('Draft (10)') countries get no certified/uncertified entry; they are saved as 'new'.
function buildCountryActions(row, item, itemType) {
  const reviewer = legacyActor(row)
  const legacyId = row[LEGACY_ID_COLUMN[itemType]]
  const actions = []

  for (const country of COUNTRIES) {
    const certification = item[country.field]
    const add = (action, completedBy, completedAt) =>
      actions.push(
        actionEntry(
          item.id,
          action,
          completedBy,
          completedAt,
          itemType,
          country
        )
      )

    if (isDraft(row, country)) {
      reportDraftCountry(itemType, row, country, legacyId)
    }

    if (hasValue(row[`${country.prefix} Assigned Date`])) {
      add(
        'sentForCertification',
        reviewer,
        parseActionDate(row, `${country.prefix} Assigned Date`)
      )
    }

    const decidedBy = certification.decidedBy && {
      ...certification.decidedBy,
      type: 'user'
    }

    if (certification.status === 'certified') {
      add('certified', decidedBy, certification.firstCertifiedAt)
    }

    if (certification.status === 'uncertified') {
      // Date is the country Publish Date only (see buildCertification)
      if (!certification.decidedAt) {
        reportUncertifiedWithoutRejectDate(itemType, row, country, legacyId)
      }
      add('uncertified', decidedBy, certification.decidedAt)
    }
  }

  return actions
}

// Action history entries for a migrated item, in the order they should be inserted.
// Unreadable dates are kept as null so the item and its history still import.
function buildItemActions(row, item, itemType) {
  return sortActionsByDate([
    ...buildReviewActions(row, item, itemType),
    ...buildCountryActions(row, item, itemType)
  ])
}

// ============================================================================
// 2. APPLIANCES ONLY
// ============================================================================

const SUPERSCRIPT_DIGITS = /[\u00B2\u00B3\u00B9\u2070\u2074-\u2079]/g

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

const normaliseFuelTypes = (fuelTypes) =>
  String(fuelTypes ?? '')
    .trim()
    .toLowerCase()

const isMultifuelAppliance = (fuelTypes) =>
  normaliseFuelTypes(fuelTypes) === 'multifuel'

const isPermittedToBurnWood = (fuelTypes) =>
  ['wood based', 'wood pellets', 'multifuel'].includes(
    normaliseFuelTypes(fuelTypes)
  )

function cleanPermittedFuels(row) {
  const raw = row['Permitted Fuels']
  const clean = raw?.replace(SUPERSCRIPT_DIGITS, '')
  if (raw !== clean) {
    reportSuperscriptRemoved(row['Appliance ID'], raw, clean)
  }
  return clean
}

// Returning null tells the importer to skip this record
function transformToAppliance(row) {
  let modelName = row['Appliance Name (Title)']
  if (modelName?.trim().toUpperCase() === 'TEST') {
    return null
  }

  const manualPublicationDate = parseDateColumn(row, 'Instructions Manual Date')
  const servicingPublicationDate = parseDateColumn(row, 'Servicing Manual Date')
  const permittedFuels = cleanPermittedFuels(row)
  const { certifications, technicalReview, publishedFields } =
    buildReviewState(row)

  // Add "(Draft)" suffix if any country has draft status
  if (COUNTRIES.some((country) => isDraft(row, country))) {
    modelName = `${modelName} (Draft)`
  }

  const appliance = {
    isLegacyRecord: true,
    legacy: {
      applianceId: row['Appliance ID'],
      postId: row['Post ID']?.trim() || undefined,
      ...buildLegacyDetails(row)
    },
    modelName,
    modelNumber: null,
    companyName: row['Manufacturer Name'],
    companyFullAddress: row['Manufacturer Address'],
    // Need to come back to after collidate the SQS and appliance application chages
    applianceType: row['Appliance Types'],
    nominalOutput:
      Number.parseFloat(row['Output Value']) === 0 ? null : row['Output Value'],
    // TODO: check how the superscript numbers appear in the Excel source (Unicode characters vs rich-text formatting)
    permittedFuels,
    // 'Fuel Types' is not stored; it only drives these two flags
    isMultifuelAppliance: isMultifuelAppliance(row['Fuel Types']),
    isPermittedToBurnWood: isPermittedToBurnWood(row['Fuel Types']),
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
    ...publishedFields,
    updatedAt: new Date(),
    createdAt: new Date()
  }

  applyStatusAndVisibility(appliance, 'applianceStatus', row)
  return appliance
}

const buildApplianceActions = (row, appliance) =>
  buildItemActions(row, appliance, 'appliance')

// ============================================================================
// 3. FUELS ONLY
// ============================================================================

const FUEL_ADDRESS_COLUMNS = [
  'Manufacturer Address 1',
  'Manufacturer Address 2',
  'Manufacturer Address 3',
  'Manufacturer Address 4',
  'Manufacturer Town / City',
  'Manufacturer County',
  'Manufacturer Postcode',
  'Manufacturer Country'
]

const isMSF = (englandStatutoryInstruments) =>
  String(englandStatutoryInstruments ?? '')
    .trim()
    .includes('Footnote 8')

// One line per non-blank column, trailing commas removed
function buildFuelAddress(row) {
  const lines = FUEL_ADDRESS_COLUMNS.map((column) =>
    String(row[column] ?? '')
      .trim()
      .replace(/[\s,]+$/, '')
  ).filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : undefined
}

function transformToFuel(row) {
  const { certifications, technicalReview, publishedFields } =
    buildReviewState(row)

  const fuel = {
    isMSF: isMSF(row['England Statutory Instruments']),
    companyName: row['Manufacturer Name'],
    companyFullAddress: buildFuelAddress(row),
    hasCustomerComplaintsSystem: undefined, // TODO: add row mapping
    fuelBagging: undefined, // TODO: add row mapping
    // Instructed column was 'Fuel Name (Title)', but the sheet has no such column; 'Product name' is used
    brandName: row['Product name'],
    // Instructed columns are kept below for reference; the sheet uses the current headers instead
    fuelDescription: {
      // appearance: row['Point C (Manufacturing Process)'],
      appearance: row['Appearance'],
      // weight: row['Point D (Form Description)'],
      weight: row['Weight'],
      // composition: row['Point A (Fuel Name / Description)'],
      composition: row['Composition'],
      // sulphurContent: row['Point E (Unit Weight)']
      sulphurContent: row['Sulphur content']
    },
    // manufacturingProcess: row['Point B (Product composition)'],
    manufacturingProcess: row['Manufacturing Process'],
    additionalConditions: row['Additional Condition Comments'],
    isLegacyRecord: true,
    legacy: {
      fuelId: row['Fuel ID'],
      ...buildLegacyDetails(row)
    },
    ...certifications,
    technicalReview,
    ...publishedFields,
    updatedAt: new Date(),
    createdAt: new Date()
  }

  applyStatusAndVisibility(fuel, 'fuelStatus', row)
  return fuel
}

const buildFuelActions = (row, fuel) => buildItemActions(row, fuel, 'fuel')

// ============================================================================
// 4. ENTITY_CONFIG
// ============================================================================

export const ENTITY_CONFIG = {
  [ENTITY_TYPES.APPLIANCES]: {
    collectionName: APPLIANCES_COLLECTION,
    defaultSheetName: 'Appliances',
    uniqueKey: 'id',
    // The importer assigns id in sheet order, continuing the sequence from the last existing id
    generateId: ({ lastId }) => generateNextId(lastId),
    idPattern: /^\d{4}-\d+$/,
    // Rerun key: a unique Excel column (stored on the record) used to find an
    // already-imported record, so a rerun updates it instead of inserting a duplicate
    rerunKeyField: 'legacy.postId',
    rerunKeyColumn: 'Post ID',
    compareRows: compareByApplianceId,
    transform: transformToAppliance,
    buildActions: buildApplianceActions
  },
  [ENTITY_TYPES.FUELS]: {
    collectionName: FUELS_COLLECTION,
    defaultSheetName: 'Fuels',
    uniqueKey: 'id',
    // For fuels: extract numeric part from Excel fuel ID, subtract 1, then generateNextId increments it back
    generateId: ({ row }) => {
      const excelId = row?.['Fuel ID']
      if (!excelId) return null
      const numeric =
        Number.parseInt(String(excelId).replace(/\D/g, ''), 10) || 0
      const prior = Math.max(0, numeric - 1)
      return generateNextId(`0000-${prior}`)
    },
    idPattern: /^\d{4}-\d+$/,
    transform: transformToFuel,
    buildActions: buildFuelActions
  }
}
