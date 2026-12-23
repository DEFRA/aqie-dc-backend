import { APPLICATION_STATUS } from '../common/constants/statuses.js'
import {
  APPLIANCES_COLLECTION,
  APPLICATIONS_COLLECTION,
  FUELS_COLLECTION
} from '../common/constants/collections.js'
import {
  ensureLogger,
  getCompleteApplicationIds
} from '../common/helpers/controller-utils.js'

export const STATUS_TO_COUNT_KEY = {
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

export async function getCounts(db, logger) {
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
