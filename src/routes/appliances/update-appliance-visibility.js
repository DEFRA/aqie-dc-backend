/**
 * Show or hide an appliance from the public and recalculate its status
 */
import { createVisibilityRoute } from '../../common/helpers/visibility-change.js'

export const updateApplianceVisibility = createVisibilityRoute({
  entityType: 'appliance',
  path: '/appliances/{id}/visibility',
  tag: 'appliances'
})
