import {
  isValidStatusTransition,
  loadDecisionTarget,
  requireArgs,
  saveDecision
} from './helpers/certification-helper.js'

export const updateCertificationStatus = async (
  db,
  itemId,
  country,
  newStatus,
  decidedBy,
  logger,
  itemType = 'appliance'
) => {
  requireArgs({ db, itemId, country, newStatus, decidedBy, logger })

  const target = await loadDecisionTarget(db, itemId, country, logger, itemType)

  if (target.failure) {
    return target.failure
  }

  const { item, certificationField, certification, status } = target

  if (status === newStatus) {
    return { success: true, data: item }
  }

  if (!isValidStatusTransition(status, newStatus)) {
    logger.warn(
      `Invalid status transition for ${itemId} (${country}): ${status} -> ${newStatus}`
    )
    return {
      success: false,
      code: 'INVALID_TRANSITION',
      error: `Cannot change status from ${status} to ${newStatus}`
    }
  }

  return await saveDecision(
    db,
    {
      itemId,
      itemType,
      country,
      certificationField,
      currentCertification: certification,
      currentStatus: status,
      newStatus,
      decidedBy
    },
    logger
  )
}
