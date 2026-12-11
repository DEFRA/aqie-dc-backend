/**
 * Show or hide a fuel from the public and recalculate its status
 */
import { createVisibilityRoute } from '../../common/helpers/visibility-change.js'

export const updateFuelVisibility = createVisibilityRoute({
  entityType: 'fuel',
  path: '/fuels/{id}/visibility',
  tag: 'fuels'
})
