import { calculateItemStatus } from '../../common/helpers/item-status.js'
import { COUNTRY_CERTIFICATION_FIELDS } from '../../common/helpers/certification.js'
import {
  recordAction,
  toUserActor
} from '../../common/helpers/action-history.js'

// HETAS decides on a government's behalf here, so the history says so.
const ITEM_CONFIG = {
  appliance: {
    collectionName: 'Appliances',
    label: 'Appliance',
    statusField: 'applianceStatus'
  },
  fuel: {
    collectionName: 'Fuels',
    label: 'Fuel',
    statusField: 'fuelStatus'
  }
}

const getItemConfig = (itemType = 'appliance') => {
  const config = ITEM_CONFIG[itemType]
  if (!config) {
    throw new Error(`Unsupported item type: ${itemType}`)
  }
  return config
}

const statusToAction = {
  certified: 'certifiedOnBehalf',
  uncertified: 'uncertifiedOnBehalf'
}

export const requireArgs = (args) => {
  for (const [name, value] of Object.entries(args)) {
    if (!value) {
      throw new Error(`${name} is required`)
    }
  }
}

export const loadDecisionTarget = async (
  db,
  itemId,
  country,
  logger,
  itemType = 'appliance'
) => {
  const { collectionName, label } = getItemConfig(itemType)
  const certificationField = COUNTRY_CERTIFICATION_FIELDS[country]

  if (!certificationField) {
    logger.warn(`Invalid country code: ${country}`)
    return {
      failure: {
        success: false,
        code: 'INVALID_COUNTRY',
        error: `Invalid country: ${country}. Must be one of: england, scotland, wales, northern-ireland`
      }
    }
  }

  const item = await db.collection(collectionName).findOne({ id: itemId })

  if (!item) {
    logger.warn(`${label} not found: ${itemId}`)
    return {
      failure: {
        success: false,
        code: 'NOT_FOUND',
        error: `${label} not found: ${itemId}`
      }
    }
  }

  return {
    item,
    certificationField,
    ...readCertification(item, certificationField, logger)
  }
}

export const isValidStatusTransition = (currentStatus, newStatus) => {
  const allowedTransitions = {
    awaiting_decision: ['certified', 'uncertified'],
    certified: ['uncertified'],
    uncertified: ['certified']
  }

  return allowedTransitions[currentStatus]?.includes(newStatus) ?? false
}

const readCertification = (item, certificationField, logger) => {
  const certification = item[certificationField] || {}
  const status = certification.status || 'awaiting_decision'

  if (!certification.status) {
    logger?.debug?.(
      `No ${certificationField} status found for ${item.id}; defaulting to awaiting_decision`
    )
  }

  return {
    certification,
    status
  }
}

const buildCertification = (current, newStatus, decidedBy, now) => {
  const isCertified = newStatus === 'certified'
  const lastCertifiedAt = current.lastCertifiedAt ?? null
  const firstCertifiedAt = current.firstCertifiedAt ?? null

  return {
    status: newStatus,
    decidedAt: now,
    decidedBy,
    firstCertifiedAt: isCertified
      ? (firstCertifiedAt ?? now)
      : firstCertifiedAt,
    lastCertifiedAt: isCertified ? now : lastCertifiedAt
  }
}

const refreshItemStatus = async (db, itemType, itemId, statusField, logger) => {
  try {
    await calculateItemStatus(db, itemType, itemId, { logger })
  } catch (error) {
    logger.error(
      `Failed to recalculate ${statusField} for ${itemId}: ${error.message}`
    )
  }
}

export const saveDecision = async (
  db,
  {
    itemId,
    itemType = 'appliance',
    country,
    certificationField,
    currentCertification,
    currentStatus,
    newStatus,
    decidedBy
  },
  logger
) => {
  const { collectionName, label, statusField } = getItemConfig(itemType)
  const now = new Date()
  const certification = buildCertification(
    currentCertification,
    newStatus,
    decidedBy,
    now
  )

  const updated = await db.collection(collectionName).findOneAndUpdate(
    { id: itemId },
    {
      $set: {
        [certificationField]: certification,
        updatedAt: now,
        certificationUpdatedAt: now
      }
    },
    { returnDocument: 'after' }
  )

  if (!updated) {
    logger.error(`Failed to update ${label.toLowerCase()}: ${itemId}`)
    return {
      success: false,
      code: 'UPDATE_FAILED',
      error: `Failed to update ${label.toLowerCase()}`
    }
  }

  await refreshItemStatus(db, itemType, itemId, statusField, logger)

  const latest =
    (await db.collection(collectionName).findOne({ id: itemId })) ?? updated

  await recordAction(
    db,
    {
      itemId,
      itemType,
      action: statusToAction[newStatus],
      country,
      actor: toUserActor(decidedBy),
      at: now,
      details: { fromStatus: currentStatus, toStatus: newStatus }
    },
    logger
  )

  logger.info(
    `Certification status updated: ${itemId} (${country}: ${currentStatus} -> ${newStatus})`
  )

  return { success: true, data: latest }
}
