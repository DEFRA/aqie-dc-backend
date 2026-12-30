import { REVIEW_STATUS } from '../constants/statuses.js'
import { CERTIFICATION_FIELDS, findCertified } from './certification.js'
import { calculateItemStatus } from './item-status.js'
import { toUserActor } from './action-history.js'
import { validateApplicationType } from './application-type.js'
import { ensureLogger, notFoundResult } from './controller-utils.js'

/**
 * Set public visibility for an appliance or fuel and recalculate its status
 *
 * @param {{ name: string, email?: string }} reviewedBy - signed-in user who clicked
 * @param {'appliance'|'fuel'} [type]
 */
export async function updateItemVisibility(
  db,
  id,
  isVisibleToPublic,
  logger,
  reviewedBy,
  type = 'appliance'
) {
  ensureLogger(logger)
  const applicationTypeDetails = validateApplicationType(type, logger)
  if (!applicationTypeDetails) {
    throw new Error(`Unsupported item type: ${type}`)
  }
  const { collectionName } = applicationTypeDetails
  if (!reviewedBy?.name) {
    throw new Error('reviewedBy is required')
  }
  const label = type === 'fuel' ? 'Fuel' : 'Appliance'
  try {
    const collection = db.collection(collectionName)
    const item = await collection.findOne(
      { id },
      {
        projection: {
          'technicalReview.status': 1,
          ...Object.fromEntries(
            CERTIFICATION_FIELDS.map((field) => [`${field}.status`, 1])
          ),
          _id: 0
        }
      }
    )

    if (!item) {
      return notFoundResult(`${label} not found`)
    }

    // Mirrors calculateItemStatus: visibility only affects accepted, certified items
    const canTogglePublicVisibility =
      item.technicalReview?.status === REVIEW_STATUS.ACCEPTED &&
      findCertified(item).length > 0

    if (!canTogglePublicVisibility) {
      return {
        success: false,
        message: `${label} visibility can only change once its technical review is accepted and it is certified in at least one country`,
        incomplete: true
      }
    }

    await collection.updateOne(
      { id },
      { $set: { isVisibleToPublic, updatedAt: new Date() } }
    )

    await calculateItemStatus(db, type, id, {
      logger,
      actor: toUserActor(reviewedBy)
    })

    logger.info(`${label} visibility set to ${isVisibleToPublic}: ${id}`)

    return { success: true }
  } catch (error) {
    logger.error(error, `Failed to update ${label.toLowerCase()} visibility`)
    throw error
  }
}
