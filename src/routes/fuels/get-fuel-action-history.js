/**
 * Get the action history for a fuel
 */
import Joi from 'joi'
import * as actionHistoryController from '../../controllers/action-history-controller.js'
import { createResultHandler } from '../../common/helpers/route-response.js'

export const getFuelActionHistory = {
  method: 'GET',
  path: '/api/admin/fuels/{id}/action-history',
  options: {
    tags: ['api', 'admin', 'read'],
    description:
      'Fetch one page (10 per page) of the action history for the given fuel ID, newest first',
    validate: {
      params: Joi.object({
        id: Joi.string().max(64).required()
      }),
      query: Joi.object({
        page: Joi.number().integer().min(1).default(1)
      })
    }
  },
  handler: createResultHandler(
    (request) =>
      actionHistoryController.getActionHistory(
        request.db,
        'fuel',
        request.params.id,
        request.logger,
        { page: request.query.page }
      ),
    {
      logMessage: 'Failed to fetch fuel action history',
      fallbackMessage: 'Failed to fetch fuel action history'
    }
  )
}
