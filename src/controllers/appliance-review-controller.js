import { REVIEW_STATUS } from '../common/constants/statuses.js'
import { APPLIANCES_COLLECTION } from '../common/constants/collections.js'
import Boom from '@hapi/boom'
import {
  canAcceptReview,
  getCheckGroup,
  getOutstandingChecks
} from '../common/helpers/review-status.js'
import {
  buildCheckUpdatePayload,
  requireBoolean
} from '../common/helpers/review-checks.js'
import { calculateItemStatus } from '../common/helpers/item-status.js'
import { updateAppliance } from './appliances-controller.js'
import {
  ensureLogger,
  notFoundResult,
  APPLIANCE_NOT_FOUND
} from '../common/helpers/controller-utils.js'

/**
 * Appliance Review Controller
 * Business logic for the technical review of an appliance
 */

function validateAdditionalConditions(result, data) {
  const text = data?.additionalConditions?.trim()
  if (result !== true || !text) {
    throw Boom.badRequest(
      'Additional conditions must be marked complete and include text'
    )
  }
}

function validateTestReports(result, data) {
  requireBoolean('testReports', result)
  if (result !== true) {
    return
  }

  const testResults = data?.testResults
  const measurements = [
    testResults?.ratedOutput,
    testResults?.testedOutput?.rated,
    testResults?.testedOutput?.low,
    testResults?.smokeEmissionOutput?.rated,
    testResults?.smokeEmissionOutput?.low
  ]
  if (measurements.some((value) => typeof value !== 'number')) {
    throw Boom.badRequest(
      'testReports requires all five measurements data, when marked as passed'
    )
  }
}

function validateInstructionManual(result, data) {
  requireBoolean('instructionManual', result)
  if (result === true && !data?.instructionManual) {
    throw Boom.badRequest(
      'instructionManual requires instructionManual data when passed'
    )
  }
}

const checkValidators = {
  additionalConditions: validateAdditionalConditions,
  testReports: validateTestReports,
  instructionManual: validateInstructionManual
}

function validateTechnicalReviewCheck(check, result, data) {
  const group = getCheckGroup(check)

  if (!group) {
    throw new Error(`Unrecognised check: ${check}`)
  }

  checkValidators[check]?.(result, data)

  return group
}

/**
 * Get the technical review state for one appliance.
 * Returns only the fields the review screen needs, not the whole record.
 */
async function getApplianceReview(db, id, logger) {
  ensureLogger(logger)
  try {
    const item = await db.collection(APPLIANCES_COLLECTION).findOne(
      { id },
      {
        projection: {
          id: 1,
          modelName: 1,
          modelNumber: 1,
          applicationId: 1,
          applianceType: 1,
          otherApplianceType: 1,
          isVariant: 1,
          existingAuthorisedAppliance: 1,
          nominalOutput: 1,
          isMultifuelAppliance: 1,
          permittedFuels: 1,
          isPermittedToBurnWood: 1,
          additionalConditions: 1,
          testResults: 1,
          instructionManual: 1,
          technicalReview: 1,
          _id: 0
        }
      }
    )

    if (!item) {
      return notFoundResult(APPLIANCE_NOT_FOUND)
    }

    return {
      success: true,
      data: {
        ...item,
        outstandingChecks: getOutstandingChecks(item.technicalReview)
      }
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch appliance review')
    throw error
  }
}

/**
 * Record the result of one documentation or listing check.
 * Recording the first result also moves the appliance from 'new' to
 * 'in_review', so the applications list can show "Continue review".
 */
async function recordApplianceCheck(db, id, check, result, logger, data) {
  ensureLogger(logger)
  try {
    const group = validateTechnicalReviewCheck(check, result, data)

    const item = await db
      .collection(APPLIANCES_COLLECTION)
      .findOne({ id }, { projection: { technicalReview: 1, _id: 0 } })

    if (!item) {
      return notFoundResult(APPLIANCE_NOT_FOUND)
    }

    const updates = buildCheckUpdatePayload(
      group,
      check,
      result,
      data,
      item.technicalReview?.status
    )

    const updated = await updateAppliance(db, id, updates, logger)

    if (updated.notFound) {
      return notFoundResult(APPLIANCE_NOT_FOUND)
    }

    logger.info(`Appliance check ${check} recorded as ${result}: ${id}`)

    return {
      success: true,
      data: { id, check, result }
    }
  } catch (error) {
    logger.error(error, 'Failed to record appliance check')
    throw error
  }
}

/**
 * Record the reviewer's decision on an appliance.
 * Accepting is refused until every documentation and listing check has passed.
 */
async function updateApplianceReview(db, id, decision, logger) {
  ensureLogger(logger)
  try {
    const item = await db
      .collection(APPLIANCES_COLLECTION)
      .findOne({ id }, { projection: { technicalReview: 1, _id: 0 } })

    if (!item) {
      return notFoundResult(APPLIANCE_NOT_FOUND)
    }

    const { status, reviewedBy } = decision

    if (
      status === REVIEW_STATUS.ACCEPTED &&
      !canAcceptReview(item.technicalReview)
    ) {
      return {
        success: false,
        message: 'Appliance cannot be accepted until every check has passed',
        incomplete: true,
        outstandingChecks: getOutstandingChecks(item.technicalReview)
      }
    }

    const reviewedAt = new Date()

    const result = await updateAppliance(
      db,
      id,
      {
        technicalReview: { status, reviewedAt, reviewedBy: reviewedBy ?? null }
      },
      logger
    )

    if (result.notFound) {
      return notFoundResult(APPLIANCE_NOT_FOUND)
    }

    await calculateItemStatus(db, 'appliance', id)

    logger.info(`Appliance review ${status}: ${id}`)

    // Only the decision is returned. `updateAppliance` gives back the whole saved
    // appliance, including the applicant's company contact details, and the caller
    // only needs the decision.
    return {
      success: true,
      data: { id, status, reviewedAt }
    }
  } catch (error) {
    logger.error(error, 'Failed to update appliance review')
    throw error
  }
}

export { getApplianceReview, updateApplianceReview, recordApplianceCheck }
