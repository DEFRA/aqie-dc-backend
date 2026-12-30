import {
  APPLICATION_STATUS,
  COUNTRY_STATUS
} from '../common/constants/statuses.js'
import { APPLICATIONS_COLLECTION } from '../common/constants/collections.js'
/**
 * Application Review Controller
 * Business logic for application status transitions (start / complete)
 */

import {
  groupItemsByTechReviewStatus,
  isApplicationReviewComplete
} from '../common/helpers/review-status.js'
import {
  validateApplicationType,
  unknownTypeResponse
} from '../common/helpers/application-type.js'
import { CERTIFICATION_FIELDS } from '../common/helpers/certification.js'
import {
  SYSTEM_ACTOR,
  recordAction,
  toUserActor
} from '../common/helpers/action-history.js'
import { calculateItemStatus } from '../common/helpers/item-status.js'
import {
  ensureLogger,
  APPLICATION_NOT_FOUND,
  notFoundResult
} from '../common/helpers/controller-utils.js'

const REVIEW_OUTCOME_ACTIONS = {
  accepted: 'acceptedAtApplication',
  rejected: 'rejectedAtApplication'
}

// Every item's final technical review outcome, recorded once the application completes.
const recordReviewOutcomes = (
  db,
  application,
  linkedItems,
  reviewedBy,
  at,
  logger
) =>
  Promise.all(
    linkedItems.map((item) =>
      recordAction(
        db,
        {
          itemId: item.id,
          itemType: application.type,
          action: REVIEW_OUTCOME_ACTIONS[item.technicalReview.status],
          actor: toUserActor(reviewedBy),
          at
        },
        logger
      )
    )
  )

// NEEDTO: the email to the DAs (governments) is NOT built yet; only the log line below
// stands in for it. Replace the body with the real send, and throw if it fails so
// nothing after it runs. A retry must only send for items that still have a `new`
// country, so a failure after the email can't send it twice.
const sendEmailToDAs = async (application, acceptedItems, logger) => {
  logger.info(
    `Email sent to DA for application ${application.id} (${acceptedItems.length} accepted items)`
  )
}

// Only accepted items go to the governments; rejected ones never leave HETAS.
const recordSentToGovernments = (db, application, acceptedItems, at, logger) =>
  Promise.all(
    acceptedItems.map((item) =>
      recordAction(
        db,
        {
          itemId: item.id,
          itemType: application.type,
          action: 'sentToGovernments',
          actor: SYSTEM_ACTOR,
          at
        },
        logger
      )
    )
  )

// Sent to the DAs, so each accepted item's still-new countries now await their decision.
// This is the record that the email went out.
const markAwaitingDecision = (db, collectionName, applicationId, items) =>
  Promise.all(
    CERTIFICATION_FIELDS.map((field) =>
      db.collection(collectionName).updateMany(
        {
          applicationId,
          id: { $in: items.map((item) => item.id) },
          [`${field}.status`]: COUNTRY_STATUS.NEW
        },
        { $set: { [`${field}.status`]: COUNTRY_STATUS.AWAITING_DECISION } }
      )
    )
  )

// Email the DAs, then mark the items as awaiting their decision and record it in the
// history. Only accepted items go; if none, nothing is sent.
const sendToGovernments = async (
  db,
  { application, itemsCollectionName, acceptedItems, reviewedAt },
  logger
) => {
  if (acceptedItems.length === 0) {
    return
  }

  // Everything after the email only happens once it has gone out.
  await sendEmailToDAs(application, acceptedItems, logger)
  await markAwaitingDecision(
    db,
    itemsCollectionName,
    application.id,
    acceptedItems
  )
  await recordSentToGovernments(
    db,
    application,
    acceptedItems,
    reviewedAt,
    logger
  )
}

// The application is already complete, so a failed rollup is logged, not surfaced.
const refreshItemStatuses = (db, type, items, logger) =>
  Promise.all(
    items.map(async ({ id }) => {
      try {
        await calculateItemStatus(db, type, id, { logger })
      } catch (error) {
        logger.error(
          `Failed to recalculate ${type} status for ${id}: ${error.message}`
        )
      }
    })
  )

/**
 * Load the application and its linked items, ready to complete.
 * Returns `{ failure }` with a ready-made result when it cannot be completed.
 */
const loadCompletableApplication = async (db, id, logger) => {
  const application = await db
    .collection(APPLICATIONS_COLLECTION)
    .findOne({ id })

  if (!application) {
    return {
      failure: notFoundResult(APPLICATION_NOT_FOUND)
    }
  }

  const applicationTypeDetails = validateApplicationType(
    application.type,
    logger
  )

  if (!applicationTypeDetails) {
    return { failure: unknownTypeResponse(application.type) }
  }

  const { collectionName: itemsCollectionName } = applicationTypeDetails

  const linkedItems = await db
    .collection(itemsCollectionName)
    .find(
      { applicationId: id },
      { projection: { id: 1, technicalReview: 1, _id: 0 } }
    )
    .toArray()

  if (!isApplicationReviewComplete(linkedItems)) {
    return {
      failure: {
        success: false,
        message:
          'Application cannot be completed until every item has been reviewed',
        incomplete: true
      }
    }
  }

  return { application, itemsCollectionName, linkedItems }
}

/**
 * Complete an application once every linked appliance/fuel has been reviewed.
 * Records who completed it (reviewedBy) and when (reviewedAt).
 */
async function completeApplication(db, id, payload, logger) {
  ensureLogger(logger)
  try {
    const { failure, application, itemsCollectionName, linkedItems } =
      await loadCompletableApplication(db, id, logger)

    if (failure) {
      return failure
    }

    const { reviewedBy } = payload
    const reviewedAt = new Date()
    const acceptedItems = groupItemsByTechReviewStatus(linkedItems).accepted

    // A repeat completion (e.g. a double submit) must not repeat history or the email.
    const firstCompletion = application.status !== APPLICATION_STATUS.COMPLETE

    if (firstCompletion) {
      await recordReviewOutcomes(
        db,
        application,
        linkedItems,
        reviewedBy,
        reviewedAt,
        logger
      )
      await sendToGovernments(
        db,
        { application, itemsCollectionName, acceptedItems, reviewedAt },
        logger
      )
    }

    // The application is now complete.
    await db.collection(APPLICATIONS_COLLECTION).updateOne(
      { id },
      {
        $set: {
          status: APPLICATION_STATUS.COMPLETE,
          reviewedBy,
          reviewedAt,
          updatedAt: reviewedAt
        }
      }
    )

    // Last, so each item is rolled up from its awaiting_decision countries.
    await refreshItemStatuses(db, application.type, linkedItems, logger)

    logger.info(`Application completed: ${id}`)

    return {
      success: true,
      message: 'Application completed successfully',
      data: { id, status: APPLICATION_STATUS.COMPLETE, reviewedBy, reviewedAt }
    }
  } catch (error) {
    logger.error(error, 'Failed to complete application')
    throw error
  }
}

/**
 * Mark an application as in progress once a reviewer has started reviewing it.
 * Records who is reviewing it (reviewedBy).
 */
async function startApplication(db, id, payload, logger) {
  ensureLogger(logger)
  try {
    const collection = db.collection(APPLICATIONS_COLLECTION)
    const application = await collection.findOne({ id })

    if (!application) {
      return notFoundResult(APPLICATION_NOT_FOUND)
    }

    const { reviewedBy } = payload
    const updatedAt = new Date()

    await collection.updateOne(
      { id },
      {
        $set: {
          status: APPLICATION_STATUS.IN_PROGRESS,
          reviewedBy,
          updatedAt
        }
      }
    )

    logger.info(`Application set to in progress: ${id}`)

    return {
      success: true,
      message: 'Application set to in progress successfully',
      data: {
        id,
        status: APPLICATION_STATUS.IN_PROGRESS,
        reviewedBy,
        updatedAt
      }
    }
  } catch (error) {
    logger.error(error, 'Failed to set application to in progress')
    throw error
  }
}

export { completeApplication, startApplication }
