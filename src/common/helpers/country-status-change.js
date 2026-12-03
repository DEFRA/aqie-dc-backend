import Boom from '@hapi/boom'
import Joi from 'joi'
import { updateCertificationStatus } from '../../controllers/certification-controller.js'
import { statusCodes } from '../constants/status-codes.js'
import { VALID_COUNTRY_CODES } from './certification.js'
import { handleRouteError } from './route-response.js'

const BOOM_ERROR_MAP = {
  NOT_FOUND: (message) => Boom.notFound(message),
  INVALID_COUNTRY: (message) => Boom.badRequest(message),
  INVALID_TRANSITION: (message) => Boom.badRequest(message)
}

const buildValidationSchema = (idDescription) => ({
  params: Joi.object({
    id: Joi.string().required().description(idDescription),
    country: Joi.string()
      .valid(...VALID_COUNTRY_CODES)
      .required()
      .description('Country code')
  }),
  payload: Joi.object({
    status: Joi.string()
      .valid('certified', 'uncertified')
      .required()
      .description('New certification status'),
    decidedBy: Joi.object({
      name: Joi.string().required(),
      email: Joi.string().email().required()
    })
      .required()
      .description('User who made the decision')
  }).unknown(false)
})

const createStatusChangeHandler = (entityType) => async (request, h) => {
  const { id, country } = request.params
  const { status, decidedBy } = request.payload

  try {
    const result = await updateCertificationStatus(
      request.db,
      id,
      country,
      status,
      decidedBy,
      request.logger,
      entityType
    )

    if (!result.success) {
      const toBoom =
        BOOM_ERROR_MAP[result.code] ?? ((msg) => Boom.internal(msg))
      throw toBoom(result.error)
    }

    return h.response({ success: true, data: result.data }).code(statusCodes.ok)
  } catch (error) {
    return handleRouteError(request, error, {
      logMessage: `Error updating ${entityType} certification status`,
      fallbackMessage: 'Internal server error'
    })
  }
}

export function createCountryStatusChangeRoute({
  entityType,
  path,
  tag,
  description,
  idDescription
}) {
  return {
    method: 'PATCH',
    path,
    options: {
      tags: ['api', tag, 'certification'],
      description,
      validate: buildValidationSchema(idDescription)
    },
    handler: createStatusChangeHandler(entityType)
  }
}
