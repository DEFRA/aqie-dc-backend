/**
 * Get the action history for any resource (fuel or appliance)
 */
import Joi from 'joi'
import * as actionHistoryController from '../../controllers/action-history-controller.js'
import { createResultHandler } from '../../common/helpers/route-response.js'

export const getActionHistory = {
  method: 'GET',
  path: '/api/admin/{type}/{id}/action-history',
  options: {
    tags: ['api', 'admin', 'read'],
    description:
      'Fetch one page (10 per page) of the action history for the given resource ID, newest first',
    validate: {
      params: Joi.object({
        type: Joi.string()
          .valid('fuels', 'appliances')
          .required()
          .description('Resource type: fuels or appliances'),
        id: Joi.string().max(64).required()
      }),
      query: Joi.object({
        page: Joi.number().integer().min(1).default(1)
      })
    }
  },
  handler: createResultHandler(
    (request) => {
      const { type, id } = request.params
      const normalizedType = type === 'fuels' ? 'fuel' : 'appliance'

      return actionHistoryController.getActionHistory(
        request.db,
        normalizedType,
        id,
        request.logger,
        { page: request.query.page }
      )
    },
    {
      logMessage: 'Failed to fetch action history',
      fallbackMessage: 'Failed to fetch action history'
    }
  )
}
