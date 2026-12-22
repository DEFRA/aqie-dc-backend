import { REVIEW_STATUS } from '../common/constants/statuses.js'
import { FUELS_COLLECTION } from '../common/constants/collections.js'
import Boom from '@hapi/boom'
import {
  canAcceptFuelReview,
  getFuelCheckGroup,
  getFuelOutstandingChecks,
  isFuelCheckRequired
} from '../common/helpers/review-status.js'
import {
  buildCheckUpdatePayload,
  requireBoolean
} from '../common/helpers/review-checks.js'
import { calculateItemStatus } from '../common/helpers/item-status.js'
import { getFullAddress } from '../common/helpers/data-transformer.js'
import { updateFuel } from './fuels-controller.js'
import {
  ensureLogger,
  notFoundResult,
  FUEL_NOT_FOUND
} from '../common/helpers/controller-utils.js'

/**
 * Fuel Review Controller
 * Business logic for the technical review of a fuel
 */

const isValidMeasurement = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

function validateTestResults(result, data) {
  requireBoolean('testResults', result)

  const { smokeEmission, sulphurContent } = data?.testResults ?? {}

  if (result === true) {
    if (
      !isValidMeasurement(smokeEmission) ||
      !isValidMeasurement(sulphurContent)
    ) {
      throw Boom.badRequest(
        'testResults requires smokeEmission and sulphurContent, when marked as passed'
      )
    }
    return
  }

  // Failed: values are optional, but any that are present must be valid
  const present = [smokeEmission, sulphurContent].filter((v) => v != null)
  if (!present.every(isValidMeasurement)) {
    throw Boom.badRequest(
      'smokeEmission and sulphurContent must be non-negative numbers or null'
    )
  }
}

const checkValidators = {
  testResults: validateTestResults
}

function validateFuelCheck(check, result, data) {
  const group = getFuelCheckGroup(check)

  if (!group) {
    throw new Error(`Unrecognised check: ${check}`)
  }

  checkValidators[check]?.(result, data)

  return group
}

/**
 * Get the technical review state for one fuel.
 * Returns only the fields the review screen needs; company contact details are excluded.
 */
async function getFuelReview(db, fuelId, logger) {
  ensureLogger(logger)
  try {
    const item = await db.collection(FUELS_COLLECTION).findOne(
      { id: fuelId },
      {
        projection: {
          id: 1,
          applicationId: 1,
          brandName: 1,
          additionalBrandNames: 1,
          hasAdditionalBrandNames: 1,
          companyAddress: 1,
          companyFullAddress: 1,
          supplierType: 1,
          fuelBagging: 1,
          fuelDescription: 1,
          manufacturingProcess: 1,
          hasQualityControlSystem: 1,
          originalFuel: 1,
          testResults: 1,
          technicalReview: 1,
          _id: 0
        }
      }
    )

    if (!item) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    const { brandName, companyAddress, companyFullAddress, ...rest } = item

    return {
      success: true,
      data: {
        ...rest,
        testResults: item.testResults ?? null,
        name: brandName,
        fullAddress: getFullAddress({ companyAddress, companyFullAddress }),
        outstandingChecks: getFuelOutstandingChecks(
          item.technicalReview,
          item.supplierType
        )
      }
    }
  } catch (error) {
    logger.error(error, 'Failed to fetch fuel review')
    throw error
  }
}

/**
 * Record the result of one documentation or listing check.
 * Recording the first result also moves the fuel from 'new' to 'in_review'.
 */
async function recordFuelCheck(db, fuelId, check, result, logger, data) {
  ensureLogger(logger)
  try {
    const group = validateFuelCheck(check, result, data)

    const item = await db
      .collection(FUELS_COLLECTION)
      .findOne(
        { id: fuelId },
        { projection: { supplierType: 1, technicalReview: 1, _id: 0 } }
      )

    if (!item) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    if (!isFuelCheckRequired(check, item.supplierType)) {
      throw Boom.badRequest(
        `${check} does not apply to a ${item.supplierType} fuel`
      )
    }

    const updates = buildCheckUpdatePayload(
      group,
      check,
      result,
      data,
      item.technicalReview?.status
    )

    const updated = await updateFuel(db, fuelId, updates, logger)

    if (updated.notFound) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    logger.info(`Fuel check ${check} recorded as ${result}: ${fuelId}`)

    return { success: true, data: { fuelId, check, result } }
  } catch (error) {
    logger.error(error, 'Failed to record fuel check')
    throw error
  }
}

/**
 * Record the reviewer's decision on a fuel.
 * Accepting is refused until every documentation and listing check has passed.
 */
async function updateFuelReview(db, fuelId, decision, logger) {
  ensureLogger(logger)
  try {
    const item = await db
      .collection(FUELS_COLLECTION)
      .findOne(
        { id: fuelId },
        { projection: { supplierType: 1, technicalReview: 1, _id: 0 } }
      )

    if (!item) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    const { status, reviewedBy } = decision
    const { supplierType, technicalReview } = item

    if (
      status === REVIEW_STATUS.ACCEPTED &&
      !canAcceptFuelReview(technicalReview, supplierType)
    ) {
      return {
        success: false,
        message: 'Fuel cannot be accepted until every check has passed',
        incomplete: true,
        outstandingChecks: getFuelOutstandingChecks(
          technicalReview,
          supplierType
        )
      }
    }

    const reviewedAt = new Date()

    const result = await updateFuel(
      db,
      fuelId,
      {
        technicalReview: { status, reviewedAt, reviewedBy: reviewedBy ?? null }
      },
      logger
    )

    if (result.notFound) {
      return notFoundResult(FUEL_NOT_FOUND)
    }

    await calculateItemStatus(db, 'fuel', fuelId)

    logger.info(`Fuel review ${status}: ${fuelId}`)

    // Only the decision is returned; the full record carries company contact details.
    return { success: true, data: { fuelId, status, reviewedAt } }
  } catch (error) {
    logger.error(error, 'Failed to update fuel review')
    throw error
  }
}

export { getFuelReview, recordFuelCheck, updateFuelReview }
