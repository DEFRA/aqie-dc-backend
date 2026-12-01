import {
  isValidStatusTransition,
  loadDecisionTarget,
  requireArgs,
  saveDecision
} from './helpers/certification-helper.js'

export const updateCertificationStatus = async (
  db,
  applianceId,
  country,
  newStatus,
  decidedBy,
  logger,
  itemType = 'appliance'
) => {
  requireArgs({ db, applianceId, country, newStatus, decidedBy, logger })

  const target = await loadDecisionTarget(
    db,
    applianceId,
    country,
    logger,
    itemType
  )

  if (target.failure) {
    return target.failure
  }

  const { item, certificationField, certification, status } = target

  if (status === newStatus) {
    return { success: true, data: item }
  }

  if (!isValidStatusTransition(status, newStatus)) {
    logger.warn(
      `Invalid status transition for ${applianceId} (${country}): ${status} -> ${newStatus}`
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
      applianceId,
      itemId: applianceId,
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
