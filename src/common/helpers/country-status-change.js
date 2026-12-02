import Joi from 'joi'
import { updateCertificationStatus } from '../../controllers/appliance-certification-controller.js'
import { statusCodes } from '../constants/status-codes.js'

const ERROR_STATUS_MAP = {
  NOT_FOUND: statusCodes.notFound,
  INVALID_COUNTRY: statusCodes.badRequest,
  INVALID_TRANSITION: statusCodes.badRequest,
  UPDATE_FAILED: statusCodes.internalServerError,
  INTERNAL_SERVER_ERROR: statusCodes.internalServerError
}

const buildValidationSchema = (idDescription) => ({
  params: Joi.object({
    id: Joi.string().required().description(idDescription),
    country: Joi.string()
      .valid('england', 'scotland', 'wales', 'northern-ireland')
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
  })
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
      const statusCode =
        ERROR_STATUS_MAP[result.code] || statusCodes.internalServerError
      return h.response(result).code(statusCode)
    }

    return h.response(result).code(statusCodes.ok)
  } catch (error) {
    request.logger.error(
      `Error updating ${entityType} certification status: ${error.message}`
    )
    return h
      .response({
        error: {
          statusCode: statusCodes.internalServerError,
          message: 'Internal server error'
        }
      })
      .code(statusCodes.internalServerError)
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
