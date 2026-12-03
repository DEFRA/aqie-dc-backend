import { createCountryStatusChangeRoute } from '../../common/helpers/country-status-change.js'

export const updateCertificationStatus = createCountryStatusChangeRoute({
  entityType: 'appliance',
  path: '/appliances/{id}/certification/{country}',
  tag: 'appliances',
  description: 'Update appliance certification status for a specific country',
  idDescription: 'Appliance ID'
})
