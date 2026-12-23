import { ITEM_STATUS } from '../common/constants/statuses.js'
import { FUELS_COLLECTION } from '../common/constants/collections.js'
import {
  generateNextId,
  getFullAddress,
  toDotted
} from '../common/helpers/data-transformer.js'
import {
  findCertified,
  findLastCertifiedDate,
  findNotYetNotifiedCountries,
  mapCertifications
} from '../common/helpers/certification.js'
import {
  ensureLogger,
  getCompleteApplicationIds,
  buildAdminSearchQuery,
  fetchPaginatedAdminItems,
  FUEL_NOT_FOUND,
  ID_PATTERN,
  notFoundResult
} from '../common/helpers/controller-utils.js'

/**
- Fuels Controller
- Business logic for fuel-related operations
 */

/**
- Create a new fuel
 */
async function createFuel(db, item, logger) {
  if (!db) {
    throw new Error('db is required')
  }
  if (!item) {
    throw new Error('item is required')
  }
  ensureLogger(logger)
  try {
    const collection = db.collection(FUELS_COLLECTION)

    const now = new Date()

    // Generate ID if not provided, using chronological sequence
    let id = item.id
    if (!id) {
      const lastFuel = await collection.findOne(
        { id: { $regex: ID_PATTERN } },
        { sort: { _id: -1 }, projection: { id: 1 } }
      )
      id = generateNextId(lastFuel?.id)
    }

    // Build fuel document
    const fuel = {
      ...item,
      id,
      createdAt: item.createdAt || now,
      updatedAt: now
    }

    // Insert into database
    const result = await collection.insertOne(fuel)

    if (!result.acknowledged) {
      throw new Error('Failed to insert fuel')
    }

    logger.info(`Fuel created: ${fuel.id}`)

    return {
      success: true,
      message: 'Fuel created successfully',
      data: fuel,
      _id: result.insertedId
    }
  } catch (error) {
    logger.error(error, 'Failed to create fuel')
    throw error
  }
}

// --- Mapping helpers ---
// Returns full detail object for single item views
function mapFuelDetail(item) {
  return {
    ...item,
    authorisedIn: findCertified(item),
    lastUpdatedDate: findLastCertifiedDate(item),
    name: item.brandName,
    id: item.id,
    manufacturer: item.companyName,
    fullAddress: getFullAddress(item)
  }
}

// Returns summary object for list views
function mapFuelSummary(item) {
  return {
    name: item.brandName,
    id: item.id,
    manufacturer: item.companyName,
    authorisedIn: findCertified(item),
    lastUpdatedDate: findLastCertifiedDate(item)
  }
}

async function getAllFuels(db, logger) {
  ensureLogger(logger)
  try {
    const collection = db.collection(FUELS_COLLECTION)

    // Visibility is derived from review and certification outcomes when a
    // fuel's status is calculated, so it is the only condition needed here.
    const fuels = await collection.find({ isVisibleToPublic: true }).toArray()

    return {
      success: true,
      data: fuels.map(mapFuelSummary)
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch fuels')
    throw error
  }
}

/**
- Admin: list and search fuels by brand name or ID with status filtering and pagination
 */
async function getAdminFuels(
  db,
  { query = '', page = 1, limit = 20, statuses = [] } = {},
  logger
) {
  ensureLogger(logger)
  try {
    const completeAppIds = await getCompleteApplicationIds(db)
    const searchQuery = buildAdminSearchQuery(completeAppIds, {
      query,
      statuses,
      searchFields: ['brandName', 'additionalBrandNames', 'id'],
      statusField: 'fuelStatus'
    })

    return await fetchPaginatedAdminItems(
      db.collection(FUELS_COLLECTION),
      searchQuery,
      {
        page,
        limit,
        mapItem: (item) => ({
          id: item.id || '',
          brandName: item.brandName || '',
          status: item.fuelStatus || ITEM_STATUS.PENDING
        })
      }
    )
  } catch (error) {
    logger.error(error, 'Failed to fetch admin fuels')
    throw error
  }
}

/**
- Find a single fuel by ID
 */
async function getFuelById(db, fuelId, logger) {
  ensureLogger(logger)
  try {
    const collection = db.collection(FUELS_COLLECTION)
    const item = await collection.findOne({ id: fuelId })

    if (!item) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    return {
      success: true,
      data: mapFuelDetail(item)
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch fuel')
    throw error
  }
}

// PATCH validation skips schema defaults, so derive the flag here.
function withDerivedFlags(updates) {
  if (
    !('additionalBrandNames' in updates) ||
    'hasAdditionalBrandNames' in updates
  ) {
    return updates
  }
  return {
    ...updates,
    hasAdditionalBrandNames: Boolean(updates.additionalBrandNames?.trim())
  }
}

const isPlainObjectValue = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// Dotted $set cannot create sub-fields inside a stored null (e.g. fuelDescription on a rebrand).
async function initialiseNullObjects(collection, fuelId, changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (isPlainObjectValue(value)) {
      await collection.updateOne(
        { id: fuelId, [key]: null },
        { $set: { [key]: {} } }
      )
    }
  }
}

/**
- Update a fuel
 */
async function updateFuel(db, fuelId, updates, logger) {
  ensureLogger(logger)
  try {
    const collection = db.collection(FUELS_COLLECTION)
    const now = new Date()
    const changes = withDerivedFlags(updates)
    await initialiseNullObjects(collection, fuelId, changes)
    const result = await collection.updateOne(
      { id: fuelId },
      { $set: { ...toDotted(changes), updatedAt: now } }
    )
    if (result.matchedCount === 0) {
      return notFoundResult(FUEL_NOT_FOUND)
    }
    const updated = await collection.findOne({ id: fuelId })
    return { updated }
  } catch (error) {
    logger.error(error, 'Failed to update fuel')
    throw error
  }
}

/**
- Delete a fuel
 */
async function deleteFuel(db, fuelId, logger) {
  ensureLogger(logger)
  try {
    const collection = db.collection(FUELS_COLLECTION)
    const result = await collection.deleteOne({ id: fuelId })
    if (result.deletedCount === 0) {
      return notFoundResult(FUEL_NOT_FOUND)
    }
    return { deleted: true }
  } catch (error) {
    logger.error(error, 'Failed to delete fuel')
    throw error
  }
}

// Test results are optional at application stage: true only if a value was entered.
// Anything other than an object (string, array, number) is treated as not entered.
const hasTestResults = (testResults) =>
  typeof testResults === 'object' &&
  testResults !== null &&
  !Array.isArray(testResults) &&
  Object.values(testResults).some(
    (value) => value !== null && value !== undefined
  )

// Legacy records were migrated without going through the new application process, so
// (as for appliances) the frontend uses legacy.applicationId for them. Always returned
// as an object so the frontend needs no null checks.
function getLegacyFuelDetails(item) {
  const legacy = item.legacy ?? {}

  return {
    isLegacyRecord: item.isLegacyRecord ?? false,
    legacy: {
      applicationId: legacy.applicationId ?? null,
      comments: Array.isArray(legacy.comments) ? legacy.comments : []
    }
  }
}

const ADMIN_FUEL_PROJECTION = {
  _id: 0,
  id: 1,
  brandName: 1,
  applicationId: 1,
  supplierType: 1,
  isLegacyRecord: 1,
  legacy: 1,
  isVisibleToPublic: 1,
  englandCertification: 1,
  scotlandCertification: 1,
  walesCertification: 1,
  nIrelandCertification: 1,
  fuelStatus: 1,
  technicalReview: 1,
  testResults: 1,
  additionalBrandNames: 1,
  originalFuel: 1,
  fuelDescription: 1,
  manufacturingProcess: 1,
  hasQualityControlSystem: 1
}

// Stored as a comma-separated string; tolerate an array too.
const toBrandNameList = (value) =>
  (Array.isArray(value) ? value : String(value ?? '').split(','))
    .map((name) => String(name).trim())
    .filter(Boolean)

function getOriginalFuel(item) {
  const {
    manufacturer = null,
    name = null,
    isChangedOrMixed = null,
    changes = null
  } = item.originalFuel ?? {}

  return { manufacturer, name, isChangedOrMixed, changes }
}

function getFuelDescription(item) {
  const {
    appearance = null,
    weight = null,
    composition = null,
    sulphurContent = null
  } = item.fuelDescription ?? {}

  return { appearance, weight, composition, sulphurContent }
}

// Always returns every field (null when missing, [] for no names) so the frontend only maps labels.
function getFuelDetailsFields(item) {
  return {
    additionalBrandNames: toBrandNameList(item.additionalBrandNames),
    originalFuel: getOriginalFuel(item),
    fuelDescription: getFuelDescription(item),
    manufacturingProcess: item.manufacturingProcess ?? null,
    hasQualityControlSystem: item.hasQualityControlSystem ?? null
  }
}

/**
 * Admin: get a single fuel record for the admin frontend.
 * The response is fully normalised so the frontend only maps values to labels.
 */
async function getAdminFuelById(db, id, logger) {
  ensureLogger(logger)
  try {
    const item = await db.collection(FUELS_COLLECTION).findOne(
      { id },
      {
        projection: ADMIN_FUEL_PROJECTION
      }
    )

    if (!item) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    // Writes default fuelStatus to 'pending', so a missing value signals bad data.
    if (!item.fuelStatus) {
      logger.error(
        `Fuel ${id} is missing fuelStatus, frontend will default to pending`
      )
    }

    if (findNotYetNotifiedCountries(item).length > 0) {
      logger.warn(
        `Fuel ${id} has countries that have not been notified that a decision is required`
      )
    }

    return {
      success: true,
      data: {
        id: item.id ?? id,
        name: item.brandName ?? '',
        applicationId: item.applicationId ?? null,
        ...getLegacyFuelDetails(item),
        ...getFuelDetailsFields(item),
        supplierType: item.supplierType ?? null,
        status: item.fuelStatus,
        certifications: mapCertifications(item),
        canTogglePublicVisibility: findCertified(item).length > 0,
        isVisibleToPublic: item.isVisibleToPublic !== false,
        technicalReview: item.technicalReview ?? null,
        hasTestResults: hasTestResults(item.testResults),
        testResults: item.testResults ?? null
      }
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch admin fuel')
    throw error
  }
}

export {
  getAdminFuelById,
  createFuel,
  getAllFuels,
  getAdminFuels,
  getFuelById,
  updateFuel,
  deleteFuel
}
