const APPLICATION_STATUS = Object.freeze({
  NEW: 'new',
  IN_PROGRESS: 'in_progress',
  COMPLETE: 'complete'
})

const REVIEW_STATUS = Object.freeze({
  NEW: 'new',
  IN_REVIEW: 'in_review',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected'
})

const ITEM_STATUS = Object.freeze({
  PENDING: 'pending',
  LIVE: 'live',
  HIDDEN: 'hidden',
  REJECTED: 'rejected'
})

const COUNTRY_STATUS = Object.freeze({
  NEW: 'new',
  AWAITING_DECISION: 'awaiting_decision'
})

export { APPLICATION_STATUS, REVIEW_STATUS, ITEM_STATUS, COUNTRY_STATUS }
