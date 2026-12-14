import convict from 'convict'
import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from './common/helpers/convict/validate-mongo-uri.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'
const cdpEnvironment = process.env.ENVIRONMENT || 'local'

const config = convict({
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'aqie-dc-backend'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in. With the addition of "local" for local development',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: 'local',
    env: 'ENVIRONMENT'
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? ['req.headers.authorization', 'req.headers.cookie', 'res.headers']
        : ['req', 'res', 'responseTime']
    }
  },
  mongo: {
    mongoUrl: {
      doc: 'URI for mongodb',
      format: String,
      default: 'mongodb://127.0.0.1:27017/',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'aqie-dc-backend',
      env: 'MONGO_DATABASE'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'Enable Mongo write retries, overrides mongo URI when set.',
        format: Boolean,
        default: null,
        nullable: true,
        env: 'MONGO_RETRY_WRITES'
      },
      readPreference: {
        doc: 'Mongo read preference, overrides mongo URI when set.',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: null,
        nullable: true,
        env: 'MONGO_READ_PREFERENCE'
      }
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  isMetricsEnabled: {
    doc: 'Enable metrics reporting',
    format: Boolean,
    default: isProduction,
    env: 'ENABLE_METRICS'
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  cdpUploader: {
    url: {
      doc: 'CDP Uploader service URL',
      format: String,
      default:
        cdpEnvironment === 'local'
          ? 'http://localhost:7337'
          : `https://cdp-uploader.${cdpEnvironment}.cdp-int.defra.cloud`,
      env: 'CDP_UPLOADER_URL'
    },
    s3Bucket: {
      doc: 'S3 bucket for uploaded files',
      format: String,
      default: 'dev-aqie-dc-uploads-c63f2',
      env: 'CDP_UPLOADER_S3_BUCKET'
    },
    s3Prefix: {
      doc: 'S3 prefix (folder) for uploaded files',
      format: String,
      default: 'imports',
      env: 'CDP_UPLOADER_S3_PREFIX'
    },
    maxFileSize: {
      doc: 'Maximum file size in bytes',
      format: Number,
      default: 10485760, // 10MB
      env: 'CDP_UPLOADER_MAX_FILE_SIZE'
    },
    allowedMimeTypes: {
      doc: 'Allowed MIME types for uploads',
      format: Array,
      default: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel'
      ],
      env: 'CDP_UPLOADER_ALLOWED_MIME_TYPES'
    }
  },
  cdpXApiKey: {
    doc: 'CDP X API Key',
    format: '*',
    default: '',
    sensitive: true,
    env: 'CDP_X_API_KEY'
  },
  migrationFileName: {
    doc: 'Name of the Excel file in S3 that is migrated from',
    format: '*',
    default: '',
    sensitive: true,
    env: 'MIGRATION_FILE_NAME'
  },
  aws: {
    region: {
      doc: 'AWS region',
      format: String,
      default: 'eu-west-2',
      env: 'AWS_REGION'
    },
    sqs: {
      //in minutes
      pollIntervalMins: {
        doc: 'SQS poll interval in minutes',
        format: Number,
        default: 15,
        env: 'AWS_SQS_POLL_INTERVAL_MINUTES'
      },
      queueName: {
        doc: 'SQS queue name',
        format: String,
        default: 'aqie-dc-queue',
        env: 'AWS_SQS_QUEUE_NAME'
      },
      endpoint: {
        doc: 'SQS endpoint URL',
        format: String,
        default: 'http://localhost:4566',
        env: 'AWS_SQS_ENDPOINT'
      }
    },
    s3: {
      retrieval: {
        enabled: {
          doc: 'Enable S3 file retrieval service',
          format: Boolean,
          default: true,
          env: 'AWS_S3_RETRIEVAL_ENABLED'
        },
        defaultBucket: {
          doc: 'Default S3 bucket for file retrieval',
          format: String,
          default: 'dev-aqie-dc-uploads-c63f2',
          env: 'AWS_S3_RETRIEVAL_BUCKET'
        },
        migrationEnabled: {
          doc: 'Enable automatic migration after S3 file retrieval',
          format: Boolean,
          default: false,
          env: 'AWS_S3_MIGRATION_ENABLED'
        },
        defaultMigrationType: {
          doc: 'Default entity type for auto-migration (appliances, fuels, both)',
          format: ['appliances', 'fuels', 'both'],
          default: 'both',
          env: 'AWS_S3_MIGRATION_TYPE'
        }
      }
    }
  }
})

// Load local.json if it exists (for local development only)
if (cdpEnvironment === 'local') {
  try {
    config.loadFile('./local.json')
  } catch (error) {
    // Silently ignore if local.json doesn't exist
  }
}

config.validate({ allowed: 'strict' })

export { config }
