import { APPLICATIONS_COLLECTION } from '../common/constants/collections.js'
import { getFullAddress } from '../common/helpers/data-transformer.js'
import {
  validateApplicationType,
  unknownTypeResponse
} from '../common/helpers/application-type.js'
import {
  ensureLogger,
  APPLICATION_NOT_FOUND,
  notFoundResult
} from '../common/helpers/controller-utils.js'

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

export async function getApplicationSummaryById(
  db,
  applicationId,
  type,
  logger
) {
  ensureLogger(logger)
  try {
    const details = validateApplicationType(type, logger)
    if (!details) {
      return unknownTypeResponse(type)
    }

    const [application, [companyDetails, linkedItems]] = await Promise.all([
      db
        .collection(APPLICATIONS_COLLECTION)
        .findOne({ id: applicationId, ...(type && { type }) }),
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
