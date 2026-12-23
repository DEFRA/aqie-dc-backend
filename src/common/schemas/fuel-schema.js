import Joi from 'joi'
import { countryCertificationSchema } from './country-certification-schema.js'

export const fuelSchema = Joi.object({
  id: Joi.string()
    .pattern(/^\d{4}-\d+$/)
    .description('Fuel ID (primary key) system-generated.'),
  isMSF: Joi.boolean()
    .default(false)
    .description(
      'Whether the fuel meets MSF (Manufactured Solid Fuels) criteria, indicated by Footnote 8 in England Statutory Instruments'
    ),
  // Start of fuel application fields
  companyName: Joi.string().required().description('Manufacturer'),
  isUkBased: Joi.boolean().required().description('Is the company UK based?'),
  companyFullAddress: Joi.string()
    .when('isUkBased', {
      is: false,
      then: Joi.string().required(),
      otherwise: Joi.string().optional().allow(null).empty('').default(null)
    })
    .description('Company address for overseas/non-UK-based companies'),
  companyAddress: Joi.object({
    uprn: Joi.string()
      .optional()
      .allow(null)
      .empty('')
      .default(null)
      .description(
        'Company address UPRN (Unique Property Reference Number, when address comes for address finder on DEFRA form)'
      ),
    line1: Joi.string().required().description('Company address line 1'),
    line2: Joi.string()
      .optional()
      .allow(null)
      .empty('')
      .default(null)
      .description('Company address line 2'),
    city: Joi.string().required().description('Company city'),
    county: Joi.string()
      .optional()
      .allow(null)
      .empty('')
      .default(null)
      .description('Company county'),
    postcode: Joi.string().required().description('Company postcode')
  }).when('isUkBased', {
    is: true,
    then: Joi.object().required(),
    otherwise: Joi.object().optional()
  }),
  companyContact: Joi.object({
    name: Joi.string().required().description('Manufacturer contact name'),
    email: Joi.string()
      .email()
      .required()
      .description('Manufacturer contact email'),
    alternativeEmail: Joi.string()
      .email()
      .optional()
      .allow(null)
      .empty('')
      .default(null)
      .description('Manufacturer alternative contact email'),
    phone: Joi.string()
      .trim()
      .optional()
      .allow(null)
      .empty('')
      .default(null)
      .pattern(/^(0(?:\d\s?){10}|\+(?:\d\s?){11,13})$/)
      .description(
        'Company contact phone number. Accepts local UK numbers (a leading 0 followed by 10 digits) and international numbers (a leading + followed by 11 to 13 digits). Single spaces between digits are allowed.'
      )
  }),
  responsiblePerson: Joi.object({
    name: Joi.string().required().description('Responsible name'),
    email: Joi.string()
      .email()
      .optional()
      .allow(null)
      .empty('')
      .default(null)
      .description('Responsible email address')
  }),
  hasCustomerComplaintsSystem: Joi.boolean()
    .required()
    .description('Is a system for handling customer complaints in place?'),
  fuelBagging: Joi.string()
    .required()
    .description('How do you sell this fuel, options provided'),
  supplierType: Joi.string()
    .valid('Manufacture', 'Rebrand')
    .required()
    .description('Manufacture or Rebrand (used to be Reseller)'),
  brandName: Joi.string().required().description('Brand name'),
  additionalBrandNames: Joi.string()
    .allow(null)
    .empty('')
    .default(null)
    .optional()
    .description('Additional brand names, entered as a comma-separated list'),
  // Not sent by the DXT form: Yes when additionalBrandNames has a value, otherwise No
  hasAdditionalBrandNames: Joi.boolean()
    .when('additionalBrandNames', {
      is: Joi.string().min(1).required(),
      then: Joi.boolean().default(true),
      otherwise: Joi.boolean().default(false)
    })
    .description('Will the fuel be sold under any additional brand names?'),
  //If a rebrand, these fields become required:
  originalFuel: Joi.object({
    manufacturer: Joi.string()
      .required()
      .description('Original fuel manufacturer'),
    name: Joi.string().required().description('Original fuel name or brand'),
    isChangedOrMixed: Joi.boolean()
      .required()
      .description(
        'Has the original fuel been changed or mixed with another fuel: yes or no'
      ),
    changes: Joi.string()
      .when('isChangedOrMixed', {
        is: true,
        then: Joi.string().required(),
        otherwise: Joi.string().allow(null).empty('').default(null).optional()
      })
      .description('Explain changes made to the original fuel')
  })
    .allow(null)
    .default(null)
    .when('supplierType', {
      is: 'Rebrand',
      then: Joi.required(),
      otherwise: Joi.optional()
    })
    .description('Original fuel details (required for rebranders)'),
  //If a manufacturer, these fields become required:
  fuelDescription: Joi.object({
    appearance: Joi.string().required().description('Fuel description'),
    weight: Joi.string()
      .required()
      .description('Fuel weight comes as string from DXGT form'),
    composition: Joi.string().required().description('Fuel composition'),
    sulphurContent: Joi.number().required().description('Sulphur content (%)')
  })
    .allow(null)
    .default(null)
    .when('supplierType', {
      is: 'Manufacture',
      then: Joi.required()
    })
    .description('Fuel description details (required for manufacturers)'),
  manufacturingProcess: Joi.string()
    .when('supplierType', {
      is: 'Manufacture',
      then: Joi.string().required(),
      otherwise: Joi.string().optional().allow(null).empty('').default(null)
    })
    .description('Manufacturing process'),
  hasQualityControlSystem: Joi.boolean()
    .when('supplierType', {
      is: 'Manufacture',
      then: Joi.boolean().required(),
      otherwise: Joi.boolean().optional()
    })
    .description('Is a monitored quality control system in place?'),
  //End of manufacturer/reseller
  // Fields from admin FE input
  testResults: Joi.object({
    smokeEmission: Joi.number()
      .min(0)
      .allow(null)
      .optional()
      .description('Smoke emission (g/h)'),
    sulphurContent: Joi.number()
      .min(0)
      .max(100)
      .allow(null)
      .optional()
      .description('Sulphur content (%)')
  }).optional(),
  declaration: Joi.boolean().required().description('Declaration'),
  createdAt: Joi.date()
    .optional()
    .description(
      'When the appliance was created in our system (server-generated)'
    ),
  // End of fuel application fields
  //Legacy record fields (additional fields from DB migration)
  legacy: Joi.object({
    comments: Joi.array().optional().description('Legacy comments'),
    applicationId: Joi.string().optional().description('Legacy application ID')
  }).optional(),
  //Reviews/Certifications
  technicalReview: Joi.object({
    status: Joi.string()
      .valid('new', 'in_review', 'accepted', 'rejected')
      .default('new'),
    reviewedAt: Joi.date()
      .iso()
      .allow(null)
      .default(null)
      .description('Date technical review status changed'),
    reviewedBy: Joi.object({
      name: Joi.string().optional().default(null),
      email: Joi.string().email().optional().default(null)
    }).default(),
    documentationChecks: Joi.object({
      manufacturerLetter: Joi.boolean().allow(null).default(null),
      testResults: Joi.boolean().allow(null).default(null)
    }).default(),
    listingChecks: Joi.object({
      fuelDetails: Joi.boolean().allow(null).default(null),
      fuelDescription: Joi.boolean().allow(null).default(null)
    }).default()
  })
    .default()
    .description('This technical review happens during the application stage'),
  englandCertification: countryCertificationSchema.description(
    'England certification status'
  ),
  scotlandCertification: countryCertificationSchema.description(
    'Scotland certification status'
  ),
  walesCertification: countryCertificationSchema.description(
    'Wales certification status'
  ),
  nIrelandCertification: countryCertificationSchema.description(
    'Northern Ireland certification status'
  ),
  //
  updatedAt: Joi.date()
    .optional()
    .description(
      'When the fuel was last updated in our system (server-generated), best practice to use this field when anything is updated in the appliance'
    ),
  isLegacyRecord: Joi.boolean()
    .default(false)
    .description(
      'Records that have been migrated to the DB are deemed as legacy records'
    ),
  isVisibleToPublic: Joi.boolean()
    .default(true)
    .description('Should this fuel be visible to the public?'),
  certificationUpdatedAt: Joi.date()
    .allow(null)
    .optional()
    .description(
      'Last change to a country certification status; equals publishedDate until a status changes after publication'
    ),
  fuelStatus: Joi.string()
    .valid('pending', 'live', 'hidden', 'rejected')
    .description(
      'Takes in account the technical review and country certifications, and isVisibleToPublic to determine the overall status of the fuel'
    )
    .default('pending'),
  publishedDate: Joi.date().optional().description('Published date')
}).label('Fuel')

// ============================================================================
// NULL / EMPTY STRING BEHAVIOUR
// Validation never blocks the save (see create-application.js): the Joi `value`
// is what gets stored, and any `error` only becomes a validationWarning.
//
// Optional strings use .allow(null).empty('').default(null), so:
//   null    -> stored as null
//   ''      -> stored as null
//   absent  -> stored as null
// Required fields are unchanged: absent, null or '' gives a warning and the
// value is stored as received.
// ============================================================================
