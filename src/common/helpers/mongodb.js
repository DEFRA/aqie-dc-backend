import {
  APPLICATIONS_COLLECTION,
  APPLIANCES_COLLECTION,
  FUELS_COLLECTION
} from '../constants/collections.js'
import { MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'
import { setupAppliancesAndFuels } from '../../migrations/setup-appliances-fuels.js'
import { setupApplications } from '../../migrations/setup-applications.js'
import { setupApplianceTypes } from '../../migrations/setup-appliance-types.js'

export const mongoDb = {
  plugin: {
    name: 'mongodb',
    version: '1.0.0',
    register: async function (server, options) {
      server.logger.info('Setting up MongoDb')

      const client = await MongoClient.connect(options.mongoUrl, {
        ...options.mongoOptions
      })

      const databaseName = options.databaseName
      const db = client.db(databaseName)
      const locker = new LockManager(db.collection('mongo-locks'))

      await createIndexes(db, server.logger)

      server.logger.info(`MongoDb connected to ${databaseName}`)

      server.decorate('server', 'mongoClient', client)
      server.decorate('server', 'db', db)
      server.decorate('server', 'locker', locker)
      server.decorate('request', 'db', () => db, { apply: true })
      server.decorate('request', 'locker', () => locker, { apply: true })

      server.events.on('stop', async () => {
        server.logger.info('Closing Mongo client')
        try {
          await client.close(true)
        } catch (e) {
          server.logger.error(e, 'failed to close mongo client')
        }
      })
    }
  }
}

async function createIndexes(db, logger) {
  await db.collection('mongo-locks').createIndex({ id: 1 })

  // Example of how to create a mongodb index. Remove as required
  await db.collection('example-data').createIndex({ id: 1 })

  // Action history: createIndex also creates the collection, and is safe on every start
  await db.collection('Actions').createIndex({ id: 1 }, { unique: true })
  await db
    .collection('Actions')
    .createIndex({ itemId: 1, itemType: 1, completedAt: -1 })

  // Setup Appliances and Fuels collections if they don't exist
  await ensureAppliancesAndFuelsCollections(db, logger)

  // Public finder: live appliances listed newest first (idempotent on every start)
  await db
    .collection(APPLIANCES_COLLECTION)
    .createIndex({ applianceStatus: 1, createdAt: -1 })

  // Public finder: live fuels listed newest first (idempotent on every start)
  await db
    .collection(FUELS_COLLECTION)
    .createIndex({ fuelStatus: 1, createdAt: -1 })
}

async function ensureAppliancesAndFuelsCollections(db, logger) {
  try {
    const collections = await db.listCollections().toArray()
    const collectionNames = collections.map((c) => c.name)

    const hasAppliances = collectionNames.includes(APPLIANCES_COLLECTION)
    const hasFuels = collectionNames.includes(FUELS_COLLECTION)
    const hasApplications = collectionNames.includes(APPLICATIONS_COLLECTION)
    const hasApplianceTypes = collectionNames.includes('ApplianceTypes')

    // Setup Appliances and Fuels
    if (!hasAppliances || !hasFuels) {
      logger.info('Setting up Appliances and Fuels collections...')
      await setupAppliancesAndFuels(db, {
        dropExisting: false,
        insertSamples: false
      })
      logger.info('Appliances and Fuels collections setup complete')
    } else {
      logger.info('Appliances and Fuels collections already exist')
    }

    // Setup Applications
    if (!hasApplications) {
      logger.info('Setting up Applications collection...')
      await setupApplications(db, {
        dropExisting: false
      })
      logger.info('Applications collection setup complete')
    } else {
      logger.info('Applications collection already exists')
    }

    // Setup ApplianceTypes
    if (!hasApplianceTypes) {
      logger.info('Setting up ApplianceTypes collection...')
      await setupApplianceTypes(db, logger)
      logger.info('ApplianceTypes collection setup complete')
    } else {
      logger.info('ApplianceTypes collection already exists')
    }
  } catch (error) {
    logger.error(error, 'Failed to setup collections')
    // Don't throw - allow the app to start even if migration fails
  }
}
