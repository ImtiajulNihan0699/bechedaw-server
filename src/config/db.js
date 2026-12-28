import { MongoClient } from 'mongodb';
import { env } from './env.js';

const connectionString =
  env.mongodbUri ||
  `mongodb+srv://${env.dbUsername}:${env.dbPassword}@cluster0.2zg1dp9.mongodb.net/`;

const client = new MongoClient(connectionString, {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 15000,
});

let database;

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log('You successfully connected to MongoDB!');

    database = client.db(env.dbName);
    return database;
  } catch (error) {
    console.error('MongoDB connection failed:', error);
    throw error;
  }
}

/**
 * Returns the connected database. Call connectToMongoDB() once at startup
 * before any module uses this.
 */
export function getDb() {
  if (!database) {
    throw new Error('Database is not connected yet. Call connectToMongoDB() first.');
  }
  return database;
}

export async function closeMongoDB() {
  await client.close();
}

/**
 * Collection handles used across the app.
 *
 * `users` points at Better Auth's existing `user` collection on purpose.
 * Better Auth owns user identity, role and sellerStatus, so the backend reads
 * and updates that single record instead of keeping a second copy.
 */
export const collections = {
  users: () => getDb().collection('user'),
  categories: () => getDb().collection('categories'),
  listings: () => getDb().collection('listings'),
  orders: () => getDb().collection('orders'),
  payments: () => getDb().collection('payments'),
  reviews: () => getDb().collection('reviews'),
  sellerApplications: () => getDb().collection('sellerApplications'),
};
