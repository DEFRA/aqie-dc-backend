import Joi from 'joi'
import { updateApplianceVisibility } from '../../controllers/appliances-controller.js'
import { createResultHandler } from './route-response.js'

const MAX_LENGTH = 255

/**
 * Builds the PATCH route that shows or hides an appliance or fuel on the public list
 * and recalculates its status.
 */
export function createVisibilityRoute({ entityType, path, tag }) {
  const label = entityType
  return {
    method: 'PATCH',
    path,
    options: {
      tags: ['api', tag],
      description: `Set whether the ${label} is visible to the public and recalculate its status`,
      validate: {
        params: Joi.object({
          id: Joi.string().max(64).required()
        }),
        payload: Joi.object({
          isVisibleToPublic: Joi.boolean().strict().required(),
          reviewedBy: Joi.object({
            name: Joi.string().max(MAX_LENGTH).required(),
            email: Joi.string().email().max(MAX_LENGTH).required()
          })
            .required()
            .description('The signed-in user, supplied by the admin frontend')
        }).unknown(false)
      }
    },
    handler: createResultHandler(
      (request) =>
        updateApplianceVisibility(
          request.db,
          request.params.id,
          request.payload.isVisibleToPublic,
          request.logger,
          request.payload.reviewedBy,
          entityType
        ),
      {
        logMessage: `Failed to update ${label} visibility`,
        fallbackMessage: `Failed to update ${label} visibility`
      }
    )
  }
}
