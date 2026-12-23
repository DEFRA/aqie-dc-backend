import Joi from 'joi'
import {
  COUNTRY_CERTIFICATION_STATUSES,
  DEFAULT_COUNTRY_CERTIFICATION_STATUS
} from '../helpers/certification.js'

export const countryCertificationSchema = Joi.object({
  // 1. Current State Metadata
  status: Joi.string()
    .valid(...COUNTRY_CERTIFICATION_STATUSES)
    .default(DEFAULT_COUNTRY_CERTIFICATION_STATUS),
  decidedAt: Joi.date().iso().allow(null).default(null),
  decidedBy: Joi.object({
    name: Joi.string().optional(),
    email: Joi.string().email().optional()
  })
    .allow(null)
    .default(null),
  // 2. Historical Milestones
  firstCertifiedAt: Joi.date().iso().allow(null).default(null),
  lastCertifiedAt: Joi.date().iso().allow(null).default(null)
}).default()
