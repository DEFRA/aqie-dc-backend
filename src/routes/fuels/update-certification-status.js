import { createCountryStatusChangeRoute } from '../../common/helpers/country-status-change.js'

export const updateFuelCertificationStatus = createCountryStatusChangeRoute({
  entityType: 'fuel',
  path: '/fuels/{id}/certification/{country}',
  tag: 'fuels',
  description: 'Update fuel certification status for a specific country',
  idDescription: 'Fuel ID'
})
