import {
  APPLICATION_STATUS,
  REVIEW_STATUS
} from '../common/constants/statuses.js'
import {
  APPLIANCES_COLLECTION,
  APPLICATIONS_COLLECTION,
  FUELS_COLLECTION
} from '../common/constants/collections.js'
import {
  generateNextId,
  getFullAddress
} from '../common/helpers/data-transformer.js'
import {
  countOutstandingItems,
  groupItemsByTechReviewStatus,
  isApplicationReviewComplete
} from '../common/helpers/review-status.js'
import {
  getItemsCollectionName,
  getItemNameField,
  validateApplicationType,
  unknownTypeResponse
} from '../common/helpers/application-type.js'
import {
  ensureLogger,
  getCompleteApplicationIds,
  APPLICATION_NOT_FOUND,
  MONGO_ILLEGAL_OPERATION_CODE,
  ID_PATTERN,
  NEWEST_FIRST,
  notFoundResult
} from '../common/helpers/controller-utils.js'

function isTransactionUnsupported(error) {
  const message = (error.message || '').toLowerCase()
  return (
    message.includes('transaction') ||
    message.includes('replica set') ||
    message.includes('mongos') ||
    error.code === MONGO_ILLEGAL_OPERATION_CODE ||
    error.codeName === 'IllegalOperation'
  )
}

async function createApplication(client, db, payload, logger) {
  ensureLogger(logger)
  const session = client.startSession()

  try {
    return await session.withTransaction(async () => {
      return performApplicationInsert(db, payload, logger, session)
    })
  } catch (transactionError) {
    logger.error(
      {
        err: transactionError,
        code: transactionError.code,
        codeName: transactionError.codeName,
        errorLabels: transactionError.errorLabels
      },
      'Transaction attempt failed'
    )

    if (isTransactionUnsupported(transactionError)) {
      logger.warn(
        'Transactions not supported, falling back to direct operations'
      )
      return await performApplicationInsert(db, payload, logger, null)
    }
    throw transactionError
  } finally {
    await session.endSession()
  }
}

function buildApplication(applicationData, id) {
  const now = new Date()
  return {
    id,
    type: applicationData.type,
    status: applicationData.status || APPLICATION_STATUS.NEW,
    reviewedBy: applicationData.reviewedBy || null,
    submittedAt: applicationData.submittedAt
      ? new Date(applicationData.submittedAt)
      : null,
    referenceNumber: applicationData.referenceNumber,
    createdAt: applicationData.createdAt
      ? new Date(applicationData.createdAt)
      : now
  }
}

async function insertLinkedItems(
  db,
  items,
  applicationId,
  itemsCollectionName,
  logger,
  session
) {
  const itemsCollection = db.collection(itemsCollectionName)
  const insertOptions = session ? { session } : {}

  const lastItem = await itemsCollection.findOne(
    { id: { $regex: ID_PATTERN } },
    { sort: { _id: -1 }, projection: { id: 1 }, ...(session && { session }) }
  )
  let lastItemId = lastItem?.id
  const itemsToInsert = items.map((item) => {
    const id = item.id || generateNextId(lastItemId)
    lastItemId = id
    // Items that failed schema validation are saved without defaults, so make sure a review status exists
    return {
      ...item,
      id,
      applicationId,
      technicalReview: { status: REVIEW_STATUS.NEW, ...item.technicalReview }
    }
  })

  const itemsResult = await itemsCollection.insertMany(
    itemsToInsert,
    insertOptions
  )

  logger.info(
    {
      acknowledged: itemsResult.acknowledged,
      insertedIdCount: Object.keys(itemsResult.insertedIds || {}).length
    },
    `${itemsCollectionName} insertMany result`
  )

  if (!itemsResult.acknowledged) {
    throw new Error(`MongoDB did not acknowledge ${itemsCollectionName} insert`)
  }

  return itemsToInsert.map((item, index) => {
    const result = { ...item }
    if (itemsResult.insertedIds?.[index]) {
      result._id = itemsResult.insertedIds[index]
    }
    return result
  })
}

async function performApplicationInsert(db, payload, logger, session) {
  const { appliances, fuels, ...applicationData } = payload
  const itemsKey = applicationData.type === 'fuel' ? 'fuels' : 'appliances'
  const items = applicationData.type === 'fuel' ? fuels : appliances

  const appCollection = db.collection(APPLICATIONS_COLLECTION)
  const itemsCollectionName = getItemsCollectionName(applicationData.type)

  const lastApplication = await appCollection.findOne(
    { id: { $regex: ID_PATTERN }, type: applicationData.type },
    { sort: { _id: -1 }, projection: { id: 1 }, ...(session && { session }) }
  )
  const applicationId = generateNextId(lastApplication?.id)
  const application = buildApplication(applicationData, applicationId)

  const insertOptions = session ? { session } : {}
  const appResult = await appCollection.insertOne(application, insertOptions)
  if (!appResult.insertedId) {
    throw new Error('Failed to insert application')
  }

  let savedItems = []
  if (Array.isArray(items) && items.length > 0) {
    savedItems = await insertLinkedItems(
      db,
      items,
      applicationId,
      itemsCollectionName,
      logger,
      session
    )
  }

  logger.info(
    `Application created: ${application.id} with ${savedItems.length} ${itemsCollectionName || 'items'}`
  )

  return {
    success: true,
    message: 'Application and linked items created successfully',
    data: { ...application, [itemsKey]: savedItems }
  }
}

async function applicationExistsByReference(db, referenceNumber) {
  if (!referenceNumber) {
    return false
  }
  const found = await db
    .collection(APPLICATIONS_COLLECTION)
    .findOne({ referenceNumber }, { projection: { _id: 1 } })
  return Boolean(found)
}

function findApplication(db, applicationId, type) {
  return db
    .collection(APPLICATIONS_COLLECTION)
    .findOne({ id: applicationId, ...(type && { type }) })
}

async function getAllApplications(db, _options, logger) {
  ensureLogger(logger)
  try {
    const applications = await db
      .collection(APPLICATIONS_COLLECTION)
      .find({})
      .sort(NEWEST_FIRST)
      .toArray()
    return {
      success: true,
      message: 'Applications retrieved successfully',
      data: applications
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch applications')
    throw error
  }
}

async function findLegacyReference(db, applicationId) {
  const legacyAppliance = await db
    .collection(APPLIANCES_COLLECTION)
    .findOne({ 'legacy.applicationId': applicationId })

  if (!legacyAppliance) {
    return null
  }

  return {
    id: applicationId,
    legacy: legacyAppliance.legacy,
    isLegacyReference: true,
    linkedItems: []
  }
}

async function loadLinkedItems(db, application, logger) {
  const collectionName = getItemsCollectionName(application.type)
  if (!collectionName) {
    logger.warn(`Unknown application type: ${application.type}`)
    return []
  }

  const items = await db
    .collection(collectionName)
    .find({ applicationId: application.id })
    .toArray()

  const nameField = getItemNameField(application.type)
  return nameField
    ? items.map((item) => ({ ...item, name: item[nameField] }))
    : items
}

function buildApplicationResponse(application, linkedItems, groupBy) {
  const isGrouped = groupBy === 'techReviewStatus'

  return {
    ...application,
    fullAddress: getFullAddress(linkedItems[0]),
    linkedItems: isGrouped
      ? groupItemsByTechReviewStatus(linkedItems)
      : linkedItems,
    ...(isGrouped && {
      applicationReviewComplete: isApplicationReviewComplete(linkedItems),
      outstandingItemCount: countOutstandingItems(linkedItems)
    })
  }
}

async function getApplicationById(db, applicationId, logger, groupBy) {
  ensureLogger(logger)
  try {
    const application = await findApplication(db, applicationId)

    if (!application) {
      const legacyReference = await findLegacyReference(db, applicationId)
      if (!legacyReference) {
        return notFoundResult(APPLICATION_NOT_FOUND)
      }
      return {
        success: true,
        message: 'Legacy application retrieved successfully',
        data: legacyReference
      }
    }

    const linkedItems = await loadLinkedItems(db, application, logger)

    return {
      success: true,
      message: 'Application retrieved successfully',
      data: buildApplicationResponse(application, linkedItems, groupBy)
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch application')
    throw error
  }
}

async function searchApplications(db, { query, page = 1, limit = 20 }, logger) {
  ensureLogger(logger)
  try {
    const skip = (page - 1) * limit
    const collection = db.collection(APPLICATIONS_COLLECTION)

    const searchQuery = {
      $or: [
        { status: { $regex: query, $options: 'i' } },
        { reviewedBy: { $regex: query, $options: 'i' } },
        { 'reviewedBy.name': { $regex: query, $options: 'i' } },
        { 'reviewedBy.email': { $regex: query, $options: 'i' } },
        { id: { $regex: query, $options: 'i' } }
      ]
    }

    const applications = await collection
      .find(searchQuery)
      .sort(NEWEST_FIRST)
      .skip(skip)
      .limit(limit)
      .toArray()

    const total = await collection.countDocuments(searchQuery)

    return {
      success: true,
      message: 'Applications search completed successfully',
      data: applications,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    }
  } catch (error) {
    logger.error(error, 'Failed to search applications')
    throw error
  }
}

const STATUS_TO_COUNT_KEY = {
  [APPLICATION_STATUS.NEW]: 'new',
  [APPLICATION_STATUS.IN_PROGRESS]: 'inProgress'
}

async function countApplicationsByStatus(db) {
  const counts = {
    appliance: { new: 0, inProgress: 0, records: 0 },
    fuel: { new: 0, inProgress: 0, records: 0 }
  }

  const rows = await db
    .collection(APPLICATIONS_COLLECTION)
    .aggregate([
      {
        $group: {
          _id: { type: '$type', status: '$status' },
          count: { $sum: 1 }
        }
      }
    ])
    .toArray()

  for (const {
    _id: { type, status },
    count
  } of rows) {
    const key = STATUS_TO_COUNT_KEY[status]
    if (counts[type] && key) {
      counts[type][key] = count
    }
  }

  return counts
}

async function countRecords(db) {
  const completeAppIds = await getCompleteApplicationIds(db)
  const filter = { applicationId: { $in: completeAppIds } }
  const appliancesCollection = db.collection(APPLIANCES_COLLECTION)

  const [appliances, fuels, legacyAppliances] = await Promise.all([
    appliancesCollection.countDocuments(filter),
    db.collection(FUELS_COLLECTION).countDocuments(filter),
    appliancesCollection.countDocuments({ isLegacyRecord: true })
  ])

  return { appliance: appliances + legacyAppliances, fuel: fuels }
}

async function getCounts(db, logger) {
  ensureLogger(logger)
  try {
    const applicationCounts = await countApplicationsByStatus(db)
    const records = await countRecords(db)

    applicationCounts.appliance.records = records.appliance
    applicationCounts.fuel.records = records.fuel

    return {
      success: true,
      message: 'Application counts retrieved successfully',
      data: applicationCounts
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch counts')
    throw error
  }
}

function groupByApplicationId(items) {
  const groups = new Map()
  for (const item of items) {
    const group = groups.get(item.applicationId)
    if (group) {
      group.push(item)
    } else {
      groups.set(item.applicationId, [item])
    }
  }
  return groups
}

async function getAllApplicationsWithAppliances(db, logger) {
  ensureLogger(logger)
  try {
    const [applications, allAppliances] = await Promise.all([
      db.collection(APPLICATIONS_COLLECTION).find({}).toArray(),
      db.collection(APPLIANCES_COLLECTION).find({}).toArray()
    ])

    const appliancesByApplication = groupByApplicationId(allAppliances)
    const combinedData = applications.map((app) => ({
      ...app,
      linkedItems: appliancesByApplication.get(app.id) ?? []
    }))

    logger.info(
      `Retrieved ${combinedData.length} applications with nested appliances`
    )

    return {
      success: true,
      message: 'Applications with linked items retrieved successfully',
      data: combinedData
    }
  } catch (error) {
    logger.error(error, 'Failed to retrieve all applications with appliances')
    throw error
  }
}

function fetchApplicationsByStatus(db, type, statuses) {
  return db
    .collection(APPLICATIONS_COLLECTION)
    .find({ type, status: { $in: statuses } })
    .sort(NEWEST_FIRST)
    .toArray()
}

function fetchItemNames(db, { collectionName, nameField }, applicationIds) {
  return db
    .collection(collectionName)
    .find({ applicationId: { $in: applicationIds } })
    .project({ _id: 0, id: 1, applicationId: 1, [nameField]: 1 })
    .toArray()
}

function groupByStatus(applications, items, nameField, logger) {
  const itemsByApplication = groupByApplicationId(items)
  const grouped = { new: [], inProgress: [] }

  for (const app of applications) {
    const key = STATUS_TO_COUNT_KEY[app.status]
    if (!key) {
      logger.warn(`Unknown application status: ${app.status}`)
      continue
    }

    grouped[key].push({
      id: app.id,
      type: app.type,
      status: app.status,
      submittedAt: app.submittedAt,
      items: (itemsByApplication.get(app.id) ?? []).map((item) => ({
        id: item.id,
        name: item[nameField]
      })),
      reviewedBy: app.reviewedBy
    })
  }

  return grouped
}

async function getApplicationsSummaryByStatus(
  db,
  logger,
  type,
  statuses = [APPLICATION_STATUS.NEW, APPLICATION_STATUS.IN_PROGRESS]
) {
  ensureLogger(logger)
  try {
    const details = validateApplicationType(type, logger)
    if (!details) {
      return unknownTypeResponse(type)
    }

    const applications = await fetchApplicationsByStatus(db, type, statuses)
    if (applications.length === 0) {
      return { success: true, data: { new: [], inProgress: [] } }
    }

    const items = await fetchItemNames(
      db,
      details,
      applications.map((app) => app.id)
    )
    const result = groupByStatus(applications, items, details.nameField, logger)

    logger.info(
      `Found ${result.new.length} new and ${result.inProgress.length} in-progress ${type} applications`
    )

    return { success: true, data: result }
  } catch (error) {
    logger.error(error, 'Failed to fetch applications with linked item names')
    throw error
  }
}

const COMPANY_PROJECTION = {
  companyName: 1,
  companyFullAddress: 1,
  companyAddress: 1,
  companyContact: 1,
  responsiblePerson: 1,
  hasCustomerComplaintsSystem: 1,
  fuelBagging: 1,
  supplierType: 1
}

function fetchLinkedSummary(db, { collectionName, nameField }, applicationId) {
  const items = db.collection(collectionName)
  return Promise.all([
    items.findOne({ applicationId }, { projection: COMPANY_PROJECTION }),
    items
      .find(
        { applicationId },
        { projection: { id: 1, [nameField]: 1, technicalReview: 1 } }
      )
      .toArray()
  ])
}

function buildSummary(application, companyDetails, linkedItems, type) {
  return {
    id: application.id,
    companyName: companyDetails?.companyName,
    fullAddress: getFullAddress(companyDetails),
    companyContact: companyDetails?.companyContact,
    ...(type === 'fuel' && {
      responsiblePerson: companyDetails?.responsiblePerson,
      hasCustomerComplaintsSystem: companyDetails?.hasCustomerComplaintsSystem,
      fuelBagging: companyDetails?.fuelBagging,
      supplierType: companyDetails?.supplierType
    }),
    linkedItems
  }
}

async function getApplicationSummaryById(db, applicationId, type, logger) {
  ensureLogger(logger)
  try {
    const details = validateApplicationType(type, logger)
    if (!details) {
      return unknownTypeResponse(type)
    }

    const [application, [companyDetails, linkedItems]] = await Promise.all([
      findApplication(db, applicationId, type),
      fetchLinkedSummary(db, details, applicationId)
    ])

    if (!application) {
      return notFoundResult(APPLICATION_NOT_FOUND)
    }

    return {
      success: true,
      message: 'Application summary retrieved successfully',
      data: buildSummary(application, companyDetails, linkedItems, type)
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch application summary')
    throw error
  }
}

export {
  createApplication,
  applicationExistsByReference,
  getAllApplications,
  getApplicationById,
  searchApplications,
  getCounts,
  getAllApplicationsWithAppliances,
  getApplicationsSummaryByStatus,
  getApplicationSummaryById
}
