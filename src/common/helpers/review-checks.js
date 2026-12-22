import { REVIEW_STATUS } from '../constants/statuses.js'
import Boom from '@hapi/boom'

const IN_REVIEW = REVIEW_STATUS.IN_REVIEW

function requireBoolean(check, result) {
  if (typeof result !== 'boolean') {
    throw Boom.badRequest(
      `${check} result must be true (passed) or false (failed)`
    )
  }
}

// Any edit puts the review back in progress, including after a final decision, so a new decision is needed.
// Records saved with validation warnings may have no status stored.
function buildCheckUpdatePayload(group, check, result, data, currentStatus) {
  return {
    ...data,
    technicalReview: {
      [group]: { [check]: result },
      ...(currentStatus !== IN_REVIEW && { status: IN_REVIEW })
    }
  }
}

export { requireBoolean, buildCheckUpdatePayload }
